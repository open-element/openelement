import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { expect, test } from 'vitest';
import { assertRejectsIncludes, assertThrowsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import { join } from 'node:path';
import {
  buildClientAssetManifest,
  collectClientBuildChunks,
  findClientEntryFile,
  findClientEntryStyles,
  moduleIdentityMatches,
  packageIslandChunkName,
  readViteClientManifest,
} from '../src/vite/client-asset-manifest.ts';
import { OpenElementError } from '@openelement/element';
import { ClientAssetErrorCode } from '../src/internal/error-codes.ts';
import {
  EMPTY_CLIENT_ASSET_MANIFEST,
  serializeClientAssetsModule,
} from '@openelement/protocol/client-assets';
import type { ClientIslandDeliveryEntry } from '../src/vite/internal/ssg/delivery.ts';

function island(overrides: Partial<ClientIslandDeliveryEntry> = {}): ClientIslandDeliveryEntry {
  return {
    tagName: 'open-counter',
    modulePath: '/app/islands/counter.ts',
    strategy: 'idle',
    ...overrides,
  };
}

const ROOT = '/proj';
const MANIFEST_PATH = '/proj/dist/client/.vite/manifest.json';
const ENTRY_MANIFEST = {
  'virtual:open-client-entry': { file: 'islands/client.js', isEntry: true },
};

test('findClientEntryFile reads the virtual client entry from the build manifest', () => {
  expect(
    findClientEntryFile({
      'virtual:open-client-entry': { file: 'islands/client.js', isEntry: true },
      'app/islands/counter.ts': { file: 'islands/island-counter-Ab12.js', name: 'island-counter' },
    }),
  ).toEqual('islands/client.js');
  // Position-independent: the entry record wins wherever its key sits —
  // unrelated keys never shadow it and it never shadows them.
  expect(
    findClientEntryFile({
      'app/islands/counter.ts': { file: 'islands/island-counter-Ab12.js' },
      'virtual:open-client-entry': { file: 'islands/client.js', isEntry: true },
    }),
  ).toEqual('islands/client.js');
  expect(findClientEntryFile({ 'app/islands/counter.ts': { file: 'islands/x.js' } })).toEqual(null);
});

test('findClientEntryFile ignores a lookalike path that merely contains the virtual id (S3-08)', () => {
  // The retired identity rule was a substring match (`includes('open-client-entry')`),
  // so an ordinary project module whose path spells the virtual id claimed the
  // entry. Identity is exact now: the lookalike is an ordinary record.
  expect(
    findClientEntryFile({
      'app/_client/open-client-entry.ts': { file: 'islands/not-the-entry.js' },
    }),
  ).toEqual(null);
  expect(
    findClientEntryFile({
      'app/_client/open-client-entry.ts': { file: 'islands/not-the-entry.js' },
      'virtual:open-client-entry': { file: 'islands/client.js', isEntry: true },
    }),
  ).toEqual('islands/client.js');
});

test('root-relative client CSS rows must match the emitted virtual facade', () => {
  const root = join(process.cwd(), 'nested-client-root');
  const file = 'islands/client.js';
  const chunk = { fileName: file, facadeModuleId: '\0virtual:open-client-entry', isEntry: true };
  const css = ['assets/client-Ab12.css'];
  const manifest = { '../virtual:open-client-entry': { file, css, isEntry: true } };
  expect(findClientEntryStyles(manifest, MANIFEST_PATH, { root, chunks: [chunk] })).toEqual(css);
  expect(findClientEntryStyles(manifest, MANIFEST_PATH, { root, chunks: [] })).toEqual([]);
  expect(
    findClientEntryStyles(manifest, MANIFEST_PATH, {
      root,
      chunks: [{ ...chunk, fileName: 'islands/other.js' }],
    }),
  ).toEqual([]);
});

test('findClientEntryFile fails closed when several records claim the client entry', () => {
  // Object.entries follows JSON insertion order, which the manifest writer
  // is free to change between builds — a first-hit pick would make the
  // shipped entry depend on that order. Two claiming records are ambiguous
  // in EITHER order, and the failure names every candidate. The two
  // legitimate spellings are the virtual id and its resolved `\0` form.
  const records = (order: 'virtual-first' | 'resolved-first') =>
    order === 'virtual-first'
      ? {
          'virtual:open-client-entry': { file: 'islands/client.js', isEntry: true },
          '\0virtual:open-client-entry': { file: 'islands/client-2.js' },
        }
      : {
          '\0virtual:open-client-entry': { file: 'islands/client-2.js' },
          'virtual:open-client-entry': { file: 'islands/client.js', isEntry: true },
        };
  for (const order of ['virtual-first', 'resolved-first'] as const) {
    const error = assertThrowsIncludes(
      () => findClientEntryFile(records(order), MANIFEST_PATH),
      OpenElementError,
    );
    expect(error.code).toEqual(ClientAssetErrorCode.ENTRY_AMBIGUOUS);
    expect(
      error.message.includes('islands/client.js') && error.message.includes('islands/client-2.js'),
      `error names every candidate entry: ${error.message}`,
    ).toBeTruthy();
    expect(
      error.message.includes(MANIFEST_PATH),
      `error names the manifest: ${error.message}`,
    ).toBeTruthy();
  }
});

test('buildClientAssetManifest fails when the manifest records several client entries', () => {
  // The builder's join must not depend on key order either: the ambiguity
  // fails Phase 2 before any island is resolved.
  const error = assertThrowsIncludes(
    () =>
      buildClientAssetManifest({
        root: ROOT,
        base: '/',
        islands: [{ entry: island(), sourceFile: join(ROOT, 'app/islands/counter.ts') }],
        viteManifest: {
          'virtual:open-client-entry': { file: 'islands/client.js', isEntry: true },
          '\0virtual:open-client-entry': { file: 'islands/client-2.js', isEntry: true },
        },
        chunks: [],
        manifestPath: MANIFEST_PATH,
      }),
    OpenElementError,
  );
  expect(error.code).toEqual(ClientAssetErrorCode.ENTRY_AMBIGUOUS);
});

test('readViteClientManifest fails closed when the manifest is missing', async () => {
  const error = await assertRejectsIncludes(
    () => readViteClientManifest(join('/nonexistent', 'manifest.json')),
    OpenElementError,
  );
  expect(error.code).toEqual(ClientAssetErrorCode.MANIFEST_READ);
  // The failure names the manifest path and the reason.
  expect(
    error.message.includes(join('/nonexistent', 'manifest.json')),
    `error must carry the manifest path, got: ${error.message}`,
  ).toBeTruthy();
  expect(
    error.message.includes('reason:'),
    `error must carry the failure reason: ${error.message}`,
  ).toBeTruthy();
});

test('readViteClientManifest fails closed when the manifest is corrupted', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-'));
  try {
    const path = join(dir, 'manifest.json');
    await writeFile(path, '{ not json');
    const error = await assertRejectsIncludes(() => readViteClientManifest(path), OpenElementError);
    expect(error.code).toEqual(ClientAssetErrorCode.MANIFEST_MALFORMED);
    expect(
      error.message.includes(path),
      `error must carry the manifest path: ${error.message}`,
    ).toBeTruthy();
    // A valid manifest still parses.
    await writeFile(path, JSON.stringify({ entry: { file: 'islands/client.js' } }));
    const manifest = await readViteClientManifest(path);
    expect(manifest).toEqual({ entry: { file: 'islands/client.js' } });
  } finally {
    await rm(dir, { recursive: true });
  }
});

test('collectClientBuildChunks keeps chunk outputs and skips assets/watchers', () => {
  const chunks = collectClientBuildChunks({
    output: [
      {
        type: 'chunk',
        fileName: 'islands/client.js',
        facadeModuleId: '\0virtual:entry',
        modules: {},
      },
      { type: 'asset', fileName: 'islands/style.css' },
      {
        type: 'chunk',
        fileName: 'islands/island-counter-Ab12.js',
        modules: { '/proj/app/islands/counter.ts': {} },
      },
    ],
  });
  expect(chunks.length).toEqual(2);
  expect(chunks[0].fileName).toEqual('islands/client.js');
  expect(chunks[1].facadeModuleId).toEqual(undefined);
  // Watcher results (no output array) and plain garbage contribute nothing.
  expect(collectClientBuildChunks({ kind: 'watch' })).toEqual([]);
  expect(collectClientBuildChunks(undefined)).toEqual([]);
  expect(
    collectClientBuildChunks([{ output: [] }, { output: [{ type: 'chunk', fileName: 'a.js' }] }])
      .length,
  ).toEqual(1);
});

test('buildClientAssetManifest maps islands by Rollup module id, not by output file name', () => {
  const manifest = buildClientAssetManifest({
    root: ROOT,
    base: '/',
    islands: [
      {
        entry: island({ strategy: 'load' }),
        sourceFile: join(ROOT, 'app/islands/counter.ts'),
      },
    ],
    viteManifest: {
      'virtual:open-client-entry': { file: 'islands/client.js', isEntry: true },
      'app/islands/counter.ts': {
        file: 'islands/island-counter-Ab12cd.js',
        name: 'island-counter',
      },
    },
    chunks: [
      {
        fileName: 'islands/island-counter-Ab12cd.js',
        facadeModuleId: '/proj/app/islands/counter.ts',
        modules: { '/proj/app/islands/counter.ts': {} },
      },
      { fileName: 'islands/client.js', modules: {} },
    ],
    manifestPath: MANIFEST_PATH,
  });
  expect(manifest.entry).toEqual('/client/islands/client.js');
  expect(manifest.islands['open-counter']).toEqual({
    file: '/client/islands/island-counter-Ab12cd.js',
    strategy: 'load',
    preload: true,
  });
  expect(manifest.shared).toEqual([]);
  expect(manifest.styles).toEqual([]);
});

test('bootstrap preload URLs are direct, emitted, deduplicated static imports', () => {
  const entry = 'islands/client.js';
  const helper = 'islands/first.js';
  const nested = 'islands/nested.js';
  const island = 'islands/dynamic.js';
  const chunks = collectClientBuildChunks({
    output: [
      {
        type: 'chunk',
        fileName: entry,
        imports: [helper, helper, entry, 'https://cdn.example.test/missing.js', 'style.css'],
        dynamicImports: [island],
      },
      { type: 'chunk', fileName: helper, imports: [nested] },
      { type: 'chunk', fileName: nested },
      { type: 'chunk', fileName: island },
      { type: 'asset', fileName: 'style.css' },
    ],
  });
  const manifest = buildClientAssetManifest({
    root: ROOT,
    base: '/sub/',
    islands: [],
    viteManifest: { 'virtual:open-client-entry': { file: entry, isEntry: true } },
    chunks,
    manifestPath: MANIFEST_PATH,
  });
  expect(manifest.entryPreloads).toEqual(['/sub/client/islands/first.js']);
});

test('buildClientAssetManifest maps the emitted style assets to sorted preload URLs', () => {
  // ADR-0164: the client build's style-asset emissions become the manifest's
  // `styles` field — base-prefixed, deduplicated, sorted (the field is a
  // preloadable URL set, so its order is canonical, never emission order).
  const manifest = buildClientAssetManifest({
    root: ROOT,
    base: '/',
    islands: [
      {
        entry: island({ strategy: 'load' }),
        sourceFile: join(ROOT, 'app/islands/counter.ts'),
      },
    ],
    viteManifest: {
      'virtual:open-client-entry': { file: 'islands/client.js', isEntry: true },
      'app/islands/counter.ts': { file: 'islands/island-counter-Ab12cd.js' },
    },
    chunks: [
      {
        fileName: 'islands/island-counter-Ab12cd.js',
        facadeModuleId: '/proj/app/islands/counter.ts',
        modules: { '/proj/app/islands/counter.ts': {} },
      },
      { fileName: 'islands/client.js', modules: {} },
    ],
    manifestPath: MANIFEST_PATH,
    styleFileNames: [
      'assets/open-search-4f7a2b9c1d0e.css',
      'assets/open-layout-9e8b7c6d5f4a.css',
      // A duplicate record folds: the URL set is the deduplicated view.
      'assets/open-layout-9e8b7c6d5f4a.css',
    ],
  });
  expect(manifest.styles).toEqual([
    '/client/assets/open-layout-9e8b7c6d5f4a.css',
    '/client/assets/open-search-4f7a2b9c1d0e.css',
  ]);
});

test('buildClientAssetManifest keeps island identity when islands share one chunk', () => {
  // Two islands, one shared chunk: the Rollup module metadata maps BOTH
  // module ids into the same chunk file — no filename parsing.
  const sharedChunk = {
    fileName: 'islands/pair-Xy34zw.js',
    modules: {
      '/proj/app/islands/counter.ts': {},
      '/proj/app/islands/theme.ts': {},
    },
  };
  const manifest = buildClientAssetManifest({
    root: ROOT,
    base: '/',
    islands: [
      { entry: island(), sourceFile: join(ROOT, 'app/islands/counter.ts') },
      {
        entry: island({
          tagName: 'open-theme',
          modulePath: '/app/islands/theme.ts',
          strategy: 'visible',
        }),
        sourceFile: join(ROOT, 'app/islands/theme.ts'),
      },
    ],
    viteManifest: {
      'virtual:open-client-entry': { file: 'islands/client.js', isEntry: true },
      'app/islands/counter.ts': { file: 'islands/pair-Xy34zw.js' },
    },
    chunks: [sharedChunk, { fileName: 'islands/client.js', modules: {} }],
    manifestPath: MANIFEST_PATH,
  });
  expect(manifest.islands['open-counter']).toEqual({
    file: '/client/islands/pair-Xy34zw.js',
    strategy: 'idle',
  });
  expect(manifest.islands['open-theme']).toEqual({
    file: '/client/islands/pair-Xy34zw.js',
    strategy: 'visible',
  });
  expect('preload' in manifest.islands['open-counter']).toEqual(false);
  expect(manifest.shared).toEqual([]);
});

test('buildClientAssetManifest falls back to the Vite manifest source key', () => {
  // No Rollup metadata carried the module id (chunk metadata unavailable);
  // the build manifest's source key still resolves the island hash-agnostically.
  const manifest = buildClientAssetManifest({
    root: ROOT,
    base: '/app/',
    islands: [{ entry: island(), sourceFile: join(ROOT, 'app/islands/counter.ts') }],
    viteManifest: {
      'virtual:open-client-entry': { file: 'islands/client.js', isEntry: true },
      'app/islands/counter.ts': { file: 'islands/island-counter-Qr56.js' },
    },
    chunks: [],
    manifestPath: MANIFEST_PATH,
  });
  expect(manifest.entry).toEqual('/app/client/islands/client.js');
  expect(manifest.islands['open-counter'].file).toEqual(
    '/app/client/islands/island-counter-Qr56.js',
  );
});

test('buildClientAssetManifest matches package islands by exact module identity', () => {
  // Declared specifiers are extensionless; emitted ids carry the extension —
  // the segment-boundary identity rule bridges exactly that difference.
  const manifest = buildClientAssetManifest({
    root: ROOT,
    base: '/',
    islands: [
      {
        entry: island({
          tagName: 'open-callout',
          modulePath: 'open-callout.js',
          isPackage: true,
          strategy: 'idle',
        }),
        sourceFile: null,
      },
    ],
    viteManifest: {
      'virtual:open-client-entry': { file: 'islands/client.js', isEntry: true },
    },
    chunks: [
      {
        fileName: 'islands/island-open-callout-Zz00.js',
        modules: {
          '/proj/node_modules/@acme/ui/open-callout.js': {},
        },
      },
      { fileName: 'islands/client.js', modules: {} },
    ],
    manifestPath: MANIFEST_PATH,
  });
  expect(manifest.islands['open-callout'].file).toEqual(
    '/client/islands/island-open-callout-Zz00.js',
  );
});

test('buildClientAssetManifest does not substring-match a package island identity', () => {
  // A lookalike file (`my-open-callout.js`) must never satisfy the identity
  // `open-callout.js` — the old substring first-hit shipped the wrong file.
  const error = assertThrowsIncludes(
    () =>
      buildClientAssetManifest({
        root: ROOT,
        base: '/',
        islands: [
          {
            entry: island({
              tagName: 'open-callout',
              modulePath: 'open-callout.js',
              isPackage: true,
            }),
            sourceFile: null,
          },
        ],
        viteManifest: {
          'virtual:open-client-entry': { file: 'islands/client.js', isEntry: true },
        },
        chunks: [
          {
            fileName: 'islands/island-open-callout-Zz00.js',
            modules: {
              '/proj/node_modules/@acme/ui/my-open-callout.js': {},
            },
          },
        ],
        manifestPath: MANIFEST_PATH,
      }),
    OpenElementError,
  );
  expect(error.code).toEqual(ClientAssetErrorCode.ISLAND_UNMAPPED);
  expect(
    error.message.includes('open-callout'),
    `error must carry the island identity: ${error.message}`,
  ).toBeTruthy();
});

test('buildClientAssetManifest maps delivery tags and export names onto one asset', () => {
  const manifest = buildClientAssetManifest({
    root: ROOT,
    base: '/',
    islands: [
      {
        entry: island({
          tagName: 'open-card',
          tags: ['open-card', 'open-card-panel'],
          exportNames: { 'open-card': 'OpenCard' },
        }),
        sourceFile: join(ROOT, 'app/islands/card.ts'),
      },
    ],
    viteManifest: {
      'virtual:open-client-entry': { file: 'islands/client.js', isEntry: true },
      'app/islands/card.ts': { file: 'islands/island-card-AA11.js' },
    },
    chunks: [
      {
        fileName: 'islands/island-card-AA11.js',
        modules: { '/proj/app/islands/card.ts': {} },
      },
    ],
    manifestPath: MANIFEST_PATH,
  });
  expect(manifest.islands['open-card']).toEqual(manifest.islands['open-card-panel']);
});

// ─── Fail-closed: delivery-tag ownership is one-to-one ─────────────────

test('a delivery tag claimed by two islands fails even when both would ship the same asset', () => {
  // Same module, same chunk, same strategy — the duplicate is still a
  // duplicate: "the same answer twice" is not ownership, and a silent
  // overwrite would make the winner depend on the island list's order.
  const error = assertThrowsIncludes(
    () =>
      buildClientAssetManifest({
        root: ROOT,
        base: '/',
        islands: [
          { entry: island(), sourceFile: join(ROOT, 'app/islands/counter.ts') },
          {
            entry: island({ modulePath: '/app/islands/counter.ts' }),
            sourceFile: join(ROOT, 'app/islands/counter.ts'),
          },
        ],
        viteManifest: {
          'virtual:open-client-entry': { file: 'islands/client.js', isEntry: true },
          'app/islands/counter.ts': { file: 'islands/island-counter-Ab12.js' },
        },
        chunks: [
          {
            fileName: 'islands/island-counter-Ab12.js',
            modules: { '/proj/app/islands/counter.ts': {} },
          },
        ],
        manifestPath: MANIFEST_PATH,
      }),
    OpenElementError,
  );
  expect(error.code).toEqual(ClientAssetErrorCode.ISLAND_TAG_DUPLICATE);
  expect(
    error.message.includes('open-counter'),
    `error names the contested tag: ${error.message}`,
  ).toBeTruthy();
});

test('a delivery tag claimed by two islands fails across alias lists and strategies', () => {
  // open-card-panel is delivered by open-card's alias list AND declared by
  // another island with a different strategy and chunk — the claim itself
  // fails, whatever asset or strategy each side would resolve to.
  const error = assertThrowsIncludes(
    () =>
      buildClientAssetManifest({
        root: ROOT,
        base: '/',
        islands: [
          {
            entry: island({
              tagName: 'open-card',
              modulePath: '/app/islands/card.ts',
              tags: ['open-card', 'open-card-panel'],
              strategy: 'load',
            }),
            sourceFile: join(ROOT, 'app/islands/card.ts'),
          },
          {
            entry: island({
              tagName: 'open-card-panel',
              modulePath: '/app/islands/panel.ts',
              strategy: 'visible',
            }),
            sourceFile: join(ROOT, 'app/islands/panel.ts'),
          },
        ],
        viteManifest: {
          'virtual:open-client-entry': { file: 'islands/client.js', isEntry: true },
          'app/islands/card.ts': { file: 'islands/island-card-AA11.js' },
          'app/islands/panel.ts': { file: 'islands/island-panel-BB22.js' },
        },
        chunks: [
          {
            fileName: 'islands/island-card-AA11.js',
            modules: { '/proj/app/islands/card.ts': {} },
          },
          {
            fileName: 'islands/island-panel-BB22.js',
            modules: { '/proj/app/islands/panel.ts': {} },
          },
        ],
        manifestPath: MANIFEST_PATH,
      }),
    OpenElementError,
  );
  expect(error.code).toEqual(ClientAssetErrorCode.ISLAND_TAG_DUPLICATE);
  expect(
    error.message.includes('open-card-panel') &&
      error.message.includes('/app/islands/card.ts') &&
      error.message.includes('/app/islands/panel.ts'),
    `error names the tag and both claimants: ${error.message}`,
  ).toBeTruthy();
});

test('buildClientAssetManifest lists shared chunks sorted, excluding entry and island chunks', () => {
  const manifest = buildClientAssetManifest({
    root: ROOT,
    base: '/',
    islands: [{ entry: island(), sourceFile: join(ROOT, 'app/islands/counter.ts') }],
    viteManifest: {
      'virtual:open-client-entry': { file: 'islands/client.js', isEntry: true },
      'app/islands/counter.ts': { file: 'islands/island-counter-BB22.js' },
      'node_modules/.pnpm/preact@10/dist.js': { file: 'islands/preact-CC33.js' },
      'node_modules/.pnpm/lit@3/core.js': { file: 'islands/lit-runtime-DD44.js' },
      'app/styles.css': { file: 'assets/styles-EE55.css' },
    },
    chunks: [
      {
        fileName: 'islands/island-counter-BB22.js',
        modules: { '/proj/app/islands/counter.ts': {} },
      },
    ],
    manifestPath: MANIFEST_PATH,
  });
  expect(manifest.shared).toEqual([
    '/client/islands/lit-runtime-DD44.js',
    '/client/islands/preact-CC33.js',
  ]);
});

test('buildClientAssetManifest falls back to the entry chunk when an island has no chunk', () => {
  const manifest = buildClientAssetManifest({
    root: ROOT,
    base: '/',
    islands: [{ entry: island(), sourceFile: join(ROOT, 'app/islands/counter.ts') }],
    viteManifest: {
      'virtual:open-client-entry': { file: 'islands/client.js', isEntry: true },
    },
    chunks: [{ fileName: 'islands/client.js', modules: {} }],
    manifestPath: MANIFEST_PATH,
  });
  expect(manifest.islands['open-counter'].file).toEqual('/client/islands/client.js');
});

// ─── Fail-closed: the manifest the join requires (#1471, alpha6 T1) ─────

test('buildClientAssetManifest fails when the manifest records no client entry', () => {
  // An admitted island with no "virtual:open-client-entry" record: Phase 2
  // fails instead of shipping entry: '' and dropping the island silently.
  const error = assertThrowsIncludes(
    () =>
      buildClientAssetManifest({
        root: ROOT,
        base: '/',
        islands: [{ entry: island(), sourceFile: join(ROOT, 'app/islands/counter.ts') }],
        viteManifest: {
          'app/islands/counter.ts': { file: 'islands/island-counter-Ab12.js' },
        },
        chunks: [],
        manifestPath: MANIFEST_PATH,
      }),
    OpenElementError,
  );
  expect(error.code).toEqual(ClientAssetErrorCode.ENTRY_MISSING);
  expect(
    error.message.includes(MANIFEST_PATH),
    `error names the manifest: ${error.message}`,
  ).toBeTruthy();
  expect(
    error.message.includes('virtual:open-client-entry'),
    `error names the missing record: ${error.message}`,
  ).toBeTruthy();
});

test('enhanced-forms-only fails when the manifest records no client entry', () => {
  // #569: an island-free app with data-open-enhance forms still needs the
  // client entry — its absence fails instead of shipping entry: ''.
  const error = assertThrowsIncludes(
    () =>
      buildClientAssetManifest({
        root: ROOT,
        base: '/',
        islands: [],
        viteManifest: {},
        chunks: [],
        manifestPath: MANIFEST_PATH,
      }),
    OpenElementError,
  );
  expect(error.code).toEqual(ClientAssetErrorCode.ENTRY_MISSING);
  expect(
    error.message.includes(MANIFEST_PATH),
    `error names the manifest: ${error.message}`,
  ).toBeTruthy();
});

test('admitted island without a chunk mapping fails instead of being dropped', () => {
  // The old code `continue`d past an island whose identity mapped to no
  // emitted module (and no entry fallback) — now the island identity and
  // the reason are named and Phase 2 fails.
  const error = assertThrowsIncludes(
    () =>
      buildClientAssetManifest({
        root: ROOT,
        base: '/',
        islands: [
          {
            entry: island({
              tagName: 'open-callout',
              modulePath: '@acme/ui/open-callout',
              isPackage: true,
            }),
            sourceFile: null,
          },
        ],
        viteManifest: {
          'virtual:open-client-entry': { file: 'islands/client.js', isEntry: true },
        },
        chunks: [{ fileName: 'islands/client.js', modules: {} }],
        manifestPath: MANIFEST_PATH,
      }),
    OpenElementError,
  );
  expect(error.code).toEqual(ClientAssetErrorCode.ISLAND_UNMAPPED);
  expect(
    error.message.includes('open-callout'),
    `error carries the island identity: ${error.message}`,
  ).toBeTruthy();
  expect(
    error.message.includes('@acme/ui/open-callout'),
    `error carries the declared identity: ${error.message}`,
  ).toBeTruthy();
});

// ─── Fail-closed: package island identity is exact (#1471, alpha6 T2) ───

test('two packages shipping the same-named relative module fail as ambiguous', () => {
  // @acme/ui and @other/ui both declare `open-callout.js`; the graph emits
  // both files. Neither island can claim one of them — the build fails
  // naming the identity and every candidate module.
  const error = assertThrowsIncludes(
    () =>
      buildClientAssetManifest({
        root: ROOT,
        base: '/',
        islands: [
          {
            entry: island({
              tagName: 'open-a',
              modulePath: 'open-callout.js',
              isPackage: true,
            }),
            sourceFile: null,
          },
          {
            entry: island({
              tagName: 'open-b',
              modulePath: 'open-callout.js',
              isPackage: true,
            }),
            sourceFile: null,
          },
        ],
        viteManifest: {
          'virtual:open-client-entry': { file: 'islands/client.js', isEntry: true },
        },
        chunks: [
          {
            fileName: 'islands/island-open-a-Aa11.js',
            modules: { '/proj/node_modules/@acme/ui/open-callout.js': {} },
          },
          {
            fileName: 'islands/island-open-b-Bb22.js',
            modules: { '/proj/node_modules/@other/ui/open-callout.js': {} },
          },
        ],
        manifestPath: MANIFEST_PATH,
      }),
    OpenElementError,
  );
  expect(error.code).toEqual(ClientAssetErrorCode.ISLAND_IDENTITY_AMBIGUOUS);
  expect(
    error.message.includes('open-callout.js'),
    `error carries the declared identity: ${error.message}`,
  ).toBeTruthy();
  expect(
    error.message.includes('@acme/ui/open-callout.js') &&
      error.message.includes('@other/ui/open-callout.js'),
    `error carries every candidate module: ${error.message}`,
  ).toBeTruthy();
});

test('packageIslandChunkName groups by the same identity rule the resolver joins on', () => {
  const islands = [{ tagName: 'open-callout', identity: '@acme/ui/open-callout' }];
  // Extensionless declared specifier ↔ emitted id with extension.
  expect(packageIslandChunkName('/proj/node_modules/@acme/ui/open-callout.js', islands)).toEqual(
    'island-open-callout',
  );
  // A module at a different path is a different module even when its file
  // name ends with the same basename.
  expect(
    packageIslandChunkName('/proj/node_modules/@acme/ui/other/open-callout.js', islands),
  ).toEqual(undefined);
  // An unrelated module joins no island chunk.
  expect(packageIslandChunkName('/proj/app/islands/counter.ts', islands)).toEqual(undefined);
  // Islands sharing one identity (one capability module, several tags) share
  // the chunk instead of failing it.
  expect(
    packageIslandChunkName('/proj/node_modules/@acme/ui/open-callout.js', [
      { tagName: 'open-a', identity: '@acme/ui/open-callout' },
      { tagName: 'open-b', identity: '@acme/ui/open-callout' },
    ]),
  ).toEqual('island-open-a');
  // Two distinct identities claiming one module fail closed.
  const error = assertThrowsIncludes(
    () =>
      packageIslandChunkName('/proj/node_modules/@acme/ui/open-callout.js', [
        { tagName: 'open-a', identity: 'ui/open-callout' },
        { tagName: 'open-b', identity: '@acme/ui/open-callout' },
      ]),
    OpenElementError,
  );
  expect(error.code).toEqual(ClientAssetErrorCode.ISLAND_IDENTITY_AMBIGUOUS);
});

test('moduleIdentityMatches is segment-exact and extension-insensitive', () => {
  const matches = moduleIdentityMatches;
  expect(
    matches('/proj/node_modules/@acme/ui/open-callout.js', '@acme/ui/open-callout'),
  ).toBeTruthy();
  expect(matches('/proj/node_modules/@acme/ui/open-callout.js', 'open-callout.js')).toBeTruthy();
  expect(matches('/proj/src/open-card.tsx', '/proj/src/open-card.tsx')).toBeTruthy();
  // Segment boundary: a longer basename is a different module.
  expect(
    !matches('/proj/node_modules/@acme/ui/my-open-callout.js', 'open-callout.js'),
  ).toBeTruthy();
  // Path boundary: a longer tail is a different module.
  expect(
    !matches('/proj/node_modules/@acme/ui/open-callout/extra.js', 'open-callout.js'),
  ).toBeTruthy();
  // Query suffixes never leak into the comparison.
  expect(matches('/proj/src/counter.ts?commonjs-exports', 'counter.ts')).toBeTruthy();
});

// ─── Identity from the build's own resolution pass (#1471) ──────────────
//
// The client build resolves every admitted island's declared specifier
// through its own resolver and hands the builder a declared-specifier →
// module-id map. These tests pin the join contract around that map: a
// resolved id present in the emitted graph IS the island's module, a
// resolved id absent from the graph fails closed (even when a lookalike
// module exists), and the exact identity rule still covers direct callers
// that have no build-side resolution pass.

test('a build-resolved module id present in the emitted graph satisfies the join', () => {
  const resolved = new Map([['@oe/widget', '/proj/store/widget-pkg/dist/widget.mjs']]);
  const manifest = buildClientAssetManifest({
    root: ROOT,
    base: '/',
    islands: [
      {
        entry: island({ tagName: 'open-widget', modulePath: '@oe/widget', isPackage: true }),
        sourceFile: null,
      },
    ],
    viteManifest: ENTRY_MANIFEST,
    chunks: [
      {
        fileName: 'islands/island-open-widget-Zz00.js',
        modules: { '/proj/store/widget-pkg/dist/widget.mjs': {} },
      },
      { fileName: 'islands/client.js', modules: {} },
    ],
    manifestPath: MANIFEST_PATH,
    resolvedIslandModuleIds: resolved,
  });
  expect(manifest.islands['open-widget'].file).toEqual(
    '/client/islands/island-open-widget-Zz00.js',
  );
});

test('a build-resolved id absent from the emitted graph fails closed, not to a lookalike', () => {
  // The build resolved the specifier to the import-condition target, but the
  // graph emitted only a suffix-matching lookalike (here: the require-condition
  // file of the same package). Joining the lookalike would ship a module the
  // island's declared specifier never named — the build fails instead.
  const error = assertThrowsIncludes(
    () =>
      buildClientAssetManifest({
        root: ROOT,
        base: '/',
        islands: [
          {
            entry: island({
              tagName: 'open-widget',
              modulePath: '@oe/widget-pkg/widget',
              isPackage: true,
            }),
            sourceFile: null,
          },
        ],
        viteManifest: ENTRY_MANIFEST,
        chunks: [
          {
            fileName: 'islands/island-open-widget-Zz00.js',
            modules: { '/proj/node_modules/@oe/widget-pkg/dist/widget.cjs': {} },
          },
          { fileName: 'islands/client.js', modules: {} },
        ],
        manifestPath: MANIFEST_PATH,
        resolvedIslandModuleIds: new Map([
          ['@oe/widget-pkg/widget', '/proj/node_modules/@oe/widget-pkg/dist/widget.mjs'],
        ]),
      }),
    OpenElementError,
  );
  expect(error.code).toEqual(ClientAssetErrorCode.ISLAND_UNMAPPED);
  expect(
    error.message.includes('@oe/widget-pkg/widget') &&
      error.message.includes('/proj/node_modules/@oe/widget-pkg/dist/widget.mjs'),
    `error carries the declared identity and the unresolved id: ${error.message}`,
  ).toBeTruthy();
});

test('a build-resolved id is matched after query-suffix and separator normalization', () => {
  // Plugin pipelines can hang query suffixes on module ids; the join compares
  // normalized ids, so the resolved id matches the emitted key.
  const manifest = buildClientAssetManifest({
    root: ROOT,
    base: '/',
    islands: [
      {
        entry: island({ tagName: 'open-widget', modulePath: '@oe/widget', isPackage: true }),
        sourceFile: null,
      },
    ],
    viteManifest: ENTRY_MANIFEST,
    chunks: [
      {
        fileName: 'islands/island-open-widget-Zz00.js',
        modules: { '/proj/store/widget-pkg/dist/widget.mjs': {} },
      },
      { fileName: 'islands/client.js', modules: {} },
    ],
    manifestPath: MANIFEST_PATH,
    resolvedIslandModuleIds: new Map([
      ['@oe/widget', '/proj/store/widget-pkg/dist/widget.mjs?commonjs-entry'],
    ]),
  });
  expect(manifest.islands['open-widget'].file).toEqual(
    '/client/islands/island-open-widget-Zz00.js',
  );
});

test('distinct declared specifiers that the build resolved to one module share the chunk', () => {
  // Two delivery entries, one capability module: each specifier resolves to
  // the same actual id, so the ambiguous-suffix scan can never falsely reject
  // the pair — both islands attribute to the same emitted module.
  const resolvedId = '/proj/store/widget-pkg/dist/capability.mjs';
  const manifest = buildClientAssetManifest({
    root: ROOT,
    base: '/',
    islands: [
      {
        entry: island({ tagName: 'open-widget', modulePath: '@oe/widget', isPackage: true }),
        sourceFile: null,
      },
      {
        entry: island({
          tagName: 'open-widget-panel',
          modulePath: '@oe/widget/panel',
          isPackage: true,
          strategy: 'visible',
        }),
        sourceFile: null,
      },
    ],
    viteManifest: ENTRY_MANIFEST,
    chunks: [
      { fileName: 'islands/island-open-widget-Zz00.js', modules: { [resolvedId]: {} } },
      { fileName: 'islands/client.js', modules: {} },
    ],
    manifestPath: MANIFEST_PATH,
    resolvedIslandModuleIds: new Map([
      ['@oe/widget', resolvedId],
      ['@oe/widget/panel', resolvedId],
    ]),
  });
  expect(manifest.islands['open-widget'].file).toEqual(manifest.islands['open-widget-panel'].file);
});

test('serializeClientAssetsModule emits pure structured data', () => {
  const module = serializeClientAssetsModule({
    entry: '/client/islands/client.js',
    islands: { 'open-counter': { file: '/client/islands/island-counter.js', strategy: 'idle' } },
    shared: ['/client/islands/preact.js'],
    styles: ['/client/assets/open-counter-4f7a2b9c1d0e.css'],
  });
  expect(
    module.includes('export const clientAssets = '),
    'named data export, no injection logic',
  ).toEqual(true);
  expect(module.includes('clientScriptSrc')).toEqual(false);
  // The emitted module evaluates to the manifest record it was built from.
  // (A `new Function` harness cannot carry import/export — same accommodation
  // as the ADR-0160 S3a entry records for the string-eval harnesses.)
  const body = module.replace('export const clientAssets', 'const clientAssets');
  const value = new Function(`${body}; return clientAssets;`)();
  expect(value).toEqual({
    entry: '/client/islands/client.js',
    islands: { 'open-counter': { file: '/client/islands/island-counter.js', strategy: 'idle' } },
    shared: ['/client/islands/preact.js'],
    styles: ['/client/assets/open-counter-4f7a2b9c1d0e.css'],
  });
  expect(EMPTY_CLIENT_ASSET_MANIFEST).toEqual({
    entry: '',
    islands: {},
    shared: [],
    styles: [],
  });
});
