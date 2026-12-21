/**
 * @openelement/router/vite - Vite build orchestration for OpenElement apps.
 *
 * Provides the `openPipeline()` Vite plugin that handles:
 * - Route scanning and virtual Hono entry generation
 * - Dev server integration via the shared Node fetch listener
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
import type { Plugin } from 'vite';
import type { FrameworkOptions } from './framework.ts';
import { createOpenPlugin } from './plugin.ts';
import { DEFAULT_ISLANDS_DIR, DEFAULT_ROUTES_DIR } from './internal/paths.ts';

/** Options for the low-level {@linkcode openPipeline} Vite plugin pipeline. */
export interface OpenPipelineConfig {
  routes?: { dir?: string };
  output?: { outDir?: string };
  island?: { dir?: string; upgradeStrategy?: string };
  viewTransition?: boolean;
}

/** Low-level Vite plugin pipeline: SSR dev server, SSG and islands without the content/i18n conveniences of `openElement()`. */
export function openPipeline(config: OpenPipelineConfig = {}): Plugin[] {
  const options: FrameworkOptions = {
    routesDir: config.routes?.dir || DEFAULT_ROUTES_DIR,
    islandsDir: config.island?.dir || DEFAULT_ISLANDS_DIR,
    viewTransition: config.viewTransition ?? true,
    island: config.island as FrameworkOptions['island'],
    build: config.output as FrameworkOptions['build'],
  };
  // #1411: `options` above is default-filled, so it cannot answer whether the
  // CALLER passed framework options — `config` is the caller's own object.
  const inlineOptionsPresent = Object.values(config).some((value) => value !== undefined);
  return createOpenPlugin(options, undefined, { inlineOptionsPresent });
}

export { buildApp } from './build-app.ts';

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

export { finalizeStaticOutput } from './internal/publish-manifest.ts';
export { IMMUTABLE_CACHE_CONTROL, REVALIDATE_CACHE_CONTROL } from './internal/static-cache.ts';
