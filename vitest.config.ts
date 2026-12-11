/**
 * The root test runner derives its Node project list from this config.
 * Element browser mode runs separately with the engine matrix below.
 * Package scripts select individual projects. Dependency pins live in package.json.
 */
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

const rootDir = fileURLToPath(new URL('.', import.meta.url));

/**
 * Browser-instance matrix for the element-browser project.
 *   default | 'chromium' → [chromium]           (PR-layer subset)
 *   'firefox' | 'webkit' → [that engine]        (single-engine attribution:
 *                                        the browser:negative proofs drive
 *                                        each engine separately in serial, so
 *                                        one failing engine can never
 *                                        masquerade as three proven engines)
 *   'full'               → [chromium, firefox, webkit]  (release matrix)
 * anything else → hard error (fail closed, never a silently smaller run)
 */
function matrixInstances(): Array<{ browser: string }> {
  const matrix = process.env.OE_BROWSER_MATRIX ?? 'chromium';
  switch (matrix) {
    case 'chromium':
    case '':
      return [{ browser: 'chromium' }];
    case 'firefox':
      return [{ browser: 'firefox' }];
    case 'webkit':
      return [{ browser: 'webkit' }];
    case 'full':
      return [{ browser: 'chromium' }, { browser: 'firefox' }, { browser: 'webkit' }];
    default:
      throw new Error(`unknown OE_BROWSER_MATRIX: ${matrix}`);
  }
}

/**
 * Launch-failure negative seam (browser:negative only). When
 * OE_BROWSER_LAUNCH_EXECUTABLE is set, the playwright provider is
 * constructed with `launchOptions.executablePath` — the documented provider
 * option (@vitest/browser-playwright exports playwright({ launchOptions });
 * `resolveLaunchOptions` reads ONLY these call-site options, never
 * `browser.providerOptions` from the config tree, so a CLI/`providerOptions`
 * route cannot produce a genuine launch failure) — pointing the browser at
 * the given (deliberately nonexistent) executable. Unset on every real
 * lane: the provider is constructed exactly as before, so normal launch
 * behavior is untouched.
 */
const launchExecutable = process.env.OE_BROWSER_LAUNCH_EXECUTABLE;

export default defineConfig({
  // Set JSX explicitly because the test transform does not inherit each package's tsconfig.
  oxc: {
    jsx: {
      runtime: 'automatic',
      importSource: '@openelement/element',
    },
  },
  test: {
    globals: false,
    environment: 'node',
    // N5: an accidental `.only` must never silently narrow a suite. Vitest 5
    // removed the old `forbidOnly` switch; `allowOnly` is its exact
    // replacement, and its default is `!process.env.CI` — i.e. local runs
    // would allow `.only` and quietly run a subset. Pin it false so both the
    // local gate and CI fail on an `.only` (projects inherit this root test
    // config unless they override the option).
    allowOnly: false,
    // Suites that share fixture outputs or bind fixed server ports run serially.
    fileParallelism: false,
    projects: [
      {
        // The #1386 emitted-module typecheck tests run a TypeScript program
        // per test; under the coverage lane's instrumentation that exceeds
        // vitest's 5s default, so the project carries the same per-test
        // budget the tools/benchmarks projects already declare.
        test: {
          name: 'element',
          include: ['packages/element/__tests__/**/*.test.ts'],
          testTimeout: 20_000,
        },
      },
      {
        test: {
          name: 'compiler',
          // The compiler sources live in packages/compiler since #1557; the
          // element-project suites that pair compile output against the
          // runtime stay in packages/element/__tests__ (cross-package relative
          // imports, test-graph only).
          include: ['packages/compiler/__tests__/**/*.test.ts'],
          testTimeout: 20_000,
          // Compiler fixture writes use per-test temporary roots. Keep the two
          // isolated workers in a separate scheduling group from serial projects.
          fileParallelism: true,
          maxWorkers: 2,
          sequence: { groupOrder: 1 },
        },
      },
      {
        test: {
          name: 'router',
          include: ['packages/router/__tests__/**/*.test.ts'],
          // Router suites spawn real subprocesses per test/hook — cli/start
          // boots, fixture vite SSG builds, dev-server boots — so the 5s/10s
          // defaults only hold on an idle machine (same class as the tools
          // and benchmarks budgets below; observed timing out under a loaded
          // dispatch even though every assertion was correct).
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
      {
        test: { name: 'create', include: ['packages/create/__tests__/**/*.test.ts'] },
      },
      {
        test: {
          name: 'ui',
          include: ['packages/ui/__tests__/**/*.test.ts', 'packages/ui/tools/**/*.test.ts'],
        },
      },
      {
        test: { name: 'saas', include: ['apps/saas/app/__tests__/**/*.test.ts'] },
      },
      {
        test: { name: 'www', include: ['www/__tests__/**/*.test.ts', 'www/tools/**/*.test.ts'] },
      },
      {
        test: {
          name: 'tools',
          include: [
            'tools/repo/**/*.test.ts',
            'tools/lib/**/*.test.ts',
            'tools/release/**/*.test.ts',
          ],
          // Allow for real pnpm and gate subprocesses.
          testTimeout: 120_000,
        },
      },
      {
        test: { name: 'tests', include: ['tests/fixtures/web-component-interop/**/*.test.ts'] },
      },
      {
        test: {
          name: 'benchmarks',
          include: ['benchmarks/micro/**/*.test.ts'],
          // Deterministic self-checks compile components and run 1k-row operations.
          testTimeout: 60_000,
        },
      },
      {
        plugins: [
          {
            // The __wtr__ conformance suite's sheet channel (#1558): the ui
            // fixture modules import their component `.css` sheets, and this
            // dev-graph stand-in for the router build's style-asset plugin
            // hands back the cross-realm sheet adapter (element's
            // StyleSheet over the authored file's bytes) — the same
            // fail-closed shape the real build serves, sized to the suite.
            name: 'open:wtr-css-sheet',
            enforce: 'pre',
            resolveId(source, importer) {
              if (!source.endsWith('.css') || !importer) return null;
              const clean = importer.split('?', 1)[0];
              const directory = clean.slice(0, clean.lastIndexOf('/'));
              const file = `${directory}/${source.replace(/^\.\//, '')}`;
              return `\0oe-wtr-css-sheet:${Buffer.from(file, 'utf8').toString('base64url')}.js`;
            },
            async load(id) {
              if (!id.startsWith('\0oe-wtr-css-sheet:')) return null;
              const file = Buffer.from(
                id.slice('\0oe-wtr-css-sheet:'.length, -'.js'.length),
                'base64url',
              ).toString('utf8');
              const css = await readFile(file, 'utf8');
              return [
                "import { StyleSheet } from '@openelement/element';",
                'const sheet = new StyleSheet();',
                `sheet.replaceSync(${JSON.stringify(css)});`,
                'export default sheet;',
                '',
              ].join('\n');
            },
          },
        ],
        resolve: {
          alias: [
            // The __wtr__ conformance suite's working-tree contract: the bare
            // runtime specifier and the production ui source modules resolve
            // to THIS tree, never to a published artifact.
            {
              // The generated-element lane's emitted module imports the
              // internal shell and runtime subpaths; the bare alias below
              // would rewrite them into `src/index.ts/internal/...`, so the
              // specific entries come first.
              find: '@openelement/element/internal/compiled/generated-element/shell',
              replacement: `${rootDir}packages/element/src/internal/compiled/generated-element/shell.ts`,
            },
            {
              // The generated leaf's closed entry (M11-3). Listed AFTER the
              // facade because these are distinct exact specifiers, not
              // prefixes of one another — the alias matcher is exact.
              find: '@openelement/element/internal/compiled/leaf-runtime',
              replacement: `${rootDir}packages/element/src/internal/compiled/leaf-runtime.ts`,
            },
            {
              // The lifecycle-intrinsic subpath (A16-LANE-M, M10-P1/P4). The
              // bare element alias below would rewrite this into
              // `src/index.ts/lifecycle`, so the specific entry comes first —
              // same rule as the generated-element entries above. Listed here
              // rather than relying on the exports map because the browser
              // conformance project resolves only through this table.
              find: '@openelement/element/lifecycle',
              replacement: `${rootDir}packages/element/src/lifecycle.ts`,
            },
            {
              // The document-services subpath (generated-lane page floor). Same
              // rule as the lifecycle entry above: the bare element alias below
              // would rewrite this into `src/index.ts/document-services`, so the
              // specific entry comes first. This subpath must resolve for the
              // browser conformance project too, because it is the surface the
              // generated client entry now imports statically and the suite
              // pins its zero-executor closure.
              find: '@openelement/element/document-services',
              replacement: `${rootDir}packages/element/src/document-services.ts`,
            },
            {
              // The shared component-logger subpath (#1804 B-1). Same rule as
              // the lifecycle entry above: the bare element alias below would
              // rewrite this into `src/index.ts/logger`, so the specific entry
              // comes first. This table is a hand-maintained second source of
              // truth (P6), so it is guarded by the consumer-form drift test
              // `packages/element/__tests__/browser-alias-table-drift.test.ts`
              // — a new `@openelement/element/<sub>` import in the browser
              // consumer graph fails that test until an exact entry is added
              // here.
              find: '@openelement/element/logger',
              replacement: `${rootDir}packages/element/src/logger.ts`,
            },
            {
              find: '@openelement/element/jsx-runtime',
              replacement: `${rootDir}packages/element/src/jsx-runtime.ts`,
            },
            {
              find: '@openelement/element',
              replacement: `${rootDir}packages/element/src/index.ts`,
            },
            {
              find: /^\.\/component-recipes\.ts$/,
              replacement: `${rootDir}packages/ui/src/component-recipes.ts`,
            },
            {
              find: /^\.\/instance-state\.ts$/,
              replacement: `${rootDir}packages/ui/src/instance-state.ts`,
            },
            {
              // S2-09 moved the per-host store out of instance-state.ts into
              // host-state.ts; generated UI fixtures import it relatively, so
              // the browser project needs the same source alias as the other
              // ui helpers.
              find: /^\.\/host-state\.ts$/,
              replacement: `${rootDir}packages/ui/src/host-state.ts`,
            },
            {
              find: /^\.\/dialog-machine\.ts$/,
              replacement: `${rootDir}packages/ui/src/dialog-machine.ts`,
            },
            {
              find: /^\.\/dropdown-machine\.ts$/,
              replacement: `${rootDir}packages/ui/src/dropdown-machine.ts`,
            },
            {
              find: /^\.\/input-machine\.ts$/,
              replacement: `${rootDir}packages/ui/src/input-machine.ts`,
            },
            {
              find: /^\.\/button-machine\.ts$/,
              replacement: `${rootDir}packages/ui/src/button-machine.ts`,
            },
          ],
        },
        test: {
          name: 'element-browser',
          include: ['packages/element/__wtr__/tests/**/*.test.js'],
          // Engine matrix parity with the retired web-test-runner gate:
          // default (PR layer) is chromium; OE_BROWSER_MATRIX=full widens to
          // the chromium+firefox+webkit conformance matrix (release layer).
          // Unknown values fail closed.
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(
              launchExecutable ? { launchOptions: { executablePath: launchExecutable } } : {},
            ),
            instances: matrixInstances(),
          },
          // The wtr suites follow web-test-runner's injected-globals convention
          // (bare describe/it, chai imported explicitly), so only this project
          // opts into vitest globals — the node projects stay explicit-import
          // (globals: false), matching what the codemod emits.
          globals: true,
        },
      },
    ],
  },
});
