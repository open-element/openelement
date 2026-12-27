/**
 * The root test:node task excludes the element-browser matrix.
 * Element browser mode runs separately with the engine matrix below.
 * Package scripts select individual projects. Dependency pins live in package.json.
 */
import { readFile } from 'node:fs/promises';
import { element } from './packages/compiler/src/vite.ts';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

const browsers = ['chromium', 'firefox', 'webkit'];
const matrix = process.env.OE_BROWSER_MATRIX || 'chromium';
if (matrix !== 'full' && !browsers.includes(matrix))
  throw new Error('unknown OE_BROWSER_MATRIX: ' + matrix);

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
          setupFiles: ['./tests/setup-urlpattern.ts'],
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
        test: { name: 'oros', include: ['oros/__tests__/**/*.test.ts'] },
      },
      {
        test: { name: 'www', include: ['www/beta3/tests/**/*.test.ts'] },
      },
      {
        test: {
          name: 'www-legacy',
          include: ['www/__tests__/**/*.test.ts', 'www/tools/**/*.test.ts'],
        },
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
        // Vite scans JSX before the compiler removes all runtime JSX calls.
        optimizeDeps: { exclude: ['react/jsx-dev-runtime'] },
        plugins: [
          element({
            generatedElementSite(id) {
              const match =
                /^packages\/(?:element\/__wtr__\/fixtures|ui\/src)\/((?:wtr|open)-[a-z-]+)\.tsx$/.exec(
                  id,
                );
              if (!match) return null;
              return { tag: match[1] === 'wtr-counter' ? 'oe-program-counter' : match[1] };
            },
          }),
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
            provider: playwright(),
            instances: (matrix === 'full' ? browsers : [matrix]).map((browser) => ({ browser })),
          },
        },
      },
    ],
  },
});
