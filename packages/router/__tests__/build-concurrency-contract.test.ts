/**
 * DES-04 — the concurrent-`buildApp` contract.
 *
 * `buildApp` owns two PROCESS-GLOBAL facts: the KR-15 `NODE_ENV=production`
 * pin (Vite reads `import.meta.env.PROD` from it) and the #1612 exit-record
 * reset (`resetBuildExitRecords`). Neither is safe when two invocations
 * interleave: the second build would capture the first build's pin as its
 * "ambient" value, restore it while the first is still bundling (the first
 * build's later phases then read a non-production NODE_ENV), and the two runs
 * would drain each other's diagnostics. The fix serializes invocations; this
 * test OBSERVES the contract through real Vite library builds of two
 * independent entries:
 *
 *   1. at most one build is inside its build hooks at any instant,
 *   2. every build sees `NODE_ENV=production` for its whole run,
 *   3. the caller's ambient value is restored afterwards, and
 *   4. each run starts with cleared exit records: the final collector holds
 *      only the SECOND run's recorded warning, never a mix of both.
 *
 * Rows 1 and 4 are RED on the pre-fix implementation (the queue did not
 * exist): both builds enter `buildStart` together and the collector carries
 * whichever probe survived the racing resets.
 */
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import process from 'node:process';
import type { InlineConfig } from 'vite';
import { afterEach, beforeEach, describe, expect, test } from 'vitest';
import { buildApp } from '../src/vite/index.ts';
import {
  recordBuildDiagnostic,
  takeBuildDiagnostics,
} from '../src/vite/internal/build-diagnostics.ts';

const ENTRY = 'globalThis.__oeBuildConcurrencyProbe = true;\n';

let scratch: string;
let ambient: string | undefined;

interface Probe {
  /** Builds whose hooks have started but not finished. */
  active: number;
  /** Peak `active` observed — 2 means two builds interleaved inside Vite. */
  maxActive: number;
  /** `NODE_ENV` read from every buildStart and every buildEnd. */
  nodeEnvAtHook: string[];
}

/**
 * One probe plugin per build: increments/decrements an in-flight counter inside
 * the real build hooks and records the ambient NODE_ENV the build observes.
 * The buildStart also records a build-scoped diagnostic so the exit-record
 * reset contract is observable in the collector afterwards.
 */
function probePlugin(probe: Probe, label: string) {
  return {
    name: `oe-des04-probe-${label}`,
    enforce: 'pre' as const,
    buildStart() {
      probe.active += 1;
      probe.maxActive = Math.max(probe.maxActive, probe.active);
      probe.nodeEnvAtHook.push(`start:${label}:${process.env.NODE_ENV ?? '<unset>'}`);
      recordBuildDiagnostic({
        code: 'OE_DES04_PROBE',
        severity: 'warning',
        phase: 'build',
        message: `build ${label}`,
      });
    },
    buildEnd() {
      probe.active -= 1;
      probe.nodeEnvAtHook.push(`end:${label}:${process.env.NODE_ENV ?? '<unset>'}`);
    },
  };
}

function buildConfig(outDir: string, label: string, probe: Probe): InlineConfig {
  return {
    configFile: false,
    logLevel: 'silent',
    plugins: [probePlugin(probe, label)],
    build: {
      outDir,
      emptyOutDir: true,
      write: true,
      minify: false,
      lib: {
        entry: join(scratch, 'entry.ts'),
        formats: ['es'],
        fileName: () => 'entry.js',
      },
    },
  };
}

beforeEach(async () => {
  scratch = await mkdtemp(join(tmpdir(), 'oe-des04-'));
  await writeFile(join(scratch, 'entry.ts'), ENTRY, 'utf8');
  ambient = process.env.NODE_ENV;
  process.env.NODE_ENV = 'test';
  // The collector is process-global; a previous test file must not contribute.
  takeBuildDiagnostics();
});

afterEach(async () => {
  if (ambient === undefined) delete process.env.NODE_ENV;
  else process.env.NODE_ENV = ambient;
  await rm(scratch, { recursive: true, force: true });
});

describe('DES-04 buildApp concurrent-build contract', () => {
  test('two concurrent buildApp calls are serialized, pinned and reset per run', async () => {
    const probe: Probe = { active: 0, maxActive: 0, nodeEnvAtHook: [] };

    // Start both without awaiting: the second invocation must not enter its
    // Vite hooks until the first settled.
    const first = buildApp(buildConfig(join(scratch, 'out-a'), 'first', probe));
    const second = buildApp(buildConfig(join(scratch, 'out-b'), 'second', probe));
    await Promise.all([first, second]);

    // 1. Exclusivity: never two builds inside their hooks at once.
    expect(probe.maxActive).toEqual(1);
    // 2. Production semantics for EVERY build hook of BOTH builds, including
    //    the second build's ambient capture (the regression this guards: it
    //    used to be the first build's leaked pin, then restored too early).
    expect(probe.nodeEnvAtHook.length).toEqual(4);
    for (const observation of probe.nodeEnvAtHook) {
      expect(observation, observation).toMatch(/:(production)$/);
    }
    // 3. The caller's ambient value is restored, never left at production.
    expect(process.env.NODE_ENV).toEqual('test');

    // 4. One build, one set of exit records: the second run reset the
    //    collector, so only its probe warning is left. A mixed list (both
    //    warnings) is the interleaving hazard.
    expect(takeBuildDiagnostics().map((envelope) => envelope.message)).toEqual(['build second']);
  });

  test('a failed build does not wedge the queue or leak the pinned NODE_ENV', async () => {
    const probe: Probe = { active: 0, maxActive: 0, nodeEnvAtHook: [] };
    const broken = buildConfig(join(scratch, 'out-broken'), 'broken', probe);
    // A missing lib entry fails the build inside Vite, after the pin.
    broken.build = {
      ...broken.build,
      lib: { entry: join(scratch, 'missing.ts'), formats: ['es'] },
    };

    await expect(buildApp(broken)).rejects.toBeTruthy();
    expect(process.env.NODE_ENV).toEqual('test');

    // The queue is resolved at rest: the next build still runs and still pins.
    await buildApp(buildConfig(join(scratch, 'out-c'), 'after-failure', probe));
    expect(probe.nodeEnvAtHook).toContain('start:after-failure:production');
    expect(probe.maxActive).toEqual(1);
    expect(process.env.NODE_ENV).toEqual('test');
  });
});
