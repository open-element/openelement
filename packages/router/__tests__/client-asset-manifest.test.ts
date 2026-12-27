import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import { assertRejectsIncludes, assertThrowsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import { OpenElementError } from '@openelement/element';
import { ClientAssetErrorCode } from '../src/internal/error-codes.ts';
import {
  buildClientAssetManifest,
  collectClientBuildChunks,
  findClientEntryStyles,
  packageIslandChunkName,
  readViteClientManifest,
} from '../src/vite/client-asset-manifest.ts';

type BuildInputs = Parameters<typeof buildClientAssetManifest>[0];
type IslandInput = BuildInputs['islands'][number];
type EmitChunk = BuildInputs['chunks'][number];

const ROOT = '/proj';
const MANIFEST = '/proj/dist/client/.vite/manifest.json';
const ENTRY_ID = 'virtual:open-client-entry';
const ENTRY = 'islands/client.js';
const COUNTER = 'app/components/counter.ts';

function joinAssets(overrides: Partial<BuildInputs>) {
  return buildClientAssetManifest({
    root: ROOT,
    base: '/sub/',
    islands: [],
    viteManifest: { [ENTRY_ID]: { file: ENTRY, isEntry: true } },
    chunks: [],
    manifestPath: MANIFEST,
    ...overrides,
  });
}

function localIsland(
  tagName: string,
  file: string,
  options: Partial<IslandInput['entry']> = {},
): IslandInput {
  return {
    entry: { tagName, modulePath: '/' + file, strategy: 'idle', ...options },
    sourceFile: join(ROOT, file),
  };
}

function packageIsland(tagName: string, modulePath: string): IslandInput {
  return { entry: { tagName, modulePath, strategy: 'idle', isPackage: true }, sourceFile: null };
}

function chunk(fileName: string, ...moduleIds: string[]): EmitChunk {
  return { fileName, modules: Object.fromEntries(moduleIds.map((id) => [id, {}])) };
}

function expectJoinError(inputs: Partial<BuildInputs>, code: string, ...candidates: string[]) {
  const error = assertThrowsIncludes(() => joinAssets(inputs), OpenElementError);
  expect(error.code).toBe(code);
  for (const candidate of candidates) expect(error.message).toContain(candidate);
}

test('a nested-root CSS entry must match the emitted virtual facade and file', () => {
  const root = join(process.cwd(), 'nested-client-root');
  const facade = { fileName: ENTRY, facadeModuleId: '\0' + ENTRY_ID, isEntry: true };
  const css = ['assets/client-Ab12.css'];
  const manifest = { ['../' + ENTRY_ID]: { file: ENTRY, css, isEntry: true } };
  expect(findClientEntryStyles(manifest, MANIFEST, { root, chunks: [facade] })).toEqual(css);
  expect(findClientEntryStyles(manifest, MANIFEST, { root, chunks: [] })).toEqual([]);
  expect(
    findClientEntryStyles(manifest, MANIFEST, {
      root,
      chunks: [{ ...facade, fileName: 'islands/other.js' }],
    }),
  ).toEqual([]);
});

test('a required Vite manifest reports missing and malformed reads', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-client-manifest-'));
  onTestFinished(() => rm(dir, { recursive: true, force: true }));
  const path = join(dir, 'manifest.json');
  const missing = await assertRejectsIncludes(
    () => readViteClientManifest(path),
    OpenElementError,
    path,
  );
  expect(missing.code).toBe(ClientAssetErrorCode.MANIFEST_READ);
  expect(missing.message).toContain('reason:');

  await writeFile(path, '{ not json');
  const malformed = await assertRejectsIncludes(
    () => readViteClientManifest(path),
    OpenElementError,
    path,
  );
  expect(malformed.code).toBe(ClientAssetErrorCode.MANIFEST_MALFORMED);

  const manifest = { [ENTRY_ID]: { file: ENTRY } };
  await writeFile(path, JSON.stringify(manifest));
  expect(await readViteClientManifest(path)).toEqual(manifest);
});

test('a required client entry rejects lookalikes, absence and ambiguity in either record order', () => {
  const islands = [localIsland('open-counter', COUNTER)];
  const fake = { 'app/_client/open-client-entry.ts': { file: 'islands/not-the-entry.js' } };
  const client = { [ENTRY_ID]: { file: ENTRY, isEntry: true } };
  expect(joinAssets({ viteManifest: { ...fake, ...client } }).entry).toBe('/sub/client/' + ENTRY);
  expectJoinError(
    { islands, viteManifest: fake },
    ClientAssetErrorCode.ENTRY_MISSING,
    MANIFEST,
    ENTRY_ID,
  );
  expectJoinError({ viteManifest: {} }, ClientAssetErrorCode.ENTRY_MISSING, MANIFEST, ENTRY_ID);

  const second = 'islands/client-2.js';
  const resolved = { ['\0' + ENTRY_ID]: { file: second } };
  for (const viteManifest of [
    { ...client, ...resolved },
    { ...resolved, ...client },
  ]) {
    expectJoinError(
      { islands, viteManifest },
      ClientAssetErrorCode.ENTRY_AMBIGUOUS,
      MANIFEST,
      ENTRY,
      second,
    );
  }
});

test('the asset join preserves delivery identity, strategy and distinct resource groups', () => {
  const pair = 'islands/pair-Xy34zw.js';
  const theme = 'app/components/theme.ts';
  const helper = 'islands/first.js';
  const nested = 'islands/nested.js';
  const asset = 'assets/app.css';
  const result = joinAssets({
    islands: [
      localIsland('open-counter', COUNTER, {
        tags: ['open-counter', 'open-counter-panel'],
        exportNames: { 'open-counter': 'OpenCounter' },
        strategy: 'load',
      }),
      localIsland('open-theme', theme, { strategy: 'visible' }),
    ],
    viteManifest: {
      [ENTRY_ID]: { file: ENTRY, isEntry: true },
      [COUNTER]: { file: pair },
      'shared-a': { file: nested },
      'shared-b': { file: helper },
      'app.css': { file: asset },
    },
    chunks: collectClientBuildChunks([
      { output: [] },
      {
        output: [
          {
            type: 'chunk',
            fileName: ENTRY,
            imports: [helper, helper, ENTRY, 'https://cdn.example.test/missing.js', asset],
            dynamicImports: [pair],
          },
          { type: 'chunk', ...chunk(pair, join(ROOT, COUNTER), join(ROOT, theme)) },
          { type: 'chunk', fileName: helper, imports: [nested] },
          { type: 'chunk', fileName: nested },
          { type: 'asset', fileName: asset },
        ],
      },
    ]),
    styleFileNames: ['assets/theme.css', 'assets/base.css', 'assets/base.css'],
  });
  expect(result).toEqual({
    entry: '/sub/client/' + ENTRY,
    entryPreloads: ['/sub/client/' + helper],
    islands: {
      'open-counter': { file: '/sub/client/' + pair, strategy: 'load', preload: true },
      'open-counter-panel': { file: '/sub/client/' + pair, strategy: 'load', preload: true },
      'open-theme': { file: '/sub/client/' + pair, strategy: 'visible' },
    },
    shared: ['/sub/client/' + helper, '/sub/client/' + nested],
    styles: ['/sub/client/assets/base.css', '/sub/client/assets/theme.css'],
  });
  expect(collectClientBuildChunks({ kind: 'watch' })).toEqual([]);
});

test('the local island join uses its Vite source record before the client entry fallback', () => {
  const island = localIsland('open-counter', COUNTER);
  const file = 'islands/unrelated-hash.js';
  const published = joinAssets({
    islands: [island],
    viteManifest: { [ENTRY_ID]: { file: ENTRY }, [COUNTER]: { file } },
  });
  expect(published.islands['open-counter']).toEqual({
    file: '/sub/client/' + file,
    strategy: 'idle',
  });
  expect(joinAssets({ islands: [island] }).islands['open-counter'].file).toBe(
    '/sub/client/' + ENTRY,
  );
});

test('delivery tags have one owner, even across aliases or identical records', () => {
  const counter = localIsland('open-counter', COUNTER);
  expectJoinError(
    { islands: [counter, counter] },
    ClientAssetErrorCode.ISLAND_TAG_DUPLICATE,
    'open-counter',
  );
  const aliasOwner = localIsland('open-counter', COUNTER, {
    tags: ['open-counter', 'open-panel'],
    strategy: 'load',
  });
  expectJoinError(
    {
      islands: [
        aliasOwner,
        localIsland('open-panel', 'app/components/panel.ts', { strategy: 'visible' }),
      ],
    },
    ClientAssetErrorCode.ISLAND_TAG_DUPLICATE,
    'open-panel',
    COUNTER,
    'app/components/panel.ts',
  );
});

test('package identity matches a complete path segment and rejects missing or ambiguous modules', () => {
  const identity = 'widget.js';
  const file = 'islands/capability.js';
  const candidate = '/proj/node_modules/@oe/ui/widget.js';
  const islands = [packageIsland('open-widget', identity)];
  expect(joinAssets({ islands, chunks: [chunk(file, candidate)] }).islands['open-widget']).toEqual({
    file: '/sub/client/' + file,
    strategy: 'idle',
  });

  for (const chunks of [
    [],
    [chunk(file, '/proj/node_modules/@oe/ui/my-widget.js')],
    [chunk(file, '/proj/node_modules/@oe/ui/widget/extra.js')],
  ]) {
    expectJoinError(
      { islands, chunks },
      ClientAssetErrorCode.ISLAND_UNMAPPED,
      'open-widget',
      identity,
    );
  }

  const other = '/proj/node_modules/@other/ui/widget.js';
  expectJoinError(
    { islands, chunks: [chunk(file, candidate), chunk('islands/other.js', other)] },
    ClientAssetErrorCode.ISLAND_IDENTITY_AMBIGUOUS,
    identity,
    candidate,
    other,
  );
});

test('package chunk grouping follows the same extension-insensitive module identity', () => {
  const source = '/proj/node_modules/@oe/ui/widget.js';
  const identity = '@oe/ui/widget';
  const first = { tagName: 'open-widget', identity };
  expect(packageIslandChunkName(source, [first])).toBe('island-open-widget');
  expect(packageIslandChunkName(source + '?commonjs-exports', [first])).toBe('island-open-widget');
  expect(
    packageIslandChunkName('/proj/node_modules/@oe/ui/other/widget.js', [first]),
  ).toBeUndefined();
  expect(packageIslandChunkName('/proj/app/components/counter.ts', [first])).toBeUndefined();
  expect(packageIslandChunkName(source, [first, { tagName: 'open-panel', identity }])).toBe(
    'island-open-widget',
  );
  const error = assertThrowsIncludes(
    () => packageIslandChunkName(source, [first, { tagName: 'open-other', identity: 'ui/widget' }]),
    OpenElementError,
  );
  expect(error.code).toBe(ClientAssetErrorCode.ISLAND_IDENTITY_AMBIGUOUS);
});

test('declared package aliases join one normalized build-resolved id and reject lookalikes', () => {
  const primary = '@oe/widget-pkg/widget';
  const alias = '@oe/widget-pkg/panel';
  const moduleId = '/proj/node_modules/@oe/widget-pkg/dist/widget.mjs';
  const primaryIsland = packageIsland('open-widget', primary);
  const islands = [primaryIsland, packageIsland('open-panel', alias)];
  const file = 'islands/capability.js';
  const resolvedIslandModuleIds = new Map([
    [primary, moduleId + '?commonjs-entry'],
    [alias, moduleId],
  ]);
  const assets = joinAssets({ islands, chunks: [chunk(file, moduleId)], resolvedIslandModuleIds });
  expect(assets.islands).toEqual({
    'open-widget': { file: '/sub/client/' + file, strategy: 'idle' },
    'open-panel': { file: '/sub/client/' + file, strategy: 'idle' },
  });

  for (const lookalike of [
    moduleId.replace('.mjs', '.cjs'),
    '/proj/node_modules/@oe/widget-pkg/widget.js',
  ]) {
    expectJoinError(
      { islands: [primaryIsland], chunks: [chunk(file, lookalike)], resolvedIslandModuleIds },
      ClientAssetErrorCode.ISLAND_UNMAPPED,
      primary,
      moduleId,
    );
  }
});
