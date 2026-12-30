/**
 * @openelement/router/vite - Vite build orchestration for OpenElement apps.
 *
 * Provides the `openElement()` Vite plugin that handles:
 * - Route scanning and virtual Hono entry generation
 * - Dev server integration via the shared Node fetch listener
 * - Island marking transform
 * - SSG build pipeline (Phase 1/2/3)
 * - Core subpath resolution
 *
 * Runtime code (renderToString, escapeHtml, etc.) lives in @openelement/element;
 * the island authoring contract (the type-only `IslandConfig`) is exported
 * from the @openelement/router root entry.
 * This package only contains Vite-specific build orchestration.
 *
 * Module layout: head-injection.ts (HTML fragment validation & serialization)
 * and plugin.ts (internal plugin factory used by openElement) carry the
 * implementation; this file is the openElement()/buildApp() entry.
 */

export { buildApp } from './build-app.ts';

export { openElement, type OpenElementOptions } from './app-vite.ts';
export { httpApp, type HttpAppOptions } from './http.ts';

export type {
  FrameworkOptions,
  OpenElementI18nContextOptions,
  OpenElementI18nOptions,
} from './framework.ts';

// Build context
export { OpenElementBuildContext } from './build-context.ts';

// Build manifest
export type { ArtifactInfo, BuildManifest } from './build-manifest.ts';

// Protocol type re-exports
export type { SpeculationRulesOptions, SsgBehaviorOptions } from '@openelement/protocol/ssg';

// Tailwind entry (alpha9 C2 #1505; externalized alpha15 S lane): the option
// type lives on the host-neutral config surface, the implementation is the
// official @tailwindcss/vite pipeline mounted by the build/dev channels.
export type { ResolvedTailwindOptions } from './tailwind.ts';
export type { TailwindOptions } from '../config.ts';

export { finalizeStaticOutput } from './internal/publish-manifest.ts';
export { IMMUTABLE_CACHE_CONTROL, REVALIDATE_CACHE_CONTROL } from './internal/static-cache.ts';

export type {
  AdapterContext,
  BuildLedger,
  OpenElementAdapter,
  RouteHeadContext,
  VirtualRouteDecl,
} from './adapter.ts';
