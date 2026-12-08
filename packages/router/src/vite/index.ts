/**
 * @openelement/router/vite - Vite build orchestration for OpenElement apps.
 *
 * Provides the `openPipeline()` Vite plugin that handles:
 * - Route scanning and virtual Hono entry generation
 * - Dev server integration via @hono/vite-dev-server
 * - Island marking transform
 * - SSG build pipeline (Phase 1/2/3)
 * - Core subpath resolution
 *
 * Runtime code (renderToString, escapeHtml, etc.) lives in @openelement/element;
 * the island authoring helper (defineIslandConfig) is exported from the
 * @openelement/router root entry.
 * This package only contains Vite-specific build orchestration.
 *
 * Module layout: head-injection.ts (HTML fragment validation & serialization)
 * and plugin.ts (internal plugin factory used by openPipeline) carry the
 * implementation; this file is the openPipeline()/buildApp() entry.
 */

// Primary public API
import process from 'node:process';
import { build as viteBuild, type InlineConfig, type Plugin } from 'vite';
import type { FrameworkOptions } from './framework.ts';
import { createOpenPlugin } from './plugin.ts';
import { resetBuildExitRecords } from './internal/build-diagnostics.ts';
import { DEFAULT_ISLANDS_DIR, DEFAULT_ROUTES_DIR } from './internal/paths.ts';

/** Options for the low-level {@linkcode openPipeline} Vite plugin pipeline. */
export interface OpenPipelineConfig {
  routes?: { dir?: string };
  output?: { outDir?: string };
  island?: { dir?: string; upgradeStrategy?: string };
  viewTransition?: boolean;
  headExtras?: string;
}

/** Low-level Vite plugin pipeline: SSR dev server, SSG and islands without the content/i18n conveniences of `openElement()`. */
export function openPipeline(config: OpenPipelineConfig = {}): Plugin[] {
  const options: FrameworkOptions = {
    routesDir: config.routes?.dir || DEFAULT_ROUTES_DIR,
    islandsDir: config.island?.dir || DEFAULT_ISLANDS_DIR,
    viewTransition: config.viewTransition ?? true,
    headExtras: config.headExtras,
    island: config.island as FrameworkOptions['island'],
    build: config.output as FrameworkOptions['build'],
  };
  // #1411: `options` above is default-filled, so it cannot answer whether the
  // CALLER passed framework options — `config` is the caller's own object.
  const inlineOptionsPresent = Object.values(config).some((value) => value !== undefined);
  return createOpenPlugin(options, undefined, { inlineOptionsPresent });
}

/**
 * Build an OpenElement application through the supported adapter boundary.
 *
 * Consumers configure the adapter in `vite.config.ts`; this function owns the
 * invocation so CLI callers do not need to know the adapter's internal build
 * phases or Vite plugin ordering.
 *
 * KR-15: this is a PRODUCTION build. Vite derives `import.meta.env.PROD` from
 * ambient `process.env.NODE_ENV`, not from `mode`, so a build launched from a
 * test runner (`NODE_ENV=test`) or a dev shell silently emitted a
 * development-semantics SSR bundle — `PROD=false`, so the production error
 * channel stopped scrubbing and SSG 500 details fell back to stack traces
 * (known-reds KR-15, Release P0 Gate). Pin production for the duration of the
 * Vite call and restore the ambient value afterwards, so programmatic callers
 * (and their tests) cannot leak a production NODE_ENV into the rest of the
 * process. `mode` is made explicit for the same reason: the generated
 * `import.meta.env.MODE` should say production even when a caller's ambient
 * environment disagrees.
 *
 * DES-04 CONCURRENT-BUILD CONTRACT. Both the NODE_ENV pin and the exit-record
 * reset above are PROCESS-GLOBAL facts: a second `buildApp` interleaved with
 * the first would capture the first build's pinned `NODE_ENV` as its own
 * "ambient" value, restore it while the first is still bundling (so the first
 * build's later phases read a non-production NODE_ENV), leak production into
 * the process for good, and let the two runs drain each other's recorded
 * diagnostics. The bundler is one process-wide engine with process-wide
 * configuration anyway, so invocations are SERIALIZED here: each build starts
 * only after the previous one settled (success or failure), and the ambient
 * value captured at the start of a run is the caller's value, never a
 * sibling's pin.
 */
export async function buildApp(config: InlineConfig = {}): Promise<unknown> {
  return await enqueueBuild(() => runBuild(config));
}

/** The tail of the process-wide build queue; resolved at rest. */
let buildQueue: Promise<void> = Promise.resolve();

/**
 * Run one task after every previously enqueued task settled. A failed build
 * must not wedge the queue, so the tail swallows the previous task's
 * rejection for ordering purposes while the caller still observes it.
 */
function enqueueBuild<T>(task: () => Promise<T>): Promise<T> {
  const run = buildQueue.then(task, task);
  buildQueue = run.then(
    () => undefined,
    () => undefined,
  );
  return run;
}

/** One exclusive build run: reset the exit records, pin NODE_ENV, restore it. */
async function runBuild(config: InlineConfig): Promise<unknown> {
  // One build, one process, one set of exit records: the diagnostics envelope
  // exit (#1612) reads only THIS invocation's recorded diagnostics, never a
  // previous run's.
  resetBuildExitRecords();
  const ambientNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'production';
  try {
    return await viteBuild({
      configLoader: 'native',
      ...config,
      mode: config.mode ?? 'production',
    });
  } finally {
    if (ambientNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = ambientNodeEnv;
  }
}

export { openElement, type OpenElementOptions } from './app-vite.ts';

export type {
  FrameworkOptions,
  OpenElementBlogOptions,
  OpenElementBuildContextLike,
  OpenElementHeaderNavLink,
  OpenElementI18nContextOptions,
  OpenElementI18nOptions,
  OpenElementNavSection,
} from './framework.ts';

// Build context
export { OpenElementBuildContext } from './build-context.ts';

// Build manifest
export type { ArtifactInfo, BuildManifest } from './build-manifest.ts';

// Protocol type re-exports
export type { SpeculationRulesOptions, SsgBehaviorOptions } from '@openelement/protocol/ssg';

// Head injection (public helpers)
export { buildHeadExtras } from './head-injection.ts';
export type { HeadExtrasResult } from './head-injection.ts';

// MDX integration
export { mdxPlugin } from './plugin-mdx.ts';
export type { OpenMdxPluginOptions } from './plugin-mdx.ts';

// Tailwind entry (alpha9 C2 #1505; externalized alpha15 S lane): the option
// type lives on the host-neutral config surface, the implementation is the
// official @tailwindcss/vite pipeline mounted by the build/dev channels.
export type { ResolvedTailwindOptions } from './tailwind.ts';
export type { TailwindOptions } from '../config.ts';

// Default export
export { openPipeline as default };
