/**
 * @openelement/router — MDX lowering-slot lifecycle (audit RK-07).
 *
 * Four defects, one seam:
 *
 * 1. The slot (`plugin-mdx-scan-hook.ts`) was a module-level `??=` cell: the
 *    FIRST publisher won for the life of the process and nothing could reset
 *    it. Each composition's lowering closure captures ITS project root and
 *    routes dir, so a process that hosts more than one Vite composition (an SSG
 *    build's inline builds, a dev server followed by a build, a test harness)
 *    lowered every later composition's `.mdx` routes under a CLOSED
 *    composition's root — or failed closed on that closure's missing anchor —
 *    until the process restarted.
 *
 *    The registration is now owner-keyed and revocable: the newest publisher
 *    wins, an attributed dev/server close revokes exactly its own registration,
 *    and a superseded publisher's close can never wipe its replacement. An
 *    empty slot keeps the documented "not composed" behavior (the scan reports
 *    a note, never a silent drop).
 *
 * 2. `loadLower()` cached a REJECTED import promise forever: a missing optional
 *    `marked` peer (or a transient loader failure) poisoned every later `.mdx`
 *    transform and the declared-tag scan for the rest of the process. The cache
 *    slot now clears on rejection so the next request retries instead of
 *    inheriting a failed attempt.
 *
 * 3. The close path could not attribute a watch-disabled dev server's close:
 *    it read `server.watcher.closed` and returned unless it was `true`, but
 *    Vite's `NoopWatcher` (`server.watch: null`) carries no `closed` property,
 *    so closing a watch-disabled server left the active lowering registered.
 *    The next scan/composition then lowered `.mdx` routes through the closed
 *    composition's captured root — the exact "closed composition wins" shape
 *    defect 1 removed for builds. The fix attributes a close by the closing
 *    ENVIRONMENT (`closeBundle`'s plugin context names it), which is exact for
 *    every watcher shape, and keeps the watcher flag only as the fallback for a
 *    caller that drives the hook without a Vite context (audit RK-07).
 *
 * 4. The release point was tied to a BUILD close too: Vite runs ONE
 *    `configResolved` but a `buildStart` for every pass (each `build --watch`
 *    rebuild and every environment of a multi-environment build), so the first
 *    pass's `closeBundle` released the lowering and every later pass scanned
 *    with an empty slot — a composed `.mdx` app reported
 *    `OE_DECLARED_TAG_MDX_PLUGIN_NOT_COMPOSED` and dropped its declared tags on
 *    every rebuild after the first. The fix re-arms on every `buildStart` and
 *    never releases on a build close; only an attributed dev/server close
 *    releases.
 *
 * The consumer-form rows drive the REAL `mdxPlugin()`: the registered lowering
 * is the one the declared-tag scan would read, so "which composition wins" is
 * asserted by the tag the lowering derives for a route, not by reading the
 * registry internals. The real-Vite rows boot actual Vite servers/builders: a
 * `createServer()` with `server.watch: null` (the flag-less watcher only exists
 * there), a `build --watch` project (a real rebuild), and a real
 * multi-environment `createBuilder().buildApp()`.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { build, createBuilder, createServer, type Plugin, type ViteDevServer } from 'vite';
import { afterEach, expect, test, vi } from 'vitest';
import { mdxPlugin } from '../src/vite/plugin-mdx.ts';
import {
  mdxScanLowering,
  publishMdxScanLowering,
  type MdxScanLower,
} from '../src/vite/plugin-mdx-scan-hook.ts';

afterEach(() => {
  // A build close never releases (the D1 contract), so a real-build row leaves
  // its registration armed: clear the TOP-LEVEL module instance's slot
  // explicitly (publish-then-dispose replaces and revokes) so the next row
  // starts from the documented empty state.
  publishMdxScanLowering({}, lowerAs('reset'))();
  vi.doUnmock('../src/vite/plugin-mdx-lower.ts');
  vi.resetModules();
});

/** A lowering double whose answer names its publisher (identity, not content). */
const lowerAs =
  (marker: string): MdxScanLower =>
  () =>
    Promise.resolve(
      `export const openElement = defineIslandConfig({ tag: '${marker}', root: 'shadow' });\n`,
    );

/** Resolve a plugin's hooks without asking Vite to run them. */
function resolveConfig(
  plugin: ReturnType<typeof mdxPlugin>,
  config: { root: string; command: 'build' | 'serve' },
): void {
  (plugin.configResolved as (value: typeof config) => void)(config);
}

test('a later publisher replaces the active lowering; a superseded close is a no-op (RK-07)', () => {
  const ownerA = {};
  const ownerB = {};
  const lowerA = lowerAs('owner-a');
  const lowerB = lowerAs('owner-b');

  const disposeA = publishMdxScanLowering(ownerA, lowerA);
  expect(mdxScanLowering()).toBe(lowerA);

  // A second composition publishes: the newest publisher is the one whose scan
  // is about to run. The old `??=` cell kept `lowerA` here forever.
  const disposeB = publishMdxScanLowering(ownerB, lowerB);
  expect(mdxScanLowering()).toBe(lowerB);

  // The superseded publisher's close must not wipe the replacement.
  disposeA();
  expect(mdxScanLowering()).toBe(lowerB);

  // The active publisher's own close DOES revoke it: the slot is resettable,
  // never a permanently-welded first winner.
  disposeB();
  expect(mdxScanLowering()).toBeUndefined();

  // The revoker is idempotent, and a new registration can follow.
  disposeB();
  publishMdxScanLowering(ownerA, lowerA);
  expect(mdxScanLowering()).toBe(lowerA);
});

test('the lowering follows the composition whose config resolved last (RK-07)', async () => {
  const pluginA = mdxPlugin({ routesDir: '/app-a/routes' });
  const pluginB = mdxPlugin({ routesDir: '/app-b/routes' });
  // Composition A resolves first (it is the closed one a later build must not
  // keep reading), then composition B — the live one.
  resolveConfig(pluginA, { root: '/app-a', command: 'build' });
  resolveConfig(pluginB, { root: '/app-b', command: 'build' });

  const active = mdxScanLowering();
  expect(active).toBeDefined();
  // The route tag proves WHICH closure ran: A's routes dir would not make
  // `/app-b/...` route-relative and would lower the basename tag instead.
  await expect(active!('# Nested\n', '/app-b/routes/docs/x.mdx', undefined)).resolves.toContain(
    "tag: 'docs-x'",
  );

  // A's own build ending (a stale close) cannot revoke B's registration.
  (pluginA.closeBundle as () => void)();
  expect(mdxScanLowering()).toBeDefined();
  await expect(active!('# Nested\n', '/app-b/routes/x.mdx', undefined)).resolves.toContain(
    "tag: 'x-page'",
  );

  // A BUILD close never releases (RK-07 D1): every pass re-arms at
  // `buildStart`, so the resolved build's registration stays armed for the
  // next pass instead of emptying between passes. Only an attributed dev/server
  // close releases (the dev rows above/below own that direction).
  (pluginB.closeBundle as () => void)();
  expect(mdxScanLowering()).toBeDefined();
  await expect(active!('# Nested\n', '/app-b/routes/x.mdx', undefined)).resolves.toContain(
    "tag: 'x-page'",
  );
});

test('a rejected lowering load is retried, never cached forever (RK-07)', async () => {
  vi.resetModules();
  // The optional peer is missing for this attempt: the loader's import rejects
  // with the package name in the message (the optional-peer diagnostic).
  vi.doMock('../src/vite/plugin-mdx-lower.ts', () => {
    throw new Error("Cannot find package 'marked'");
  });
  const { mdxPlugin: freshMdxPlugin } = await import('../src/vite/plugin-mdx.ts');
  const plugin = freshMdxPlugin();
  const transform = plugin.transform as (
    this: unknown,
    code: string,
    id: string,
  ) => Promise<{ code: string } | null>;
  const id = '\0open-mdx:/app/routes/retry.mdx.tsx';

  // First attempt fails closed: the lazy lowering import rejects.
  const failure = await transform.call({}, '# Retry\n', id).catch((error: unknown) => error);
  expect(failure).toBeInstanceOf(Error);

  // The environment is fixed (the module resolves again). The SAME plugin
  // instance must recover: the rejected load is not a fact about the instance.
  vi.doUnmock('../src/vite/plugin-mdx-lower.ts');
  const recovered = await transform.call({}, '# Retry\n', id);
  expect(recovered?.code).toContain("tag: 'retry-page'");
});

/** One fake dev composition: its watcher shape and its environment identities. */
interface FakeDevServer {
  watcher: { closed?: boolean; close: () => void };
  environments: Record<string, object>;
}

/** A fake dev server; `closed` omitted models Vite's flag-less NoopWatcher. */
function fakeDevServer(closed: boolean | undefined): FakeDevServer {
  const watcher: { closed?: boolean; close: () => void } = { close: () => {} };
  if (closed !== undefined) watcher.closed = closed;
  return { watcher, environments: { client: {} } };
}

test('a flag-less NoopWatcher dev close releases the active lowering (RK-07)', () => {
  const plugin = mdxPlugin();
  resolveConfig(plugin, { root: '/app', command: 'serve' });
  expect(mdxScanLowering()).toBeDefined();
  (plugin.configureServer as (server: unknown) => void)(fakeDevServer(undefined));

  // A direct hook call has no Vite environment to attribute the close, and a
  // watcher with no boolean `closed` cannot prove it is open: the close is
  // attributed conservatively (the core plugin's flag-less fallback). The old
  // code read the missing flag as "not closed" and kept the lowering alive.
  (plugin.closeBundle as () => void)();
  expect(mdxScanLowering()).toBeUndefined();
});

test('a dev restart: the outgoing close cannot revoke the replacement lowering (RK-07)', () => {
  const plugin = mdxPlugin();
  resolveConfig(plugin, { root: '/app', command: 'serve' });
  (plugin.configureServer as (server: unknown) => void)(fakeDevServer(false));

  // A Vite restart reuses the plugin instance and resolves/configures the
  // replacement composition BEFORE the outgoing server's closeBundle.
  resolveConfig(plugin, { root: '/app', command: 'serve' });
  const replacement = fakeDevServer(false);
  (plugin.configureServer as (server: unknown) => void)(replacement);

  // The outgoing close runs against the LAST server's identity: its watcher is
  // provably open, so the close is superseded and the replacement stays.
  (plugin.closeBundle as () => void)();
  expect(mdxScanLowering(), 'the outgoing close must not revoke the replacement').toBeDefined();

  // The replacement's own close is the release point.
  replacement.watcher.closed = true;
  (plugin.closeBundle as () => void)();
  expect(mdxScanLowering()).toBeUndefined();
});

test('close attribution follows the closing environment, not the watcher flag (RK-07)', () => {
  const plugin = mdxPlugin();
  resolveConfig(plugin, { root: '/app', command: 'serve' });
  const outgoing = fakeDevServer(undefined);
  (plugin.configureServer as (server: unknown) => void)(outgoing);

  resolveConfig(plugin, { root: '/app', command: 'serve' });
  const replacement = fakeDevServer(undefined);
  (plugin.configureServer as (server: unknown) => void)(replacement);

  const closeBundle = plugin.closeBundle as unknown as (this: { environment: object }) => void;
  // The outgoing server's close names one of ITS environments: not the last
  // server's, so the replacement survives even though BOTH watchers are
  // flag-less (a watch-disabled restart).
  closeBundle.call({ environment: outgoing.environments.client! });
  expect(mdxScanLowering(), 'an outgoing environment is not the last server').toBeDefined();

  // The replacement's own environment close is the release point.
  closeBundle.call({ environment: replacement.environments.client! });
  expect(mdxScanLowering()).toBeUndefined();
});

/**
 * Boot a REAL Vite dev server over the plugin under test. `watchDisabled`
 * selects Vite's flag-less `NoopWatcher` (`server.watch: null`); port 0 keeps
 * the probe off the machine's dev ports.
 */
async function bootRealViteDevServer(options: { watchDisabled: boolean }): Promise<{
  server: ViteDevServer;
  close: () => Promise<void>;
}> {
  const root = await mkdtemp(join(tmpdir(), 'oe-mdx-slot-'));
  await writeFile(join(root, 'index.html'), '<html><body>probe</body></html>', 'utf8');
  const server = await createServer({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [mdxPlugin()],
    server: options.watchDisabled ? { watch: null, port: 0 } : { port: 0 },
  });
  await server.listen();
  return {
    server,
    async close() {
      await server.close().catch(() => {});
      await rm(root, { recursive: true, force: true });
    },
  };
}

test('a real Vite dev server close releases the lowering for both watcher shapes (RK-07)', async () => {
  for (const watchDisabled of [false, true]) {
    const { server, close } = await bootRealViteDevServer({ watchDisabled });
    try {
      expect(
        mdxScanLowering(),
        `the ${watchDisabled ? 'watch-disabled' : 'chokidar'} dev composition publishes the lowering`,
      ).toBeDefined();
      await server.close();
      expect(
        mdxScanLowering(),
        watchDisabled
          ? 'closing the NoopWatcher (server.watch: null) server releases the slot'
          : 'closing the chokidar server releases the slot',
      ).toBeUndefined();
    } finally {
      await close();
    }
  }
});

test('a real Vite restart keeps the replacement lowering until its close (RK-07)', async () => {
  for (const watchDisabled of [false, true]) {
    const { server, close } = await bootRealViteDevServer({ watchDisabled });
    try {
      await server.restart();
      expect(
        mdxScanLowering(),
        `the outgoing close must not revoke the replacement composition after a restart (${watchDisabled ? 'NoopWatcher' : 'chokidar'})`,
      ).toBeDefined();
      await server.close();
      expect(mdxScanLowering(), 'the replacement close is the release point').toBeUndefined();
    } finally {
      await close();
    }
  }
});

/** What one build pass saw at its `buildStart` (the scan's consumer read). */
interface BuildPassProbe {
  readonly environment: string;
  readonly slot: boolean;
  readonly tag: string | undefined;
}

/** Read the slot exactly like the declared-tag scan's `.mdx` branch does. */
async function readLoweringSlot(): Promise<{ slot: boolean; tag: string | undefined }> {
  const lower = mdxScanLowering();
  if (lower === undefined) return { slot: false, tag: undefined };
  const lowered = await lower('# Probe\n', '/virtual/app/routes/probe.mdx', undefined);
  return { slot: true, tag: /tag: '([^']+)'/.exec(lowered)?.[1] };
}

/** The probe plugin: one record per `buildStart`, naming its environment. */
function slotProbe(records: BuildPassProbe[]): Plugin {
  return {
    name: 'test:mdx-slot-probe',
    async buildStart(this: { environment?: { name?: string } }) {
      const { slot, tag } = await readLoweringSlot();
      records.push({ environment: this.environment?.name ?? 'build', slot, tag });
    },
  };
}

/** Wait until predicate() holds; fails the test after ~15 s (real rebuilds). */
async function waitForRealBuild(predicate: () => boolean, what: string): Promise<void> {
  const deadline = Date.now() + 15_000;
  while (!predicate()) {
    if (Date.now() > deadline) throw new Error(`Timed out waiting for: ${what}`);
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 20));
  }
}

async function writeBuildFixture(): Promise<{ root: string; entry: string }> {
  const root = await mkdtemp(join(tmpdir(), 'oe-mdx-slot-build-'));
  const entry = join(root, 'entry.js');
  await writeFile(entry, 'export const probe = 1;\n', 'utf8');
  return { root, entry };
}

test('a real Vite build --watch rebuild re-arms the lowering for every pass (RK-07 D1)', async () => {
  const { root, entry } = await writeBuildFixture();
  const records: BuildPassProbe[] = [];
  const watcher = (await build({
    root,
    configFile: false,
    logLevel: 'silent',
    plugins: [mdxPlugin(), slotProbe(records)],
    build: {
      write: false,
      watch: {},
      rollupOptions: { input: entry },
    },
  })) as unknown as { close: () => Promise<void> };
  try {
    // Pass 1: the initial build.
    await waitForRealBuild(() => records.length >= 1, 'the initial build pass');
    // A real rebuild: touch the watched entry so Vite runs buildStart again.
    await writeFile(entry, 'export const probe = 2;\n', 'utf8');
    await waitForRealBuild(() => records.length >= 2, 'the watched rebuild pass');
  } finally {
    await watcher.close().catch(() => {});
    await rm(root, { recursive: true, force: true });
  }
  expect(records.length).toBeGreaterThanOrEqual(2);
  // EVERY pass must see the composed lowering: before the fix the previous
  // pass's close released it, so pass 2 reported not-composed and no tag.
  for (const record of records) {
    expect(record.slot, `pass ${record.environment}: the lowering is registered`).toBe(true);
    expect(record.tag, `pass ${record.environment}: the lowering lowers a route tag`).toBe(
      'probe-page',
    );
  }
});

test('a multi-environment build re-arms after an environment close (RK-07 D1)', async () => {
  const { root, entry } = await writeBuildFixture();
  const records: BuildPassProbe[] = [];
  try {
    const builder = await createBuilder({
      root,
      configFile: false,
      logLevel: 'silent',
      plugins: [mdxPlugin(), slotProbe(records)],
      environments: {
        client: { build: { write: false, rollupOptions: { input: entry } } },
        ssr: { build: { write: false, rollupOptions: { input: entry } } },
      },
    });
    await builder.buildApp();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
  // A real multi-environment build runs one environment after the other: the
  // client pass closes before the ssr pass scans (the D1 shape).
  expect(records.length).toBeGreaterThanOrEqual(2);
  expect(new Set(records.map((record) => record.environment)).size).toBeGreaterThanOrEqual(2);
  for (const record of records) {
    expect(record.slot, `${record.environment}: the lowering is registered`).toBe(true);
    expect(record.tag, `${record.environment}: the lowering lowers a route tag`).toBe('probe-page');
  }
});
