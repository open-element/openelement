/**
 * RK-10: a dev-server session owns a serve-scope for the diagnostics records.
 *
 * A dev server has no exit report consumer — its failure surface is the overlay
 * and the log — and it lives for the whole process. The two process-global
 * records (the router's build-exit warning collector and the compiler's
 * boundary record) used to be written by every dev scan/transform and never
 * drained: a long session grew them without bound (and a rescan re-recorded the
 * same warning), and a later build in the same process could inherit them.
 *
 * This suite drives the REAL `configureServer` / `closeBundle` hook pair over a
 * fake Vite server and pins the session boundary: entering the session clears
 * both records and disables the router collector, a Vite restart keeps the
 * replacement session's scope (the outgoing close releases only its own), and
 * leaving the LAST session clears what the session recorded.
 *
 * It also carries the two consumer-form guards the seam row needs:
 *
 * - the Router's serve transform refuses through the host error channel (the
 *   overlay) WITHOUT recording the compiler boundary record, while the SAME
 *   source under build mode records it — so the test proves the documented skip
 *   instead of merely the absence of writes;
 * - a watcher-less close (Vite's `NoopWatcher` under `server.watch: null`) has
 *   no `closed` flag to attribute the close with, so `closeBundle` takes its
 *   documented conservative fallback and releases EVERY registration — the
 *   replacement's serve scope included. That limitation is pinned here; the
 *   restart guard above applies to the attributable chokidar shape.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, test } from 'vitest';
import { recordCompilerDiagnostics, takeCompilerDiagnostics } from '@openelement/compiler';
import type { DiagnosticEnvelope } from '@openelement/protocol/diagnostics';
import type { ModuleWalkResolver } from '../src/vite/internal/module-graph-walk.ts';
import {
  recordBuildDiagnostic,
  resetBuildExitRecords,
  takeBuildDiagnostics,
} from '../src/vite/internal/build-diagnostics.ts';
import { createOpenPlugin } from '../src/vite/plugin.ts';
import { TestFileWatcher, testDevModuleGraphs } from './test-watcher.ts';

const PROBE_COMPILER_DIAGNOSTIC = {
  code: 'OEC9002',
  message: 'dev transform diagnostic',
  file: '/probe/app/island.tsx',
  line: 3,
  character: 1,
};

function probeWarning(code: string, message: string): DiagnosticEnvelope {
  return { code, severity: 'warning', phase: 'build', message };
}

type Hooked = {
  name?: string;
  config?: (this: unknown, userConfig: unknown, env: unknown) => Promise<unknown>;
  configResolved?: (config: unknown) => void;
  buildStart?: (this: unknown) => Promise<void>;
  configureServer?: (server: unknown) => Promise<void>;
  closeBundle?: () => void;
  transform?: (this: unknown, code: string, id: string) => Promise<unknown>;
};

/** Vite's real watcher exposes a synchronous `closed` flag that attributes a close. */
class FakeWatcher extends TestFileWatcher {
  closed = false;
}

function fakeServer(dir: string): { server: Record<string, unknown>; watcher: FakeWatcher } {
  const watcher = new FakeWatcher();
  return {
    server: {
      config: { root: dir },
      watcher,
      hot: { send: () => {} },
      ...testDevModuleGraphs(),
      httpServer: null,
    },
    watcher,
  };
}

/** Vite's flag-less `NoopWatcher` (`server.watch: null`) cannot attribute a close. */
function fakeNoopServer(dir: string): Record<string, unknown> {
  return {
    config: { root: dir },
    watcher: new TestFileWatcher(),
    hot: { send: () => {} },
    ...testDevModuleGraphs(),
    httpServer: null,
  };
}

const EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js'];

async function writeFixture(root: string, relative: string, content: string): Promise<string> {
  const file = join(root, relative);
  await mkdir(dirname(file), { recursive: true });
  await writeFile(file, content, 'utf8');
  return file;
}

/** A relative-only resolver over the fixture files (the bundler's job, inlined). */
function fixtureResolver(root: string): ModuleWalkResolver {
  return {
    resolve(specifier, importer) {
      if (!specifier.startsWith('.') || importer === undefined) return Promise.resolve(null);
      const base = join(dirname(importer), specifier);
      const target = [base, ...EXTENSIONS.map((extension) => `${base}${extension}`)].find(
        (candidate) => candidate.startsWith(root) && candidate !== importer,
      );
      return Promise.resolve(target === undefined ? null : { id: target });
    },
  };
}

interface ProbeContext {
  resolve: ModuleWalkResolver['resolve'];
  error: (message: unknown) => never;
  addWatchFile: (file: string) => void;
  /** What `this.error()` handed the host: the dev overlay's structured refusal. */
  forwarded: unknown[];
}

/** A Vite-ish plugin context for the transform: fixture resolution + the error channel. */
function probeContext(root: string): ProbeContext {
  const forwarded: unknown[] = [];
  return {
    resolve: fixtureResolver(root).resolve,
    error(message: unknown): never {
      forwarded.push(message);
      // Vite's own `this.error` throws the object it was handed; the projection
      // is a plain Rollup-style record, not an Error.
      throw message;
    },
    addWatchFile() {},
    forwarded,
  };
}

/** The `open:core` plugin of a fresh plugin set. */
function corePluginOf(plugins: unknown[]): Hooked {
  return (plugins as Hooked[]).find((plugin) => plugin.name === 'open:core')!;
}

const PROBE_ROUTE = `import { definePage } from '@openelement/router';
export default definePage({ render() { return null; } });
`;

/**
 * The generated lane's deterministic OEC9042 refusal (the same spread fixture
 * `build-diagnostics.test.ts` uses): a JSX spread whose key set cannot be
 * proven statically. The module is a declared island, so the dev transform
 * hands it to the generated lane — the lane the serve skip guards.
 */
const FAILING_SPREAD_ISLAND = `/** @jsxImportSource @openelement/element */
import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ hydrate: 'load', ssr: true, root: 'light' });
function Probe() {
  const rest = {};
  return <div {...(rest)}>probe</div>;
}
export default Probe;
`;

test('a dev session clears both records, ignores dev writes, and releases on close', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-diagnostics-scope-'));
  try {
    resetBuildExitRecords();
    // A previous build in this process left both records populated.
    recordBuildDiagnostic(probeWarning('OE_STALE_BUILD_WARNING', 'from a previous build'));
    recordCompilerDiagnostics([PROBE_COMPILER_DIAGNOSTIC]);

    const core = (createOpenPlugin({ routesDir: 'routes' }) as Hooked[]).find(
      (plugin) => (plugin as { name?: string }).name === 'open:core',
    )!;
    const { server, watcher } = fakeServer(dir);
    await core.configureServer!(server);

    // Entering the session clears BOTH records.
    expect(takeBuildDiagnostics()).toEqual([]);
    expect(takeCompilerDiagnostics()).toEqual([]);

    // Dev writes have no exit consumer: the router collector ignores them.
    recordBuildDiagnostic(probeWarning('OE_DEV_SCAN_WARNING', 'recorded during a rescan'));
    expect(takeBuildDiagnostics()).toEqual([]);
    // The compiler boundary record is bounded/deduped rather than disabled; the
    // session boundary owns clearing it on the way out.
    recordCompilerDiagnostics([PROBE_COMPILER_DIAGNOSTIC]);

    watcher.closed = true;
    core.closeBundle!();
    // Leaving the last serve scope clears what the session recorded.
    expect(takeCompilerDiagnostics()).toEqual([]);

    recordBuildDiagnostic(probeWarning('OE_NEXT_BUILD_WARNING', 'after the dev server closed'));
    expect(takeBuildDiagnostics().map((envelope) => envelope.code)).toEqual([
      'OE_NEXT_BUILD_WARNING',
    ]);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('a Vite restart keeps the replacement session scoped and only the last close enables writes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-diagnostics-restart-'));
  try {
    resetBuildExitRecords();
    const core = (createOpenPlugin({ routesDir: 'routes' }) as Hooked[]).find(
      (plugin) => (plugin as { name?: string }).name === 'open:core',
    )!;
    const first = fakeServer(dir);
    await core.configureServer!(first.server);
    // Vite runs the replacement's configureServer BEFORE the outgoing closeBundle.
    const second = fakeServer(dir);
    await core.configureServer!(second.server);

    first.watcher.closed = true;
    core.closeBundle!();
    // Still serving through the replacement: writes stay disabled.
    recordBuildDiagnostic(probeWarning('OE_STILL_SERVING', 'replacement server is live'));
    expect(takeBuildDiagnostics()).toEqual([]);

    second.watcher.closed = true;
    core.closeBundle!();
    recordBuildDiagnostic(probeWarning('OE_AFTER_RESTART', 'all serve scopes left'));
    expect(takeBuildDiagnostics().map((envelope) => envelope.code)).toEqual(['OE_AFTER_RESTART']);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the serve transform refuses through the host error channel without recording the compiler exit record', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-diagnostics-transform-'));
  let devCore: Hooked | undefined;
  let devWatcher: FakeWatcher | undefined;
  try {
    await writeFixture(
      dir,
      'package.json',
      JSON.stringify({ name: 'oe-diagnostics-probe', private: true }),
    );
    await writeFixture(dir, 'routes/index.tsx', PROBE_ROUTE);
    const islandFile = await writeFixture(dir, 'islands/probe.tsx', FAILING_SPREAD_ISLAND);

    devCore = corePluginOf(createOpenPlugin({ routesDir: 'routes', islandsDir: 'islands' }));
    await devCore.config!.call({}, { root: dir }, { command: 'serve', mode: 'development' });
    devCore.configResolved!({ root: dir });
    await devCore.buildStart!.call(probeContext(dir));
    const { server, watcher } = fakeServer(dir);
    devWatcher = watcher;
    await devCore.configureServer!(server);
    resetBuildExitRecords();

    // A dev transform of the declared island is refused by the generated lane.
    const devContext = probeContext(dir);
    let devThrown: unknown;
    try {
      await devCore.transform!.call(devContext, FAILING_SPREAD_ISLAND, islandFile);
    } catch (error) {
      devThrown = error;
    }
    // The refusal REACHED the host through `this.error` (the overlay's
    // structured projection), carrying the authored OEC9042 member ...
    expect(devContext.forwarded).toHaveLength(1);
    expect(devThrown).toBe(devContext.forwarded[0]);
    expect(
      (devContext.forwarded[0] as { diagnostics?: { code: string }[] }).diagnostics?.map(
        (diagnostic) => diagnostic.code,
      ),
    ).toContain('OEC9042');
    // ... and a dev transform is the documented exception (RK-10): the session
    // has no exit consumer, so the compiler boundary record stays empty.
    expect(takeCompilerDiagnostics()).toEqual([]);

    devWatcher.closed = true;
    devCore.closeBundle!();

    // The SAME source under build mode DOES record the boundary envelope, so the
    // empty record above proves the skip rather than an accidental no-write.
    const buildCore = corePluginOf(
      createOpenPlugin({ routesDir: 'routes', islandsDir: 'islands' }),
    );
    await buildCore.config!.call({}, { root: dir }, { command: 'build', mode: 'production' });
    buildCore.configResolved!({ root: dir });
    await buildCore.buildStart!.call(probeContext(dir));
    resetBuildExitRecords();
    const buildContext = probeContext(dir);
    try {
      await buildCore.transform!.call(buildContext, FAILING_SPREAD_ISLAND, islandFile);
    } catch {
      // The build host's `this.error` throws the projection; the record happens
      // at that boundary, before the throw.
    }
    expect(buildContext.forwarded).toHaveLength(1);
    expect(takeCompilerDiagnostics().map((envelope) => envelope.code)).toContain('OEC9042');
  } finally {
    if (devCore !== undefined && devWatcher !== undefined) {
      devWatcher.closed = true;
      devCore.closeBundle!();
    }
    resetBuildExitRecords();
    await rm(dir, { recursive: true, force: true });
  }
});

test('a watcher-less close takes the conservative fallback and releases the replacement serve scope', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'oe-diagnostics-noop-'));
  try {
    await writeFixture(
      dir,
      'package.json',
      JSON.stringify({ name: 'oe-diagnostics-noop-probe', private: true }),
    );
    await writeFixture(dir, 'routes/index.tsx', PROBE_ROUTE);
    await mkdir(join(dir, 'islands'), { recursive: true });

    const core = corePluginOf(createOpenPlugin({ routesDir: 'routes', islandsDir: 'islands' }));
    await core.config!.call({}, { root: dir }, { command: 'serve', mode: 'development' });
    core.configResolved!({ root: dir });
    await core.buildStart!.call(probeContext(dir));
    // Vite restart order: the replacement's configureServer runs first.
    await core.configureServer!(fakeNoopServer(dir));
    await core.configureServer!(fakeNoopServer(dir));
    resetBuildExitRecords();

    // No watcher flag names the closing server, so closeBundle takes its
    // documented conservative fallback and releases EVERY registration — the
    // replacement's serve scope included. seams.md row 93 conditions the
    // restart claim on the attributable shape for exactly this reason.
    core.closeBundle!();
    recordBuildDiagnostic(
      probeWarning('OE_AFTER_WATCHERLESS_CLOSE', 'the replacement is still configured'),
    );
    expect(takeBuildDiagnostics().map((envelope) => envelope.code)).toEqual([
      'OE_AFTER_WATCHERLESS_CLOSE',
    ]);
  } finally {
    resetBuildExitRecords();
    await rm(dir, { recursive: true, force: true });
  }
});
