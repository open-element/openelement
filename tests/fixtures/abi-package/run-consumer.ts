/**
 * C2 — independent precompiled component package: fresh-consumer harness.
 *
 * Proves the package-boundary half of TSX-21 with a REAL tarball and a FRESH
 * app outside the repository (ADR-0186 §5.1):
 *
 * 1. stage/pack the fixture package (`build-fixture.ts`: branch compiler lane,
 *    generated `componentManifest`, compiled JS + declarations + sheets);
 * 2. create a temp app whose ONLY dependency universe is packed tarballs
 *    (`file:` deps: element/protocol/compiler + `@acme/leaf-kit`), npm-install
 *    it, and assert nothing resolves back into the repository;
 * 3. build SSR + client through the INSTALLED compiler tarball's plugin with a
 *    `generatedComponentModule` adapter that reads the package manifest and
 *    calls the shared compiler validator (app-owned code, no reimplementation);
 * 4. exercise SSR bytes -> claim -> mount -> update in real Chromium against
 *    the installed tarball's compiled modules;
 * 5. record the coded fail-closed rows C2 owns — schema/ABI/runtime mismatch,
 *    entry/phase witness mismatch, missing declared style, missing manifest,
 *    server-only import in the client graph, missing declarations — each on a
 *    MUTATED installed copy with a green control first (C3 reuses this harness
 *    for its full matrix).
 *
 * Run from the repository root:
 *   node tests/fixtures/abi-package/run-consumer.ts [--keep] [--evidence <path>]
 *
 * This is fixture-local qualification, not a supported publishing pipeline
 * (ADR-0186 R4); it claims no ABI freeze (ADR-0186 stays DRAFT).
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync,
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
import { PackageComponentErrorCode } from '../../../packages/router/src/internal/error-codes.ts';
import { assertPackedTarballsFresh } from '../../../tools/release/consumer-packaged-shared.ts';
import { PACKAGE_VERSION } from '../../../tools/repo/project-constants.ts';
import { buildFixturePackage, type StagedFixturePackage } from './build-fixture.ts';

const FIXTURE_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(FIXTURE_DIR, '../../..');
const APP_SOURCE_DIR = join(FIXTURE_DIR, 'app');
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
// worktree: <projects>/openelement/.codex-alpha17/team-pr3.
const EVIDENCE_DEFAULT = resolve(FIXTURE_DIR, '../../../../team-pr3/c2-consumer-evidence.json');

/** The host-owned code tokens `app/host-adapter.mjs` declares as literals. */
const ADAPTER_CODES = [
  'OE_PACKAGE_COMPONENT_MANIFEST_MISSING',
  'OE_PACKAGE_COMPONENT_STYLES_MISSING',
];

// ─── evidence bookkeeping ──────────────────────────────────────────────────

interface CheckRecord {
  readonly name: string;
  readonly status: 'PASS' | 'FAIL' | 'UNRUN';
  readonly detail: string;
}

interface MutationRecord {
  readonly row: string;
  readonly expected: string;
  readonly observed: string;
  readonly status: 'PASS' | 'FAIL';
  readonly detail: string;
}

const checks: CheckRecord[] = [];
const mutations: MutationRecord[] = [];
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

interface HostAdapterModule {
  readonly createComponentPackageAdapter: (options: { appRoot: string }) => ComponentResolver;
}

type ComponentResolver = (
  specifier: string,
  importerModuleId: string,
) => { moduleId: string; components: readonly string[] } | null;

const adapterCache = new Map<string, Promise<ComponentResolver>>();

/** Load the app-owned host adapter (it imports only installed tarballs). */
function loadAdapter(appRoot: string): Promise<ComponentResolver> {
  const cached = adapterCache.get(appRoot);
  if (cached !== undefined) return cached;
  const load = (async (): Promise<ComponentResolver> => {
    const namespace = (await import(
      pathToFileURL(join(appRoot, 'host-adapter.mjs')).href
    )) as HostAdapterModule;
    return namespace.createComponentPackageAdapter({ appRoot });
  })();
  adapterCache.set(appRoot, load);
  return load;
}

// ─── Vite builds through the installed compiler ────────────────────────────

interface BuildSpec {
  readonly name: string;
  readonly entry: string;
  readonly ssr: boolean;
  readonly boundary: boolean;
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
  const [compiler, adapter] = await Promise.all([
    loadInstalledCompiler(appRoot),
    loadAdapter(appRoot),
  ]);
  const captured = new Map<string, string>();
  const moduleIds: string[] = [];
  const capture: Plugin = {
    name: 'c2:capture-modules',
    enforce: 'pre',
    transform(code, id) {
      const moduleId = cleanId(id);
      captured.set(moduleId, code);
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
    compiler.compiledElementPlugin({
      workspaceRoot: appRoot,
      generatedElementSite: (moduleId: string) =>
        moduleId === 'island.tsx' ? { tag: 'x-abi-root' } : null,
      generatedComponentModule: adapter,
    }),
    capture,
  ];
  if (spec.boundary) plugins.push(browserEntryBoundaryPlugin());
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
  if (spec.writeTo !== undefined) {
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
  cpSync(APP_SOURCE_DIR, appRoot, { recursive: true });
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
  const install = spawnSync(
    'npm',
    ['install', '--ignore-scripts', '--no-audit', '--no-fund', '--fetch-retries=1'],
    { cwd: appRoot, encoding: 'utf8', timeout: 5 * 60_000 },
  );
  if (install.status !== 0) {
    fail(
      'fresh app: install',
      `npm install failed (${install.status})\n${install.stdout}\n${install.stderr}`,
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
  const marker = `/node_modules/${packageName}/`;
  const index = id.indexOf(marker);
  return index === -1 ? null : id.slice(0, index + marker.length - 1);
}

function assertClientBuild(app: ConsumerApp, result: BuildResult): void {
  const island = result.captured.get(app.island);
  must(island !== undefined, 'the client build did not transform the app island');
  must(
    CHILD_IMPORT_ROW.test(island),
    'the compiled island does not carry exactly one static import of the packaged entry',
  );
  const importRows = island.match(/^import .*;$/gm) ?? [];
  const childRows = importRows.filter((row) => row.includes('@acme/leaf-kit/leaf'));
  must(childRows.length === 1, `expected one child import row, found ${childRows.length}`);
  const installedLeaf = readFileSync(app.leafModule, 'utf8');
  const capturedLeaf = result.captured.get(realpathSync(app.leafModule));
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

  const repoPackageMarker = `${sep}packages${sep}compiler${sep}src${sep}`;
  for (const id of result.moduleIds) {
    must(!id.includes(repoPackageMarker), `the client graph read workspace compiler source: ${id}`);
    must(
      !id.includes(`${sep}.codex-alpha17${sep}pr3${sep}packages${sep}`),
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
  const tsxModules = result.moduleIds.filter((id) => id.endsWith('.tsx') && id.startsWith('/'));
  must(
    tsxModules.every((id) => id.startsWith(app.root)),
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
  record('SSR build: packaged component content rendered', `${html.length} bytes of server HTML`);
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
 * The browser rows use the INSTALLED tarball's compiled modules: the bundle is
 * built from the app entry (`entry-phases.ts`), which imports the packaged
 * component entry and the app island compiled by the installed compiler plugin.
 * `LifetimeScope` is the one harness-plumbing import (not a package subpath).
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
      'phases: SSR bytes -> claim -> mount -> update in a browser',
      `playwright unavailable: ${errorMessage(error)}`,
    );
    return;
  }
  let browser: import('playwright').Browser;
  try {
    browser = await playwright.chromium.launch();
  } catch (error) {
    recordUnrun(
      'phases: SSR bytes -> claim -> mount -> update in a browser',
      `chromium unavailable: ${errorMessage(error)}`,
    );
    return;
  }
  try {
    const page = await browser.newPage();
    await page.addScriptTag({ content: code });
    const result = (await page.evaluate(
      async ({ html }: { html: string }) => {
        interface PhaseApi {
          readonly claimRecipe: (...args: unknown[]) => {
            readonly nodes: readonly Node[];
            dispose(detach?: boolean): void;
          };
          readonly insertRecipe: (...args: unknown[]) => { readonly nodes: readonly Node[] };
          readonly signal: <T>(value: T) => { value: T };
          readonly LifetimeScope: new () => { dispose(detach?: boolean): void };
          readonly childEntry: {
            mount(
              scope: unknown,
              props: Record<string, unknown>,
              host: Record<string, unknown>,
            ): readonly Node[];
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
        const mutationLog = (observer: MutationObserver): MutationLog => {
          const delivered: string[] = [];
          observer.observe(document.body, {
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
        document.body.innerHTML =
          '<div id="host"></div><div id="mount"></div><div id="update"></div>';
        const host = document.getElementById('host') as HTMLElement;
        const mountTarget = document.getElementById('mount') as HTMLElement;
        const updateTarget = document.getElementById('update') as HTMLElement;

        host.innerHTML = html;
        const observer = new MutationObserver((records) => log.deliver(records));
        const log = mutationLog(observer);
        log.take();
        const claimScope = new api.LifetimeScope();
        const claimRecipe = api.createRootRecipe(claimScope, { props: {}, bindings: {} });
        const projection = api.claimRecipe(claimScope, claimRecipe, host);
        await flush();
        const claimMutations = log.take();
        const claimedHtml = host.innerHTML;
        const claimedText = host.textContent;
        const claimedNodes = projection.nodes.length;
        observer.disconnect();
        projection.dispose(true);
        await flush();
        const hostChildrenAfterDispose = host.childNodes.length;

        const mountScope = new api.LifetimeScope();
        const mountRecipe = api.createRootRecipe(mountScope, { props: {}, bindings: {} });
        api.insertRecipe(mountScope, mountRecipe, mountTarget);
        await flush();
        const mountHtml = mountTarget.innerHTML;
        mountScope.dispose(true);

        const label = api.signal('a');
        const childScope = new api.LifetimeScope();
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
        const updateLog = mutationLog(updateObserver);
        updateLog.take();
        const before = updateTarget.textContent;
        label.value = 'b';
        await flush();
        const updateMutations = updateLog.take();
        const after = updateTarget.textContent;
        const identity = updateTarget.firstChild === child;
        updateObserver.disconnect();
        childScope.dispose(true);

        return {
          claimMutations,
          claimedHtml,
          claimedText,
          claimedNodes,
          hostChildrenAfterDispose,
          mountHtml,
          before,
          after,
          updateMutations,
          identity,
        };
      },
      { html: serverHtml },
    )) as {
      claimMutations: string[];
      claimedHtml: string;
      claimedText: string | null;
      claimedNodes: number;
      hostChildrenAfterDispose: number;
      mountHtml: string;
      before: string | null;
      after: string | null;
      updateMutations: string[];
      identity: boolean;
    };
    await page.close();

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
      result.hostChildrenAfterDispose === 0,
      'parent dispose(true) did not remove the composed region',
    );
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
    record(
      'phases: SSR bytes -> claim -> mount -> update (real Chromium)',
      `engine=chromium version=${browser.version()} LOCAL; claim mutations 0; claim DOM == mount DOM; ` +
        'one characterData update with stable node identity',
    );
    evidence.browser = {
      engine: 'chromium',
      version: browser.version(),
      claimMutations: result.claimMutations.length,
      claimedNodes: result.claimedNodes,
      claimEqualsMount: result.claimedHtml === result.mountHtml,
      updateMutations: result.updateMutations,
      updateIdentityStable: result.identity,
    };
  } finally {
    await browser.close();
  }
}

// ─── fail-closed rows (mutated installed copies) ───────────────────────────

interface Backup {
  readonly file: string;
  readonly bytes: Buffer;
}

function backup(file: string): Backup {
  return { file, bytes: readFileSync(file) };
}

function restore(entries: readonly Backup[]): void {
  for (const entry of entries) writeFileSync(entry.file, entry.bytes);
}

interface ChildBuildOutcome {
  readonly ok: boolean;
  readonly message: string;
}

/**
 * Run ONE build in a fresh Node process. Mutation rows need this: the host
 * adapter loads the published manifest module through Node's module cache, and
 * a real build always runs in its own process — so each row is qualified
 * exactly like a real invocation instead of inheriting the green run's cache.
 */
function runChildBuild(
  appRoot: string,
  spec: { readonly entry: string; readonly boundary: boolean; readonly ssr: boolean },
): ChildBuildOutcome {
  const result = spawnSync(
    process.execPath,
    [
      fileURLToPath(import.meta.url),
      '--child-build',
      appRoot,
      spec.entry,
      spec.boundary ? '1' : '0',
      spec.ssr ? '1' : '0',
    ],
    { cwd: REPO_ROOT, encoding: 'utf8', timeout: 3 * 60_000 },
  );
  return { ok: result.status === 0, message: `${result.stdout ?? ''}\n${result.stderr ?? ''}` };
}

function expectBuildFailure(
  row: string,
  expected: string,
  mutate: () => void,
  restoreEntries: readonly Backup[],
  spec: { readonly entry: string; readonly boundary: boolean; readonly ssr: boolean },
): Promise<void> {
  mutate();
  try {
    const outcome = runChildBuild(appRootForMutations, spec);
    if (outcome.ok) {
      mutations.push({ row, expected, observed: 'build succeeded', status: 'FAIL', detail: '' });
      fail(row, `build succeeded; expected ${expected}`);
    }
    const tokens = outcome.message.match(/OE_[A-Z_]+|OEIR_[A-Z_]+/g) ?? [];
    const observed = tokens.includes(expected)
      ? expected
      : (tokens[0] ?? outcome.message.slice(0, 240).replace(/\s+/g, ' '));
    const pass = outcome.message.includes(expected);
    mutations.push({
      row,
      expected,
      observed,
      status: pass ? 'PASS' : 'FAIL',
      detail: outcome.message.replace(/\s+/g, ' ').slice(0, 500),
    });
    if (!pass) fail(row, `expected ${expected}; observed ${observed}`);
    console.log(`PASS ${row} — ${expected}`);
  } finally {
    restore(restoreEntries);
    for (const entry of restoreEntries) {
      must(readFileSync(entry.file).equals(entry.bytes), `${row}: installed copy was not restored`);
    }
  }
}

/** Rewrite the installed manifest module's generated document (one fact at a time). */
function mutateManifest(manifestFile: string, from: string, to: string): void {
  const text = readFileSync(manifestFile, 'utf8');
  must(text.includes(from), `manifest mutation target not found: ${from}`);
  writeFileSync(manifestFile, text.replace(from, to), 'utf8');
}

let appRootForMutations = '';

function runFailClosedRows(app: ConsumerApp, fixture: StagedFixturePackage): void {
  appRootForMutations = app.root;
  const styleFile = join(app.root, 'node_modules/@acme/leaf-kit/styles/leaf.css');
  const leafDts = join(app.root, 'node_modules/@acme/leaf-kit/dist/leaf.d.ts');
  const manifest = app.manifestModule;
  const leaf = app.leafModule;
  const CLIENT_BUILD_SPEC = { entry: 'entry-client.ts', boundary: true, ssr: false } as const;
  const runtimeVersion = fixture.manifest.runtime.version;

  expectBuildFailure(
    'C2 fail-closed: schemaVersion 2',
    'OEIR_COMPONENT_PACKAGE_SCHEMA_UNSUPPORTED',
    () => mutateManifest(manifest, '"schemaVersion": 1', '"schemaVersion": 2'),
    [backup(manifest)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C2 fail-closed: abiVersion 2',
    'OEIR_COMPONENT_PACKAGE_ABI_UNSUPPORTED',
    () => mutateManifest(manifest, '"abiVersion": 1', '"abiVersion": 2'),
    [backup(manifest)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C2 fail-closed: runtime.version mismatch',
    'OEIR_COMPONENT_PACKAGE_RUNTIME_MISMATCH',
    () => mutateManifest(manifest, `"version": "${runtimeVersion}"`, '"version": "1.0.0-alpha.15"'),
    [backup(manifest)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C2 fail-closed: manifest entry disagrees with the artifact witness',
    'OEIR_COMPONENT_PACKAGE_ENTRY_MISSING',
    () =>
      mutateManifest(manifest, '"entry": "__oe_component_Leaf"', '"entry": "__oe_component_Other"'),
    [backup(manifest)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C2 fail-closed: artifact drops a declared phase member',
    'OEIR_COMPONENT_PACKAGE_ENTRY_MISSING',
    () => {
      const text = readFileSync(leaf, 'utf8');
      must(text.includes('  ssr: Leaf__ssr,\n'), 'compiled entry does not expose the ssr member');
      writeFileSync(leaf, text.replace('  ssr: Leaf__ssr,\n', ''), 'utf8');
    },
    [backup(leaf)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C2 fail-closed: declared style missing from the tarball',
    PackageComponentErrorCode.STYLES_MISSING,
    () => rmSync(styleFile),
    [backup(styleFile)],
    CLIENT_BUILD_SPEC,
  );
  expectBuildFailure(
    'C2 fail-closed: package ships no componentManifest',
    PackageComponentErrorCode.MANIFEST_MISSING,
    () => rmSync(manifest),
    [backup(manifest)],
    CLIENT_BUILD_SPEC,
  );

  // Server-only import: the CLIENT graph must fail closed through the existing
  // browser entry boundary, while the SSR graph may legitimately reach it.
  {
    const backupEntry = [backup(leaf)];
    try {
      writeFileSync(
        leaf,
        `import '@openelement/protocol/server-only';\n${readFileSync(leaf, 'utf8')}`,
        'utf8',
      );
      expectBuildFailure(
        'C2 fail-closed: server-only chunk in the client graph',
        'OE_CLIENT_BUILD_BROWSER_ENTRY_SERVER_ONLY',
        () => {},
        [],
        CLIENT_BUILD_SPEC,
      );
      const ssrOutcome = runChildBuild(app.root, {
        entry: 'entry-server.ts',
        boundary: false,
        ssr: true,
      });
      must(
        ssrOutcome.ok,
        `the SSR build failed although only the client graph reaches the marker:\n${ssrOutcome.message}`,
      );
      record(
        'discrimination: server-only import is allowed in the SSR graph',
        'same mutated package builds SSR, client fails closed',
      );
    } finally {
      restore(backupEntry);
    }
  }

  // Missing declarations: the consumer's own tsc fails with a TypeScript code.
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
        row: 'C2 fail-closed: declared types missing from the tarball',
        expected: 'TypeScript TS7016/TS2307',
        observed: tsCode,
        status: 'PASS',
        detail: result.output.replace(/\s+/g, ' ').slice(0, 400),
      });
      console.log(`PASS C2 fail-closed: declared types missing from the tarball — ${tsCode}`);
    } finally {
      restore([backupDts]);
    }
  }

  // Host-code identity: the app-owned literals must equal the router family.
  const adapterText = readFileSync(join(app.root, 'host-adapter.mjs'), 'utf8');
  const declared = new Set(adapterText.match(/OE_PACKAGE_COMPONENT_[A-Z_]+/g) ?? []);
  const expected = new Set([
    PackageComponentErrorCode.MANIFEST_MISSING,
    PackageComponentErrorCode.STYLES_MISSING,
  ]);
  must(
    declared.size === ADAPTER_CODES.length && ADAPTER_CODES.every((code) => declared.has(code)),
    `the adapter declares ${[...declared].join(', ')}`,
  );
  must(
    [...expected].every((code) => declared.has(code)),
    `the router PackageComponentErrorCode family does not match the adapter literals: ${[...expected].join(', ')}`,
  );
  record('host codes: adapter literals == router PackageComponentErrorCode family');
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
    task: 'PR3 C2 — independent precompiled component package fixture',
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

    // 7. Coded fail-closed rows on mutated installed copies.
    runFailClosedRows(app, fixture);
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
  console.log(
    `\nC2 summary: ${checks.filter((check) => check.status === 'PASS').length} PASS, ` +
      `${mutations.filter((row) => row.status === 'PASS').length}/${mutations.length} fail-closed rows PASS, ` +
      `${unrun} UNRUN, ${failures.length} FAIL`,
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
  const [, childAppRoot, childEntry, childBoundary, childSsr] = process.argv.slice(childFlag);
  try {
    const result = await runBuild(childAppRoot!, {
      name: 'child',
      entry: join(childAppRoot!, childEntry!),
      ssr: childSsr === '1',
      boundary: childBoundary === '1',
    });
    console.log(`CHILD_BUILD_OK chunks=${result.chunks.length}`);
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
