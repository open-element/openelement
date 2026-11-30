/**
 * Core primitives of the independent precompiled component package harness
 * (ADR-0189 split of run-consumer.ts): constants, evidence bookkeeping, the
 * installed-tarball module loads, the Vite builds through the installed
 * compiler, the fresh-app installation and the green-build assertions. The
 * browser phases (`browser-phases.ts`) and the mutated-copy rows
 * (`c3-rows.ts`) are the consumers of these primitives; neither is imported
 * here.
 */

import { execFileSync, spawnSync } from 'node:child_process';
import { spawnCommandSync } from '../../../tools/repo/node-command.ts';
import { createHash } from 'node:crypto';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { build } from 'vite';
import type { Plugin } from 'vite';
import { browserEntryBoundaryPlugin } from '../../../packages/router/src/vite/internal/browser-entry-boundary.ts';
import { elementRuntimeSingleCopyPlugin } from '../../../packages/router/src/vite/internal/element-runtime-chunk.ts';
import { PACKAGE_VERSION } from '../../../tools/repo/project-constants.ts';
import { moduleIdentity, toPosixPath } from './harness/module-identity.ts';
import type { StagedFixturePackage } from './build-fixture.ts';

const FIXTURE_DIR = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(FIXTURE_DIR, '../../..');
/** The harness's own app workload: built by this file, never shipped as a consumer app. */
const HARNESS_APP_DIR = join(FIXTURE_DIR, 'harness/app');
/** The harness-owned host-contract simulator (copied into the fresh app's `.harness/`). */
export const HOST_CONTRACT_SOURCE = join(FIXTURE_DIR, 'harness/host-contract.js');
export const ELEMENT_TARBALL = join(
  REPO_ROOT,
  `packages/element/openelement-element-${PACKAGE_VERSION}.tgz`,
);
export const PROTOCOL_TARBALL = join(
  REPO_ROOT,
  `packages/protocol/openelement-protocol-${PACKAGE_VERSION}.tgz`,
);
export const COMPILER_TARBALL = join(
  REPO_ROOT,
  `packages/compiler/openelement-compiler-${PACKAGE_VERSION}.tgz`,
);
// The OUT directory (the PR3 evidence/report home) is the sibling of this
// worktree: <projects>/openelement/.codex-alpha17/team-pr3. The committed
// C2 record keeps its own file; this harness's current default is the C3/C4
// record so a re-run cannot silently overwrite the C2 evidence.
export const EVIDENCE_DEFAULT = resolve(
  FIXTURE_DIR,
  '../../../../team-pr3/c3-consumer-evidence.json',
);

/** The host-owned code tokens `harness/host-contract.js` declares as literals. */
export const HOST_CONTRACT_CODES = [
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

export const checks: CheckRecord[] = [];
export const mutations: ProbeMutationRecord[] = [];
export const failures: string[] = [];

export function record(name: string, detail = ''): void {
  checks.push({ name, status: 'PASS', detail });
  console.log(`PASS ${name}${detail === '' ? '' : ` — ${detail}`}`);
}

export function recordUnrun(name: string, detail: string): void {
  checks.push({ name, status: 'UNRUN', detail });
  console.log(`UNRUN ${name} — ${detail}`);
}

export function fail(name: string, detail: string): never {
  checks.push({ name, status: 'FAIL', detail });
  failures.push(`${name}: ${detail}`);
  throw new Error(`${name}: ${detail}`);
}

export function must(condition: unknown, message: string): asserts condition {
  if (!condition) {
    failures.push(message);
    throw new Error(message);
  }
}

export function sha256File(file: string): string {
  return createHash('sha256').update(readFileSync(file)).digest('hex');
}

export function git(args: readonly string[]): string {
  return execFileSync('git', ['-C', REPO_ROOT, ...args], { encoding: 'utf8' }).trim();
}

function readJson<T>(file: string): T {
  return JSON.parse(readFileSync(file, 'utf8')) as T;
}

const cleanId = (id: string): string => id.split('?', 1)[0] ?? id;

export function errorMessage(error: unknown): string {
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

export async function runBuild(appRoot: string, spec: BuildSpec): Promise<BuildResult> {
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

export interface ConsumerApp {
  readonly root: string;
  readonly island: string;
  readonly entryClient: string;
  readonly entryServer: string;
  readonly entryPhases: string;
  readonly leafModule: string;
  readonly manifestModule: string;
}

export function writeApp(appRoot: string, fixture: StagedFixturePackage): ConsumerApp {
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

export function installApp(appRoot: string): void {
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
export function assertInstallBoundary(appRoot: string): void {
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

export function assertClientBuild(app: ConsumerApp, result: BuildResult): void {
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

export async function assertSsrBuild(app: ConsumerApp, result: BuildResult): Promise<string> {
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

export function runTypecheck(appRoot: string): TypesResult {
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

export function assertTypes(app: ConsumerApp): void {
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

export function writeEvidence(path: string, evidence: Record<string, unknown>): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
}
