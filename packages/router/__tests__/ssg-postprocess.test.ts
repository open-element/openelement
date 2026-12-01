/**
 * @openelement/router - ssg-postprocess.ts tests
 *
 * Tests the SSG post-processing functions using temp directories.
 *
 * The #1471/S4b contract: client scripts are NOT post-processed here — the
 * document renderer embeds the final script tags at render time from the
 * client asset manifest (ADR-0160 rule d). What remains in postprocess.ts
 * is the meta/speculation injection; the island chunk↔tag trade now runs
 * only through the manifest (build-postprocess.ts) and fails closed: an
 * admitted island without a manifest record fails the build instead of
 * shipping a partial page manifest, and only the metadata Phase 2 selected
 * is validated or delivered.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { assertRejectsIncludes, assertThrowsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import { OpenElementError } from '@openelement/element';
import { ClientAssetErrorCode } from '../src/internal/error-codes.ts';
import {
  islandChunkMapFromAssetManifest,
  postProcessClientIslandBuild,
} from '../src/vite/internal/ssg/build-postprocess.ts';
import type { ClientAssetManifest } from '@openelement/protocol/client-assets';
import type { IslandDecl } from '@openelement/protocol/ssg';
import { join } from 'node:path';
import {
  PROJECTION_RUNTIME_PRELOADS,
  cleanup,
  ctxView,
  dirExists,
  makeTempDir,
  pageManifestPath,
} from './ssg-postprocess-testlib.ts';

test('islandChunkMapFromAssetManifest maps delivery tags to manifest asset URLs', () => {
  const manifest: ClientAssetManifest = {
    entry: '/client/islands/client.js',
    islands: {
      'open-counter': { file: '/client/islands/island-counter-Ab12.js', strategy: 'idle' },
      'open-theme-toggle': {
        file: '/client/islands/island-open-theme-toggle-Cd34.js',
        strategy: 'load',
        preload: true,
      },
    },
    shared: [],
    styles: [],
  };
  const map = islandChunkMapFromAssetManifest(manifest, ['open-counter', 'open-theme-toggle']);
  expect(map).toEqual({
    'open-counter': '/client/islands/island-counter-Ab12.js',
    'open-theme-toggle': '/client/islands/island-open-theme-toggle-Cd34.js',
  });
});

test('islandChunkMapFromAssetManifest follows a chunk rename through the manifest, not the name', () => {
  // The file name carries no identity: after a rename/rehash the tag keeps
  // resolving through the manifest record (joined on module ids at build
  // time). The retired filename-prefix matcher would have dropped this.
  const renamed: ClientAssetManifest = {
    entry: '/client/islands/client.js',
    islands: {
      'open-counter': { file: '/client/islands/shared-bundle-Zz99.js', strategy: 'idle' },
    },
    shared: [],
    styles: [],
  };
  expect(islandChunkMapFromAssetManifest(renamed, ['open-counter'])['open-counter']).toEqual(
    '/client/islands/shared-bundle-Zz99.js',
  );
});

test('islandChunkMapFromAssetManifest fails closed on islands the manifest does not record', () => {
  // The former warn-and-continue shipped a partial chunk map: a page would
  // carry an island whose client script never loads. Now the join fails,
  // naming the island — whatever else the manifest does record.
  const error = assertThrowsIncludes(
    () =>
      islandChunkMapFromAssetManifest(
        {
          entry: '/client/islands/client.js',
          islands: { 'open-other': { file: '/client/islands/other.js', strategy: 'idle' } },
          shared: [],
          styles: [],
        },
        ['open-ghost'],
      ),
    OpenElementError,
  );
  expect(error.code).toEqual(ClientAssetErrorCode.ISLAND_UNMAPPED);
  expect(error.phase).toEqual('build');
  expect(
    error.message.includes('open-ghost') && error.message.includes('client asset manifest'),
    `error names the island and the manifest: ${error.message}`,
  ).toBeTruthy();
});

test('islandChunkMapFromAssetManifest fails closed for every island when no manifest shipped', () => {
  const error = assertThrowsIncludes(
    () => islandChunkMapFromAssetManifest(null, ['open-counter']),
    OpenElementError,
  );
  expect(error.code).toEqual(ClientAssetErrorCode.ISLAND_UNMAPPED);
  expect(
    error.message.includes('open-counter') && error.message.includes('no client asset manifest'),
    `error names the island and the missing manifest: ${error.message}`,
  ).toBeTruthy();
  // An island-free build owes no records: the empty list maps without
  // consulting the manifest at all.
  expect(islandChunkMapFromAssetManifest(null, [])).toEqual({});
});

test('postProcessClientIslandBuild writes per-page manifests with manifest-keyed chunks and leaves HTML untouched', async () => {
  const tmp = makeTempDir();
  try {
    const dist = join(tmp, 'dist');
    mkdirSync(join(dist, 'guide'), { recursive: true });
    writeFileSync(
      join(dist, 'index.html'),
      '<html><head></head><body><open-counter></open-counter></body></html>',
    );
    writeFileSync(
      join(dist, 'guide', 'page.html'),
      '<html><head></head><body><p>no islands here</p></body></html>',
    );

    const manifest: ClientAssetManifest = {
      entry: '/client/islands/client.js',
      islands: {
        'open-counter': { file: '/client/islands/island-counter-Ab12.js', strategy: 'idle' },
      },
      shared: ['/client/islands/element-runtime-Bh4sh.js'],
      styles: [],
    };
    await postProcessClientIslandBuild(ctxView(manifest, tmp), PROJECTION_RUNTIME_PRELOADS);

    // The island identity resolves through the manifest, chunk URL intact.
    const homeManifest = JSON.parse(readFileSync(await pageManifestPath(dist, '/'), 'utf8')) as {
      route: string;
      islands: Array<{ tagName: string; chunkUrl: string; strategy: string }>;
    };
    expect(homeManifest.route).toEqual('/');
    const counter = homeManifest.islands.find((entry) => entry.tagName === 'open-counter');
    expect(counter).toEqual(expect.anything());
    expect(counter.chunkUrl).toEqual('/client/islands/island-counter-Ab12.js');
    expect(counter.strategy).toEqual('idle');

    // A page without islands gets a manifest with an empty island list.
    const guideManifest = JSON.parse(
      readFileSync(await pageManifestPath(dist, '/guide/page'), 'utf8'),
    ) as { islands: unknown[] };
    expect(guideManifest.islands).toEqual([]);

    // No script surgery: script tags were already embedded at document
    // render time (#1471). The ONE HTML write this pass owns is the #1544/B2
    // runtime modulepreload — and only on the pages whose manifest carries a
    // client-activatable island.
    const homeHtml = readFileSync(join(dist, 'index.html'), 'utf8');
    expect(homeHtml).toContain(
      '<link rel="modulepreload" href="/client/islands/element-runtime-Bh4sh.js" data-open-element-runtime-preload>',
    );
    // The rendered markup itself is untouched: the link is the only write.
    expect(homeHtml).toContain('<body><open-counter></open-counter></body>');
    expect(
      !homeHtml.includes('<script'),
      'post-processing must not inject scripts into rendered HTML',
    ).toBeTruthy();
    // The zero-island page is untouched, byte for byte.
    expect(readFileSync(join(dist, 'guide', 'page.html'), 'utf8')).toEqual(
      '<html><head></head><body><p>no islands here</p></body></html>',
    );
  } finally {
    cleanup(tmp);
  }
});

test('postProcessClientIslandBuild without a manifest fails closed and writes nothing', async () => {
  const tmp = makeTempDir();
  try {
    const dist = join(tmp, 'dist');
    mkdirSync(dist, { recursive: true });
    writeFileSync(
      join(dist, 'index.html'),
      '<html><body><open-counter></open-counter></body></html>',
    );

    const error = await assertRejectsIncludes(
      () => postProcessClientIslandBuild(ctxView(null, tmp)),
      OpenElementError,
    );
    expect(error.code).toEqual(ClientAssetErrorCode.ISLAND_UNMAPPED);
    expect(
      error.message.includes('open-counter'),
      `error names the unrecorded island: ${error.message}`,
    ).toBeTruthy();
    // No partial manifest: the pass either writes the complete set or none
    // of it — here nothing was written at all.
    expect(dirExists(join(dist, 'island-manifests'))).toEqual(false);
    // The rendered HTML stays untouched either way.
    expect(readFileSync(join(dist, 'index.html'), 'utf8')).toEqual(
      '<html><body><open-counter></open-counter></body></html>',
    );
  } finally {
    cleanup(tmp);
  }
});

test('postProcessClientIslandBuild fails before writing when the manifest misses one island', async () => {
  // One island resolves, one does not: the failure must land BEFORE any
  // page manifest is generated, so the output tree never carries a partial
  // record that silently omits the unrecorded island.
  const tmp = makeTempDir();
  try {
    const dist = join(tmp, 'dist');
    mkdirSync(dist, { recursive: true });
    writeFileSync(
      join(dist, 'index.html'),
      '<html><body><open-counter></open-counter></body></html>',
    );
    const partial: ClientAssetManifest = {
      entry: '/client/islands/client.js',
      // open-counter is recorded; the second admitted island is not.
      islands: {
        'open-counter': { file: '/client/islands/island-counter-Ab12.js', strategy: 'idle' },
      },
      shared: [],
      styles: [],
    };
    const error = await assertRejectsIncludes(
      () =>
        postProcessClientIslandBuild({
          phase3: { root: tmp, outDir: 'dist', base: '/', upgradeStrategy: 'idle' as const },
          phase1: {
            islandTagNames: ['open-counter', 'open-theme'],
            islandFiles: ['counter.ts', 'theme.ts'],
            packageIslandDecls: [],
            compilerBehaviorDecls: [],
            islandMeta: {},
          },
          clientAssetManifest: partial,
        }),
      OpenElementError,
    );
    expect(error.code).toEqual(ClientAssetErrorCode.ISLAND_UNMAPPED);
    expect(
      error.message.includes('open-theme'),
      `error names the island: ${error.message}`,
    ).toBeTruthy();
    expect(dirExists(join(dist, 'island-manifests'))).toEqual(false);
  } finally {
    cleanup(tmp);
  }
});

test('postProcessClientIslandBuild validates only the local metadata Phase 2 selected', async () => {
  // buildClient narrows ctx.phase1.islandTagNames to the reachable client
  // set but leaves islandMeta carrying every scanned island. An unselected
  // island's metadata — malformed or merely multi-tag — must be neither
  // validated nor delivered: re-admitting it would fail the fail-closed
  // chunk map for an island that ships nothing.
  const tmp = makeTempDir();
  try {
    const dist = join(tmp, 'dist');
    mkdirSync(dist, { recursive: true });
    writeFileSync(
      join(dist, 'index.html'),
      '<html><body><open-counter></open-counter></body></html>',
    );
    const manifest: ClientAssetManifest = {
      entry: '/client/islands/client.js',
      islands: {
        'open-counter': { file: '/client/islands/island-counter-Ab12.js', strategy: 'idle' },
      },
      shared: ['/client/islands/element-runtime-Bh4sh.js'],
      styles: [],
    };
    await postProcessClientIslandBuild({
      phase3: { root: tmp, outDir: 'dist', base: '/', upgradeStrategy: 'idle' as const },
      phase1: {
        // Selected: only open-counter.
        islandTagNames: ['open-counter'],
        islandFiles: ['counter.ts'],
        packageIslandDecls: [],
        compilerBehaviorDecls: [],
        // The delivery fields (tags/tagNames) ride this record untyped —
        // the pipeline reads them through the same DeliveryIslandMeta cast
        // expandLocalIslandMeta applies.
        islandMeta: {
          // Unselected and malformed (empty tags list): never validated.
          'open-broken': { tags: [] },
          // Unselected multi-tag island: its delivered aliases never enter
          // the chunk-map request.
          'open-dormant': { tags: ['open-dormant', 'open-dormant-panel'] },
        } as unknown as Record<string, Partial<IslandDecl>>,
      },
      clientAssetManifest: manifest,
    });
    const pageManifest = JSON.parse(readFileSync(await pageManifestPath(dist, '/'), 'utf8')) as {
      islands: Array<{ tagName: string; chunkUrl: string; strategy: string; layer: string }>;
    };
    expect(pageManifest.islands).toEqual([
      {
        tagName: 'open-counter',
        chunkUrl: '/client/islands/island-counter-Ab12.js',
        strategy: 'idle',
        layer: 'dsd-interactive',
      },
    ]);
  } finally {
    cleanup(tmp);
  }
});
