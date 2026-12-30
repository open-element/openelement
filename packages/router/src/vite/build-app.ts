import process from 'node:process';
import { createBuilder, type InlineConfig } from 'vite';
import { resetBuildExitRecords } from './internal/build-records.ts';
import { defaultViteConfigLoader } from '../internal/vite-config-loader.ts';

/**
 * Build an OpenElement application through the supported Vite 8 builder boundary.
 *
 * Uses Vite 8's `createBuilder()` + `builder.buildApp()` so `open:build`
 * orchestrates Phase 1 (scan + declared user inputs), Phase 2 (client islands
 * & stylesheets), and Phase 3 (SSR + SSG) sequentially at the top level rather
 * than nesting `vite.build()` recursively inside `closeBundle()`.
 *
 * KR-15: pins `NODE_ENV=production` and `mode='production'` for the duration
 * of the build and restores the caller's ambient value afterwards.
 *
 * DES-04: serializes concurrent invocations in the same process so the
 * process-global `NODE_ENV` pin and exit-record reset never interleave.
 */
export async function buildApp(config: InlineConfig = {}): Promise<void> {
  return await enqueueBuild(() => runBuild(config));
}

/** The tail of the process-wide build queue; resolved at rest. */
let buildQueue: Promise<void> = Promise.resolve();

function enqueueBuild<T>(task: () => Promise<T>): Promise<T> {
  const run = buildQueue.then(task, task);
  buildQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** One exclusive build run: reset the exit records, pin NODE_ENV, run ViteBuilder. */
async function runBuild(config: InlineConfig): Promise<void> {
  resetBuildExitRecords();
  const ambientNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    const builder = await createBuilder(
      {
        configLoader: defaultViteConfigLoader(),
        ...config,
        mode: config.mode ?? 'production',
      },
      null,
    );
    await builder.buildApp();
  } finally {
    if (ambientNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = ambientNodeEnv;
  }
}
