/**
 * Dev watcher shutdown (item 14): one idempotent cleanup serves normal and
 * middleware-mode Vite servers. A close must clear the debounce timer, stop a
 * rescan that is already queued/executing before it invalidates modules or
 * sends a reload, and leave the shared watch directories alone.
 *
 * Restart reuse (22-item re-review): Vite reuses one plugin instance across a
 * restart and runs the replacement server's `configureServer` BEFORE the
 * outgoing server's `closeBundle`. Disposal is keyed by server identity, so an
 * outgoing close must not collect the replacement's listeners — and a close
 * landing while the initial package scan still awaits must install nothing on
 * that server.
 */
import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { expect, test, vi } from 'vitest';
import { join } from 'node:path';
import type { ScanPass } from '../src/vite/internal/scan-pass.ts';
import { TestFileWatcher, testDevModuleGraphs, waitFor } from './test-watcher.ts';

const rescanMocks = vi.hoisted(() => ({
  rescanRoutes: vi.fn<(state: unknown, sources: ScanPass) => Promise<void>>(async () => {}),
  rescanIslands: vi.fn<(state: unknown, sources: ScanPass) => Promise<void>>(async () => {}),
}));

vi.mock('../src/vite/plugin-rescans.ts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/vite/plugin-rescans.ts')>();
  return {
    ...actual,
    rescanRoutes: rescanMocks.rescanRoutes,
    rescanIslands: rescanMocks.rescanIslands,
  };
});

const { createOpenPlugin } = await import('../src/vite/plugin.ts');

const INDEX_ROUTE = `export const tagName = 'test-index-page';
export default function Page() { return <main></main>; }
`;

type Hooked = {
  buildStart?: () => Promise<void>;
  configureServer?: (server: unknown) => Promise<void>;
  closeBundle?: () => void;
};

async function wait(ms: number): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}

class FakeWatcher extends TestFileWatcher {
  /** Watch paths this hook family added. */
  readonly added: string[] = [];

  override add(path: string): void {
    this.added.push(path);
  }
}

interface FakeServerHandle<W extends TestFileWatcher = FakeWatcher> {
  environment: object;
  server: unknown;
  watcher: W;
  sent: unknown[];
  invalidated: string[];
}

/** One fake Vite server; `normal` mirrors the HTTP-server shape, `middleware` the null shape. */
function createFakeServer<W extends TestFileWatcher>(
  dir: string,
  watcher: W,
  sent: unknown[],
  invalidated: string[],
  normal: boolean,
): FakeServerHandle<W> {
  const graphs = testDevModuleGraphs((id) => invalidated.push(id));
  return {
    environment: graphs.environments.client,
    server: {
      config: { root: dir },
      watcher,
      hot: { send: (payload: unknown) => sent.push(payload) },
      ...graphs,
      httpServer: normal ? { on: () => {}, off: () => {} } : null,
      pluginContainer: { resolveId: () => Promise.resolve(null) },
    },
    watcher,
    sent,
    invalidated,
  };
}

async function createHarness(dir: string) {
  const routesDir = join(dir, 'routes');
  await mkdir(routesDir, { recursive: true });
  await mkdir(join(dir, 'islands'));
  await writeFile(
    join(dir, 'islands', 'card.tsx'),
    'export const openElement = { hydrate: "idle" };\nexport default function Card() { return null; }\n',
  );
  await writeFile(join(routesDir, 'index.tsx'), INDEX_ROUTE);
  const plugins = createOpenPlugin({ routesDir, islandsDir: join(dir, 'islands') }) as Hooked[];
  const core = plugins.find((plugin) => (plugin as { name?: string }).name === 'open:core')!;
  await core.buildStart!();

  /** Configure one more server on the SAME plugin instance (a Vite restart). */
  const addServer = async (normal = false): Promise<FakeServerHandle> => {
    const watcher = new FakeWatcher();
    const handle = createFakeServer(dir, watcher, [], [], normal);
    await core.configureServer!(handle.server);
    rescanMocks.rescanRoutes.mockClear();
    rescanMocks.rescanIslands.mockClear();
    return handle;
  };

  return { core, routesDir, addServer };
}

async function configuredPlugin(dir: string, normal: boolean) {
  const { core, routesDir, addServer } = await createHarness(dir);
  const handle = await addServer(normal);
  return { core, routesDir, ...handle };
}

test('dev startup scans walk the optimized dependency’s client source from a custom Vite cache', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-watch-optimize-'));
  const routesDir = join(dir, 'routes');
  const routeFile = join(routesDir, 'index.tsx');
  const browserEntry = join(dir, 'browser.js');
  const missing = join(dir, 'missing.js');
  const optimized = join(dir, 'custom-vite-cache/deps/conditional.js');
  const externalFile = join(dir, 'custom-vite-cache/deps/external.js');
  const unmapped = join(dir, 'custom-vite-cache/unmapped.js');
  const core = (
    createOpenPlugin({
      routesDir,
      layout: false,
    }) as Hooked[]
  ).find((plugin) => (plugin as { name?: string }).name === 'open:core')!;
  const fake = createFakeServer(dir, new FakeWatcher(), [], [], false);
  const resolveId = vi.fn((specifier: string) => {
    if (specifier === 'unmapped') return Promise.resolve({ id: unmapped });
    if (specifier === 'conditional') return Promise.resolve({ id: `${optimized}?v=hash` });
    if (specifier === 'virtual:probe') return Promise.resolve({ id: '\0virtual:probe' });
    if (specifier === 'external') {
      return Promise.resolve({ id: externalFile, external: 'absolute' as const });
    }
    if (specifier === './missing.js') return Promise.resolve({ id: missing });
    return Promise.resolve(null);
  });
  const ssrResolveId = vi.fn(() => Promise.resolve({ id: join(dir, 'node.js') }));
  const isOptimizedDepFile = vi.fn(
    (id: string) => id.startsWith(optimized) || id === externalFile || id === unmapped,
  );
  const { environments } = testDevModuleGraphs();
  const warnOnce = vi.fn();
  const server = Object.assign(fake.server as object, {
    config: { root: dir, logger: { warnOnce } },
    pluginContainer: { resolveId },
    environments: {
      client: {
        ...environments.client,
        depsOptimizer: {
          isOptimizedDepFile,
          getOptimizedDepId: (dep: { id: string }) =>
            dep.id === 'conditional' ? `${optimized}?v=hash` : unmapped,
          metadata: {
            depInfoList: [
              { id: 'conditional', file: join(dir, 'bundle.js'), src: browserEntry },
              { id: 'unmapped', file: unmapped },
            ],
          },
        },
        pluginContainer: { resolveId, buildStart: () => core.buildStart!() },
      },
      ssr: { ...environments.ssr, pluginContainer: { resolveId: ssrResolveId } },
    },
  });
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    await mkdir(routesDir);
    await writeFile(
      routeFile,
      `${INDEX_ROUTE}\nimport 'conditional';\nimport 'unmapped';\nimport 'virtual:probe';\nimport 'external';\n`,
    );
    await writeFile(browserEntry, "import './missing.js';\n");
    await core.configureServer!(server);

    expect(resolveId).toHaveBeenCalledWith('./missing.js', browserEntry);
    expect(resolveId).toHaveBeenCalledWith('external', routeFile);
    expect(isOptimizedDepFile).not.toHaveBeenCalledWith(externalFile);
    expect(ssrResolveId).not.toHaveBeenCalled();
    expect(warn).toHaveBeenCalledWith(
      expect.stringContaining(`[OE_MODULE_WALK_SOURCE_UNREADABLE] ${missing}`),
    );
    expect(warnOnce).toHaveBeenCalledWith(expect.stringContaining('unmapped'));
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining(unmapped));
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining(optimized));
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining(externalFile));
    expect(warn).not.toHaveBeenCalledWith(expect.stringContaining('virtual:probe'));
  } finally {
    warn.mockRestore();
    core.closeBundle!();
    await rm(dir, { recursive: true, force: true });
  }
});

test('real Vite client scan preserves plugin redirects and browser exports with a custom cache', async () => {
  const { createServer } = await import('vite');
  const { createOpenPluginState } = await import('../src/vite/plugin-config.ts');
  const { createConfigureServerHook } = await import('../src/vite/plugin-watch.ts');
  const root = await realpath(await mkdtemp(join(tmpdir(), 'oe-client-scan-')));
  const pkg = join(root, 'node_modules', 'conditional');
  const importer = join(root, 'main.js');
  try {
    await mkdir(pkg, { recursive: true });
    await writeFile(
      join(pkg, 'package.json'),
      JSON.stringify({
        name: 'conditional',
        type: 'module',
        exports: { browser: './browser.js', default: './server.js' },
      }),
    );
    await writeFile(join(pkg, 'browser.js'), 'export default "browser"');
    await writeFile(join(pkg, 'server.js'), 'export default "server"');
    await writeFile(importer, "import 'redirected';");
    const state = createOpenPluginState();
    state.viteRoot = root;
    const server = await createServer({
      root,
      configFile: false,
      logLevel: 'silent',
      cacheDir: 'custom-cache',
      server: { middlewareMode: true, watch: null },
      optimizeDeps: { include: ['conditional'] },
      plugins: [
        {
          name: 'redirect',
          enforce: 'pre',
          resolveId(id, from) {
            if (id === 'redirected') return this.resolve('conditional', from);
          },
        },
        { name: 'scan', ...createConfigureServerHook(state) },
      ],
    });
    try {
      const client = server.environments.client;
      const answer = await client.pluginContainer.resolveId('redirected', importer);
      expect(client.depsOptimizer?.isOptimizedDepFile(answer!.id)).toBe(true);
      const source = await state.devScanResolver!.resolve('redirected', importer);
      expect(source?.id).toBe(join(pkg, 'browser.js'));
      // Resolution can finish before the optimizer writes the module.
      // Consume it before closing the server and deleting its cache.
      const transformed = await client.transformRequest(answer!.id);
      expect(transformed?.code).toContain('browser');
    } finally {
      await server.close();
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('normal and middleware server shapes share the closeBundle cleanup, idempotently', async () => {
  for (const normal of [true, false]) {
    const dir = await mkdtemp(join(tmpdir(), 'oe-watch-cleanup-'));
    try {
      const { core, routesDir, watcher, sent, invalidated } = await configuredPlugin(dir, normal);

      // A debounce is pending when the server closes: it must never run.
      watcher.emit('change', join(routesDir, 'index.tsx'));
      // The change listener also invalidates the SSR entry synchronously; only
      // what happens AFTER close is the contract under test.
      invalidated.length = 0;
      sent.length = 0;
      core.closeBundle!();
      core.closeBundle!();
      await wait(60);
      expect(
        rescanMocks.rescanRoutes,
        `normal=${normal}: pending debounce stopped`,
      ).not.toHaveBeenCalled();
      expect(sent, `normal=${normal}: no reload after close`).toEqual([]);
      expect(invalidated, `normal=${normal}: no module invalidation after close`).toEqual([]);

      // Listeners were removed, not the shared watch paths.
      watcher.emit('change', join(routesDir, 'index.tsx'));
      await wait(40);
      expect(
        rescanMocks.rescanRoutes,
        `normal=${normal}: closed watcher ignores edits`,
      ).not.toHaveBeenCalled();
    } finally {
      await rm(dir, { recursive: true }).catch(() => {});
    }
  }
});

test('an executing rescan stops before invalidation and reload once the server closes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-watch-inflight-'));
  try {
    const { core, routesDir, watcher, sent, invalidated } = await configuredPlugin(dir, false);
    const gate = Promise.withResolvers<void>();
    rescanMocks.rescanRoutes.mockImplementationOnce(async () => {
      await gate.promise;
    });

    watcher.emit('change', join(routesDir, 'index.tsx'));
    // The synchronous SSR-entry invalidation is not the rescan under test.
    invalidated.length = 0;
    sent.length = 0;
    await wait(40); // debounce elapsed; the mock rescan is now awaiting its gate
    expect(rescanMocks.rescanRoutes).toHaveBeenCalledTimes(1);

    core.closeBundle!();
    gate.resolve();
    await wait(30);

    expect(
      rescanMocks.rescanIslands,
      'the pass ends after the closed check',
    ).not.toHaveBeenCalled();
    expect(invalidated, 'no invalidation from a rescan that finished after close').toEqual([]);
    expect(sent, 'no reload from a rescan that finished after close').toEqual([]);
  } finally {
    await rm(dir, { recursive: true }).catch(() => {});
  }
});

test('coalesced events share a scan and an edit during that scan starts a fresh pass', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-watch-snapshot-'));
  const complete = Promise.withResolvers<void>();
  const { core, routesDir, watcher, sent } = await configuredPlugin(dir, false);
  const route = join(routesDir, 'index.tsx');
  const snapshots: Array<string | undefined> = [];
  try {
    rescanMocks.rescanRoutes
      .mockImplementationOnce(async (_state, sources) => {
        snapshots.push(await sources.readSource(route));
        await complete.promise;
      })
      .mockImplementationOnce(async (_state, sources) => {
        snapshots.push(await sources.readSource(route));
      });
    rescanMocks.rescanIslands.mockImplementationOnce(async (_state, sources) => {
      snapshots.push(await sources.readSource(route));
    });

    watcher.emit('change', route);
    watcher.emit('change', join(dir, 'islands/card.tsx'));
    await waitFor(() => snapshots.length === 1, 'the first route scan');
    const editedRoute = INDEX_ROUTE + '\n// Edit during the first pass\n';
    await writeFile(route, editedRoute);
    watcher.emit('change', route);
    complete.resolve();

    await waitFor(() => sent.length === 2, 'both descriptor reloads');
    expect(snapshots).toEqual([INDEX_ROUTE, INDEX_ROUTE, editedRoute]);
  } finally {
    complete.resolve();
    core.closeBundle!();
    await rm(dir, { recursive: true, force: true });
  }
});

test('closeBundle leaves the shared route/island watch paths registered', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-watch-shared-'));
  try {
    const { core, watcher } = await configuredPlugin(dir, false);
    const unwatch = vi.fn();
    Object.assign(watcher, { unwatch });
    core.closeBundle!();
    expect(
      unwatch,
      'cleanup must not unwatch paths another plugin may share',
    ).not.toHaveBeenCalled();
  } finally {
    await rm(dir, { recursive: true }).catch(() => {});
  }
});

test('a restart close disposes only the outgoing server, leaving the replacement listening', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-watch-restart-'));
  try {
    const { core, routesDir, addServer } = await createHarness(dir);
    const outgoing = await addServer(false);
    // Vite restart order: the replacement server is created (configureServer)
    // BEFORE the outgoing server closes (closeBundle).
    const replacement = await addServer(false);

    core.closeBundle!.call({ environment: outgoing.environment });
    core.closeBundle!.call({ environment: outgoing.environment });

    // The outgoing server is no longer wired to its watcher.
    rescanMocks.rescanRoutes.mockClear();
    outgoing.watcher.emit('change', join(routesDir, 'index.tsx'));
    await wait(40);
    expect(
      rescanMocks.rescanRoutes,
      'the outgoing server no longer responds',
    ).not.toHaveBeenCalled();

    // The replacement kept its listeners: the debounced rescan still runs.
    replacement.sent.length = 0;
    replacement.invalidated.length = 0;
    replacement.watcher.emit('change', join(routesDir, 'index.tsx'));
    await wait(60);
    expect(rescanMocks.rescanRoutes, 'the replacement server still rescans').toHaveBeenCalledTimes(
      1,
    );
    expect(replacement.sent, 'the replacement server still reloads').toEqual([
      { type: 'full-reload' },
    ]);
    expect(replacement.invalidated, 'the replacement server still invalidates').not.toEqual([]);

    // Closing the replacement disposes the rest; a second close is a no-op.
    core.closeBundle!.call({ environment: replacement.environment });
    core.closeBundle!.call({ environment: replacement.environment });
    replacement.sent.length = 0;
    replacement.invalidated.length = 0;
    rescanMocks.rescanRoutes.mockClear();
    replacement.watcher.emit('change', join(routesDir, 'index.tsx'));
    await wait(40);
    expect(
      rescanMocks.rescanRoutes,
      'the replacement is cleaned on its own close',
    ).not.toHaveBeenCalled();
    expect(replacement.sent, 'no reload after the replacement closes').toEqual([]);
    expect(replacement.invalidated, 'no invalidation after the replacement closes').toEqual([]);
  } finally {
    await rm(dir, { recursive: true }).catch(() => {});
  }
});

test('a close during initial discovery installs no listeners on that server', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-watch-scan-window-'));
  try {
    const { core, routesDir } = await createHarness(dir);
    const watcher = new FakeWatcher();
    const sent: unknown[] = [];
    const invalidated: string[] = [];
    const server = createFakeServer(dir, watcher, sent, invalidated, false);
    rescanMocks.rescanRoutes.mockClear();
    rescanMocks.rescanIslands.mockClear();

    // Do not await: configureServer parks on the buildStart await AFTER
    // registering its placeholder, so this close lands inside that window.
    const configuring = core.configureServer!(server.server);
    core.closeBundle!();
    await configuring;

    expect(watcher.added, 'no watch paths are added by a server closed mid-scan').toEqual([]);
    watcher.emit('change', join(routesDir, 'index.tsx'));
    await wait(40);
    expect(
      rescanMocks.rescanRoutes,
      'no listeners are installed for the closed server',
    ).not.toHaveBeenCalled();
    expect(sent, 'no reload from a server closed mid-scan').toEqual([]);
    expect(invalidated, 'no invalidation from a server closed mid-scan').toEqual([]);

    // The cancelled placeholder must not leave a stale registration behind.
    core.closeBundle!();
  } finally {
    await rm(dir, { recursive: true }).catch(() => {});
  }
});

test('a direct close without a hook context cleans up listeners', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-watch-noop-'));
  try {
    const { core, routesDir } = await createHarness(dir);
    const watcher = new TestFileWatcher();
    const sent: unknown[] = [];
    const invalidated: string[] = [];
    const server = createFakeServer(dir, watcher, sent, invalidated, false);
    await core.configureServer!(server.server);
    rescanMocks.rescanRoutes.mockClear();

    core.closeBundle!();

    watcher.emit('change', join(routesDir, 'index.tsx'));
    await wait(40);
    expect(
      rescanMocks.rescanRoutes,
      'flag-less watcher cleanup still removes listeners',
    ).not.toHaveBeenCalled();
    expect(sent).toEqual([]);
    expect(invalidated).toEqual([]);
  } finally {
    await rm(dir, { recursive: true }).catch(() => {});
  }
});
