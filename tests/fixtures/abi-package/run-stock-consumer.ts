/**
 * A18-04 I2/I6 — the STOCK Router consumes a PRECOMPILED component package.
 *
 * Proves the product path, not the fixture-adapter path: a fresh app outside
 * the repository, installed from PACKED tarballs only, with
 *   - NO hand-written host adapter (no `host-adapter.js`, no
 *     `validateComponentPackage` call in app code),
 *   - NO workspace alias (all OpenElement/component deps are `file:` tarballs
 *     and must resolve inside the fresh app),
 * builds and renders a component package produced by the I1 producer entry
 * through the Router's OWN resolver-driven recipe scan.
 *
 * Rows:
 *  1. green stock build (client + SSG): exit 0, the emitted client bundle
 *     carries the packaged module, the prerendered HTML carries the packaged
 *     component's SSR content, and the instance directory contains no adapter;
 *  2. declared-entry row (ADR-0186 D-3): a package whose declared entry name is
 *     NOT the `__oe_component_<Name>` convention still builds — the consumer
 *     imports the DECLARED entry, never a re-derived name;
 *  3. fail-closed matrix through the stock build (fresh process per row,
 *     un-mutated green control first): manifest missing, schema/ABI/runtime
 *     mismatch, phase set, declared-entry witness mismatch, entry shape tamper,
 *     row/artifact disagreement, stale package identity, style missing — each
 *     with its coded diagnostic and the "nothing emitted" assertion;
 *  4. an installed-but-unused package with a broken manifest does not fail the
 *     build (reachability-bounded discovery);
 *  5. dev server (stock `oe dev`): serves the same page with the packaged
 *     component's SSR content, serves the transformed island importing the
 *     DECLARED entry, updates an island that composes the package component,
 *     picks up a changed installed manifest on the scan-refresh path, and
 *     reports the coded diagnostic on a broken one.
 *
 * Run from the repository root (packed tarballs must postdate HEAD):
 *   pnpm --dir tools/release run pack:dry-run
 *   node tests/fixtures/abi-package/run-stock-consumer.ts [--keep] [--evidence <path>]
 *
 * This harness qualifies the CONSUMER half only, through the stock app fixture
 * in `app/` (the story a real application follows). It makes no claim about
 * style DELIVERY (I3) or type delivery (I4). The independent ABI proof
 * (`run-consumer.ts`) keeps its own harness-owned host-contract simulator under
 * `harness/`; that file is not a consumer requirement and not part of `app/`.
 */

import { spawn, spawnSync } from 'node:child_process';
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
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertPackedTarballsFresh } from '../../../tools/release/consumer-packaged-shared.ts';
import { PACKAGE_VERSION } from '../../../tools/repo/project-constants.ts';
import { buildFixturePackage } from './build-fixture.ts';

const FIXTURE_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(FIXTURE_DIR, '../../..');

const TARBALLS = {
  element: join(REPO_ROOT, `packages/element/openelement-element-${PACKAGE_VERSION}.tgz`),
  protocol: join(REPO_ROOT, `packages/protocol/openelement-protocol-${PACKAGE_VERSION}.tgz`),
  compiler: join(REPO_ROOT, `packages/compiler/openelement-compiler-${PACKAGE_VERSION}.tgz`),
  router: join(REPO_ROOT, `packages/router/openelement-router-${PACKAGE_VERSION}.tgz`),
} as const;

const EVIDENCE_DEFAULT = join(REPO_ROOT, '.tmp/component-abi-stock-evidence.json');

// ─── evidence bookkeeping ──────────────────────────────────────────────────

interface CheckRecord {
  readonly name: string;
  readonly status: 'PASS' | 'FAIL';
  readonly detail: string;
}

interface RowRecord {
  readonly row: string;
  readonly expected: string;
  readonly observed: string;
  readonly status: 'PASS' | 'FAIL';
  readonly detail: string;
}

const checks: CheckRecord[] = [];
const rows: RowRecord[] = [];
const failures: string[] = [];

function record(name: string, detail = ''): void {
  checks.push({ name, status: 'PASS', detail });
  console.log(`PASS ${name}${detail === '' ? '' : ` — ${detail}`}`);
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

function recordRow(
  row: string,
  expected: string,
  observed: string,
  status: 'PASS' | 'FAIL',
  detail = '',
): void {
  rows.push({ row, expected, observed, status, detail });
  console.log(
    `${status} ${row} — expected ${expected}, observed ${observed}${detail === '' ? '' : ` (${detail})`}`,
  );
}

// ─── generic helpers ───────────────────────────────────────────────────────

function sha256File(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, 'utf8')) as T;
}

function writeFile(file: string, content: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, content, 'utf8');
}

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

function freePort(): Promise<number> {
  return new Promise((resolvePort, rejectPort) => {
    const probe = createServer();
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => {
        if (address === null || typeof address === 'string') {
          rejectPort(new Error('could not allocate a free TCP port'));
          return;
        }
        resolvePort(address.port);
      });
    });
    probe.on('error', rejectPort);
  });
}

async function httpGet(url: string): Promise<{ readonly status: number; readonly body: string }> {
  try {
    const response = await fetch(url, { redirect: 'manual' });
    return { status: response.status, body: await response.text() };
  } catch (error) {
    return { status: 0, body: `${(error as Error).message}` };
  }
}

async function waitFor<T>(
  label: string,
  probe: () => Promise<T | null> | T | null,
  timeoutMs = 60_000,
  intervalMs = 250,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let last: unknown;
  for (;;) {
    try {
      const answer = await probe();
      if (answer !== null && answer !== undefined && answer !== false) return answer;
    } catch (error) {
      last = error;
    }
    if (Date.now() > deadline) {
      throw new Error(
        `timed out waiting for ${label} after ${timeoutMs} ms` +
          (last === undefined ? '' : ` (last error: ${String(last)})`),
      );
    }
    await new Promise((resolveDelay) => setTimeout(resolveDelay, intervalMs));
  }
}

// ─── fresh app ─────────────────────────────────────────────────────────────

interface StockApp {
  readonly root: string;
  readonly routeFile: string;
  readonly islandFile: string;
  readonly leafKitRoot: string;
  readonly leafModuleFile: string;
  readonly leafManifestFile: string;
  readonly leafStyleFile: string;
}

/**
 * The stock consumer app fixture being qualified. It is a plain application
 * project (`vite.config.ts`, `routes/`, `islands/`) copied into the temp app;
 * the harness supplies the tarball dependency manifest because `file:` paths
 * are machine-relative.
 */
const APP_SOURCE_DIR = join(FIXTURE_DIR, 'app');
/** The pristine island source; the dev rows write a label-edited copy into the temp app. */
const APP_ISLAND_SOURCE = join(APP_SOURCE_DIR, 'islands/stock-card.tsx');

/** Rewrite the temp app's island prop label (dev update rows). */
function setIslandLabel(islandFile: string, label: string): void {
  writeFile(
    islandFile,
    readFileSync(APP_ISLAND_SOURCE, 'utf8').replace('label="hello"', `label="${label}"`),
  );
}

function writeStockApp(appRoot: string, fixtureTarball: string): StockApp {
  mkdirSync(appRoot, { recursive: true });
  writeFile(
    join(appRoot, 'package.json'),
    `${JSON.stringify(
      {
        name: 'stock-component-consumer',
        private: true,
        type: 'module',
        dependencies: {
          '@openelement/element': `file:${TARBALLS.element}`,
          '@openelement/protocol': `file:${TARBALLS.protocol}`,
          '@openelement/compiler': `file:${TARBALLS.compiler}`,
          '@openelement/router': `file:${TARBALLS.router}`,
          '@acme/leaf-kit': `file:${fixtureTarball}`,
          vite: '8.1.6',
        },
        devDependencies: {
          '@hono/vite-dev-server': '0.25.3',
          hono: '4.12.0',
        },
      },
      null,
      2,
    )}\n`,
  );
  cpSync(APP_SOURCE_DIR, appRoot, { recursive: true });
  const routeFile = join(appRoot, 'routes/index.tsx');
  const islandFile = join(appRoot, 'islands/stock-card.tsx');
  return {
    root: appRoot,
    routeFile,
    islandFile,
    leafKitRoot: join(appRoot, 'node_modules/@acme/leaf-kit'),
    leafModuleFile: join(appRoot, 'node_modules/@acme/leaf-kit/dist/leaf.js'),
    leafManifestFile: join(appRoot, 'node_modules/@acme/leaf-kit/dist/manifest.js'),
    leafStyleFile: join(appRoot, 'node_modules/@acme/leaf-kit/styles/leaf.css'),
  };
}

function installApp(appRoot: string): void {
  const started = Date.now();
  const install = spawnSync(
    'npm',
    ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--fetch-retries=1'],
    { cwd: appRoot, encoding: 'utf8', timeout: 5 * 60_000 },
  );
  if (install.status !== 0) {
    fail(
      'fresh app: install',
      `npm install failed (${String(install.status)})\n${install.stdout}\n${install.stderr}`,
    );
  }
  record('fresh app: tarball install', `npm install exit 0 in ${Date.now() - started} ms`);
}

/** Every framework/component dependency resolves inside the fresh app, never into the repo. */
function assertInstallBoundary(app: StockApp): void {
  const repoPrefix = `${realpathSync(REPO_ROOT)}${sep}`;
  for (const name of [
    '@openelement/element',
    '@openelement/protocol',
    '@openelement/compiler',
    '@openelement/router',
    '@acme/leaf-kit',
  ]) {
    const installed = realpathSync(join(app.root, 'node_modules', ...name.split('/')));
    must(
      !`${installed}${sep}`.startsWith(repoPrefix),
      `packed dependency ${name} resolved into the repository: ${installed}`,
    );
    must(
      `${installed}${sep}`.startsWith(`${realpathSync(app.root)}${sep}`),
      `packed dependency ${name} resolved outside the fresh app: ${installed}`,
    );
  }
  const pkg = readJson<{ dependencies: Record<string, string> }>(join(app.root, 'package.json'));
  // Every framework/component dependency is a packed tarball; vite is the
  // framework's peer TOOLCHAIN (installed from the registry like any app's dev
  // dependency), never a source of the tested product path.
  for (const name of [
    '@openelement/element',
    '@openelement/protocol',
    '@openelement/compiler',
    '@openelement/router',
    '@acme/leaf-kit',
  ]) {
    const specifier = pkg.dependencies[name];
    must(
      specifier !== undefined && specifier.startsWith('file:'),
      `app dependency ${name} is not a file: tarball: ${String(specifier)}`,
    );
  }
  record(
    'fresh app: repository boundary',
    'element/protocol/compiler/router/leaf-kit resolve inside the temp app; all runtime deps are file: tarballs',
  );
}

/**
 * The consumer supplies NO package I/O: no adapter file, no validator call and
 * no package-manifest read in app code. This is the I6 retirement assertion:
 * the same must hold for the fixture source itself (`app/`), not only for the
 * copy installed into the temp app.
 */
function assertNoHandWrittenAdapter(app: StockApp): void {
  for (const root of [APP_SOURCE_DIR, app.root]) {
    must(
      !existsSync(join(root, 'host-adapter.js')) && !existsSync(join(root, 'host-contract.js')),
      `the stock consumer must not ship a host adapter/host-contract file (${root})`,
    );
  }
  const appSources = listFiles(app.root).filter(
    (file) =>
      (file.endsWith('.ts') ||
        file.endsWith('.tsx') ||
        file.endsWith('.js') ||
        file.endsWith('.mjs')) &&
      !file.includes(`${sep}node_modules${sep}`) &&
      !file.includes(`${sep}dist${sep}`),
  );
  for (const file of appSources) {
    const source = readFileSync(file, 'utf8');
    for (const forbidden of [
      'createHostContractResolver',
      'validateComponentPackage',
      'componentManifest',
      'host-contract',
      'host-adapter',
    ]) {
      must(
        !source.includes(forbidden),
        `the consumer hand-writes the package I/O (${forbidden}) in ${file}`,
      );
    }
  }
  const viteConfig = readFileSync(join(app.root, 'vite.config.ts'), 'utf8');
  must(!viteConfig.includes('alias'), 'the consumer configures a workspace alias');
  must(
    !viteConfig.includes(REPO_ROOT),
    'the consumer config references the repository (a workspace alias by another name)',
  );
  record(
    'consumer: no hand-written adapter, no workspace alias',
    `${appSources.length} app source file(s) carry no package I/O; the fixture app/ source ` +
      'ships no adapter file; vite.config.ts declares no alias',
  );
}

// ─── stock build ───────────────────────────────────────────────────────────

interface BuildOutcome {
  readonly ok: boolean;
  readonly output: string;
}

/** Run the INSTALLED Router's own build CLI in the app (one process per run). */
function runStockBuild(appRoot: string): BuildOutcome {
  const result = spawnSync(
    process.execPath,
    [join(appRoot, 'node_modules/@openelement/router/src/cli/build.js')],
    { cwd: appRoot, encoding: 'utf8', timeout: 4 * 60_000 },
  );
  return { ok: result.status === 0, output: `${result.stdout ?? ''}\n${result.stderr ?? ''}` };
}

function clientChunkText(appRoot: string): string {
  const clientDir = join(appRoot, 'dist/client');
  return listFiles(clientDir)
    .filter((file) => file.endsWith('.js'))
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n');
}

function assertGreenBuild(app: StockApp): void {
  rmSync(join(app.root, 'dist'), { recursive: true, force: true });
  const outcome = runStockBuild(app.root);
  must(
    outcome.ok,
    `the stock build failed:\n${outcome.output.replace(/\s+/g, ' ').slice(0, 2500)}`,
  );
  const html = readFileSync(join(app.root, 'dist/index.html'), 'utf8');
  for (const expected of [
    '<p class="leaf">',
    '<!--oe:t:0-->hello<!--oe:/t:0-->',
    '<div class="card">',
  ]) {
    must(
      html.includes(expected),
      `the prerendered HTML misses the packaged component content ${JSON.stringify(expected)}`,
    );
  }
  const chunk = clientChunkText(app.root);
  must(
    chunk.includes('src/leaf.tsx#Leaf'),
    'the client bundle does not carry the installed packaged module (source label missing)',
  );
  must(
    !chunk.includes('__vite-browser-external'),
    'the client bundle contains a browser-external stub',
  );
  record(
    'stock build: packed component renders and bundles (no adapter, no alias)',
    `exit 0, ${html.length} bytes of prerendered HTML, packaged module in the client chunk`,
  );
  recordRow('I2-green', 'build passes', 'build passes', 'PASS');
}

/** ADR-0186 D-3: the consumer imports the DECLARED entry, never a re-derived name. */
function assertDeclaredEntryRow(app: StockApp, backup: string): void {
  mutateInstalledPackage(
    { manifestFile: app.leafManifestFile, moduleFile: app.leafModuleFile },
    (mutate) => {
      mutate.moduleText((text) =>
        text.replace('export const __oe_component_Leaf =', 'export const __oe_component_Leaf_v2 ='),
      );
      mutate.manifest((manifest) => {
        leafRow(manifest).entry = '__oe_component_Leaf_v2';
      });
    },
  );
  rmSync(join(app.root, 'dist'), { recursive: true, force: true });
  const outcome = runStockBuild(app.root);
  const mutatedEntryPresent = readFileSync(app.leafModuleFile, 'utf8').includes(
    '__oe_component_Leaf_v2',
  );
  const rederivedAbsent = !/(?:^|\n)export const __oe_component_Leaf\s*=/.test(
    readFileSync(app.leafModuleFile, 'utf8'),
  );
  must(
    mutatedEntryPresent && rederivedAbsent,
    'the declared-entry mutation did not install the non-convention entry',
  );
  must(
    outcome.ok,
    `a package whose DECLARED entry is not the convention failed to build through the stock ` +
      `consumer (ADR-0186 D-3: the consumer must import the declared entry):\n` +
      outcome.output.replace(/\s+/g, ' ').slice(0, 2000),
  );
  recordRow(
    'I2-declared-entry',
    'build passes (no convention re-derivation)',
    'build passes',
    'PASS',
    'the package exports only __oe_component_Leaf_v2 and the consumer imported it',
  );
  restoreInstalledPackage(app, backup);
}

// ─── installed-copy mutation plumbing ─────────────────────────────────────

function backupInstalledPackage(app: StockApp, backupDir: string): void {
  rmSync(backupDir, { recursive: true, force: true });
  cpSync(app.leafKitRoot, backupDir, { recursive: true });
}

function restoreInstalledPackage(app: StockApp, backupDir: string): void {
  rmSync(app.leafKitRoot, { recursive: true, force: true });
  cpSync(backupDir, app.leafKitRoot, { recursive: true });
}

interface PackageMutator {
  manifest(
    change: (
      manifest: { components: Array<Record<string, unknown>> } & Record<string, unknown>,
    ) => void,
  ): void;
  manifestRaw(content: string): void;
  moduleText(change: (text: string) => string): void;
}

interface MutationTarget {
  readonly manifestFile: string;
  readonly moduleFile: string;
}

/**
 * The manifest row for the composed component. The producer sorts rows by
 * export name (`Badge` before `Leaf`), so a mutation must select the row by the
 * consumer's identity, never by array index.
 */
function leafRow(manifest: {
  components: Array<Record<string, unknown>>;
}): Record<string, unknown> {
  const row = manifest.components.find((candidate) => candidate.export === 'Leaf');
  must(row !== undefined, 'the installed componentManifest declares no Leaf row');
  return row;
}

/** Apply mutations to one installed copy; the caller restores it afterwards. */
function mutateInstalledPackage(
  target: MutationTarget,
  mutate: (mutator: PackageMutator) => void,
): void {
  const mutator: PackageMutator = {
    manifest(change) {
      const text = readFileSync(target.manifestFile, 'utf8');
      const start = text.indexOf('{');
      const end = text.lastIndexOf('}');
      must(start !== -1 && end !== -1, 'the installed manifest module carries no document');
      const value = JSON.parse(text.slice(start, end + 1)) as {
        components: Array<Record<string, unknown>>;
      } & Record<string, unknown>;
      change(value);
      writeFile(
        target.manifestFile,
        `export const componentManifest = ${JSON.stringify(value)};\n`,
      );
    },
    manifestRaw(content) {
      writeFile(target.manifestFile, content);
    },
    moduleText(change) {
      writeFile(target.moduleFile, change(readFileSync(target.moduleFile, 'utf8')));
    },
  };
  mutate(mutator);
}

// ─── fail-closed matrix ────────────────────────────────────────────────────

interface NegativeRow {
  readonly id: string;
  readonly expected: string;
  readonly mutate: () => void;
}

function negativeRows(app: StockApp): NegativeRow[] {
  const target: MutationTarget = {
    manifestFile: app.leafManifestFile,
    moduleFile: app.leafModuleFile,
  };
  return [
    {
      id: 'I2-negative-manifest-missing',
      expected: 'OE_PACKAGE_COMPONENT_MANIFEST_MISSING',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifestRaw('export const unrelated = 1;\n');
        });
      },
    },
    {
      id: 'I2-negative-entry-witness',
      expected: 'OEIR_COMPONENT_PACKAGE_ENTRY_MISSING',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifest((manifest) => {
            leafRow(manifest).entry = '__oe_component_Absent';
          });
        });
      },
    },
    {
      id: 'I2-negative-entry-shape',
      expected: 'OEIR_COMPONENT_PACKAGE_ENTRY_SHAPE',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.moduleText((text) =>
            // A plain (unfrozen) object literal initializer: present but not the
            // frozen ABI v1 wrapper, which is ENTRY_SHAPE (ADR-0186 D-7
            // precedence: a non-object-literal initializer is ENTRY_MISSING).
            text.replace(
              'export const __oe_component_Leaf = Object.freeze({',
              'export const __oe_component_Leaf = {',
            ),
          );
        });
      },
    },
    {
      id: 'I2-negative-schema',
      expected: 'OEIR_COMPONENT_PACKAGE_SCHEMA_UNSUPPORTED',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifest((manifest) => {
            manifest.schemaVersion = 99;
          });
        });
      },
    },
    {
      id: 'I2-negative-abi',
      expected: 'OEIR_COMPONENT_PACKAGE_ABI_UNSUPPORTED',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifest((manifest) => {
            manifest.abiVersion = 2;
          });
        });
      },
    },
    {
      id: 'I2-negative-runtime',
      expected: 'OEIR_COMPONENT_PACKAGE_RUNTIME_MISMATCH',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifest((manifest) => {
            (manifest.runtime as Record<string, unknown>).version = '0.0.0-not-this-build';
          });
        });
      },
    },
    {
      id: 'I2-negative-phase-set',
      expected: 'OEIR_COMPONENT_PACKAGE_PHASE_UNSUPPORTED',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifest((manifest) => {
            leafRow(manifest).phases = ['mount', 'claim'];
          });
        });
      },
    },
    {
      id: 'I2-negative-stale-identity',
      expected: 'OEIR_COMPONENT_PACKAGE_MANIFEST_INVALID',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifest((manifest) => {
            manifest.packageVersion = '9.9.9';
          });
        });
      },
    },
    {
      id: 'I2-negative-row-artifact-disagreement',
      expected: 'OEIR_COMPONENT_PACKAGE_MANIFEST_INVALID',
      mutate: () => {
        mutateInstalledPackage(target, (mutate) => {
          mutate.manifest((manifest) => {
            leafRow(manifest).module = '@acme/leaf-kit/other';
          });
        });
      },
    },
    {
      id: 'I2-negative-style-missing',
      expected: 'OE_PACKAGE_COMPONENT_STYLES_MISSING',
      mutate: () => {
        rmSync(app.leafStyleFile, { force: true });
      },
    },
  ];
}

function runNegativeRows(app: StockApp, backup: string): void {
  for (const row of negativeRows(app)) {
    restoreInstalledPackage(app, backup);
    // Un-mutated green control first: the discrimination is only meaningful when
    // the copy builds before the single mutation.
    const control = runStockBuild(app.root);
    if (!control.ok) {
      recordRow(row.id, row.expected, 'green control failed', 'FAIL');
      fail(
        row.id,
        `the un-mutated installed copy did not build:\n${control.output.slice(0, 1500)}`,
      );
    }
    row.mutate();
    rmSync(join(app.root, 'dist'), { recursive: true, force: true });
    const outcome = runStockBuild(app.root);
    const codes = row.expected.length === 0 ? [] : [row.expected];
    const matched = codes.every((code) => outcome.output.includes(code));
    const emittedClient = existsSync(join(app.root, 'dist/client'));
    const htmlEmitted = existsSync(join(app.root, 'dist/index.html'));
    if (!outcome.ok && matched && !emittedClient && !htmlEmitted) {
      recordRow(row.id, row.expected, row.expected, 'PASS', 'build failed, nothing emitted');
    } else {
      recordRow(
        row.id,
        row.expected,
        outcome.ok ? 'build passed' : matched ? 'code matched but output emitted' : 'wrong/no code',
        'FAIL',
        outcome.output.replace(/\s+/g, ' ').slice(0, 600),
      );
      failures.push(
        `${row.id}: expected ${row.expected}; output: ${outcome.output.slice(0, 1200)}`,
      );
    }
  }
  restoreInstalledPackage(app, backup);
}

/** A package installed but never composed must never be read nor fail the build. */
function assertUnusedBrokenPackageRow(app: StockApp): void {
  const badRoot = join(app.root, 'node_modules/@bad/unused-kit');
  writeFile(
    join(badRoot, 'package.json'),
    JSON.stringify({
      name: '@bad/unused-kit',
      version: '1.0.0',
      type: 'module',
      exports: { './leaf': './dist/leaf.js', './manifest': './dist/manifest.js' },
    }),
  );
  writeFile(
    join(badRoot, 'dist/leaf.js'),
    'export const __oe_component_Broken = Object.freeze({});\n',
  );
  writeFile(
    join(badRoot, 'dist/manifest.js'),
    'export const componentManifest = { bogus: true };\n',
  );
  try {
    rmSync(join(app.root, 'dist'), { recursive: true, force: true });
    const outcome = runStockBuild(app.root);
    if (!outcome.ok) {
      recordRow('I2-unused-bad-package', 'build passes', 'build failed', 'FAIL');
      fail(
        'I2-unused-bad-package',
        `an installed but uncomposed package failed the build:\n${outcome.output.slice(0, 1500)}`,
      );
    }
    recordRow(
      'I2-unused-bad-package',
      'build passes',
      'build passes',
      'PASS',
      '@bad/unused-kit is installed with a broken manifest but nothing imports it',
    );
  } finally {
    rmSync(badRoot, { recursive: true, force: true });
  }
}

// ─── dev server ────────────────────────────────────────────────────────────

interface DevServer {
  readonly child: ReturnType<typeof spawn>;
  readonly output: () => string;
  readonly stop: () => Promise<void>;
}

function startDevServer(appRoot: string, port: number): DevServer {
  const child = spawn(
    process.execPath,
    [
      join(appRoot, 'node_modules/@openelement/router/src/cli/dev.js'),
      '--port',
      String(port),
      '--host',
      '127.0.0.1',
      '--strictPort',
    ],
    { cwd: appRoot, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  let output = '';
  child.stdout?.on('data', (chunk: Buffer) => {
    output += chunk.toString();
  });
  child.stderr?.on('data', (chunk: Buffer) => {
    output += chunk.toString();
  });
  return {
    child,
    output: () => output,
    async stop() {
      if (child.exitCode !== null) return;
      child.kill('SIGTERM');
      await new Promise<void>((resolveStop) => {
        const timer = setTimeout(() => {
          child.kill('SIGKILL');
          resolveStop();
        }, 5000);
        child.on('exit', () => {
          clearTimeout(timer);
          resolveStop();
        });
      });
    },
  };
}

/** The dev server's transformed island module: what the browser/SSR actually gets. */
async function devIslandModule(baseUrl: string): Promise<string> {
  const answer = await httpGet(`${baseUrl}/islands/stock-card.tsx`);
  return answer.status === 200 ? answer.body : '';
}

async function runDevRows(app: StockApp, backup: string): Promise<{ readonly port: number }> {
  const port = await freePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const server = startDevServer(app.root, port);
  try {
    await waitFor(
      'the dev server to answer /',
      async () => (await httpGet(`${baseUrl}/`)).status === 200,
      90_000,
    );
    const page = await httpGet(`${baseUrl}/`);
    must(page.status === 200, `the dev server answered / with ${page.status}`);
    for (const expected of ['<p class="leaf">', 'hello', '<div class="card">']) {
      must(
        page.body.includes(expected),
        `the dev page misses the packaged component content ${JSON.stringify(expected)}`,
      );
    }
    record(
      'dev: stock server renders the packaged component',
      `${page.body.length} bytes of SSR HTML through the stock dev pipeline`,
    );

    const islandModule = await devIslandModule(baseUrl);
    must(
      islandModule.includes('__oe_component_Leaf'),
      `the dev-transformed island does not import the declared packaged entry:\n${islandModule.slice(0, 800)}`,
    );
    record(
      'dev: transformed island imports the declared entry',
      'the served island module carries `{ __oe_component_Leaf as … }`',
    );

    // Island update: the same page re-renders the composed package component
    // with the edited props.
    setIslandLabel(app.islandFile, 'updated-dev');
    await waitFor(
      'the dev page to carry the updated island prop',
      async () => (await httpGet(`${baseUrl}/`)).body.includes('updated-dev'),
      60_000,
    );
    record(
      'dev: island update re-renders the package component',
      'the edited island prop appears in the dev page within the wait budget',
    );

    // Scan-refresh row: a CHANGED installed manifest (and its matching artifact
    // entry) is picked up by the refresh path — the served island module now
    // imports the new declared entry.
    restoreInstalledPackage(app, backup);
    mutateInstalledPackage(
      { manifestFile: app.leafManifestFile, moduleFile: app.leafModuleFile },
      (mutate) => {
        mutate.moduleText((text) =>
          text.replace(
            'export const __oe_component_Leaf =',
            'export const __oe_component_Leaf_v2 =',
          ),
        );
        mutate.manifest((manifest) => {
          leafRow(manifest).entry = '__oe_component_Leaf_v2';
        });
      },
    );
    setIslandLabel(app.islandFile, 'updated-dev-2');
    await waitFor(
      'the dev scan refresh to pick up the changed manifest',
      async () => (await devIslandModule(baseUrl)).includes('__oe_component_Leaf_v2'),
      60_000,
    );
    record(
      'dev: changed manifest is picked up on the scan-refresh path',
      'the re-served island module imports the newly declared entry',
    );

    // Broken-manifest row: the refresh reports the coded diagnostic (fail
    // closed through the dev recovery channel rather than silently accepting
    // the unvalidated package).
    restoreInstalledPackage(app, backup);
    mutateInstalledPackage(
      { manifestFile: app.leafManifestFile, moduleFile: app.leafModuleFile },
      (mutate) => {
        mutate.manifest((manifest) => {
          leafRow(manifest).entry = '__oe_component_Absent';
        });
      },
    );
    setIslandLabel(app.islandFile, 'broken-dev');
    await waitFor(
      'the dev server to report the coded broken-manifest diagnostic',
      () => (server.output().includes('OEIR_COMPONENT_PACKAGE_ENTRY_MISSING') ? true : null),
      60_000,
    );
    record(
      'dev: broken manifest fails closed with the coded diagnostic',
      'the scan-refresh path reported OEIR_COMPONENT_PACKAGE_ENTRY_MISSING',
    );
    return { port };
  } finally {
    await server.stop();
    restoreInstalledPackage(app, backup);
  }
}

/** A COLD dev start against a broken installed package must fail closed. */
function assertDevColdStartRow(app: StockApp, backup: string): void {
  restoreInstalledPackage(app, backup);
  mutateInstalledPackage(
    { manifestFile: app.leafManifestFile, moduleFile: app.leafModuleFile },
    (mutate) => {
      mutate.manifest((manifest) => {
        leafRow(manifest).entry = '__oe_component_Absent';
      });
    },
  );
  try {
    // The dev CLI refuses port 0; allocate a real free port (the broken scan
    // fails before the listener would matter).
    const port = spawnSync(
      process.execPath,
      [
        '-e',
        `const {createServer}=require('node:net');const s=createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close();});`,
      ],
      { encoding: 'utf8' },
    ).stdout.trim();
    const result = spawnSync(
      process.execPath,
      [
        join(app.root, 'node_modules/@openelement/router/src/cli/dev.js'),
        '--port',
        port,
        '--host',
        '127.0.0.1',
        '--strictPort',
      ],
      { cwd: app.root, encoding: 'utf8', timeout: 2 * 60_000 },
    );
    const output = `${result.stdout ?? ''}\n${result.stderr ?? ''}`;
    if (result.status !== 0 && output.includes('OEIR_COMPONENT_PACKAGE_ENTRY_MISSING')) {
      recordRow(
        'I2-dev-cold-start',
        'OEIR_COMPONENT_PACKAGE_ENTRY_MISSING',
        'OEIR_COMPONENT_PACKAGE_ENTRY_MISSING',
        'PASS',
        'the dev server refused to start against the broken package',
      );
    } else {
      recordRow(
        'I2-dev-cold-start',
        'OEIR_COMPONENT_PACKAGE_ENTRY_MISSING',
        result.status === 0 ? 'dev started' : 'no/other diagnostic',
        'FAIL',
        output.replace(/\s+/g, ' ').slice(0, 600),
      );
      failures.push(`I2-dev-cold-start: output: ${output.slice(0, 1200)}`);
    }
  } finally {
    restoreInstalledPackage(app, backup);
  }
}

// ─── main ──────────────────────────────────────────────────────────────────

function writeEvidence(path: string, evidence: Record<string, unknown>): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.stack ?? error.message;
  return String(error);
}

async function main(): Promise<void> {
  const keep = process.argv.includes('--keep');
  const evidenceFlag = process.argv.indexOf('--evidence');
  const evidencePath =
    evidenceFlag === -1
      ? EVIDENCE_DEFAULT
      : resolve(process.argv[evidenceFlag + 1] ?? EVIDENCE_DEFAULT);

  const scratch = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), 'oe-abi-stock-')));
  const evidence: Record<string, unknown> = {
    task: 'A18-04 I2/I6 — stock Router consumes a precompiled component package; the fixture app is the stock story (no adapter, no alias)',
    generatedAt: new Date().toISOString(),
    node: process.version,
    commit: spawnSync('git', ['-C', REPO_ROOT, 'rev-parse', 'HEAD'], {
      encoding: 'utf8',
    }).stdout?.trim(),
    worktree: REPO_ROOT,
    dirtyFiles: (
      spawnSync('git', ['-C', REPO_ROOT, 'status', '--porcelain'], { encoding: 'utf8' }).stdout ??
      ''
    )
      .split('\n')
      .filter(Boolean),
    scratch,
  };
  console.log(`A18-04 I2 stock consumer scratch: ${scratch}`);
  let app: StockApp | undefined;
  let backup = '';
  try {
    await assertPackedTarballsFresh([
      TARBALLS.element,
      TARBALLS.protocol,
      TARBALLS.compiler,
      TARBALLS.router,
    ]);
    evidence.tarballs = Object.fromEntries(
      Object.entries(TARBALLS).map(([name, path]) => [name, { path, sha256: sha256File(path) }]),
    );

    // 1. Stage/pack the fixture component package with the I1 producer entry.
    const fixture = buildFixturePackage(scratch);
    evidence.fixture = {
      tarball: fixture.tarball,
      sha256: fixture.tarballSha256,
      tarballFiles: fixture.tarballFiles,
      manifest: fixture.manifest,
    };
    record(
      'fixture package: I1 producer tarball',
      `${fixture.manifest.components.length} component rows, ${fixture.tarballFiles.length} files, ` +
        `sha256 ${fixture.tarballSha256.slice(0, 16)}…`,
    );

    // 2. Fresh app outside the repo, installed from packed tarballs only.
    const appRoot = join(scratch, 'app');
    app = writeStockApp(appRoot, fixture.tarball);
    installApp(appRoot);
    assertInstallBoundary(app);
    assertNoHandWrittenAdapter(app);
    backup = join(scratch, 'leaf-kit-installed-backup');
    backupInstalledPackage(app, backup);

    // 3. Green stock build.
    assertGreenBuild(app);

    // 4. ADR-0186 D-3: the declared entry is what the consumer imports.
    assertDeclaredEntryRow(app, backup);

    // 5. Reachability-bounded discovery: unused package never fails a build.
    assertUnusedBrokenPackageRow(app);

    // 6. Fail-closed matrix through the stock build.
    runNegativeRows(app, backup);

    // 7. Dev server rows.
    const dev = await runDevRows(app, backup);

    // 8. Cold dev start fail-closed.
    assertDevColdStartRow(app, backup);

    evidence.dev = { port: dev.port };
    evidence.installBoundary = {
      app: realpathSync(app.root),
      repo: realpathSync(REPO_ROOT),
    };
  } finally {
    evidence.checks = checks;
    evidence.rows = rows;
    evidence.failures = failures;
    writeEvidence(evidencePath, evidence);
    console.log(`evidence written: ${evidencePath}`);
    if (keep) console.log(`kept scratch: ${scratch}`);
    else rmSync(scratch, { recursive: true, force: true });
  }

  const passedRows = rows.filter((row) => row.status === 'PASS').length;
  console.log(
    `\nA18-04 I2 stock summary: ${checks.filter((check) => check.status === 'PASS').length} PASS, ` +
      `${passedRows}/${rows.length} row(s) PASS, ${failures.length} FAIL`,
  );
  if (failures.length > 0) {
    for (const failure of failures) console.error(`FAIL ${failure}`);
    process.exitCode = 1;
  }
}

await main().catch((error: unknown) => {
  console.error(errorMessage(error));
  process.exitCode = 1;
});
