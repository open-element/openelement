/**
 * DUP-10 — the dev cold start scans routes/islands/admission ONCE.
 *
 * The dev `configureServer` ran a startup package scan (route scan + islands
 * listing + AUTO admission derivation) whose results were then discarded, and
 * the first `buildStart` — itself triggered lazily by the admission derivation's
 * resolver call — rescanned the same routes, islands and admission. Two scans,
 * one cold start, one consumer.
 *
 * The fix has two layers, pinned separately below:
 * - the production path forces Vite's idempotent first `buildStart` from
 *   `configureServer` instead of re-deriving its facts in a throwaway scan;
 * - a host whose container cannot run the pass keeps the startup scan as a
 *   fallback, and that scan HANDS its routes/islands/admission to the later
 *   `buildStart` through the ONE handoff carrier (consumed once; EVERY watcher
 *   tree event — add, change or unlink, whatever the rescan classification says
 *   — invalidates the snapshot, and a failed scan withdraws its own partial
 *   snapshot before rethrowing).
 */
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, expect, test, vi } from 'vitest';
import { TestFileWatcher, testDevModuleGraphs } from './test-watcher.ts';

const calls = vi.hoisted(() => ({
  scanRoutes: 0,
  scanIslands: 0,
  deriveAdmittedPackages: 0,
  /** When set, the next admission derivation throws this INSTEAD of deriving. */
  deriveFailure: undefined as Error | undefined,
  /** When set, runs INSIDE the derivation (after the handoff is published). */
  observeDuringDerive: undefined as (() => void) | undefined,
}));

vi.mock('../src/vite/internal/ssg/route-scanner.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/vite/internal/ssg/route-scanner.ts')>();
  return {
    ...actual,
    scanRoutes(...args: Parameters<typeof actual.scanRoutes>) {
      calls.scanRoutes += 1;
      return actual.scanRoutes(...args);
    },
  };
});

vi.mock('../src/vite/internal/ssg/island-scanner.ts', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../src/vite/internal/ssg/island-scanner.ts')>();
  return {
    ...actual,
    scanIslands(...args: Parameters<typeof actual.scanIslands>) {
      calls.scanIslands += 1;
      return actual.scanIslands(...args);
    },
  };
});

vi.mock('../src/vite/internal/ssg/derived-admission.ts', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../src/vite/internal/ssg/derived-admission.ts')>();
  return {
    ...actual,
    deriveAdmittedPackages(...args: Parameters<typeof actual.deriveAdmittedPackages>) {
      calls.deriveAdmittedPackages += 1;
      calls.observeDuringDerive?.();
      if (calls.deriveFailure !== undefined) {
        const failure = calls.deriveFailure;
        calls.deriveFailure = undefined;
        throw failure;
      }
      return actual.deriveAdmittedPackages(...args);
    },
  };
});

const { createScanPass } = await import('../src/vite/internal/scan-pass.ts');
const { createDirectScanSources } = await import('../src/vite/internal/scan-module-sources.ts');
const { createOpenPluginState } = await import('../src/vite/plugin-config.ts');
const { scanStartupPackageIslands } = await import('../src/vite/plugin-scan-packages.ts');
const { createBuildStartHook } = await import('../src/vite/plugin-scanners.ts');
const { createConfigureServerHook } = await import('../src/vite/plugin-watch.ts');
const { peekStartupScanHandoff } = await import('../src/vite/internal/startup-scan-handoff.ts');

const REPO_ROOT = new URL('../../../', import.meta.url).pathname;
const root = mkdtempSync(join(tmpdir(), 'oe-dup10-'));
const routesDir = join(root, 'app/routes');
const islandsDir = join(root, 'app/islands');
for (const [file, source] of [
  [
    join(routesDir, 'index.tsx'),
    [
      "import { definePage } from '@openelement/router';",
      "export const tagName = 'index-page';",
      'export default definePage({ render() { return null; } });',
      '',
    ].join('\n'),
  ],
  [join(islandsDir, 'my-island.tsx'), 'export default function MyIsland() { return null; }\n'],
  [join(root, 'package.json'), JSON.stringify({ name: 'dup10-fixture', private: true })],
] as const) {
  mkdirSync(join(file, '..'), { recursive: true });
  writeFileSync(file, source, 'utf8');
}

afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A dev state anchored at the fixture root. */
function devState() {
  const state = createOpenPluginState({ routesDir: 'app/routes', islandsDir: 'app/islands' });
  state.viteRoot = root;
  state.produceMode = 'serve';
  const resolver = { resolve: () => Promise.resolve(null) };
  state.devScanResolver = resolver;
  return { state, resolver };
}

function counts(): { scanRoutes: number; scanIslands: number; deriveAdmittedPackages: number } {
  return {
    scanRoutes: calls.scanRoutes,
    scanIslands: calls.scanIslands,
    deriveAdmittedPackages: calls.deriveAdmittedPackages,
  };
}

test('production path: configureServer forces the ONE first buildStart, no throwaway scan', async () => {
  calls.scanRoutes = 0;
  calls.scanIslands = 0;
  calls.deriveAdmittedPackages = 0;
  const { state } = devState();
  const hook = createConfigureServerHook(state);
  let forced = 0;
  const graphs = testDevModuleGraphs();
  const envContainer = {
    resolveId: () => Promise.resolve(null),
    buildStart: () => {
      forced += 1;
      return Promise.resolve();
    },
  };
  const server = {
    ...graphs,
    config: { root },
    watcher: new TestFileWatcher(),
    hot: { send: () => {} },
    environments: {
      client: {
        moduleGraph: graphs.environments.client.moduleGraph,
        pluginContainer: envContainer,
      },
      ssr: { moduleGraph: graphs.environments.ssr.moduleGraph },
    },
    pluginContainer: { resolveId: () => Promise.resolve(null) },
    httpServer: null,
    middlewares: undefined,
  };
  await hook.configureServer!(server as never);
  // The pass was forced ONCE; the startup scan (which would rerun the route
  // scan/islands listing/admission derivation) never ran.
  expect(forced).toBe(1);
  expect(counts()).toEqual({ scanRoutes: 0, scanIslands: 0, deriveAdmittedPackages: 0 });
  // No snapshot is left behind for a later pass to adopt: the pass already ran.
  expect(peekStartupScanHandoff(state)).toBeUndefined();
});

test('fallback path: the startup scan hands its facts to the first pass', async () => {
  calls.scanRoutes = 0;
  calls.scanIslands = 0;
  calls.deriveAdmittedPackages = 0;
  const { state, resolver } = devState();
  await scanStartupPackageIslands(state, resolver, createScanPass(createDirectScanSources()));
  // The startup scan did the work exactly once and published the handoff.
  expect(counts()).toEqual({ scanRoutes: 1, scanIslands: 1, deriveAdmittedPackages: 1 });
  const startup = peekStartupScanHandoff(state);
  expect(startup).toBeDefined();
  expect(startup!.routes.length).toBe(1);
  expect(startup!.islandFiles).toEqual(['my-island.tsx']);
  const afterStartup = counts();

  // The first pass consumes the handoff: it adopts the scanned routes, the
  // islands listing and the derived admission instead of redoing them.
  const buildStart = createBuildStartHook(state).buildStart!;
  await buildStart.call({ resolve: () => Promise.resolve(null) });
  expect(peekStartupScanHandoff(state)).toBeUndefined();
  expect(startup!.consumedByBuildStart).toBe(true);
  expect(counts()).toEqual(afterStartup);
  // The pass still produced its own complete phase-1 state.
  expect(state.ctx.phase1.cachedRoutes?.length).toBe(1);
  expect(state.ctx.phase1.islandFiles).toEqual(['my-island.tsx']);
});

test('fallback path: manual admission never hands over an UNSCANNED route/island half', async () => {
  resetCalls();
  // `packageIslands: 'manual'` skips the route scan and the islands listing by
  // design (the explicit admission list needs no derived graph). The handoff
  // must then carry NO route/island half: an empty array would be a
  // CLASSIFICATION the scan never made, and the first pass would adopt it as
  // "this app has no routes/islands" — losing every page and island of a manual
  // app whose host cannot force the pass.
  const state = createOpenPluginState({
    routesDir: 'app/routes',
    islandsDir: 'app/islands',
    packageIslands: 'manual',
  });
  state.viteRoot = root;
  state.produceMode = 'serve';
  state.devScanResolver = { resolve: () => Promise.resolve(null) };
  const hook = createConfigureServerHook(state);
  const server = fallbackServer();
  await hook.configureServer!(server as never);
  const startup = peekStartupScanHandoff(state);
  expect(startup).toBeDefined();
  expect(startup!.routes, 'the route half is absent, not empty').toBeUndefined();
  expect(startup!.islandFiles, 'the island half is absent, not empty').toBeUndefined();
  expect(startup!.admission?.mode).toBe('manual');
  expect(counts()).toEqual({ scanRoutes: 0, scanIslands: 0, deriveAdmittedPackages: 0 });

  // The first pass scans the REAL tree itself (the fixture has a page and an
  // island) and adopts the admission the startup scan published.
  const buildStart = createBuildStartHook(state).buildStart!;
  await buildStart.call({ resolve: () => Promise.resolve(null) });
  expect(counts()).toEqual({ scanRoutes: 1, scanIslands: 1, deriveAdmittedPackages: 0 });
  expect(state.ctx.phase1.cachedRoutes?.length, 'the page survives manual mode').toBe(1);
  expect(state.ctx.phase1.islandFiles, 'the island survives manual mode').toEqual([
    'my-island.tsx',
  ]);
  expect(state.ctx.phase1.packageAdmissionMode).toBe('manual');
  closeServer(hook);
});

test('control: a pass without the handoff performs the scans itself', async () => {
  calls.scanRoutes = 0;
  calls.scanIslands = 0;
  calls.deriveAdmittedPackages = 0;
  const { state } = devState();
  state.produceMode = 'build';
  const buildStart = createBuildStartHook(state).buildStart!;
  await buildStart.call({ resolve: () => Promise.resolve(null) });
  // The mechanism is not vacuous: without the handoff the pass must scan.
  expect(counts()).toEqual({ scanRoutes: 1, scanIslands: 1, deriveAdmittedPackages: 1 });
});

/** Reset the module-level counters and the one-shot derivation hooks. */
function resetCalls(): void {
  calls.scanRoutes = 0;
  calls.scanIslands = 0;
  calls.deriveAdmittedPackages = 0;
  calls.deriveFailure = undefined;
  calls.observeDuringDerive = undefined;
}

/**
 * A FALLBACK host: its plugin container exposes no `buildStart`, so
 * `configureServer` cannot force the pass and keeps the startup scan. The
 * watcher is the test double, so a test can emit the tree event a real watcher
 * would.
 */
function fallbackServer(watcher = new TestFileWatcher()) {
  const graphs = testDevModuleGraphs();
  return {
    ...graphs,
    config: { root },
    watcher,
    hot: { send: () => {} },
    environments: {
      client: { moduleGraph: graphs.environments.client.moduleGraph },
      ssr: { moduleGraph: graphs.environments.ssr.moduleGraph },
    },
    pluginContainer: { resolveId: () => Promise.resolve(null) },
    httpServer: null,
    middlewares: undefined,
  };
}

/** Run the hook's real disposal path so its registrations do not leak. */
function closeServer(hook: ReturnType<typeof createConfigureServerHook>): void {
  (hook.closeBundle as unknown as (this: unknown) => void).call({});
}

test('fallback path: an ordinary component edit clears the pending handoff before the first pass', async () => {
  resetCalls();
  const { state } = devState();
  const hook = createConfigureServerHook(state);
  const server = fallbackServer();
  await hook.configureServer!(server as never);
  // The startup scan ran once and published the snapshot.
  expect(counts()).toEqual({ scanRoutes: 1, scanIslands: 1, deriveAdmittedPackages: 1 });
  expect(peekStartupScanHandoff(state)).toBeDefined();

  // A component edit can change the derived admission but belongs to NO rescan
  // classification (not a route/island, not in a closure): the handoff must
  // still be dropped, or the first pass adopts a stale snapshot.
  server.watcher.emit('change', join(root, 'app/components/card.tsx'));
  expect(peekStartupScanHandoff(state)).toBeUndefined();

  const afterEdit = counts();
  const buildStart = createBuildStartHook(state).buildStart!;
  await buildStart.call({ resolve: () => Promise.resolve(null) });
  // The first pass scanned the real tree itself instead of adopting the
  // snapshot.
  expect(counts()).toEqual({
    scanRoutes: afterEdit.scanRoutes + 1,
    scanIslands: afterEdit.scanIslands + 1,
    deriveAdmittedPackages: afterEdit.deriveAdmittedPackages + 1,
  });
  closeServer(hook);
});

test('fallback path: add and unlink tree events also clear the handoff', async () => {
  for (const [event, file] of [
    ['unlink', join(root, 'app/components/card.tsx')],
    ['add', join(root, 'app/components/notes.txt')],
  ] as const) {
    resetCalls();
    const { state } = devState();
    const hook = createConfigureServerHook(state);
    const server = fallbackServer();
    await hook.configureServer!(server as never);
    expect(peekStartupScanHandoff(state), event).toBeDefined();
    server.watcher.emit(event, file);
    expect(peekStartupScanHandoff(state), event).toBeUndefined();
    closeServer(hook);
  }
});

test('fallback path: a failed startup scan leaves no partial handoff behind', async () => {
  resetCalls();
  const { state } = devState();
  calls.deriveFailure = new Error('admission derivation failed');
  const hook = createConfigureServerHook(state);
  await expect(hook.configureServer!(fallbackServer() as never)).rejects.toThrow(
    'admission derivation failed',
  );
  // The partial routes/islands snapshot was withdrawn: adopting it would skip
  // the real scan forever.
  expect(peekStartupScanHandoff(state)).toBeUndefined();
  const afterFailure = counts();
  expect(afterFailure).toEqual({ scanRoutes: 1, scanIslands: 1, deriveAdmittedPackages: 1 });

  // A later pass of the same state scans the tree itself.
  const buildStart = createBuildStartHook(state).buildStart!;
  await buildStart.call({ resolve: () => Promise.resolve(null) });
  expect(counts()).toEqual({
    scanRoutes: afterFailure.scanRoutes + 1,
    scanIslands: afterFailure.scanIslands + 1,
    deriveAdmittedPackages: afterFailure.deriveAdmittedPackages + 1,
  });
});

test('fallback path: a tree event DURING the startup scan also invalidates the snapshot', async () => {
  resetCalls();
  const { state } = devState();
  const hook = createConfigureServerHook(state);
  const server = fallbackServer();
  // An edit lands while the admission derivation is awaited — after the scan
  // published its routes/islands half, before the permanent listeners exist.
  calls.observeDuringDerive = () => {
    server.watcher.emit('change', join(root, 'app/components/card.tsx'));
  };
  await hook.configureServer!(server as never);
  calls.observeDuringDerive = undefined;
  // The snapshot is stale: the first pass must rescan rather than adopt it.
  expect(peekStartupScanHandoff(state)).toBeUndefined();
  const afterScan = counts();
  const buildStart = createBuildStartHook(state).buildStart!;
  await buildStart.call({ resolve: () => Promise.resolve(null) });
  expect(counts()).toEqual({
    scanRoutes: afterScan.scanRoutes + 1,
    scanIslands: afterScan.scanIslands + 1,
    deriveAdmittedPackages: afterScan.deriveAdmittedPackages + 1,
  });
  closeServer(hook);
});

test('direct call: a failed startup scan withdraws its OWN handoff', async () => {
  resetCalls();
  const { state, resolver } = devState();
  calls.deriveFailure = new Error('admission derivation failed');
  // No configureServer catch to lean on: the scan itself must drop the partial
  // routes/islands snapshot before rethrowing.
  await expect(
    scanStartupPackageIslands(state, resolver, createScanPass(createDirectScanSources())),
  ).rejects.toThrow('admission derivation failed');
  expect(peekStartupScanHandoff(state)).toBeUndefined();
});

test('fallback path: the handoff is honestly incomplete while the admission derives', async () => {
  resetCalls();
  const { state, resolver } = devState();
  let observedAdmission: unknown = 'not-observed';
  let observedRoutes = -1;
  let observedOwnAdmission = true;
  calls.observeDuringDerive = () => {
    const pending = peekStartupScanHandoff(state);
    observedAdmission = pending?.admission;
    observedRoutes = pending?.routes.length ?? -1;
    observedOwnAdmission = pending !== undefined && Object.hasOwn(pending, 'admission');
  };
  await scanStartupPackageIslands(state, resolver, createScanPass(createDirectScanSources()));
  calls.observeDuringDerive = undefined;
  // The already-scanned half is adoptable, and the admission truly is absent
  // (no `undefined as unknown as PackageAdmission` placeholder): a re-entrant
  // consumer in this window derives its own admission.
  expect(observedRoutes).toBe(1);
  expect(observedAdmission).toBeUndefined();
  // Not merely `undefined`-valued: the record carries NO admission slot yet
  // (the retired `admission: undefined as unknown as PackageAdmission`
  // placeholder is what the optional field replaces).
  expect(observedOwnAdmission).toBe(false);
  expect(peekStartupScanHandoff(state)?.admission).toBeDefined();
});

test('guard: the handoff TYPE states the incomplete window instead of casting it away', () => {
  const routerSrc = join(REPO_ROOT, 'packages/router/src/vite');
  // The admission is absent until the derivation returns, and the type must say
  // so; a required field could only be created with an `undefined` cast.
  const handoff = readFileSync(join(routerSrc, 'internal/startup-scan-handoff.ts'), 'utf8');
  expect(handoff).toMatch(/admission\?:\s*PackageAdmission;/u);
  expect(handoff).not.toMatch(/admission:\s*PackageAdmission;/u);
  for (const file of ['internal/startup-scan-handoff.ts', 'plugin-scan-packages.ts']) {
    const source = readFileSync(join(routerSrc, file), 'utf8');
    expect(source, file).not.toMatch(/undefined\s+as\s+unknown\s+as/u);
  }
});
