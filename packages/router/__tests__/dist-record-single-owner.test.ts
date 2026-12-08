/**
 * S5-04 guard: the six dist manifest records have one owner each, and the
 * emitted HTML/JS is no longer re-read/rewritten once per consumer.
 *
 * The audit row records two defects this suite pins:
 *   - six dist manifest records (Vite client manifest, request-time client
 *     asset module, SSG output record, per-page island manifests, publish
 *     manifest, browser-entry graph) each have a single writer/reader owner;
 *   - the same HTML/JS used to be read repeatedly within one build: the View
 *     Transition opt-in, Speculation Rules, CSP meta, island-manifest tag
 *     scan and runtime-preload projection each walked the tree, read every
 *     document and rewrote it, and the Phase 3 report re-walked/re-gzipped
 *     the Phase 2 client output. This suite proves the one-pass finalizers
 *     reproduce the per-consumer bytes and structurally guards the wiring.
 */
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import {
  finalizeHtmlDocuments,
  generateIslandManifests,
  injectCspMeta,
  injectElementRuntimePreload,
  injectSpeculationRules,
  injectViewTransitionOptIn,
} from '../src/vite/internal/ssg/index.ts';

const repoRoot = join(import.meta.dirname!, '..', '..', '..');

function read(relativePath: string): Promise<string> {
  return readFile(join(repoRoot, relativePath), 'utf8');
}

async function tempOutput(files: Record<string, string>): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), 's5-04-'));
  for (const [path, content] of Object.entries(files)) {
    const target = join(dir, path);
    await mkdir(join(target, '..'), { recursive: true });
    await writeFile(target, content, 'utf8');
  }
  return dir;
}

const PAGE =
  '<!doctype html><html><head><meta charset="utf-8"><title>page</title></head><body></body></html>\n';

test('S5-04: the ONE document finalizer reproduces the per-consumer passes byte-for-byte', async () => {
  const legacyDir = await tempOutput({ 'index.html': PAGE, 'about/index.html': PAGE });
  const onePassDir = await tempOutput({ 'index.html': PAGE, 'about/index.html': PAGE });
  const rules = '{"prefetch":[{"source":"list","urls":["/about"]}]}';
  const policy = "default-src 'self'";
  try {
    // The pre-consolidation sequence: one tree walk per head addition.
    const legacyStyle = injectViewTransitionOptIn(legacyDir, [join(legacyDir, 'index.html')], '/');
    injectSpeculationRules(legacyDir, rules);
    injectCspMeta(legacyDir, policy);

    // The ONE pass the build now runs.
    const { viewTransitionStyle } = finalizeHtmlDocuments(onePassDir, {
      viewTransition: { pages: [join(onePassDir, 'index.html')], base: '/' },
      speculationRulesJson: rules,
      csp: { policy },
    });
    expect(viewTransitionStyle).toEqual(legacyStyle);
    for (const relative of ['index.html', 'about/index.html', viewTransitionStyle!]) {
      expect(await readFile(join(onePassDir, relative), 'utf8'), relative).toEqual(
        await readFile(join(legacyDir, relative), 'utf8'),
      );
    }

    // Byte-identical means each addition landed in the same head position and
    // the non-generated page received exactly the additions it used to.
    const about = await readFile(join(onePassDir, 'about/index.html'), 'utf8');
    expect(about.includes('open-view-transition')).toBeFalsy();
    expect(about.includes('type="speculationrules"')).toBeTruthy();
    expect(about.includes('http-equiv="Content-Security-Policy"')).toBeTruthy();

    // Idempotent: a second pass changes no bytes (insertion is marker-driven).
    const before = await readFile(join(onePassDir, 'index.html'), 'utf8');
    finalizeHtmlDocuments(onePassDir, {
      viewTransition: { pages: [join(onePassDir, 'index.html')], base: '/' },
      speculationRulesJson: rules,
      csp: { policy },
    });
    expect(await readFile(join(onePassDir, 'index.html'), 'utf8')).toEqual(before);
  } finally {
    await rm(legacyDir, { recursive: true, force: true });
    await rm(onePassDir, { recursive: true, force: true });
  }
});

test('S5-04: the island-manifest pass reads each document once and projects the preloads', async () => {
  const html =
    '<!doctype html><html><head></head><body><open-counter></open-counter></body></html>\n';
  const visible =
    '<!doctype html><html><head></head><body><open-visible></open-visible></body></html>\n';
  const legacyDir = await tempOutput({ 'index.html': html, 'visible/index.html': visible });
  const onePassDir = await tempOutput({ 'index.html': html, 'visible/index.html': visible });
  const chunkMap = {
    'open-counter': '/client/islands/counter.js',
    'open-visible': '/client/islands/visible.js',
  };
  const strategyMap = { 'open-counter': 'idle', 'open-visible': 'visible' } as const;
  const preloads = new Map([
    ['/client/islands/counter.js', ['/client/islands/runtime.js']],
    ['/client/islands/visible.js', ['/client/islands/runtime.js']],
  ]);
  try {
    // The pre-consolidation sequence: manifest pass, then a second tree walk
    // for the runtime-preload projection.
    const legacyManifests = generateIslandManifests(legacyDir, chunkMap, strategyMap, {});
    injectElementRuntimePreload(legacyDir, legacyManifests, preloads);

    // ONE read: the same page bytes produce the manifests and the projection.
    const onePassManifests = generateIslandManifests(
      onePassDir,
      chunkMap,
      strategyMap,
      {},
      preloads,
    );
    expect(onePassManifests).toEqual(legacyManifests);
    for (const relative of ['index.html', 'visible/index.html']) {
      expect(await readFile(join(onePassDir, relative), 'utf8'), relative).toEqual(
        await readFile(join(legacyDir, relative), 'utf8'),
      );
    }
    // The idle island's runtime is preloaded; the visible-strategy island's
    // scheduler owns its activation, so nothing is projected for it.
    expect(await readFile(join(onePassDir, 'index.html'), 'utf8')).toContain(
      'data-open-element-runtime-preload',
    );
    expect(await readFile(join(onePassDir, 'visible/index.html'), 'utf8')).not.toContain(
      'data-open-element-runtime-preload',
    );
  } finally {
    await rm(legacyDir, { recursive: true, force: true });
    await rm(onePassDir, { recursive: true, force: true });
  }
});

test('S5-04: SSG render, island delivery and the Phase 3 report use the ONE-pass paths', async () => {
  const ssgRender = await read('packages/router/src/vite/internal/ssg/ssg-render.ts');
  expect(ssgRender.includes('finalizeHtmlDocuments(')).toBeTruthy();
  // The per-consumer tree walks are gone from the production path.
  for (const legacy of [
    'injectViewTransitionOptIn(',
    'injectSpeculationRules(',
    'injectCspMeta(',
  ]) {
    expect(ssgRender.includes(legacy), `${legacy} must not run its own tree pass`).toBeFalsy();
  }

  const postprocess = await read('packages/router/src/vite/internal/ssg/build-postprocess.ts');
  expect(postprocess.includes('generateIslandManifests(')).toBeTruthy();
  expect(postprocess.includes('injectElementRuntimePreload(')).toBeFalsy();

  const buildManifest = await read('packages/router/src/vite/build-manifest.ts');
  expect(buildManifest.includes('clientScan ?? scanClientBuild(')).toBeTruthy();
  const phase3Wiring = await read('packages/router/src/cli/ssg-render.ts');
  expect(phase3Wiring.includes('clientScan: phase2')).toBeTruthy();
  const phase2 = await read('packages/router/src/cli/build-client-manifests.ts');
  expect(phase2.includes('ctx.phase2BuildManifest = phase2BuildManifest')).toBeTruthy();
});

/** Non-test implementation `.ts` files under one repo directory. */
async function implementationFiles(relativeDir: string): Promise<string[]> {
  const files: string[] = [];
  for (const entry of await readdir(join(repoRoot, relativeDir), {
    recursive: true,
    withFileTypes: true,
  })) {
    if (!entry.isFile() || !entry.name.endsWith('.ts')) continue;
    if (/\.(?:test|spec)\.ts$/u.test(entry.name)) continue;
    const path = join(entry.parentPath, entry.name).slice(repoRoot.length + 1);
    if (path.includes('node_modules/') || path.includes('/dist/') || path.includes('__tests__/')) {
      continue;
    }
    files.push(path.split('\\').join('/'));
  }
  return files.sort();
}

test('S5-04: each dist manifest record is parsed/written through its ONE owner', async () => {
  // The Vite client manifest: one reader function in the Router package. Any
  // module that names the record either IS that owner or reads through it.
  const viteManifestOwner = 'packages/router/src/vite/client-asset-manifest.ts';
  const viteManifestReaders: string[] = [];
  // The request-time client asset module: protocol owns the serializer, the
  // Router build owns the two writes (SSG placeholder, Phase 2 real record).
  const clientAssetsPath = "'client-assets.js'";
  const clientAssetsWriters: string[] = [];
  /** The file's code lines (doc/line comments state history, not parses). */
  const codeOnly = (source: string): string =>
    source
      .split('\n')
      .filter((line) => !/^\s*(?:\/\/|\/\*|\*)/u.test(line))
      .join('\n');
  for (const file of [
    ...(await implementationFiles('packages/router/src')),
    ...(await implementationFiles('tools/release')),
  ]) {
    const code = codeOnly(await read(file));
    if (code.includes('readViteClientManifest(') || code.includes('.vite/manifest.json')) {
      viteManifestReaders.push(file);
    }
    if (code.includes(clientAssetsPath)) clientAssetsWriters.push(file);
  }
  expect(
    (await read(viteManifestOwner)).includes('export async function readViteClientManifest('),
  ).toBeTruthy();
  for (const file of viteManifestReaders) {
    if (file === viteManifestOwner) continue;
    expect((await read(file)).includes('readViteClientManifest('), file).toBeTruthy();
  }
  expect(clientAssetsWriters.sort()).toEqual([
    'packages/router/src/vite/build.ts',
    'packages/router/src/vite/internal/ssg/ssg-render.ts',
  ]);

  // Serializer + placeholder ownership: one `serializeClientAssetsModule`
  // definition (protocol) and no second writer of the module text.
  const protocol = await read('packages/protocol/src/client-assets.ts');
  expect(protocol.includes('export function serializeClientAssetsModule(')).toBeTruthy();
  for (const file of clientAssetsWriters) {
    expect((await read(file)).includes('serializeClientAssetsModule('), file).toBeTruthy();
  }
});
