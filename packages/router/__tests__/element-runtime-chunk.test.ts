/**
 * @openelement/router - internal/element-runtime-chunk.ts tests (#1544)
 *
 * The shared element-runtime chunk's grouping identity: the package root is
 * anchored by a package.json-name walk from a module id the client build's
 * resolver answered, the group matches exactly the ids under that root
 * (segment boundary, query-stripped, separator-normalized), and the native
 * build's emitted-chunk guard fails closed on a wrong layout — zero grouped
 * runtime modules, a runtime split across chunks, or a runtime homed inside
 * an island chunk — per-island runtime copies must never ship silently.
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { afterAll, expect, test } from 'vitest';
import { assertThrowsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import { OpenElementError } from '@openelement/element';
import {
  ELEMENT_RUNTIME_CHUNK_NAME,
  type ElementRuntimeIdentity,
  documentServiceModuleIds,
  isDocumentServiceModule,
  elementRuntimeChunkName,
  collectElementRuntimeChunks,
  elementRuntimePreloads,
  elementPackageRootOf,
  elementRuntimeSingleCopyPlugin,
  requireEntryStaticGraphFreeOfRuntime,
  resolveElementRuntimeIdentity,
} from '../src/vite/internal/element-runtime-chunk.ts';
import type { ClientBuildChunk } from '../src/vite/client-asset-manifest.ts';
import { ClientBuildErrorCode } from '../src/internal/error-codes.ts';

test('static entry guard permits the resolved document-services closure and refuses inlined generated runtime', () => {
  const packageRoot = '/app/node_modules/@openelement/element';
  const wrapper = '/router/src/element-document-services.js';
  const services = `${packageRoot}/src/document-services.js`;
  const capture = `${packageRoot}/src/internal/compiled/runtime/pre-upgrade-capture.js`;
  const errors = '/app/node_modules/@openelement/protocol/src/errors.js';
  const generated = `${packageRoot}/src/internal/compiled/generated-element/direct-shadow.js`;
  const graph = new Map([
    [wrapper, [services]],
    [services, [capture]],
    [capture, [errors]],
  ]);
  const identity = {
    packageRoot,
    documentServices: documentServiceModuleIds(wrapper, (id) => ({
      importedIds: graph.get(id) ?? [],
    })),
  };
  expect(isDocumentServiceModule(`${errors}?resolved`, identity)).toBe(true);
  const entry: ClientBuildChunk = {
    fileName: 'islands/client.js',
    isEntry: true,
    modules: { [capture]: {} },
  };
  expect(() => requireEntryStaticGraphFreeOfRuntime([entry], identity)).not.toThrow();
  expect(() =>
    requireEntryStaticGraphFreeOfRuntime(
      [{ ...entry, modules: { ...entry.modules, [generated]: {} } }],
      identity,
    ),
  ).toThrow(/statically reaches the shared element runtime: islands\/client\.js/);
});

// --- #1836 / A18-01: the document-services identity must come from the graph --
//
// The resolver can answer the document-services entry in a form the parsed
// graph is not keyed by: on win32 `fileURLToPath` emits native `\` separators
// while Vite/Rollup store POSIX module ids. Walking the resolver form then
// silently yields a one-module closure; the incomplete exclusion set groups the
// document-services modules into the element runtime, and B2's entry guard
// (correctly) refuses the build. These cases express the divergence as strings
// — the graph is the same file set, only the id FORM differs — so they run on
// macOS/Linux/Windows CI and fail on the pre-fix walk.

const GRAPH_ELEMENT_PACKAGE_ROOT =
  'C:/app/node_modules/.pnpm/@openelement+element@1.0.0-acme_acme/node_modules/@openelement/element';
const GRAPH_ROUTER_PACKAGE_ROOT =
  'C:/app/node_modules/.pnpm/@openelement+router@1.0.0-acme_acme/node_modules/@openelement/router';
const GRAPH_DOCUMENT_SERVICES_ROOT = `${GRAPH_ROUTER_PACKAGE_ROOT}/src/vite/internal/ssg/element-document-services.js`;
const GRAPH_DOCUMENT_SERVICES = `${GRAPH_ELEMENT_PACKAGE_ROOT}/src/document-services.js`;
const GRAPH_DOCUMENT_SERVICES_CAPTURE = `${GRAPH_ELEMENT_PACKAGE_ROOT}/src/internal/compiled/runtime/pre-upgrade-capture.js`;
const GRAPH_DOCUMENT_SERVICES_REPLAY = `${GRAPH_ELEMENT_PACKAGE_ROOT}/src/internal/compiled/runtime/pre-upgrade-replay-hook.js`;
const GRAPH_DOCUMENT_SERVICES_MODULES = new Map<string, readonly string[]>([
  [GRAPH_DOCUMENT_SERVICES_ROOT, [GRAPH_DOCUMENT_SERVICES]],
  [GRAPH_DOCUMENT_SERVICES, [GRAPH_DOCUMENT_SERVICES_CAPTURE]],
  [GRAPH_DOCUMENT_SERVICES_CAPTURE, [GRAPH_DOCUMENT_SERVICES_REPLAY]],
  [GRAPH_DOCUMENT_SERVICES_REPLAY, []],
]);
const graphDocumentServiceIds = [...GRAPH_DOCUMENT_SERVICES_MODULES.keys()];
const getGraphModuleInfo = (id: string) =>
  GRAPH_DOCUMENT_SERVICES_MODULES.has(id)
    ? { importedIds: GRAPH_DOCUMENT_SERVICES_MODULES.get(id)! }
    : null;
/** The same file, in the id form `fileURLToPath` answers on win32. */
const win32DocumentServicesResolverId = GRAPH_DOCUMENT_SERVICES_ROOT.replaceAll('/', '\\');

test('document-services closure walks the graph-native id, not the win32 resolver id form', () => {
  // A 3-argument call is the identity boundary: the resolver-answered id plus
  // the ids the bundler actually parsed. The pre-fix code ignores the parsed
  // ids, walks the win32 form, misses the graph key, and returns the root only.
  const closure = documentServiceModuleIds(
    win32DocumentServicesResolverId,
    getGraphModuleInfo,
    graphDocumentServiceIds,
  );
  expect(closure.has(GRAPH_DOCUMENT_SERVICES_ROOT)).toBe(true);
  expect(closure.has(GRAPH_DOCUMENT_SERVICES)).toBe(true);
  expect(closure.has(GRAPH_DOCUMENT_SERVICES_CAPTURE)).toBe(true);
  expect(closure.has(GRAPH_DOCUMENT_SERVICES_REPLAY)).toBe(true);
});

test('win32 resolver id form: the B2 entry-graph guard accepts the resolved closure', () => {
  const closure = documentServiceModuleIds(
    win32DocumentServicesResolverId,
    getGraphModuleInfo,
    graphDocumentServiceIds,
  );
  const identity = { packageRoot: GRAPH_ELEMENT_PACKAGE_ROOT, documentServices: closure };

  // The eager document-services surface is excluded from the runtime identity,
  // so a document-services module in the entry's static closure is not one.
  expect(isDocumentServiceModule(GRAPH_DOCUMENT_SERVICES_CAPTURE, identity)).toBe(true);
  expect(elementRuntimeChunkName(GRAPH_DOCUMENT_SERVICES_CAPTURE, identity)).toBeUndefined();

  // The exact shape of the Windows CI failure: one emitted runtime chunk that
  // carries a document-services module, reached statically from the entry.
  const emitted: ClientBuildChunk[] = [
    {
      fileName: 'islands/client.js',
      isEntry: true,
      facadeModuleId: GRAPH_DOCUMENT_SERVICES_ROOT,
      modules: { [GRAPH_DOCUMENT_SERVICES_ROOT]: {} },
      imports: ['islands/element-runtime~client-abc123.js'],
    },
    {
      fileName: 'islands/element-runtime~client-abc123.js',
      facadeModuleId: GRAPH_DOCUMENT_SERVICES_CAPTURE,
      modules: { [GRAPH_DOCUMENT_SERVICES_CAPTURE]: {} },
      imports: [],
    },
  ];
  expect(() => requireEntryStaticGraphFreeOfRuntime(emitted, identity)).not.toThrow();
});

test('an unmatched graph-native form fails closed instead of yielding a partial closure', () => {
  // Case and extension differences are NOT bridged: there is no blanket case
  // folding and no suffix guessing, because either would be an identity guess.
  // A genuinely unresolvable root must be a coded identity error — an
  // incomplete exclusion set is exactly what ships the runtime in the floor.
  const unmatched = [
    GRAPH_DOCUMENT_SERVICES_ROOT.replace('C:/', 'c:/'),
    GRAPH_DOCUMENT_SERVICES_ROOT.replace(/\.js$/, '.ts'),
    'D:/somewhere-else/element-document-services.js',
  ];
  for (const resolverId of unmatched) {
    const error = assertThrowsIncludes(
      () => documentServiceModuleIds(resolverId, getGraphModuleInfo, graphDocumentServiceIds),
      OpenElementError,
      'normalized id form',
    );
    expect(error.code).toEqual(ClientBuildErrorCode.ELEMENT_RUNTIME_IDENTITY_UNRESOLVED);
  }
});

const tempRoots: string[] = [];

afterAll(async () => {
  for (const root of tempRoots) await rm(root, { recursive: true, force: true });
});

async function writeTree(root: string, files: Record<string, string>): Promise<void> {
  for (const [path, content] of Object.entries(files)) {
    const absolute = join(root, path);
    await mkdir(absolute.slice(0, absolute.lastIndexOf('/')), { recursive: true });
    await writeFile(absolute, content, 'utf8');
  }
}

test('resolveElementRuntimeIdentity anchors the workspace element package root', () => {
  // The repo's own element package: the same layout a workspace-linked
  // client build resolves — <repo>/packages/element/src/index.ts.
  const resolvedEntryId = fileURLToPath(
    new URL('../../../packages/element/src/index.ts', import.meta.url),
  );
  const identity = resolveElementRuntimeIdentity(resolvedEntryId);
  expect(identity.packageRoot.endsWith('/packages/element')).toBe(true);
});

test('resolveElementRuntimeIdentity anchors the file own scope, never a nested other package', async () => {
  const root = await realpathTemp(mkdtemp(join(tmpdir(), 'oe-element-runtime-')));
  await writeTree(root, {
    'package.json': JSON.stringify({ name: '@openelement/element', version: '0.0.0' }),
    // A nested scope with its own manifest IS that file's package under the
    // host contract: it must not be attributed to the outer element scope.
    'nested/@acme/other/package.json': JSON.stringify({ name: '@acme/other' }),
    'nested/@acme/other/src/deep/module.ts': 'export const x = 1;\n',
  });
  const error = assertThrowsIncludes(
    () => resolveElementRuntimeIdentity(join(root, 'nested/@acme/other/src/deep/module.ts')),
    OpenElementError,
    'cannot be anchored',
  );
  expect(error.code).toEqual(ClientBuildErrorCode.ELEMENT_RUNTIME_IDENTITY_UNRESOLVED);
  // The element entry itself still anchors on its own scope.
  await writeTree(root, { 'src/index.ts': 'export const x = 1;\n' });
  expect(resolveElementRuntimeIdentity(join(root, 'src/index.ts')).packageRoot).toEqual(root);
});

test('resolveElementRuntimeIdentity fails closed when no ancestor names the package', async () => {
  const root = await realpathTemp(mkdtemp(join(tmpdir(), 'oe-element-runtime-')));
  await writeTree(root, {
    'package.json': JSON.stringify({ name: '@acme/unrelated' }),
    'src/index.ts': 'export const x = 1;\n',
  });
  const error = assertThrowsIncludes(
    () => resolveElementRuntimeIdentity(join(root, 'src/index.ts')),
    OpenElementError,
    'cannot be anchored',
  );
  expect(error.code).toEqual(ClientBuildErrorCode.ELEMENT_RUNTIME_IDENTITY_UNRESOLVED);
  expect(error.phase).toEqual('build');
});

async function realpathTemp(created: Promise<string>): Promise<string> {
  // Node resolution answers realpaths (macOS tmpdir() hands out a /var/...
  // path whose realpath is /private/var) — same treatment the external
  // consumer fixture applies.
  const { realpath } = await import('node:fs/promises');
  const path = await created;
  tempRoots.push(path);
  return realpath(path);
}

const WORKSPACE_IDENTITY: ElementRuntimeIdentity = {
  packageRoot: '/site/packages/element',
};

const INSTALLED_IDENTITY: ElementRuntimeIdentity = {
  packageRoot: '/site/node_modules/@openelement/element',
};

test('elementRuntimeChunkName matches exactly the module ids under the package root', () => {
  expect(elementRuntimeChunkName('/site/packages/element/src/index.ts', WORKSPACE_IDENTITY)).toBe(
    ELEMENT_RUNTIME_CHUNK_NAME,
  );
  expect(
    elementRuntimeChunkName(
      '/site/packages/element/src/internal/core/errors.ts',
      WORKSPACE_IDENTITY,
    ),
  ).toBe(ELEMENT_RUNTIME_CHUNK_NAME);
  // The installed layout groups identically: same package name, other root.
  expect(
    elementRuntimeChunkName(
      '/site/node_modules/@openelement/element/src/jsx-runtime.ts',
      INSTALLED_IDENTITY,
    ),
  ).toBe(ELEMENT_RUNTIME_CHUNK_NAME);
});

test('elementRuntimeChunkName never matches on a substring or sibling-prefix hit', () => {
  // Sibling directory sharing the trailing segment: boundary must refuse it.
  expect(
    elementRuntimeChunkName('/site/packages/element-next/src/index.ts', WORKSPACE_IDENTITY),
  ).toBe(undefined);
  // A package whose path merely contains the root as a substring.
  expect(
    elementRuntimeChunkName('/site/packages/element-evil/src/index.ts', WORKSPACE_IDENTITY),
  ).toBe(undefined);
  // The root itself is a directory, not a module.
  expect(elementRuntimeChunkName(WORKSPACE_IDENTITY.packageRoot, WORKSPACE_IDENTITY)).toBe(
    undefined,
  );
  // Foreign modules never match.
  expect(elementRuntimeChunkName('/site/app/islands/open-counter.ts', WORKSPACE_IDENTITY)).toBe(
    undefined,
  );
});

test('elementRuntimeChunkName strips query suffixes and a null identity matches nothing', () => {
  expect(
    elementRuntimeChunkName('/site/packages/element/src/index.ts?v=123', WORKSPACE_IDENTITY),
  ).toBe(ELEMENT_RUNTIME_CHUNK_NAME);
  expect(elementRuntimeChunkName('/site/packages/element/src/index.ts', null)).toBe(undefined);
});

test('the runtime may span chunks with arbitrary names and unique module owners', () => {
  const files = [
    { fileName: 'islands/shared.js', modules: { '/site/packages/element/src/index.ts': {} } },
    { fileName: 'islands/optional.js', modules: { '/site/packages/element/src/context.ts': {} } },
    { fileName: 'islands/client.js', modules: {} },
  ];
  expect(collectElementRuntimeChunks(files, WORKSPACE_IDENTITY)).toEqual(
    new Set(['islands/shared.js', 'islands/optional.js']),
  );
});

test('a generated island requires a real emitted runtime module', () => {
  const files = [
    {
      fileName: 'islands/facade.js',
      facadeModuleId: '/site/packages/element/src/index.ts',
      modules: {},
    },
  ];
  const error = assertThrowsIncludes(
    () => collectElementRuntimeChunks(files, WORKSPACE_IDENTITY),
    OpenElementError,
    'has no runtime module',
  );
  expect(error.code).toEqual(ClientBuildErrorCode.ELEMENT_RUNTIME_CHUNK_MISSING);
  expect(error.phase).toEqual('build');
  expect(collectElementRuntimeChunks(files, WORKSPACE_IDENTITY, false)).toEqual(new Set());
});

test('an emitted runtime module has only one chunk owner', () => {
  const files = [
    { fileName: 'islands/shared.js', modules: { '/site/packages/element/src/index.ts': {} } },
    { fileName: 'islands/optional.js', modules: { '/site/packages/element/src/index.ts': {} } },
  ];
  const error = assertThrowsIncludes(
    () => collectElementRuntimeChunks(files, WORKSPACE_IDENTITY),
    OpenElementError,
    'was emitted in both islands/shared.js and islands/optional.js',
  );
  expect(error.code).toEqual(ClientBuildErrorCode.ELEMENT_RUNTIME_CHUNK_MISSING);
  expect(error.phase).toEqual('build');
});

test('runtime ownership fails closed without the resolved package identity', () => {
  const error = assertThrowsIncludes(
    () => collectElementRuntimeChunks([], null),
    OpenElementError,
    'produced no identity',
  );
  expect(error.code).toEqual(ClientBuildErrorCode.ELEMENT_RUNTIME_CHUNK_MISSING);
  expect(error.phase).toEqual('build');
});

test('runtime preloads follow static edges and preserve the configured base URL', () => {
  const files = [
    { fileName: 'counter.js', imports: ['shared.js'] },
    { fileName: 'board.js', imports: ['bridge.js', 'shared.js'] },
    { fileName: 'bridge.js', imports: ['shared.js', 'optional.js'] },
    { fileName: 'optional.js', imports: ['shared.js'] },
    { fileName: 'shared.js' },
    { fileName: 'native.js', dynamicImports: ['optional.js'] },
  ];
  const base = 'https://cdn.example.test/docs/';
  const preloads = elementRuntimePreloads(files, new Set(['shared.js', 'optional.js']), base);
  expect(preloads.get(base + 'client/counter.js')).toEqual([base + 'client/shared.js']);
  expect(preloads.get(base + 'client/board.js')).toEqual([
    base + 'client/shared.js',
    base + 'client/optional.js',
  ]);
  expect(preloads.has(base + 'client/native.js')).toBe(false);
});

// ─── requireEntryStaticGraphFreeOfRuntime: B2's own property ───────────
//
// The entry is the one client chunk EVERY page loads, so a static edge from it
// to the shared runtime makes the runtime an unconditional download on pages
// whose island manifest is empty. This guard is the property itself, and it is
// the one that survives Vite renaming its preload helper: the helper-group
// guard above would then match nothing and pass, while this one fails the
// moment the runtime reappears in the entry's static closure.

/** One emitted chunk record, `imports` written as rolldown writes them. */
function emittedChunk(
  fileName: string,
  moduleIds: string[],
  imports: string[],
  isEntry = false,
): ClientBuildChunk {
  return {
    fileName,
    facadeModuleId: moduleIds[0] ?? null,
    modules: Object.fromEntries(moduleIds.map((id) => [id, {}])),
    isEntry,
    imports,
  };
}

const RUNTIME_FILE = `islands/${ELEMENT_RUNTIME_CHUNK_NAME}-Bh4sh.js`;
const HELPER_FILE = 'islands/vite-helper-r-i9IPxf.js';
const ISLAND_FILE = 'islands/island-open-search-BRyKVKhp.js';

test('requireEntryStaticGraphFreeOfRuntime accepts the post-B2 entry graph', () => {
  // The measured real www graph after B2 + gap (a): the entry statically
  // imports the dedicated helper chunk and nothing else; the runtime is
  // reached only through the entry's DYNAMIC island/service imports, which is
  // outside the static closure by construction.
  expect(() =>
    requireEntryStaticGraphFreeOfRuntime(
      [
        emittedChunk('islands/client.js', ['\0virtual:open-client-entry'], [HELPER_FILE], true),
        emittedChunk(HELPER_FILE, ['\0vite/preload-helper.js'], []),
        emittedChunk(RUNTIME_FILE, ['/site/packages/element/src/index.ts'], []),
        emittedChunk(
          ISLAND_FILE,
          ['/site/app/islands/open-search.tsx'],
          [RUNTIME_FILE, HELPER_FILE],
        ),
      ],
      WORKSPACE_IDENTITY,
    ),
  ).not.toThrow();
});

test('requireEntryStaticGraphFreeOfRuntime fails closed on the measured pre-fix www graph', () => {
  // The exact emitted shape gap (a) produced on the real site: the entry
  // statically imports an ISLAND chunk (to reach the preload helper homed
  // there), and that island chunk statically imports the runtime. B2's lazy
  // entry surface was intact and the runtime was still in the page floor.
  const error = assertThrowsIncludes(
    () =>
      requireEntryStaticGraphFreeOfRuntime(
        [
          emittedChunk('islands/client.js', ['\0virtual:open-client-entry'], [ISLAND_FILE], true),
          emittedChunk(
            ISLAND_FILE,
            ['/site/app/islands/open-search.tsx'],
            [RUNTIME_FILE, 'islands/rolldown-runtime-DK3Fl9T5.js'],
          ),
          emittedChunk(RUNTIME_FILE, ['/site/packages/element/src/index.ts'], []),
        ],
        WORKSPACE_IDENTITY,
      ),
    OpenElementError,
    'statically reaches the shared element runtime',
  );
  expect(error.code).toEqual(ClientBuildErrorCode.ENTRY_STATIC_GRAPH_REACHES_RUNTIME);
  expect(error.phase).toEqual('build');
  // The trail names the hop that carried the edge — the diagnosis is the point.
  expect(error.message).toContain(ISLAND_FILE);
  expect(error.message).toContain(RUNTIME_FILE);
});

test('requireEntryStaticGraphFreeOfRuntime ignores dynamic edges', () => {
  // The entry chunk's own record never lists its dynamic targets in `imports`;
  // a chunk that IS a dynamic target of the entry must therefore not make the
  // guard fire even when it carries the runtime. This is the whole reason the
  // walk reads `imports` and not `dynamicImports`.
  expect(() =>
    requireEntryStaticGraphFreeOfRuntime(
      [
        emittedChunk('islands/client.js', ['\0virtual:open-client-entry'], [HELPER_FILE], true),
        emittedChunk(HELPER_FILE, ['\0vite/preload-helper.js'], []),
        emittedChunk(ISLAND_FILE, ['/site/app/islands/open-search.tsx'], [RUNTIME_FILE]),
        emittedChunk(RUNTIME_FILE, ['/site/packages/element/src/index.ts'], []),
      ],
      WORKSPACE_IDENTITY,
    ),
  ).not.toThrow();
});

test('requireEntryStaticGraphFreeOfRuntime passes when the graph carries no runtime at all', () => {
  // A zero-island app legitimately has no runtime chunk; there is nothing to
  // reach, and the guard answers honestly instead of failing.
  expect(() =>
    requireEntryStaticGraphFreeOfRuntime(
      [
        emittedChunk('islands/client.js', ['\0virtual:open-client-entry'], [HELPER_FILE], true),
        emittedChunk(HELPER_FILE, ['\0vite/preload-helper.js'], []),
      ],
      WORKSPACE_IDENTITY,
    ),
  ).not.toThrow();
});

test('requireEntryStaticGraphFreeOfRuntime fails closed when no entry chunk is identifiable', () => {
  // "No entry found" and "entry proven clean" are not the same fact: a guard
  // that cannot see the page floor must not report it as safe.
  const error = assertThrowsIncludes(
    () =>
      requireEntryStaticGraphFreeOfRuntime(
        [emittedChunk(RUNTIME_FILE, ['/site/packages/element/src/index.ts'], [])],
        WORKSPACE_IDENTITY,
      ),
    OpenElementError,
    'reports no entry chunk',
  );
  expect(error.code).toEqual(ClientBuildErrorCode.ENTRY_STATIC_GRAPH_REACHES_RUNTIME);
  expect(error.phase).toEqual('build');
});

test('requireEntryStaticGraphFreeOfRuntime finds the runtime behind an island reached transitively', () => {
  // The runtime need not be a direct import of the entry: any chunk in the
  // static closure that carries it counts, which is exactly how the pre-fix
  // graph smuggled it in.
  const error = assertThrowsIncludes(
    () =>
      requireEntryStaticGraphFreeOfRuntime(
        [
          emittedChunk(
            'islands/client.js',
            ['\0virtual:open-client-entry'],
            ['islands/mid-a.js'],
            true,
          ),
          emittedChunk('islands/mid-a.js', ['/site/app/mid-a.ts'], ['islands/mid-b.js']),
          emittedChunk('islands/mid-b.js', ['/site/app/mid-b.ts'], [RUNTIME_FILE]),
          emittedChunk(RUNTIME_FILE, ['/site/packages/element/src/index.ts'], []),
        ],
        WORKSPACE_IDENTITY,
      ),
    OpenElementError,
    'statically reaches the shared element runtime',
  );
  expect(error.code).toEqual(ClientBuildErrorCode.ENTRY_STATIC_GRAPH_REACHES_RUNTIME);
});

// ─── F5: ONE element package root in the reachable client graph ─────────
//
// #1544's emitted-chunk guards prove the runtime the generated entry imports
// is homed in the shared chunk. They cannot see a package that vendored its
// own nested runtime copy: that copy groups by its own root and ships a
// second runtime instance. The plugin hook runs on the parsed graph and fails
// closed on the second root, naming both roots and the introducing import.

type ModuleParsedInfo = { id: string; importers: readonly string[] };
type BuildEndContext = {
  getModuleIds(): Iterable<string>;
  getModuleInfo(id: string): { importers: readonly string[] } | null;
};

function parsed(plugin: ReturnType<typeof elementRuntimeSingleCopyPlugin>, info: ModuleParsedInfo) {
  (plugin.moduleParsed as unknown as (this: unknown, info: ModuleParsedInfo) => void).call(
    {},
    info,
  );
}

/** Drive the plugin's graph verdict over a fake Rollup module graph. */
function completed(
  plugin: ReturnType<typeof elementRuntimeSingleCopyPlugin>,
  ids: readonly string[],
  importers: Record<string, readonly string[]> = {},
): void {
  const context: BuildEndContext = {
    getModuleIds: () => ids,
    getModuleInfo: (id) => ({ importers: importers[id] ?? [] }),
  };
  (plugin.buildEnd as unknown as (this: BuildEndContext) => void).call(context);
}

async function writeElementCopyTrees(root: string): Promise<void> {
  await writeTree(root, {
    'package.json': JSON.stringify({ name: 'abi-consumer-app' }),
    'src/island.tsx': 'export const x = 1;\n',
    // The primary install, and the copy a component package vendored.
    'node_modules/@openelement/element/package.json': JSON.stringify({
      name: '@openelement/element',
      version: '1.0.0',
    }),
    'node_modules/@openelement/element/src/index.js': 'export const x = 1;\n',
    'node_modules/@acme/leaf-kit/package.json': JSON.stringify({ name: '@acme/leaf-kit' }),
    'node_modules/@acme/leaf-kit/dist/leaf.js': 'export const x = 1;\n',
    'node_modules/@acme/leaf-kit/node_modules/@openelement/element/package.json': JSON.stringify({
      name: '@openelement/element',
      version: '1.0.0',
    }),
    'node_modules/@acme/leaf-kit/node_modules/@openelement/element/src/index.js':
      'export const x = 1;\n',
    // A near-miss package whose name merely starts with the same string.
    'node_modules/@openelement/element-next/package.json': JSON.stringify({
      name: '@openelement/element-next',
      version: '1.0.0',
    }),
    'node_modules/@openelement/element-next/src/index.js': 'export const x = 1;\n',
  });
}

test('elementPackageRootOf anchors installed, nested and workspace copies; null elsewhere', async () => {
  const root = await realpathTemp(mkdtemp(join(tmpdir(), 'oe-element-runtime-')));
  await writeElementCopyTrees(root);
  const primary = join(root, 'node_modules/@openelement/element/src/index.js');
  const nested = join(
    root,
    'node_modules/@acme/leaf-kit/node_modules/@openelement/element/src/index.js',
  );
  expect(elementPackageRootOf(primary)).toEqual(join(root, 'node_modules/@openelement/element'));
  expect(elementPackageRootOf(nested)).toEqual(
    join(root, 'node_modules/@acme/leaf-kit/node_modules/@openelement/element'),
  );
  // Query suffixes are not part of the identity.
  expect(elementPackageRootOf(`${primary}?v=1`)).toEqual(
    join(root, 'node_modules/@openelement/element'),
  );
  // Neither the near-miss package nor plain app source anchors a root.
  expect(
    elementPackageRootOf(join(root, 'node_modules/@openelement/element-next/src/index.js')),
  ).toBeNull();
  expect(elementPackageRootOf(join(root, 'src/island.tsx'))).toBeNull();
  // A workspace layout anchors by the manifest name, not the path shape.
  await writeTree(root, {
    'packages/element/package.json': JSON.stringify({ name: '@openelement/element' }),
    'packages/element/src/index.js': 'export const x = 1;\n',
  });
  expect(elementPackageRootOf(join(root, 'packages/element/src/index.js'))).toEqual(
    join(root, 'packages/element'),
  );
});

test('elementRuntimeSingleCopyPlugin accepts a graph with exactly one element package root', async () => {
  const root = await realpathTemp(mkdtemp(join(tmpdir(), 'oe-element-runtime-')));
  await writeElementCopyTrees(root);
  const plugin = elementRuntimeSingleCopyPlugin();
  expect(plugin.name).toEqual('open:element-runtime-single-copy');
  const primary = join(root, 'node_modules/@openelement/element/src/index.js');
  const runtime = join(
    root,
    'node_modules/@openelement/element/src/internal/compiled/leaf-runtime.js',
  );
  const nearMiss = join(root, 'node_modules/@openelement/element-next/src/index.js');
  parsed(plugin, { id: join(root, 'src/island.tsx'), importers: [] });
  parsed(plugin, { id: primary, importers: [join(root, 'src/island.tsx')] });
  expect(() =>
    completed(plugin, [join(root, 'src/island.tsx'), primary, runtime, nearMiss], {
      [runtime]: [primary],
    }),
  ).not.toThrow();
});

test('elementRuntimeSingleCopyPlugin fails closed on a second element package root', async () => {
  const root = await realpathTemp(mkdtemp(join(tmpdir(), 'oe-element-runtime-')));
  await writeElementCopyTrees(root);
  const primary = join(root, 'node_modules/@openelement/element/src/index.js');
  const nestedRoot = join(root, 'node_modules/@acme/leaf-kit/node_modules/@openelement/element');
  const nested = join(nestedRoot, 'src/index.js');
  const introducing = join(root, 'node_modules/@acme/leaf-kit/dist/leaf.js');
  const plugin = elementRuntimeSingleCopyPlugin();
  parsed(plugin, { id: primary, importers: [] });
  const error = assertThrowsIncludes(
    () => completed(plugin, [primary, nested], { [nested]: [introducing] }),
    OpenElementError,
    'more than one package root',
  );
  expect(error.code).toEqual(ClientBuildErrorCode.ELEMENT_RUNTIME_DUPLICATE_COPY);
  expect(error.phase).toEqual('build');
  // Both roots and the introducing edge are named, so the failure is
  // actionable without a rebuild-and-diff loop.
  expect(error.message).toContain(join(root, 'node_modules/@openelement/element'));
  expect(error.message).toContain(nestedRoot);
  expect(error.message).toContain(introducing);
});
