/**
 * C2/C3/C4 — independent precompiled component package harness.
 *
 * Proves the package-boundary half of TSX-21 with a REAL tarball and a FRESH
 * app outside the repository (ADR-0186 §5.1), INDEPENDENTLY of the Router:
 *
 * 1. stage/pack the fixture package (`build-fixture.ts`: branch compiler lane,
 *    generated `componentManifest`, compiled JS + declarations + sheets);
 * 2. create a temp app whose ONLY dependency universe is packed tarballs
 *    (`file:` deps: element/protocol/compiler + `@acme/leaf-kit`), npm-install
 *    it, and assert nothing resolves back into the repository;
 * 3. build SSR + client through the INSTALLED compiler tarball's plugin, feeding
 *    its `generatedComponentModule` capability from the harness-owned
 *    host-contract simulator (`harness/host-contract.js`) — hand-written on
 *    purpose so the compiler/validator contract is proven without trusting the
 *    Router's own discovery; the simulator reads the package manifest and calls
 *    the shared compiler validator (no reimplementation);
 * 4. exercise SSR bytes -> claim -> mount -> update in real Chromium against
 *    the installed tarball's compiled modules, including claim-then-update on
 *    the CLAIMED projection and disconnect/reconnect retention;
 * 5. record the coded fail-closed rows of the C3 matrix — every version,
 *    phase, entry/witness, style, manifest, runtime-copy, server-only and
 *    declaration row, plus the C3-14/C3-15 compatible controls — each on a
 *    MUTATED installed copy, in a FRESH process, with its own green control
 *    first and the "nothing emitted" assertion after the failure;
 * 6. record the C4 TSX-21 row: the consumer-project half (precompiled
 *    package), all phases with runtime probe cleanup counts, and the
 *    TSX-21 negatives by reference to the C3 rows.
 *
 * This harness is NOT the consumer story: the stock consumer app lives in
 * `app/` and consumes the package through the Router with no adapter
 * (`run-stock-consumer.ts`). This file owns the fixture package, the fresh app
 * workload (`harness/app/`) and the host-contract simulator (`harness/`).
 *
 * Run from the repository root:
 *   node tests/fixtures/abi-package/run-consumer.ts [--keep] [--evidence <path>]
 *
 * This is fixture-local qualification, not a supported publishing pipeline
 * (ADR-0186 R4); it qualifies the ACCEPTED package-boundary contract at fixture
 * scope and claims no publication, registry or distribution support.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { spawnCommandSync } from '../../../tools/repo/node-command.ts';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import type { Plugin } from 'vite';
import { browserEntryBoundaryPlugin } from '../../../packages/router/src/vite/internal/browser-entry-boundary.ts';
import { elementRuntimeSingleCopyPlugin } from '../../../packages/router/src/vite/internal/element-runtime-chunk.ts';
import {
  ClientBuildErrorCode,
  PackageComponentErrorCode,
} from '../../../packages/router/src/internal/error-codes.ts';
import { assertPackedTarballsFresh } from '../../../tools/release/consumer-packaged-shared.ts';
import { PACKAGE_VERSION } from '../../../tools/repo/project-constants.ts';
import { buildFixturePackage, type StagedFixturePackage } from './build-fixture.ts';
import { moduleIdentity, toPosixPath } from './harness/module-identity.ts';

const FIXTURE_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(FIXTURE_DIR, '../../..');
/** The harness's own app workload: built by this file, never shipped as a consumer app. */
const HARNESS_APP_DIR = join(FIXTURE_DIR, 'harness/app');
/** The harness-owned host-contract simulator (copied into the fresh app's `.harness/`). */
const HOST_CONTRACT_SOURCE = join(FIXTURE_DIR, 'harness/host-contract.js');
const ELEMENT_TARBALL = join(
  REPO_ROOT,
  `packages/element/openelement-element-${PACKAGE_VERSION}.tgz`,
);
const PROTOCOL_TARBALL = join(
  REPO_ROOT,
  `packages/protocol/openelement-protocol-${PACKAGE_VERSION}.tgz`,
);
const COMPILER_TARBALL = join(
  REPO_ROOT,
  `packages/compiler/openelement-compiler-${PACKAGE_VERSION}.tgz`,
);
// The OUT directory (the PR3 evidence/report home) is the sibling of this
// worktree: <projects>/openelement/.codex-alpha17/team-pr3. The committed
// C2 record keeps its own file; this harness's current default is the C3/C4
// record so a re-run cannot silently overwrite the C2 evidence.
const EVIDENCE_DEFAULT = resolve(FIXTURE_DIR, '../../../../team-pr3/c3-consumer-evidence.json');

/** The host-owned code tokens `harness/host-contract.js` declares as literals. */
const HOST_CONTRACT_CODES = [
  'OE_PACKAGE_COMPONENT_MANIFEST_MISSING',
  'OE_PACKAGE_COMPONENT_STYLES_MISSING',
];

// ─── evidence bookkeeping ──────────────────────────────────────────────────

interface CheckRecord {
  readonly name: string;
  readonly status: 'PASS' | 'FAIL' | 'UNRUN';
  readonly detail: string;
}

interface ProbeMutationRecord {
  readonly row: string;
  readonly expected: string;
  readonly observed: string;
  readonly status: 'PASS' | 'FAIL';
  readonly detail: string;
}

const checks: CheckRecord[] = [];
const mutations: ProbeMutationRecord[] = [];
const failures: string[] = [];

function record(name: string, detail = ''): void {
  checks.push({ name, status: 'PASS', detail });
  console.log(`PASS ${name}${detail === '' ? '' : ` — ${detail}`}`);
}

function recordUnrun(name: string, detail: string): void {
  checks.push({ name, status: 'UNRUN', detail });
  console.log(`UNRUN ${name} — ${detail}`);
}

function fail(name: string, detail: string): never {
  checks.push({ name, status: 'FAIL', detail });
  failures.push(`${name}: ${detail}`);
  throw new Error(`${name}: ${detail}`);
}

function must(condition: unknown, message: string): asserts condition {
  if (!condition) {
    failures.push(message);
    throw new Error(message);
  }
}

function sha256File(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function git(args: readonly string[]): string {
  return execFileSync('git', ['-C', REPO_ROOT, ...args], { encoding: 'utf8' }).trim();
}

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, 'utf8')) as T;
}

const cleanId = (id: string): string => id.split('?', 1)[0] ?? id;

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message;
  if (typeof error === 'string') return error;
  try {
    return JSON.stringify(error);
  } catch {
    return String(error);
  }
}

// ─── installed-tarball module loads ────────────────────────────────────────

interface InstalledCompiler {
  readonly compiledElementPlugin: (options: Record<string, unknown>) => Plugin | Plugin[];
  readonly modulePath: string;
}

const compilerCache = new Map<string, Promise<InstalledCompiler>>();

/** Load the compiler the app INSTALLED (not the workspace source). */
function loadInstalledCompiler(appRoot: string): Promise<InstalledCompiler> {
  const cached = compilerCache.get(appRoot);
  if (cached !== undefined) return cached;
  const load = (async (): Promise<InstalledCompiler> => {
    const appRequire = createRequire(join(appRoot, 'package.json'));
    const modulePath = appRequire.resolve('@openelement/compiler');
    const namespace = (await import(pathToFileURL(modulePath).href)) as {
      compiledElementPlugin: InstalledCompiler['compiledElementPlugin'];
    };
    return { compiledElementPlugin: namespace.compiledElementPlugin, modulePath };
  })();
  compilerCache.set(appRoot, load);
  return load;
}

interface HostContractModule {
  readonly createHostContractResolver: (options: { appRoot: string }) => ComponentResolver;
}

type ComponentResolver = (
  specifier: string,
  importerModuleId: string,
) => { moduleId: string; components: readonly string[] } | null;

const hostContractCache = new Map<string, Promise<ComponentResolver>>();

/** Load the harness-owned host-contract simulator (it imports only installed tarballs). */
function loadHostContract(appRoot: string): Promise<ComponentResolver> {
  const cached = hostContractCache.get(appRoot);
  if (cached !== undefined) return cached;
  const load = (async (): Promise<ComponentResolver> => {
    const namespace = (await import(
      pathToFileURL(join(appRoot, '.harness/host-contract.js')).href
    )) as HostContractModule;
    return namespace.createHostContractResolver({ appRoot });
  })();
  hostContractCache.set(appRoot, load);
  return load;
}

// ─── Vite builds through the installed compiler ────────────────────────────

interface BuildSpec {
  readonly name: string;
  readonly entry: string;
  readonly ssr: boolean;
  readonly boundary: boolean;
  /**
   * Mount the production duplicate-copy guard (#1544 / ADR-0186 F5): the
   * client graph must reach exactly one @openelement/element package root.
   */
  readonly duplicateGuard?: boolean;
  readonly writeTo?: string;
  readonly lib?: { readonly name: string; readonly fileName: string };
}

interface BuildResult {
  readonly chunks: ReadonlyArray<{ readonly fileName: string; readonly code: string }>;
  readonly assets: ReadonlyArray<{ readonly fileName: string; readonly source: string }>;
  readonly captured: ReadonlyMap<string, string>;
  readonly moduleIds: readonly string[];
  readonly writtenFiles: readonly string[];
}

async function runBuild(appRoot: string, spec: BuildSpec): Promise<BuildResult> {
  const [compiler, hostContract] = await Promise.all([
    loadInstalledCompiler(appRoot),
    loadHostContract(appRoot),
  ]);
  const captured = new Map<string, string>();
  const moduleIds: string[] = [];
  const capture: Plugin = {
    name: 'c2:capture-modules',
    enforce: 'pre',
    transform(code, id) {
      const moduleId = cleanId(id);
      // Capture keys are looked up with filesystem paths; identity-canonicalize
      // them so a win32 native/`realpath` spelling still finds its module.
      captured.set(moduleIdentity(moduleId), code);
      moduleIds.push(moduleId);
      return null;
    },
    generateBundle() {
      // Rollup/rolldown's authoritative graph view; the transform ids above
      // already cover every module Vite transformed.
      if (typeof this.getModuleIds === 'function') {
        for (const id of this.getModuleIds()) moduleIds.push(cleanId(id));
      }
    },
  };
  const plugins: Plugin[] = [
    ...([
      compiler.compiledElementPlugin({
        workspaceRoot: appRoot,
        generatedElementSite: (moduleId: string) =>
          moduleId === 'island.tsx' ? { tag: 'x-abi-root' } : null,
        generatedComponentModule: hostContract,
      }),
    ] as Plugin[]),
    capture,
  ];
  if (spec.boundary) plugins.push(browserEntryBoundaryPlugin());
  // The production guard module, mounted unchanged (C2's boundary plugin
  // precedent): the consumer build runs the same plugin the router client
  // build mounts, so the row qualifies the real check rather than a copy.
  if (spec.duplicateGuard === true) plugins.push(elementRuntimeSingleCopyPlugin());
  const result = await build({
    configFile: false,
    root: appRoot,
    logLevel: 'silent',
    oxc: { jsx: { runtime: 'automatic', importSource: '@openelement/element' } },
    plugins,
    ...(spec.ssr ? { ssr: { noExternal: true } } : {}),
    build: {
      write: spec.writeTo !== undefined,
      outDir: spec.writeTo ?? join(appRoot, '.c2', spec.name),
      emptyOutDir: true,
      minify: false,
      target: 'esnext',
      ...(spec.ssr ? { ssr: true } : {}),
      ...(spec.lib === undefined
        ? { rollupOptions: { input: { [spec.name]: spec.entry } } }
        : {
            lib: {
              entry: spec.entry,
              formats: ['iife' as const],
              name: spec.lib.name,
              fileName: () => spec.lib!.fileName,
            },
          }),
    },
  });
  const outputs = Array.isArray(result) ? result : [result];
  const chunks: Array<{ fileName: string; code: string }> = [];
  const assets: Array<{ fileName: string; source: string }> = [];
  for (const output of outputs) {
    if (!('output' in output)) continue;
    for (const item of output.output) {
      if (item.type === 'chunk') chunks.push({ fileName: item.fileName, code: item.code });
      if (item.type === 'asset') {
        assets.push({
          fileName: item.fileName,
          source:
            typeof item.source === 'string'
              ? item.source
              : Buffer.from(item.source).toString('utf8'),
        });
      }
    }
  }
  const writtenFiles: string[] = [];
  if (spec.writeTo !== undefined && existsSync(spec.writeTo)) {
    const walk = (dir: string): void => {
      for (const entry of readdirSync(dir, { withFileTypes: true })) {
        const full = join(dir, entry.name);
        if (entry.isDirectory()) walk(full);
        else writtenFiles.push(full);
      }
    };
    walk(spec.writeTo);
  }
  return { chunks, assets, captured, moduleIds, writtenFiles };
}

// ─── app installation ──────────────────────────────────────────────────────

interface ConsumerApp {
  readonly root: string;
  readonly island: string;
  readonly entryClient: string;
  readonly entryServer: string;
  readonly entryPhases: string;
  readonly leafModule: string;
  readonly manifestModule: string;
}

function writeApp(appRoot: string, fixture: StagedFixturePackage): ConsumerApp {
  // The harness's own workload goes to the app root; the host-contract
  // simulator goes to `.harness/` so the app path itself carries no adapter.
  cpSync(HARNESS_APP_DIR, appRoot, { recursive: true });
  mkdirSync(join(appRoot, '.harness'), { recursive: true });
  cpSync(HOST_CONTRACT_SOURCE, join(appRoot, '.harness/host-contract.js'));
  writeFileSync(
    join(appRoot, 'package.json'),
    `${JSON.stringify(
      {
        name: 'abi-consumer-app',
        private: true,
        type: 'module',
        dependencies: {
          '@openelement/element': `file:${ELEMENT_TARBALL}`,
          '@openelement/protocol': `file:${PROTOCOL_TARBALL}`,
          '@openelement/compiler': `file:${COMPILER_TARBALL}`,
          '@acme/leaf-kit': `file:${fixture.tarball}`,
        },
      },
      null,
      2,
    )}\n`,
    'utf8',
  );
  return {
    root: appRoot,
    island: join(appRoot, 'island.tsx'),
    entryClient: join(appRoot, 'entry-client.ts'),
    entryServer: join(appRoot, 'entry-server.ts'),
    entryPhases: join(appRoot, 'entry-phases.ts'),
    leafModule: join(appRoot, 'node_modules/@acme/leaf-kit/dist/leaf.js'),
    manifestModule: join(appRoot, 'node_modules/@acme/leaf-kit/dist/manifest.js'),
  };
}

function installApp(appRoot: string): void {
  const started = Date.now();
  // Cross-platform npm: on Windows npm is a .cmd shim that CreateProcess cannot
  // execute, so this goes through the repo's win32-aware subprocess helper
  // instead of a raw spawnSync (the Windows ABI gate failed on `spawnSync npm
  // ENOENT`; run 46499978569).
  const install = spawnCommandSync('npm', {
    args: ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--fetch-retries=1'],
    cwd: appRoot,
    timeoutMs: 5 * 60_000,
    stdin: 'null',
  });
  if (!install.success) {
    const decoder = new TextDecoder();
    fail(
      'fresh app: install',
      `npm install failed (${install.code})\n${decoder.decode(install.stdout)}\n${decoder.decode(install.stderr)}`,
    );
  }
  record('fresh app: tarball install', `npm install exit 0 in ${Date.now() - started} ms`);
}

/** Every installed framework/component package resolves inside the app, never into the repo. */
function assertInstallBoundary(appRoot: string): void {
  const repoPrefix = `${realpathSync(REPO_ROOT)}${sep}`;
  for (const name of [
    '@openelement/element',
    '@openelement/protocol',
    '@openelement/compiler',
    '@acme/leaf-kit',
  ]) {
    const installed = realpathSync(join(appRoot, 'node_modules', ...name.split('/')));
    must(
      !`${installed}${sep}`.startsWith(repoPrefix),
      `packed dependency ${name} resolved into the repository: ${installed}`,
    );
    must(
      `${installed}${sep}`.startsWith(`${realpathSync(appRoot)}${sep}`),
      `packed dependency ${name} resolved outside the fresh app: ${installed}`,
    );
  }
  const pkg = readJson<{ dependencies: Record<string, string> }>(join(appRoot, 'package.json'));
  for (const specifier of Object.values(pkg.dependencies)) {
    must(specifier.startsWith('file:'), `app dependency is not a file: tarball: ${specifier}`);
  }
  record(
    'fresh app: repository boundary',
    'element/protocol/compiler/leaf-kit resolve inside the temp app; all deps are file: tarballs',
  );
}

// ─── green consumer asserts ────────────────────────────────────────────────

const CHILD_IMPORT_ROW =
  /^import \{ __oe_component_Leaf as __oe_extComponent\d+ \} from "@acme\/leaf-kit\/leaf";$/m;

function moduleRoot(id: string, packageName: string): string | null {
  const posixId = toPosixPath(id);
  const marker = `/node_modules/${packageName}/`;
  const index = posixId.indexOf(marker);
  return index === -1 ? null : posixId.slice(0, index + marker.length - 1);
}

function assertClientBuild(app: ConsumerApp, result: BuildResult): void {
  const island = result.captured.get(moduleIdentity(app.island));
  must(island !== undefined, 'the client build did not transform the app island');
  must(
    CHILD_IMPORT_ROW.test(island),
    'the compiled island does not carry exactly one static import of the packaged entry',
  );
  const importRows = island.match(/^import .*;$/gm) ?? [];
  const childRows = importRows.filter((row) => row.includes('@acme/leaf-kit/leaf'));
  must(childRows.length === 1, `expected one child import row, found ${childRows.length}`);
  const installedLeaf = readFileSync(app.leafModule, 'utf8');
  const capturedLeaf = result.captured.get(moduleIdentity(app.leafModule));
  must(capturedLeaf !== undefined, 'the client build did not load the installed packaged module');
  must(
    capturedLeaf.trim() === installedLeaf.trim(),
    'the packaged module was recompiled or rewritten instead of passed through',
  );
  record('client build: one static child import', childRows[0]!.trim());
  record(
    'client build: packaged JS passed through unchanged',
    'captured bytes equal the installed dist/leaf.js',
  );

  const chunkText = result.chunks.map((chunk) => chunk.code).join('\n');
  must(
    !chunkText.includes('__vite-browser-external'),
    'the client chunk contains a browser-external stub',
  );
  must(!/(?:from|require\()\s*"node:/.test(chunkText), 'the client chunk imports a node: builtin');
  must(
    !chunkText.includes('@openelement/protocol/server-only'),
    'the client chunk ships the server-only marker',
  );
  record(
    'client build: browser boundary clean',
    'no node: builtin, no browser-external stub, no server-only marker',
  );

  // Module ids are POSIX on every platform, so the markers are too: a native
  // `path.sep` marker would never match on Windows and the check would pass
  // vacuously.
  const repoPackageMarker = '/packages/compiler/src/';
  for (const id of result.moduleIds) {
    const posixId = toPosixPath(id);
    must(
      !posixId.includes(repoPackageMarker),
      `the client graph read workspace compiler source: ${id}`,
    );
    must(
      !posixId.includes('/.codex-alpha17/pr3/packages/'),
      `the client graph read a worktree package: ${id}`,
    );
  }
  const runtimeRoots = new Set(
    result.moduleIds
      .map((id) => moduleRoot(id, '@openelement/element'))
      .filter((root) => root !== null),
  );
  must(
    runtimeRoots.size === 1,
    `the client graph resolves ${runtimeRoots.size} element package roots`,
  );
  record('client build: single element runtime root', [...runtimeRoots][0] ?? '');
  // Authored app modules are absolute filesystem ids in the graph; compare them
  // against the app root in the same canonical identity, since a win32 id is
  // `C:/...` rather than a POSIX `/...` path.
  const appRootIdentity = moduleIdentity(app.root);
  const tsxModules = result.moduleIds
    .map((id) => moduleIdentity(id))
    .filter((id) => id.endsWith('.tsx') && (id.startsWith('/') || /^[a-z]:\//u.test(id)));
  must(
    tsxModules.every((id) => id.startsWith(`${appRootIdentity}/`)),
    `a packaged module arrived as TSX (library TSX is forbidden): ${tsxModules.join(', ')}`,
  );
  record(
    'client build: no library TSX in the graph',
    `${tsxModules.length} authored app module(s) only`,
  );

  const css = result.assets.find((asset) => asset.fileName.endsWith('.css'));
  must(css !== undefined, 'the client build emitted no CSS asset for the declared sheet');
  must(
    css.source.includes('.leaf'),
    'the emitted CSS asset does not carry the declared .leaf rule',
  );
  record(
    'client build: declared sheet emitted',
    `${css.fileName} carries .leaf (${css.source.length} chars)`,
  );
}

/**
 * The exact SSR document the app's island + the packaged `ssr` phase produce.
 * C4 asks for exact bytes, not a substring: the 76-byte literal is the whole
 * contract-relevant output (root markup + packaged component + its marker
 * pair), and the browser phase parses exactly these bytes.
 */
const EXPECTED_SSR_HTML =
  '<div class="root"><p class="leaf"><!--oe:t:0-->hello<!--oe:/t:0--></p></div>';

async function assertSsrBuild(app: ConsumerApp, result: BuildResult): Promise<string> {
  const chunk =
    result.chunks.find((candidate) => candidate.fileName.includes('entry-server')) ??
    result.chunks[0];
  must(chunk !== undefined, 'the SSR build produced no chunk');
  const bundleFile = join(app.root, '.c2-ssr-render.mjs');
  writeFileSync(bundleFile, chunk.code, 'utf8');
  const bundle = (await import(pathToFileURL(bundleFile).href)) as {
    renderServerHtml: () => string;
  };
  must(typeof bundle.renderServerHtml === 'function', 'the SSR bundle exports no render function');
  const html = bundle.renderServerHtml();
  must(
    html.includes('<div class="root">'),
    `the SSR bytes miss the island root markup: ${html.slice(0, 200)}`,
  );
  must(
    html.includes('class="leaf"'),
    `the SSR bytes miss the packaged component content: ${html.slice(0, 300)}`,
  );
  must(html.includes('hello'), 'the SSR bytes miss the packaged component text');
  must(
    html === EXPECTED_SSR_HTML,
    `the SSR bytes are not the exact expected document: ${JSON.stringify(html)}`,
  );
  record(
    'SSR build: packaged component content rendered',
    `${html.length} bytes of server HTML (exact document)`,
  );
  return html;
}

interface TypesResult {
  readonly status: number | null;
  readonly output: string;
  readonly declarationFiles: readonly string[];
}

function runTypecheck(appRoot: string): TypesResult {
  const tsc = join(REPO_ROOT, 'node_modules/typescript/bin/tsc');
  const result = spawnSync(
    process.execPath,
    [tsc, '--noEmit', '--listFiles', '--project', join(appRoot, 'tsconfig.json')],
    { cwd: appRoot, encoding: 'utf8', timeout: 2 * 60_000 },
  );
  const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
  return {
    status: result.status,
    output,
    declarationFiles: output
      .split('\n')
      .map((line) => line.trim())
      .filter((line) => line.includes('@acme/leaf-kit')),
  };
}

function assertTypes(app: ConsumerApp): void {
  const result = runTypecheck(app.root);
  must(result.status === 0, `the fresh app typecheck failed:\n${result.output.slice(0, 1500)}`);
  must(
    result.declarationFiles.some((file) => file.includes('dist/leaf.d.ts')),
    'the app typecheck did not consume the packaged leaf declaration',
  );
  must(
    result.declarationFiles.some((file) => file.includes('dist/badge.d.ts')),
    'the app typecheck did not consume the packaged badge declaration',
  );
  record(
    'types: fresh app tsc consumes the packaged declarations',
    'exit 0; dist/leaf.d.ts + dist/badge.d.ts read from the installed package',
  );
}

/**
 * The browser half of C3-13/C3-16/C3-17 and C4 (TSX-21, consumer-project /
 * precompiled package half). One real Chromium page drives the INSTALLED
 * tarball's compiled modules through every phase and records the runtime
 * probe's ownership/cleanup deltas per phase:
 *
 *   SSR bytes (produced by the app's SSR build from the packaged `ssr` phase)
 *   -> claim -> mount -> update -> dispose; claim-then-update on the CLAIMED
 *   projection (one characterData write, stable node identity, no
 *   re-adoption); disconnect/reconnect retention (a detached claimed region
 *   keeps its scope + subscription, updates, and is re-inserted unchanged);
 *   plus the C3-13 rollback row: a corrupted claimed range must throw
 *   `OEIR_LEAF_CLAIM_MISMATCH` with the borrowed DOM byte-identical, no
 *   leaked writes and a succeeding recovery claim on the correct bytes.
 *
 * `LifetimeScope` and `runtimeProbe` are harness-plumbing deep imports (not
 * package export subpaths), the same disclosure C2 makes for the phase entry.
 */
async function runBrowserPhases(
  app: ConsumerApp,
  serverHtml: string,
  evidence: Record<string, unknown>,
): Promise<void> {
  const bundle = await runBuild(app.root, {
    name: 'phases',
    entry: app.entryPhases,
    ssr: false,
    boundary: true,
    lib: { name: '__oeAbiConsumerBundle', fileName: 'phases.js' },
  });
  const code = bundle.chunks.find((chunk) => chunk.fileName.endsWith('.js'))?.code;
  must(code !== undefined, 'the phase bundle produced no chunk');
  let playwright: typeof import('playwright') | null = null;
  try {
    playwright = await import('playwright');
  } catch (error) {
    recordUnrun(
      'C4 phases: SSR bytes -> claim -> mount -> update -> dispose in a browser',
      `playwright unavailable: ${errorMessage(error)}`,
    );
    recordUnrun(
      'C3-13 claim-failure rollback on the packaged component',
      'playwright unavailable (same browser harness)',
    );
    recordUnrun(
      'C3-16 claim-then-update on the claimed projection',
      'playwright unavailable (same browser harness)',
    );
    recordUnrun(
      'C3-17 disconnect/reconnect retention',
      'playwright unavailable (same browser harness)',
    );
    return;
  }
  let browser: import('playwright').Browser;
  try {
    browser = await playwright.chromium.launch();
  } catch (error) {
    recordUnrun(
      'C4 phases: SSR bytes -> claim -> mount -> update -> dispose in a browser',
      `chromium unavailable: ${errorMessage(error)}`,
    );
    recordUnrun(
      'C3-13 claim-failure rollback on the packaged component',
      'chromium unavailable (same browser harness)',
    );
    recordUnrun(
      'C3-16 claim-then-update on the claimed projection',
      'chromium unavailable (same browser harness)',
    );
    recordUnrun(
      'C3-17 disconnect/reconnect retention',
      'chromium unavailable (same browser harness)',
    );
    return;
  }
  try {
    const page = await browser.newPage();
    await page.addScriptTag({ content: code });
    const result = (await page.evaluate(
      async ({ html }: { html: string }) => {
        interface ProjectionLike {
          readonly nodes: readonly Node[];
          dispose(detach?: boolean): void;
        }
        interface PhaseApi {
          readonly claimRecipe: (...args: unknown[]) => ProjectionLike;
          readonly insertRecipe: (...args: unknown[]) => ProjectionLike;
          /** Claim-only recipe wrapper, the compiled parent's generated call site. */
          readonly createRecipe: (options: {
            readonly definitionOwner: unknown;
            readonly source: string;
            readonly createProps: () => Record<string, unknown>;
            readonly claim: (
              scope: unknown,
              props: Record<string, unknown>,
              parent: Node,
            ) => readonly Node[];
          }) => unknown;
          readonly signal: <T>(value: T) => { value: T };
          readonly LifetimeScope: new () => { dispose(detach?: boolean): void };
          readonly runtimeProbe: {
            snapshot(): Record<string, number>;
            reset(): void;
          };
          readonly childEntry: {
            mount(
              scope: unknown,
              props: Record<string, unknown>,
              host: Record<string, unknown>,
            ): readonly Node[];
            claim(
              scope: unknown,
              props: Record<string, unknown>,
              host: Record<string, unknown>,
              parent: Node,
              start: Node | null,
            ): readonly [readonly Node[], Node | null];
            ssr(props: Record<string, unknown>, host: Record<string, unknown>): string;
          };
          readonly createRootRecipe: (owner: unknown, host: unknown) => unknown;
        }
        const api = (globalThis as unknown as { __oeAbiConsumer: PhaseApi }).__oeAbiConsumer;
        const flush = async (): Promise<void> => {
          for (let index = 0; index < 8; index += 1) await Promise.resolve();
        };
        interface MutationLog {
          readonly deliver: (records: readonly MutationRecord[]) => void;
          readonly take: () => string[];
        }
        const mutationLog = (observer: MutationObserver, target: Node): MutationLog => {
          const delivered: string[] = [];
          observer.observe(target, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
          });
          return {
            deliver: (records) => {
              for (const record of records) delivered.push(record.type);
            },
            take: () => {
              const records = observer.takeRecords().map((record) => record.type);
              return [...delivered.splice(0), ...records];
            },
          };
        };
        const snap = (): Record<string, number> => api.runtimeProbe.snapshot();
        const delta = (
          before: Record<string, number>,
          after: Record<string, number>,
        ): Record<string, number> => {
          const difference: Record<string, number> = {};
          for (const key of Object.keys(after)) {
            difference[key] = (after[key] ?? 0) - (before[key] ?? 0);
          }
          return difference;
        };
        /**
         * The packaged component's own `ssr` bytes for ONE reactive label, in a
         * freshly attached host: the entry's `ssr` phase renders the signal's
         * current value into its text-slot markers.
         */
        const claimHost = (label: { value: string }): HTMLElement => {
          const element = document.createElement('div');
          element.innerHTML = api.childEntry.ssr(
            {
              get label() {
                return label.value;
              },
            },
            { bindings: {} },
          );
          document.body.appendChild(element);
          return element;
        };
        /**
         * Claim a rendered packaged region through the PACKAGED entry's frozen
         * `claim` — the same call a compiled parent makes: child scope, per-read
         * props record, defining-scope dependency list, parent node and the
         * parent's cursor position. The recipe wrapper stands in for the
         * compiled parent's generated call site; the runtime primitive
         * (`claimRecipe`) owns the projection and its dispose.
         */
        const claimPackaged = (
          label: { value: string },
          hostElement: HTMLElement,
          log: MutationLog,
        ): ProjectionLike => {
          const scope = new api.LifetimeScope();
          const recipe = api.createRecipe({
            definitionOwner: scope,
            source: 'abi-consumer:claimed-region',
            createProps: () => ({
              get label() {
                return label.value;
              },
            }),
            claim: (claimScope, props, parent) =>
              api.childEntry.claim(
                claimScope,
                props,
                { bindings: {}, propDeps: [label] },
                parent,
                parent.firstChild,
              )[0],
          });
          log.take();
          return api.claimRecipe(scope, recipe, hostElement);
        };
        api.runtimeProbe.reset();
        document.body.innerHTML =
          '<div id="host"></div><div id="mount"></div><div id="update"></div>';
        const host = document.getElementById('host') as HTMLElement;
        const mountTarget = document.getElementById('mount') as HTMLElement;
        const updateTarget = document.getElementById('update') as HTMLElement;
        const phases: Record<string, Record<string, number>> = {};

        // ── claim: adopt the SSR bytes with zero writes ──────────────────
        host.innerHTML = html;
        const claimObserver = new MutationObserver((records) => claimLog.deliver(records));
        const claimLog = mutationLog(claimObserver, host);
        claimLog.take();
        const claimStart = snap();
        const claimScope = new api.LifetimeScope();
        const claimRecipe = api.createRootRecipe(claimScope, { props: {}, bindings: {} });
        const projection = api.claimRecipe(claimScope, claimRecipe, host);
        await flush();
        const claimMutations = claimLog.take();
        phases.claim = delta(claimStart, snap());
        const claimedHtml = host.innerHTML;
        const claimedText = host.textContent;
        const claimedNodes = projection.nodes.length;
        claimObserver.disconnect();
        projection.dispose(true);
        await flush();
        phases.claimDispose = delta(claimStart, snap());
        const hostChildrenAfterClaimDispose = host.childNodes.length;

        // ── mount: fresh client render of the same component ─────────────
        const mountStart = snap();
        const mountScope = new api.LifetimeScope();
        const mountRecipe = api.createRootRecipe(mountScope, { props: {}, bindings: {} });
        const mountProjection = api.insertRecipe(mountScope, mountRecipe, mountTarget);
        await flush();
        const mountHtml = mountTarget.innerHTML;
        const mountNodes = mountProjection.nodes.length;
        phases.mount = delta(mountStart, snap());
        mountProjection.dispose(true);
        // A second dispose is idempotent (one region, one cleanup run).
        mountProjection.dispose(true);
        mountScope.dispose(true);
        await flush();
        phases.mountDispose = delta(mountStart, snap());
        const mountChildrenAfterDispose = mountTarget.childNodes.length;

        // ── update: one per-read write with stable node identity ─────────
        const label = api.signal('a');
        const childScope = new api.LifetimeScope();
        const updateBefore = snap();
        const childNodes = api.childEntry.mount(
          childScope,
          {
            get label() {
              return label.value;
            },
          },
          { bindings: {}, propDeps: [label] },
        );
        for (const node of childNodes) updateTarget.appendChild(node);
        const child = updateTarget.firstChild;
        const updateObserver = new MutationObserver((records) => updateLog.deliver(records));
        const updateLog = mutationLog(updateObserver, updateTarget);
        updateLog.take();
        const before = updateTarget.textContent;
        label.value = 'b';
        await flush();
        const updateMutations = updateLog.take();
        phases.update = delta(updateBefore, snap());
        const after = updateTarget.textContent;
        const identity = updateTarget.firstChild === child;
        updateObserver.disconnect();
        childScope.dispose(true);
        await flush();
        phases.updateDispose = delta(updateBefore, snap());

        // ── C3-16: claim-then-update ON the claimed projection ───────────
        // The packaged entry's own `ssr` bytes are rendered from a REACTIVE
        // prop and adopted by the entry's own `claim`; writing the signal
        // AFTER the claim must write the claimed text slot in place: one
        // characterData record, stable node identity, no second
        // projection/region (no re-adoption/re-claim).
        const claimedLabel = api.signal('a');
        const claimedHost = claimHost(claimedLabel);
        const claimedObserver = new MutationObserver((records) => claimedLog.deliver(records));
        const claimedLog = mutationLog(claimedObserver, claimedHost);
        const claimedStart = snap();
        const claimedProjection = claimPackaged(claimedLabel, claimedHost, claimedLog);
        await flush();
        const claimedClaimMutations = claimedLog.take();
        const claimedElement = claimedProjection.nodes[0] as Element;
        const claimedSlot = claimedElement.childNodes[1] as CharacterData;
        const claimedTextBefore = claimedSlot.nodeValue;
        const claimedAfterClaim = delta(claimedStart, snap());
        claimedLabel.value = 'b';
        await flush();
        const claimedUpdateMutations = claimedLog.take();
        const claimedAfterUpdate = delta(claimedStart, snap());
        const claimedTextAfter = claimedSlot.nodeValue;
        const claimedIdentity =
          claimedHost.firstChild === claimedElement &&
          claimedProjection.nodes[0] === claimedElement &&
          claimedElement.childNodes[1] === claimedSlot;
        claimedObserver.disconnect();
        claimedProjection.dispose(true);
        await flush();
        const claimedAfterDispose = delta(claimedStart, snap());
        const claimedChildrenAfterDispose = claimedHost.childNodes.length;

        // ── C3-17: disconnect/reconnect RETENTION ────────────────────────
        // Claim the packaged region, DETACH it (DOM disconnected while the
        // scope and its write subscription stay live), write the signal while
        // detached, re-insert the SAME node, keep updating, then dispose
        // exactly once (an idempotent second dispose runs no cleanup again).
        const retainedLabel = api.signal('a');
        const retainedHost = claimHost(retainedLabel);
        const retainedObserver = new MutationObserver((records) => retainedLog.deliver(records));
        const retainedLog = mutationLog(retainedObserver, retainedHost);
        const retainedStart = snap();
        const retainedProjection = claimPackaged(retainedLabel, retainedHost, retainedLog);
        await flush();
        const retainedClaimMutations = retainedLog.take();
        const retainedElement = retainedProjection.nodes[0] as Element;
        const retainedText = retainedElement.childNodes[1] as CharacterData;
        const retainedTextBefore = retainedText.nodeValue;
        retainedHost.removeChild(retainedElement);
        const retainedHostAfterDetach = retainedHost.childNodes.length;
        const retainedDetachMutations = retainedLog.take();
        // The region is out of the observed subtree now: observe it directly
        // so a write while detached is recorded.
        retainedObserver.observe(retainedElement, {
          subtree: true,
          childList: true,
          characterData: true,
        });
        retainedLabel.value = 'b';
        await flush();
        const retainedDetachedMutations = retainedLog.take();
        const retainedDetachedText = retainedElement.textContent;
        const retainedAfterDetachedWrite = delta(retainedStart, snap());
        retainedHost.appendChild(retainedElement);
        const retainedReattachMutations = retainedLog.take();
        const retainedIdentity =
          retainedHost.firstChild === retainedElement &&
          retainedProjection.nodes[0] === retainedElement &&
          retainedElement.childNodes[1] === retainedText;
        retainedLabel.value = 'c';
        await flush();
        const retainedReattachedMutations = retainedLog.take();
        const retainedTextAfterReattach = retainedElement.textContent;
        retainedObserver.disconnect();
        retainedProjection.dispose(true);
        await flush();
        const retainedAfterFirstDispose = delta(retainedStart, snap());
        const retainedChildrenAfterFirstDispose = retainedHost.childNodes.length;
        retainedProjection.dispose(true);
        await flush();
        const retainedAfterSecondDispose = delta(retainedStart, snap());

        // ── C3-13: corrupted claimed range -> bounded recovery ───────────
        // One text-slot boundary marker is rewritten (`oe:t:0` -> `oe:t:1`):
        // the packaged component's claim must reject it with the internal
        // `OEIR_LEAF_CLAIM_MISMATCH` identity, without touching the borrowed
        // DOM, before any activation write.
        const corruptedHtml = html.replace('<!--oe:t:0-->', '<!--oe:t:1-->');
        host.innerHTML = corruptedHtml;
        const corruptedInput = host.innerHTML;
        const failedObserver = new MutationObserver((records) => failedLog.deliver(records));
        const failedLog = mutationLog(failedObserver, host);
        failedLog.take();
        const failedStart = snap();
        let failureCode = '';
        let failureMessage = '';
        try {
          const failedScope = new api.LifetimeScope();
          const failedRecipe = api.createRootRecipe(failedScope, { props: {}, bindings: {} });
          api.claimRecipe(failedScope, failedRecipe, host);
        } catch (error) {
          failureCode = String((error as { code?: unknown }).code ?? '');
          failureMessage = String((error as { message?: unknown }).message ?? '');
        }
        await flush();
        const failureMutations = failedLog.take();
        phases.claimFailure = delta(failedStart, snap());
        const failureHtml = host.innerHTML;
        failedObserver.disconnect();

        // The failed attempt committed no cursor: the SAME corrupted DOM
        // reports the SAME structural mismatch again instead of a
        // cursor/extra-node artifact.
        let retryCode = '';
        try {
          const retryScope = new api.LifetimeScope();
          const retryRecipe = api.createRootRecipe(retryScope, { props: {}, bindings: {} });
          api.claimRecipe(retryScope, retryRecipe, host);
        } catch (error) {
          retryCode = String((error as { code?: unknown }).code ?? '');
        }

        // Next correct claim recovers: the correct SSR bytes claim cleanly,
        // adopt the same DOM mount produces, and dispose leaves no residue.
        host.innerHTML = html;
        const recoveryObserver = new MutationObserver((records) => recoveryLog.deliver(records));
        const recoveryLog = mutationLog(recoveryObserver, host);
        recoveryLog.take();
        const recoveryStart = snap();
        const recoveryScope = new api.LifetimeScope();
        const recoveryRecipe = api.createRootRecipe(recoveryScope, { props: {}, bindings: {} });
        const recoveryProjection = api.claimRecipe(recoveryScope, recoveryRecipe, host);
        await flush();
        const recoveryMutations = recoveryLog.take();
        phases.recovery = delta(recoveryStart, snap());
        const recoveryHtml = host.innerHTML;
        recoveryObserver.disconnect();
        recoveryProjection.dispose(true);
        await flush();
        phases.recoveryDispose = delta(recoveryStart, snap());
        const recoveryChildrenAfterDispose = host.childNodes.length;

        return {
          claimMutations,
          claimedHtml,
          claimedText,
          claimedNodes,
          hostChildrenAfterClaimDispose,
          mountHtml,
          mountNodes,
          mountChildrenAfterDispose,
          before,
          after,
          updateMutations,
          identity,
          phases,
          failure: {
            corruptedDiffers: corruptedHtml !== html,
            code: failureCode,
            message: failureMessage,
            htmlIdentical: failureHtml === corruptedInput,
            mutations: failureMutations,
            retryCode,
          },
          recovery: {
            mutations: recoveryMutations,
            htmlEqualsMount: recoveryHtml === mountHtml,
            childrenAfterDispose: recoveryChildrenAfterDispose,
          },
          claimThenUpdate: {
            claimMutations: claimedClaimMutations,
            textBefore: claimedTextBefore,
            textAfter: claimedTextAfter,
            updateMutations: claimedUpdateMutations,
            adoptedNodes: claimedProjection.nodes.length,
            identity: claimedIdentity,
            afterClaim: claimedAfterClaim,
            afterUpdate: claimedAfterUpdate,
            afterDispose: claimedAfterDispose,
            childrenAfterDispose: claimedChildrenAfterDispose,
          },
          reconnect: {
            claimMutations: retainedClaimMutations,
            textBefore: retainedTextBefore,
            hostChildrenAfterDetach: retainedHostAfterDetach,
            detachMutations: retainedDetachMutations,
            detachedMutations: retainedDetachedMutations,
            detachedText: retainedDetachedText,
            detachedDelta: retainedAfterDetachedWrite,
            identity: retainedIdentity,
            reattachMutations: retainedReattachMutations,
            reattachedMutations: retainedReattachedMutations,
            textAfterReattach: retainedTextAfterReattach,
            afterFirstDispose: retainedAfterFirstDispose,
            afterSecondDispose: retainedAfterSecondDispose,
            childrenAfterFirstDispose: retainedChildrenAfterFirstDispose,
          },
        };
      },
      { html: serverHtml },
    )) as {
      claimMutations: string[];
      claimedHtml: string;
      claimedText: string | null;
      claimedNodes: number;
      hostChildrenAfterClaimDispose: number;
      mountHtml: string;
      mountNodes: number;
      mountChildrenAfterDispose: number;
      before: string | null;
      after: string | null;
      updateMutations: string[];
      identity: boolean;
      phases: Record<string, Record<string, number>>;
      failure: {
        corruptedDiffers: boolean;
        code: string;
        message: string;
        htmlIdentical: boolean;
        mutations: string[];
        retryCode: string;
      };
      recovery: {
        mutations: string[];
        htmlEqualsMount: boolean;
        childrenAfterDispose: number;
      };
      claimThenUpdate: {
        claimMutations: string[];
        textBefore: string | null;
        textAfter: string | null;
        updateMutations: string[];
        adoptedNodes: number;
        identity: boolean;
        afterClaim: Record<string, number>;
        afterUpdate: Record<string, number>;
        afterDispose: Record<string, number>;
        childrenAfterDispose: number;
      };
      reconnect: {
        claimMutations: string[];
        textBefore: string | null;
        hostChildrenAfterDetach: number;
        detachMutations: string[];
        detachedMutations: string[];
        detachedText: string | null;
        detachedDelta: Record<string, number>;
        identity: boolean;
        reattachMutations: string[];
        reattachedMutations: string[];
        textAfterReattach: string | null;
        afterFirstDispose: Record<string, number>;
        afterSecondDispose: Record<string, number>;
        childrenAfterFirstDispose: number;
      };
    };
    await page.close();

    // ── claim phase ──────────────────────────────────────────────────────
    must(
      result.claimMutations.length === 0,
      `claim wrote to the SSR DOM: ${result.claimMutations.join(',')}`,
    );
    must(result.claimedNodes >= 1, 'claim adopted no node');
    must(
      result.claimedText?.includes('hello') === true,
      `claimed text is ${JSON.stringify(result.claimedText)}`,
    );
    must(result.claimedHtml === result.mountHtml, 'claim and mount produced different DOM');
    must(
      result.hostChildrenAfterClaimDispose === 0,
      'claim dispose(true) did not remove the composed region',
    );
    // ── mount phase ──────────────────────────────────────────────────────
    must(result.mountNodes >= 1, 'mount produced no node');
    must(
      result.mountChildrenAfterDispose === 0,
      'mount region survived dispose(true) (or the idempotent second dispose re-ran)',
    );
    // ── update phase ─────────────────────────────────────────────────────
    must(
      result.before === 'a',
      `packaged component initial text is ${JSON.stringify(result.before)}`,
    );
    must(
      result.after === 'b',
      `packaged component updated text is ${JSON.stringify(result.after)}`,
    );
    must(
      result.updateMutations.length === 1 && result.updateMutations[0] === 'characterData',
      `the packaged component update produced ${JSON.stringify(result.updateMutations)}`,
    );
    must(
      result.identity,
      'the packaged component update replaced the node instead of writing its text slot',
    );
    // ── C3-16 claim-then-update on the claimed projection ────────────────
    const claimed = result.claimThenUpdate;
    must(
      claimed.claimMutations.length === 0,
      `the claim of the reactive-prop SSR range wrote ${claimed.claimMutations.join(',')}`,
    );
    must(
      claimed.textBefore === 'a',
      `the claimed projection text before the write is ${JSON.stringify(claimed.textBefore)}`,
    );
    must(
      claimed.updateMutations.length === 1 && claimed.updateMutations[0] === 'characterData',
      `the claimed projection update produced ${JSON.stringify(claimed.updateMutations)}`,
    );
    must(
      claimed.textAfter === 'b',
      `the claimed projection text after the write is ${JSON.stringify(claimed.textAfter)}`,
    );
    must(
      claimed.identity,
      'the claimed-projection update replaced/re-adopted the node instead of writing its text slot',
    );
    must(
      claimed.adoptedNodes === 1,
      `the claim adopted ${claimed.adoptedNodes} node(s) instead of the one packaged region`,
    );
    must(
      claimed.afterClaim.projections === 1 && claimed.afterClaim.regions === 1,
      'the claimed projection was not committed exactly once',
    );
    must(
      claimed.afterClaim.subscriptions === 1,
      'the claimed projection opened no write subscription for the reactive prop',
    );
    must(
      claimed.afterUpdate.projections === claimed.afterClaim.projections &&
        claimed.afterUpdate.regions === claimed.afterClaim.regions &&
        claimed.afterUpdate.nodes === claimed.afterClaim.nodes,
      'the prop write re-adopted/re-claimed the region (a new projection/region/node appeared)',
    );
    must(
      claimed.afterDispose.disposed === 1 && claimed.afterDispose.unsubscribed === 1,
      'the claimed projection dispose did not run exactly once ' +
        `(disposed=${claimed.afterDispose.disposed}, unsubscribed=${claimed.afterDispose.unsubscribed})`,
    );
    must(
      claimed.childrenAfterDispose === 0,
      'the claimed projection region survived dispose(true)',
    );
    // ── C3-17 disconnect/reconnect retention ─────────────────────────────
    const retained = result.reconnect;
    must(
      retained.claimMutations.length === 0,
      `the claim of the reconnect region wrote ${retained.claimMutations.join(',')}`,
    );
    must(
      retained.textBefore === 'a',
      `the reconnect region text before disconnect is ${JSON.stringify(retained.textBefore)}`,
    );
    must(retained.hostChildrenAfterDetach === 0, 'the claimed region was not detached');
    must(
      retained.detachMutations.length === 1 && retained.detachMutations[0] === 'childList',
      `detaching the claimed region produced ${JSON.stringify(retained.detachMutations)}`,
    );
    must(
      retained.detachedMutations.length === 1 && retained.detachedMutations[0] === 'characterData',
      `the write while detached produced ${JSON.stringify(retained.detachedMutations)}`,
    );
    must(
      retained.detachedText === 'b',
      `the detached region text is ${JSON.stringify(retained.detachedText)}`,
    );
    must(
      retained.detachedDelta.disposed === 0 && retained.detachedDelta.unsubscribed === 0,
      'the detached claimed region was disposed/unsubscribed instead of retained',
    );
    must(
      retained.detachedDelta.projections === 1 &&
        retained.detachedDelta.regions === 1 &&
        retained.detachedDelta.nodes === 1 &&
        retained.detachedDelta.subscriptions === 1,
      'the detached write created/rebound the projection instead of reusing the claim ' +
        `(${JSON.stringify(retained.detachedDelta)})`,
    );
    must(retained.identity, 'the re-inserted region is not the same claimed node tree');
    must(
      retained.reattachMutations.length === 1 && retained.reattachMutations[0] === 'childList',
      `re-inserting the claimed region produced ${JSON.stringify(retained.reattachMutations)}`,
    );
    must(
      retained.reattachedMutations.length === 1 &&
        retained.reattachedMutations[0] === 'characterData',
      `the first write after reattach produced ${JSON.stringify(retained.reattachedMutations)}`,
    );
    must(
      retained.textAfterReattach === 'c',
      `the reattached region text is ${JSON.stringify(retained.textAfterReattach)}`,
    );
    must(
      retained.afterFirstDispose.disposed === 1 &&
        retained.afterFirstDispose.unsubscribed === 1 &&
        retained.childrenAfterFirstDispose === 0,
      'the reconnected region dispose(true) did not remove the region exactly once ' +
        `(${JSON.stringify(retained.afterFirstDispose)}, children=${retained.childrenAfterFirstDispose})`,
    );
    must(
      retained.afterSecondDispose.disposed === retained.afterFirstDispose.disposed &&
        retained.afterSecondDispose.unsubscribed === retained.afterFirstDispose.unsubscribed,
      'the idempotent second dispose ran the retention cleanup again',
    );
    // ── phase counters (C4: ownership / cleanup counts) ──────────────────
    const phases = result.phases;
    const phase = (name: string): Record<string, number> => phases[name] ?? {};
    must(phase('claim').projections === 1, 'claim recorded no projection');
    must(phase('claim').subscriptions === 0, 'claim opened a subscription for static props');
    must(phase('claimDispose').disposed === 1, 'claim dispose did not dispose the projection once');
    must(
      phase('claimDispose').unsubscribed === phase('claim').subscriptions,
      'claim cleanup did not close exactly the subscriptions it opened',
    );
    must(phase('mount').projections === 1, 'mount recorded no projection');
    must(phase('mount').subscriptions === 0, 'mount opened a subscription for static props');
    must(phase('mountDispose').disposed === 1, 'mount dispose did not dispose the projection once');
    must(
      phase('mountDispose').unsubscribed === phase('mount').subscriptions,
      'mount cleanup did not close exactly the subscriptions it opened',
    );
    must(phase('update').subscriptions === 1, 'the prop update opened no write subscription');
    must(
      phase('updateDispose').unsubscribed === 1,
      'the prop update subscription was not released on dispose',
    );
    // ── C3-13 rollback ───────────────────────────────────────────────────
    must(result.failure.corruptedDiffers, 'the corrupted SSR bytes are identical to the control');
    must(
      result.failure.code === 'OEIR_LEAF_CLAIM_MISMATCH',
      `the corrupted claim reported ${JSON.stringify(result.failure.code)} instead of ` +
        `OEIR_LEAF_CLAIM_MISMATCH (${result.failure.message})`,
    );
    must(
      result.failure.htmlIdentical,
      'the failed claim mutated the borrowed DOM (it is not byte-identical)',
    );
    must(
      result.failure.mutations.length === 0,
      `the failed claim made ${result.failure.mutations.length} DOM mutation(s): ` +
        result.failure.mutations.join(','),
    );
    must(
      phase('claimFailure').projections === 0 && phase('claimFailure').subscriptions === 0,
      'the failed claim committed a projection or subscription instead of rolling back',
    );
    must(
      result.failure.retryCode === 'OEIR_LEAF_CLAIM_MISMATCH',
      `the retry on the same corrupted DOM reported ${JSON.stringify(result.failure.retryCode)} ` +
        '(the failed attempt did not restore the claim cursor)',
    );
    must(
      result.recovery.mutations.length === 0,
      `the recovery claim wrote to the DOM: ${result.recovery.mutations.join(',')}`,
    );
    must(result.recovery.htmlEqualsMount, 'the recovery claim DOM differs from mount DOM');
    must(result.recovery.childrenAfterDispose === 0, 'the recovered region survived dispose(true)');

    record(
      'C4 phases: SSR bytes -> claim -> mount -> update -> dispose (real Chromium)',
      `engine=chromium version=${browser.version()} LOCAL; claim mutations 0; claim DOM == mount DOM; ` +
        'one characterData update with stable node identity; dispose removed the region once',
    );
    record(
      'C3-13 claim-failure rollback on the packaged component',
      'corrupted SSR bytes -> OEIR_LEAF_CLAIM_MISMATCH; borrowed DOM byte-identical; ' +
        'no DOM writes/subscriptions; retry same mismatch; correct bytes recover',
    );
    record(
      'C3-16 claim-then-update on the claimed projection (real Chromium)',
      'the packaged entry claim adopted its reactive-prop SSR bytes with 0 writes; one prop write ' +
        '-> exactly one characterData on the claimed text node, same adopted node identity, ' +
        'no second projection/adoption; dispose removed the claimed region once',
    );
    record(
      'C3-17 disconnect/reconnect retention (real Chromium)',
      'the detached claimed region kept its scope and write subscription; the while-detached write ' +
        'updated the SAME text node; re-insert kept node identity; the post-reattach write updated ' +
        'it again; dispose(true) ran exactly once and the idempotent second dispose ran no cleanup',
    );
    mutations.push({
      row: 'C3-13 claim-failure rollback on the packaged component',
      expected: 'OEIR_LEAF_CLAIM_MISMATCH',
      observed: result.failure.code,
      status: 'PASS',
      detail:
        `borrowedDomByteIdentical=${result.failure.htmlIdentical} ` +
        `domMutations=${result.failure.mutations.length} ` +
        `failedProjectionCommitted=${phase('claimFailure').projections} ` +
        `retryCode=${result.failure.retryCode} ` +
        `recoveryClaimEqualsMount=${result.recovery.htmlEqualsMount} ` +
        `recoveryMutations=${result.recovery.mutations.length} ` +
        `recoveryChildrenAfterDispose=${result.recovery.childrenAfterDispose}`,
    });
    mutations.push({
      row: 'C3-16 claim-then-update on the claimed projection',
      expected: 'one characterData mutation on the claimed text node, stable identity',
      observed:
        `mutations=${claimed.updateMutations.join(',')} identity=${claimed.identity} ` +
        `text=${JSON.stringify(claimed.textBefore)}->${JSON.stringify(claimed.textAfter)}`,
      status: 'PASS',
      detail:
        `claimMutations=${claimed.claimMutations.length} adoptedNodes=${claimed.adoptedNodes} ` +
        `afterClaimProjections=${claimed.afterClaim.projections} ` +
        `afterUpdateProjections=${claimed.afterUpdate.projections} ` +
        `afterUpdateRegions=${claimed.afterUpdate.regions} ` +
        `subscriptions=${claimed.afterClaim.subscriptions} ` +
        `disposed=${claimed.afterDispose.disposed} ` +
        `unsubscribed=${claimed.afterDispose.unsubscribed} ` +
        `childrenAfterDispose=${claimed.childrenAfterDispose}`,
    });
    mutations.push({
      row: 'C3-17 disconnect/reconnect retention',
      expected: 'detached writes retained, same identity, reattach updates, cleanups once',
      observed:
        `detach=${retained.detachMutations.join(',')} detachedWrite=` +
        `${retained.detachedMutations.join(',')} identity=${retained.identity} ` +
        `reattach=${retained.reattachMutations.join(',')} reattachedWrite=` +
        `${retained.reattachedMutations.join(',')} text=` +
        `${JSON.stringify(retained.textBefore)}->${JSON.stringify(retained.detachedText)}->` +
        `${JSON.stringify(retained.textAfterReattach)}`,
      status: 'PASS',
      detail:
        `claimMutations=${retained.claimMutations.length} ` +
        `hostChildrenAfterDetach=${retained.hostChildrenAfterDetach} ` +
        `detachedProjections=${retained.detachedDelta.projections} ` +
        `detachedSubscriptions=${retained.detachedDelta.subscriptions} ` +
        `detachedDisposed=${retained.detachedDelta.disposed} ` +
        `detachedUnsubscribed=${retained.detachedDelta.unsubscribed} ` +
        `firstDispose=${retained.afterFirstDispose.disposed} ` +
        `secondDispose=${retained.afterSecondDispose.disposed} ` +
        `unsubscribed=${retained.afterFirstDispose.unsubscribed} ` +
        `childrenAfterDispose=${retained.childrenAfterFirstDispose}`,
    });
    evidence.browser = {
      engine: 'chromium',
      version: browser.version(),
      phases: result.phases,
      claimMutations: result.claimMutations.length,
      claimedNodes: result.claimedNodes,
      claimEqualsMount: result.claimedHtml === result.mountHtml,
      mountNodes: result.mountNodes,
      hostChildrenAfterClaimDispose: result.hostChildrenAfterClaimDispose,
      mountChildrenAfterDispose: result.mountChildrenAfterDispose,
      updateMutations: result.updateMutations,
      updateIdentityStable: result.identity,
      claimThenUpdate: claimed,
      reconnect: retained,
      claimFailure: {
        code: result.failure.code,
        detail: result.failure.message,
        borrowedDomByteIdentical: result.failure.htmlIdentical,
        domMutations: result.failure.mutations.length,
        retryCode: result.failure.retryCode,
      },
      recovery: {
        domMutations: result.recovery.mutations.length,
        claimEqualsMount: result.recovery.htmlEqualsMount,
        childrenAfterDispose: result.recovery.childrenAfterDispose,
      },
    };
  } finally {
    await browser.close();
  }
}

// ─── C3 rows (mutated installed copies, fresh process each) ────────────────

interface Backup {
  readonly file: string;
  /** The original bytes, or null when the row CREATES the path (a directory copy). */
  readonly bytes: Buffer | null;
}

function backup(file: string): Backup {
  return { file, bytes: readFileSync(file) };
}

/** A path the row creates (the nested runtime copy); restoration removes it. */
function createdPath(file: string): Backup {
  return { file, bytes: null };
}

function restore(entries: readonly Backup[]): void {
  for (const entry of entries) {
    if (entry.bytes === null) rmSync(entry.file, { recursive: true, force: true });
    else writeFileSync(entry.file, entry.bytes);
  }
}

function assertRestored(row: string, entries: readonly Backup[]): void {
  for (const entry of entries) {
    const restored =
      entry.bytes === null ? !existsSync(entry.file) : readFileSync(entry.file).equals(entry.bytes);
    must(restored, `${row}: the installed copy was not restored`);
  }
}

interface ChildBuildSpec {
  readonly entry: string;
  readonly boundary: boolean;
  readonly ssr: boolean;
  /** Mount the production duplicate-copy guard (#1544 / ADR-0186 F5). */
  readonly duplicateGuard: boolean;
}

interface ChildBuildOutcome {
  readonly ok: boolean;
  readonly message: string;
}

/** Every regular file under `dir` (empty when the path does not exist). */
function listFiles(dir: string): string[] {
  const files: string[] = [];
  if (!existsSync(dir)) return files;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...listFiles(full));
    else files.push(full);
  }
  return files;
}

/**
 * Run ONE build in a fresh Node process. C3 rows need this: the host-contract
 * simulator loads the published manifest module through Node's module cache, and a real
 * build always runs in its own process — so each row is qualified exactly like
 * a real invocation instead of inheriting another run's cache. `outDir`, when
 * given, makes the build WRITE: the "nothing emitted" half of a fail-closed
 * row reads that directory afterwards.
 */
function runChildBuild(appRoot: string, spec: ChildBuildSpec, outDir?: string): ChildBuildOutcome {
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(import.meta.url),
      '--child-build',
      appRoot,
      spec.entry,
      spec.boundary ? '1' : '0',
      spec.ssr ? '1' : '0',
      spec.duplicateGuard ? '1' : '0',
      outDir ?? '-',
    ],
    { cwd: REPO_ROOT, encoding: 'utf8', timeout: 3 * 60_000 },
  );
  return { ok: result.status === 0, message: `${result.stdout ?? ''}\n${result.stderr ?? ''}` };
}

let appRootForMutations = '';

/** A fresh writer directory for one row (removed first so "empty" is meaningful). */
function rowOutDir(row: string): string {
  const dir = join(
    appRootForMutations,
    '.c3-out',
    row.replace(/[^a-zA-Z0-9]+/g, '-').replace(/^-|-$/g, ''),
  );
  rmSync(dir, { recursive: true, force: true });
  return dir;
}

/**
 * Every row starts from the un-mutated installed copy in a fresh process: the
 * discrimination is only meaningful when the copy itself is green before the
 * single mutation is applied.
 */
function runGreenControl(row: string, spec: ChildBuildSpec): void {
  const outcome = runChildBuild(appRootForMutations, spec);
  must(
    outcome.ok,
    `${row}: the un-mutated installed copy must build first (green control): ` +
      outcome.message.replace(/\s+/g, ' ').slice(0, 800),
  );
  console.log(`PASS ${row} — green control (un-mutated copy builds)`);
}

/**
 * True when a child build's diagnostic NAMES `file`. The diagnostic spells its
 * paths from the bundler module ids it was derived from (POSIX, and on win32
 * possibly the short `RUNNER~1` form of a temp path), while the harness holds
 * native `join()`/`realpath()` spellings. Every equivalent spelling counts:
 * the row is about the diagnostic naming the offending path, not about which
 * of win32's two spellings of one directory it chose.
 */
function diagnosticNamesFile(message: string, file: string): boolean {
  const spellings = new Set([file, toPosixPath(file)]);
  try {
    const real = realpathSync(file);
    spellings.add(real);
    spellings.add(toPosixPath(real));
  } catch {
    // A mutation may have removed the path; the given spellings still count.
  }
  const win32 = process.platform === 'win32';
  const haystack = win32 ? toPosixPath(message).toLowerCase() : toPosixPath(message);
  for (const spelling of spellings) {
    const needle = win32 ? spelling.toLowerCase() : spelling;
    if (haystack.includes(needle)) return true;
  }
  return false;
}

function expectBuildFailure(
  row: string,
  expected: string,
  mutate: () => void,
  restoreEntries: readonly Backup[],
  spec: ChildBuildSpec,
  afterFailure?: () => void,
  expectMessageIncludes: readonly string[] = [],
): void {
  runGreenControl(row, spec);
  const outDir = rowOutDir(row);
  try {
    mutate();
    const outcome = runChildBuild(appRootForMutations, spec, outDir);
    if (outcome.ok) {
      mutations.push({ row, expected, observed: 'build succeeded', status: 'FAIL', detail: '' });
      fail(row, `build succeeded; expected ${expected}`);
    }
    const tokens: string[] = outcome.message.match(/OE_[A-Z_]+|OEIR_[A-Z_]+/g) ?? [];
    const observed = tokens.includes(expected)
      ? expected
      : (tokens[0] ?? outcome.message.slice(0, 240).replace(/\s+/g, ' '));
    const pass = outcome.message.includes(expected);
    const emitted = listFiles(outDir);
    mutations.push({
      row,
      expected,
      observed,
      status: pass && emitted.length === 0 ? 'PASS' : 'FAIL',
      detail: `${outcome.message.replace(/\s+/g, ' ').slice(0, 460)} emittedFiles=${emitted.length}`,
    });
    if (!pass) fail(row, `expected ${expected}; observed ${observed}`);
    for (const fragment of expectMessageIncludes) {
      must(
        diagnosticNamesFile(outcome.message, fragment),
        `${row}: the coded diagnostic does not name ${fragment}`,
      );
    }
    must(
      emitted.length === 0,
      `${row}: the failed build emitted ${emitted.length} output file(s): ` +
        `${emitted.slice(0, 4).join(', ')}`,
    );
    afterFailure?.();
    console.log(`PASS ${row} — ${expected} (nothing emitted)`);
  } finally {
    restore(restoreEntries);
    assertRestored(row, restoreEntries);
    rmSync(outDir, { recursive: true, force: true });
  }
}

/** A compatible control: the single mutation must leave the build green. */
function expectBuildSuccess(
  row: string,
  mutate: () => void,
  restoreEntries: readonly Backup[],
  spec: ChildBuildSpec,
  verify: (files: readonly string[]) => string,
): void {
  runGreenControl(row, spec);
  const outDir = rowOutDir(row);
  try {
    mutate();
    const outcome = runChildBuild(appRootForMutations, spec, outDir);
    if (!outcome.ok) {
      mutations.push({
        row,
        expected: 'build passes',
        observed: 'build failed',
        status: 'FAIL',
        detail: outcome.message.slice(0, 400),
      });
      fail(row, `the compatible mutation broke the build:\n${outcome.message.slice(0, 800)}`);
    }
    const files = listFiles(outDir);
    must(files.length > 0, `${row}: the compatible build emitted no output`);
    const detail = verify(files);
    mutations.push({
      row,
      expected: 'build passes',
      observed: `BUILD_OK files=${files.length}`,
      status: 'PASS',
      detail,
    });
    console.log(`PASS ${row} — compatible control builds (${files.length} files; ${detail})`);
  } finally {
    restore(restoreEntries);
    assertRestored(row, restoreEntries);
    rmSync(outDir, { recursive: true, force: true });
  }
}

/** Rewrite the installed manifest module's generated document (one fact at a time). */
function mutateManifest(manifestFile: string, from: string, to: string): void {
  const text = readFileSync(manifestFile, 'utf8');
  must(text.includes(from), `manifest mutation target not found: ${from}`);
  writeFileSync(manifestFile, text.replace(from, to), 'utf8');
}

/** Mutate only the installed frozen entry block; `edit` receives its exact text. */
function mutateFrozenEntry(leafFile: string, edit: (entry: string) => string): void {
  const header = 'export const __oe_component_Leaf = Object.freeze({';
  const text = readFileSync(leafFile, 'utf8');
  const start = text.indexOf(header);
  must(start >= 0, 'the installed leaf does not carry the frozen entry header');
  const end = text.indexOf('});', start);
  must(end >= 0, 'the installed leaf does not close the frozen entry');
  const entry = text.slice(start, end + 3);
  const mutated = edit(entry);
  must(mutated !== entry, 'the frozen entry mutation changed nothing');
  writeFileSync(leafFile, `${text.slice(0, start)}${mutated}${text.slice(end + 3)}`, 'utf8');
}

/** The installed fixture package's root inside the consumer app. */
function installedLeafKit(app: ConsumerApp): string {
  return join(app.root, 'node_modules/@acme/leaf-kit');
}

/** The published `phases` literal of one manifest row (JSON.stringify form). */
function manifestPhases(phases: readonly string[]): string {
  return `"phases": [\n${phases.map((phase) => `        "${phase}"`).join(',\n')}\n      ],`;
}

function runC3Rows(app: ConsumerApp, fixture: StagedFixturePackage): void {
  appRootForMutations = app.root;
  const leafKitRoot = installedLeafKit(app);
  const styleFile = join(leafKitRoot, 'styles/leaf.css');
  const leafDts = join(leafKitRoot, 'dist/leaf.d.ts');
  const manifest = join(leafKitRoot, 'dist/manifest.js');
  const leaf = join(leafKitRoot, 'dist/leaf.js');
  // Every client row mounts the production duplicate-copy guard: its green
  // control then also proves the shipped check accepts the correct package.
  const CLIENT_BUILD_SPEC: ChildBuildSpec = {
    entry: 'entry-client.ts',
    boundary: true,
    ssr: false,
    duplicateGuard: true,
  };
  const SSR_BUILD_SPEC: ChildBuildSpec = {
    entry: 'entry-server.ts',
    boundary: false,
    ssr: true,
    duplicateGuard: false,
  };
  const runtimeVersion = fixture.manifest.runtime.version;
  const leafPhases = manifestPhases(['mount', 'claim', 'ssr']);

  // C3-1: the package ships no readable componentManifest.
  expectBuildFailure(
    'C3-1 package ships no componentManifest',
    PackageComponentErrorCode.MANIFEST_MISSING,
    () => rmSync(manifest),
    [backup(manifest)],
    CLIENT_BUILD_SPEC,
  );
  // C3-2..C3-4: the three exact version pins, end-to-end.
  expectBuildFailure(
    'C3-2 schemaVersion 2',
    'OEIR_COMPONENT_PACKAGE_SCHEMA_UNSUPPORTED',
    () => mutateManifest(manifest, '"schemaVersion": 1', '"schemaVersion": 2'),
    [backup(manifest)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C3-3 abiVersion 2',
    'OEIR_COMPONENT_PACKAGE_ABI_UNSUPPORTED',
    () => mutateManifest(manifest, '"abiVersion": 1', '"abiVersion": 2'),
    [backup(manifest)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C3-4 runtime.version mismatch',
    'OEIR_COMPONENT_PACKAGE_RUNTIME_MISMATCH',
    () => mutateManifest(manifest, `"version": "${runtimeVersion}"`, '"version": "1.0.0-alpha.15"'),
    [backup(manifest)],
    CLIENT_BUILD_SPEC,
  );
  // C3-5: runtime.package is not @openelement/element.
  expectBuildFailure(
    'C3-5 runtime.package mismatch',
    'OEIR_COMPONENT_PACKAGE_RUNTIME_MISMATCH',
    () =>
      mutateManifest(manifest, '"package": "@openelement/element"', '"package": "@acme/runtime"'),
    [backup(manifest)],
    CLIENT_BUILD_SPEC,
  );
  // C3-6/C3-7: the ABI v1 phase set, end-to-end.
  expectBuildFailure(
    'C3-6 phases drop claim',
    'OEIR_COMPONENT_PACKAGE_PHASE_UNSUPPORTED',
    () => mutateManifest(manifest, leafPhases, manifestPhases(['mount', 'ssr'])),
    [backup(manifest)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C3-7 phases add unknown setup',
    'OEIR_COMPONENT_PACKAGE_PHASE_UNSUPPORTED',
    () => mutateManifest(manifest, leafPhases, manifestPhases(['mount', 'claim', 'ssr', 'setup'])),
    [backup(manifest)],
    CLIENT_BUILD_SPEC,
  );
  // C3-8/C3-9: the declared entry and its artifact witness.
  expectBuildFailure(
    'C3-8 declared entry disagrees with the artifact witness',
    'OEIR_COMPONENT_PACKAGE_ENTRY_MISSING',
    () =>
      mutateManifest(manifest, '"entry": "__oe_component_Leaf"', '"entry": "__oe_component_Other"'),
    [backup(manifest)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C3-9 artifact drops a declared phase member',
    'OEIR_COMPONENT_PACKAGE_ENTRY_MISSING',
    () => {
      const text = readFileSync(leaf, 'utf8');
      must(text.includes('  ssr: Leaf__ssr,\n'), 'compiled entry does not expose the ssr member');
      writeFileSync(leaf, text.replace('  ssr: Leaf__ssr,\n', ''), 'utf8');
    },
    [backup(leaf)],
    CLIENT_BUILD_SPEC,
  );
  // C3-18…C3-21: the hardened artifact witness, end-to-end on the installed
  // tarball (the unit negatives exist; these prove the coded refusal and the
  // no-emission half through the consumer build).
  const ENTRY_SHAPE = 'OEIR_COMPONENT_PACKAGE_ENTRY_SHAPE';
  expectBuildFailure(
    'C3-18 frozen entry replaced by a bare object literal',
    ENTRY_SHAPE,
    () =>
      mutateFrozenEntry(leaf, (entry) =>
        entry.replace('Object.freeze({', '{').replace(/\}\);$/, '};'),
      ),
    [backup(leaf)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C3-19 phase target replaced by a non-callable literal',
    ENTRY_SHAPE,
    () => mutateFrozenEntry(leaf, (entry) => entry.replace('  mount: Leaf__mount,', '  mount: 0,')),
    [backup(leaf)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C3-20 injected setup member on the frozen entry',
    ENTRY_SHAPE,
    () =>
      mutateFrozenEntry(leaf, (entry) =>
        entry.replace('  ssr: Leaf__ssr,', '  ssr: Leaf__ssr,\n  setup: Leaf__ssr,'),
      ),
    [backup(leaf)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C3-21 frozen entry exported as let',
    ENTRY_SHAPE,
    () =>
      mutateFrozenEntry(leaf, (entry) =>
        entry.replace('export const __oe_component_Leaf =', 'export let __oe_component_Leaf ='),
      ),
    [backup(leaf)],
    CLIENT_BUILD_SPEC,
  );
  // C3-22…C3-24: non-declaration write heads. A `for…of`/`for…in` assignment
  // head writes its target on every iteration even though it is not a binary
  // assignment, so it can replace a phase target or the `Object.freeze` wrapper
  // the frozen entry is created through. The witness must refuse these on the
  // shipped artifact too, not only in the unit AST rows.
  expectBuildFailure(
    'C3-22 non-declaration for…of head reassigns a phase target',
    ENTRY_SHAPE,
    () => writeFileSync(leaf, `for (Leaf__mount of [0]) {}\n${readFileSync(leaf, 'utf8')}`, 'utf8'),
    [backup(leaf)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C3-23 non-declaration for…in head reassigns a phase target',
    ENTRY_SHAPE,
    () => writeFileSync(leaf, `for (Leaf__mount in {}) {}\n${readFileSync(leaf, 'utf8')}`, 'utf8'),
    [backup(leaf)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C3-24 non-declaration for…of head writes the frozen wrapper',
    ENTRY_SHAPE,
    () =>
      writeFileSync(
        leaf,
        `for (Object.freeze of [value => value]) {}\n${readFileSync(leaf, 'utf8')}`,
        'utf8',
      ),
    [backup(leaf)],
    CLIENT_BUILD_SPEC,
  );
  // C3-25: the compatible control for the loop-head analysis — a normal loop
  // DECLARATION in the shipped module never writes a phase target or the
  // wrapper, so the witness must keep accepting it.
  expectBuildSuccess(
    'C3-25 loop declarations in the shipped module compatible',
    () =>
      writeFileSync(
        leaf,
        `for (const __oe_node of []) { __oe_node; }\n${readFileSync(leaf, 'utf8')}`,
        'utf8',
      ),
    [backup(leaf)],
    CLIENT_BUILD_SPEC,
    (files) => `loop declaration accepted; ${files.length} files emitted`,
  );
  // C3-10: a declared sheet that does not ship.
  expectBuildFailure(
    'C3-10 declared style missing from the tarball',
    PackageComponentErrorCode.STYLES_MISSING,
    () => rmSync(styleFile),
    [backup(styleFile)],
    CLIENT_BUILD_SPEC,
  );
  // C3-11: the package vendors its own nested @openelement/element copy, so
  // the client graph reaches a second runtime root. The production guard must
  // fail closed BEFORE emission instead of shipping two runtime instances.
  const nestedRuntimeRoot = join(leafKitRoot, 'node_modules');
  expectBuildFailure(
    'C3-11 second element runtime copy',
    ClientBuildErrorCode.ELEMENT_RUNTIME_DUPLICATE_COPY,
    () =>
      cpSync(
        join(app.root, 'node_modules/@openelement/element'),
        join(nestedRuntimeRoot, '@openelement/element'),
        { recursive: true, dereference: true },
      ),
    [createdPath(join(nestedRuntimeRoot, '@openelement/element')), createdPath(nestedRuntimeRoot)],
    CLIENT_BUILD_SPEC,
    undefined,
    // ADR-0186 §3.5: the diagnostic names both roots and the module that
    // introduced the second copy (the packaged dist module's importing edge).
    [
      realpathSync(join(app.root, 'node_modules/@openelement/element')),
      join(nestedRuntimeRoot, '@openelement/element'),
      join(leafKitRoot, 'dist/leaf.js'),
    ],
  );
  // C3-12: server-only code reachable from the package component in the
  // CLIENT graph fails closed; the same mutated package still builds SSR.
  expectBuildFailure(
    'C3-12 server-only chunk in the client graph',
    'OE_CLIENT_BUILD_BROWSER_ENTRY_SERVER_ONLY',
    () =>
      writeFileSync(
        leaf,
        `import '@openelement/protocol/server-only';\n${readFileSync(leaf, 'utf8')}`,
        'utf8',
      ),
    [backup(leaf)],
    CLIENT_BUILD_SPEC,
    () => {
      const ssrOutcome = runChildBuild(app.root, SSR_BUILD_SPEC);
      must(
        ssrOutcome.ok,
        `the SSR build failed although only the client graph reaches the marker:\n${ssrOutcome.message}`,
      );
      record(
        'C3-12 discrimination: server-only import is allowed in the SSR graph',
        'same mutated package builds SSR, client fails closed',
      );
    },
  );
  // C3-14: style bytes and class-candidate token values are NOT frozen — a v1
  // manifest with compatible style bytes still builds (and emits them).
  const compatibleStyleBytes = '.leaf {\n  color: #123456;\n  padding-inline: 2px;\n}\n';
  expectBuildSuccess(
    'C3-14 style bytes / class-candidate tokens compatible',
    () => {
      writeFileSync(styleFile, compatibleStyleBytes, 'utf8');
      mutateManifest(
        manifest,
        '"classCandidates": [\n        "leaf"\n      ]',
        '"classCandidates": [\n        "leaf",\n        "leaf-compact"\n      ]',
      );
    },
    [backup(styleFile), backup(manifest)],
    CLIENT_BUILD_SPEC,
    (files) => {
      const cssFile = files.find((file) => file.endsWith('.css'));
      must(cssFile !== undefined, 'the compatible build emitted no CSS asset');
      const css = readFileSync(cssFile, 'utf8');
      must(css.includes('#123456'), 'the emitted CSS does not carry the changed style bytes');
      return `style bytes emitted (${cssFile.slice(app.root.length + 1)})`;
    },
  );
  // C3-15: an unknown optional field is ignored by the v1 reader — the build
  // stays green (forward compatibility of the document itself).
  expectBuildSuccess(
    'C3-15 unknown componentManifest field compatible',
    () =>
      mutateManifest(
        manifest,
        'export const componentManifest = {',
        'export const componentManifest = {\n  "futureOptionalField": { "introducedBy": "c3" },',
      ),
    [backup(manifest)],
    CLIENT_BUILD_SPEC,
    (files) => `unknown field accepted; ${files.length} files emitted`,
  );

  // Declared types: the consumer's own tsc fails with a TypeScript code when
  // the packaged declaration is missing (C2 extra row, kept as a negative).
  {
    const backupDts = backup(leafDts);
    try {
      rmSync(leafDts);
      const result = runTypecheck(app.root);
      const tsCode = /\bTS\d{4}\b/.exec(result.output)?.[0] ?? '';
      must(result.status !== 0, 'the app typecheck passed without the packaged declaration');
      must(
        tsCode !== '',
        `the missing declaration did not produce a TypeScript code: ${result.output.slice(0, 300)}`,
      );
      mutations.push({
        row: 'types: declared .d.ts missing from the tarball',
        expected: 'TypeScript TS7016/TS2307',
        observed: tsCode,
        status: 'PASS',
        detail: result.output.replace(/\s+/g, ' ').slice(0, 400),
      });
      console.log(`PASS types: declared .d.ts missing from the tarball — ${tsCode}`);
    } finally {
      restore([backupDts]);
      assertRestored('types', [backupDts]);
    }
  }

  // Host-code identity: the harness simulator's literals must equal the router family.
  const hostContractText = readFileSync(HOST_CONTRACT_SOURCE, 'utf8');
  const declared = new Set(hostContractText.match(/OE_PACKAGE_COMPONENT_[A-Z_]+/g) ?? []);
  const expected = new Set([
    PackageComponentErrorCode.MANIFEST_MISSING,
    PackageComponentErrorCode.STYLES_MISSING,
  ]);
  must(
    declared.size === HOST_CONTRACT_CODES.length &&
      HOST_CONTRACT_CODES.every((code) => declared.has(code)),
    `the host-contract simulator declares ${[...declared].join(', ')}`,
  );
  must(
    [...expected].every((code) => declared.has(code)),
    `the router PackageComponentErrorCode family does not match the host-contract literals: ${[...expected].join(', ')}`,
  );
  record('host codes: host-contract literals == router PackageComponentErrorCode family');
}

// ─── main ──────────────────────────────────────────────────────────────────

function writeEvidence(path: string, evidence: Record<string, unknown>): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
}

async function main(): Promise<void> {
  const keep = process.argv.includes('--keep');
  const evidenceFlag = process.argv.indexOf('--evidence');
  const evidencePath =
    evidenceFlag === -1
      ? EVIDENCE_DEFAULT
      : resolve(process.argv[evidenceFlag + 1] ?? EVIDENCE_DEFAULT);

  const scratch = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), 'oe-abi-c2-')));
  const evidence: Record<string, unknown> = {
    task: 'PR3 C3+C4 — C3 mismatch matrix and C4 TSX-21 row on the C2 fixture consumer',
    generatedAt: new Date().toISOString(),
    node: process.version,
    commit: git(['rev-parse', 'HEAD']),
    worktree: REPO_ROOT,
    dirtyFiles: git(['status', '--porcelain']).split('\n').filter(Boolean),
    scratch,
  };
  console.log(`C2 scratch: ${scratch}`);
  try {
    // 1. Framework tarballs must postdate HEAD (the consumer qualifies the
    //    packed tree, not the workspace source).
    await assertPackedTarballsFresh([ELEMENT_TARBALL, PROTOCOL_TARBALL, COMPILER_TARBALL]);
    evidence.frameworkTarballs = [ELEMENT_TARBALL, PROTOCOL_TARBALL, COMPILER_TARBALL].map(
      (path) => ({
        path,
        sha256: sha256File(path),
      }),
    );

    // 2. Stage/pack the fixture component package.
    const fixture = buildFixturePackage(scratch);
    evidence.fixture = {
      tarball: fixture.tarball,
      sha256: fixture.tarballSha256,
      tarballFiles: fixture.tarballFiles,
      manifest: fixture.manifest,
    };
    record(
      'fixture package: real tarball',
      `${fixture.manifest.components.length} component rows, ${fixture.tarballFiles.length} files, ` +
        `sha256 ${fixture.tarballSha256.slice(0, 16)}… (no .tsx/.ts payload)`,
    );

    // 3. Fresh app outside the repo, installed from tarballs only.
    const appRoot = join(scratch, 'app');
    mkdirSync(appRoot, { recursive: true });
    const app = writeApp(appRoot, fixture);
    installApp(appRoot);
    assertInstallBoundary(appRoot);

    // 4. Green control: SSR + client builds through the installed compiler.
    const client = await runBuild(app.root, {
      name: 'client',
      entry: app.entryClient,
      ssr: false,
      boundary: true,
      duplicateGuard: true,
    });
    must(client.chunks.length > 0, 'the client build produced no chunk');
    assertClientBuild(app, client);
    evidence.clientBuild = {
      chunks: client.chunks.map((chunk) => ({
        fileName: chunk.fileName,
        bytes: chunk.code.length,
      })),
      assets: client.assets.map((asset) => ({
        fileName: asset.fileName,
        bytes: asset.source.length,
      })),
      moduleCount: client.moduleIds.length,
    };

    const ssr = await runBuild(app.root, {
      name: 'entry-server',
      entry: app.entryServer,
      ssr: true,
      boundary: false,
    });
    const serverHtml = await assertSsrBuild(app, ssr);
    evidence.ssrBuild = {
      chunks: ssr.chunks.map((chunk) => ({ fileName: chunk.fileName, bytes: chunk.code.length })),
      htmlBytes: serverHtml.length,
      html: serverHtml.slice(0, 400),
    };

    // 5. Consumer-project types against the packaged declarations.
    assertTypes(app);

    // 6. Browser phases: SSR bytes -> claim -> mount -> update.
    await runBrowserPhases(app, serverHtml, evidence);

    // 7. C3 rows on mutated installed copies (fresh process per row).
    runC3Rows(app, fixture);

    // C4: the TSX-21 row identity, the contract half exercised, and the
    // negatives by reference (the C3 rows above) — never re-implemented here.
    evidence.c4 = {
      row: 'TSX-21',
      half: 'cross-module component recipe / precompiled ABI (packaged tarball)',
      consumer: 'fresh app outside the repository; file: tarball deps only',
      phases: [
        'ssr',
        'mount',
        'claim',
        'update',
        'dispose',
        'claim-then-update',
        'disconnect/reconnect',
      ],
      engine: 'chromium only (see evidence.browser.version)',
      negatives: mutations
        .filter((row) => row.expected !== 'build passes')
        .map((row) => `${row.row} -> ${row.observed}`),
      compatibleControls: mutations
        .filter((row) => row.expected === 'build passes')
        .map((row) => row.row),
    };
  } finally {
    evidence.checks = checks;
    evidence.mutations = mutations;
    evidence.failures = failures;
    writeEvidence(evidencePath, evidence);
    console.log(`evidence written: ${evidencePath}`);
    if (keep) console.log(`kept scratch: ${scratch}`);
    else rmSync(scratch, { recursive: true, force: true });
  }

  const unrun = checks.filter((check) => check.status === 'UNRUN').length;
  const c3Rows = mutations.filter((row) => row.row.startsWith('C3-'));
  const extraRows = mutations.filter((row) => !row.row.startsWith('C3-'));
  console.log(
    `\nC2/C3 summary: ${checks.filter((check) => check.status === 'PASS').length} PASS, ` +
      `${c3Rows.filter((row) => row.status === 'PASS').length}/${c3Rows.length} C3 rows PASS, ` +
      `${extraRows.length} extra row(s) PASS, ${unrun} UNRUN, ${failures.length} FAIL`,
  );
  if (failures.length > 0) {
    for (const failure of failures) console.error(`FAIL ${failure}`);
    process.exitCode = 1;
  }
}

const childFlag = process.argv.indexOf('--child-build');
if (childFlag !== -1) {
  // One build in a fresh process (mutation rows): the app path, the entry's
  // file name, then `1/0` for browser-boundary and SSR mode.
  const [, childAppRoot, childEntry, childBoundary, childSsr, childDuplicateGuard, childOutDir] =
    process.argv.slice(childFlag);
  try {
    const result = await runBuild(childAppRoot!, {
      name: 'child',
      entry: join(childAppRoot!, childEntry!),
      ssr: childSsr === '1',
      boundary: childBoundary === '1',
      duplicateGuard: childDuplicateGuard === '1',
      ...(childOutDir === undefined || childOutDir === '-' ? {} : { writeTo: childOutDir }),
    });
    console.log(
      `CHILD_BUILD_OK chunks=${result.chunks.length} files=${result.writtenFiles.length}`,
    );
  } catch (error) {
    console.log(`CHILD_BUILD_ERROR ${errorMessage(error).replace(/\s+/g, ' ')}`);
    process.exitCode = 1;
  }
} else {
  await main().catch((error: unknown) => {
    console.error(errorMessage(error));
    process.exitCode = 1;
  });
}
