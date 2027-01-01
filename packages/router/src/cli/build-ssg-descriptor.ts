/**
 * SSG entry-descriptor construction (extracted from build-ssg.ts).
 *
 * `deriveRouteDocumentStyleLinks` is the Alpha16 retained-stylesheet fact: ONE
 * module walk over the page-route seeds, an in-memory closure per route, joined
 * with the Phase 2 emitted URLs — a walk boundary or missing resolver fails the
 * build rather than under-linking a styled light root. `buildSsgEntryDescriptor`
 * is the single descriptor instantiation whose SSR admission plan is synced into
 * ctx, so the emitted SSG entry code and the render evidence read the same plan.
 */

import { resolve } from 'pathe';
import type {
  CompatibilityClassification,
  FrameworkOptions,
  HydrationStrategy,
  OpenElementPackageManifest,
  RouteEntry,
} from '../vite/framework.ts';
import type { EntryDescriptor, IslandDecl, StaticComponentDecl } from '@openelement/protocol/ssg';
import type { OpenElementBuildContext } from '../vite/build-context.ts';
import { phase1GeneratedHostFacts } from '../vite/internal/ssg/generated-host-facts.ts';
import { clientIslandStyleAssets } from '../vite/internal/island-style-build-assets.ts';
import { islandStyleDeclarations } from '../vite/internal/island-style-declarations.ts';
import {
  buildRouteDocumentStyleLinks,
  deliveredIslandStyleTags,
  type IslandStyleMetaMap,
  type RouteDocumentStyleLinks,
} from '../vite/internal/ssg/route-style-links.ts';
import { buildEntryDescriptor } from '../vite/internal/ssg/entry-descriptor.ts';
import { scanSourcesForProject } from '../vite/internal/scan-module-sources.ts';
import type { CompilerProject } from '../vite/internal/compiler-project.ts';
import { formatDiagnosticLine, recordBuildDiagnostic } from '../vite/internal/build-diagnostics.ts';
import { buildError, RouteScanErrorCode } from '../internal/error-codes.ts';
import { createLogger } from '@openelement/element/internal/logger';

const log = createLogger('build-ssg');

/** Resolved inputs for the SSG entry descriptor (Phase 1 discoveries + Phase 3 options). */
interface SsgEntryDescriptorInputs {
  routes: RouteEntry[];
  /** The resolved SSG build root (never the process cwd). */
  root: string;
  routesDir: string;
  islandsDir: string;
  middleware?: FrameworkOptions['middleware'];
  islandTagNames: string[];
  islandFiles: string[];
  islandMeta: Record<string, Partial<IslandDecl>>;
  staticComponents: StaticComponentDecl[];
  packageManifests: OpenElementPackageManifest[];
  cemClassifications: CompatibilityClassification[];
  /** #979: foreign WC tags from the Phase 1 scan (defaults to none). */
  foreignTags?: string[];
  /** @security Injected as raw HTML without sanitization */
  headExtras?: string;
  allowHeadExtrasScripts?: boolean;
  headExtrasMayInjectIslands?: boolean;
  html?: { lang?: string; title?: string };
  upgradeStrategy: HydrationStrategy;
  layout?: FrameworkOptions['layout'];
  layouts?: FrameworkOptions['layouts'];
  /** Page renderer — threaded from FrameworkOptions. */
  renderer?: 'native';
  /** Declared project locales — threaded from the build context. */
  i18n?: { locales: string[]; defaultLocale: string };
  /**
   * Per-route document stylesheet URLs for generated light-root islands
   * (derived in buildSSG before this builder runs; the descriptor carries it as
   * build-only data for the entry's head-style seed).
   */
  routeDocumentStyleLinks?: RouteDocumentStyleLinks;
}

/**
 * Derive the per-route document stylesheet URLs for generated light-root
 * islands (Alpha16 retained stylesheet delivery).
 *
 * The fact is a build product: ONE module walk over the page-route seeds records
 * per-module edges and compiler-referenced tags, then an in-memory closure per
 * route intersects those with the styled-island tag set and joins the Phase 2
 * emitted URLs. A walk boundary (bound stop, analysis failure) or a missing
 * bundler resolver makes the map partially derived, so it fails the build: an
 * under-linked page is a styled light root shipping without its sheet.
 */
export async function deriveRouteDocumentStyleLinks(input: {
  ctx: OpenElementBuildContext;
  root: string;
  routesDir: string;
  routes: readonly RouteEntry[];
  islandMeta: Record<string, Partial<IslandDecl>>;
  resolve: import('../vite/internal/module-graph-walk.ts').ModuleWalkResolver | undefined;
  /**
   * This build's compiler project, when the caller holds one: the walk's module
   * facts then read the SAME project the SSR bundle's transform compiles in
   * (DUP-01). Absent only for a direct pre-flight, which owns an explicit one.
   */
  project?: CompilerProject | undefined;
}): Promise<RouteDocumentStyleLinks> {
  const declarations = islandStyleDeclarations(input.ctx);
  if (declarations.length === 0) return {};
  const islandMeta = input.islandMeta as IslandStyleMetaMap;
  const tags = deliveredIslandStyleTags(declarations, islandMeta);
  if (tags.light.size === 0) return {};
  if (input.resolve === undefined) {
    throw buildError(
      RouteScanErrorCode.DOCUMENT_STYLE_LINKS_INCOMPLETE,
      '[openElement] styled light-root generated islands need their document stylesheet links, ' +
        'but this build has no module resolver to derive the per-route fact (no Phase 1 ' +
        'resolver was supplied). Shipping the islands unstyled is not an option, so the build ' +
        'fails instead.',
    );
  }
  // A page module's OWN declared sheets (P-2b): resolved here from the carrier the
  // static scan filled, keyed by the page's tag, and reported per ROUTE because
  // that is where the document link list is consumed.
  const pageModuleStyleUrls = new Map<string, readonly string[]>();
  const pageTags = new Map<string, string>();
  const routeRoot = resolve(input.root, input.routesDir);
  for (const route of input.routes) {
    if (route.type !== 'page' || route.special) continue;
    pageTags.set(resolve(routeRoot, route.filePath), route.path);
  }
  for (const declaration of declarations) {
    // The declaration's `filePath` is the module's absolute id (a page module has
    // no islands-relative path), while a route is spelled project-relative. Both
    // are the same file, so the join normalizes through `resolve`.
    const routePath = pageTags.get(resolve(declaration.filePath));
    if (routePath === undefined) continue;
    const urls = clientIslandStyleAssets(input.ctx).get(declaration.tagName);
    if (urls !== undefined) pageModuleStyleUrls.set(routePath, urls);
  }
  const result = await buildRouteDocumentStyleLinks({
    root: input.root,
    routes: input.routes,
    routesDir: input.routesDir,
    resolve: input.resolve,
    sources: scanSourcesForProject(input.project),
    lightIslandTags: tags.light,
    islandStyleUrls: clientIslandStyleAssets(input.ctx),
    lightIslandDeclarations: declarations,
    islandMeta,
    ...(pageModuleStyleUrls.size === 0 ? {} : { pageModuleStyleUrls }),
  });
  for (const note of result.notes) {
    const envelope = {
      code: note.code,
      severity: 'warning',
      phase: 'build',
      message: note.message,
      ...(note.file === undefined ? {} : { file: note.file }),
    } as const;
    recordBuildDiagnostic(envelope);
    log.warn(formatDiagnosticLine(envelope));
  }
  if (result.incomplete) {
    throw buildError(
      RouteScanErrorCode.DOCUMENT_STYLE_LINKS_INCOMPLETE,
      '[openElement] route document stylesheet discovery was incomplete (the reported ' +
        'diagnostics name the module boundary), so some pages carrying a styled light-root ' +
        'generated island would ship without its sheet; the build fails instead of emitting an ' +
        'unstyled page.',
    );
  }
  return result.links;
}

/**
 * Build the SSG entry descriptor and sync its SSR admission plan into ctx.
 *
 * Single descriptor instantiation: the admission plan and the emitted SSG entry
 * code come from the same descriptor, and ctx.phase1.ssrAdmissionPlan is synced
 * from it so the render evidence (createSsgRenderEvidence) reads the same plan.
 *
 * inputs.cemClassifications must carry the Phase 1 CEM classifications: without
 * them the SSG admission plan falls back to the conservative package default
 * (client-only) for CEM 'ssr-capable' islands, diverging from the dev/SSR entry.
 */
export function buildSsgEntryDescriptor(
  inputs: SsgEntryDescriptorInputs,
  ctx: OpenElementBuildContext,
): EntryDescriptor {
  const descriptor = buildEntryDescriptor(inputs.routes, {
    routesDir: inputs.routesDir,
    islandsDir: inputs.islandsDir,
    // Package-island specifiers resolve from the SSG build's ROOT; the
    // descriptor has no cwd fallback.
    projectRoot: inputs.root,
    middleware: inputs.middleware,
    ssg: true,
    islandTagNames: inputs.islandTagNames,
    islandFiles: inputs.islandFiles,
    islandMeta: inputs.islandMeta,
    staticComponents: inputs.staticComponents,
    packageManifests: inputs.packageManifests,
    cemClassifications: inputs.cemClassifications,
    foreignTags: inputs.foreignTags || [],
    headExtras: inputs.headExtras,
    allowHeadExtrasScripts: inputs.allowHeadExtrasScripts,
    headExtrasMayInjectIslands: inputs.headExtrasMayInjectIslands,
    html: inputs.html,
    upgradeStrategy: inputs.upgradeStrategy,
    layout: inputs.layout,
    layouts: inputs.layouts,
    declaredElementTags: ctx.phase1.declaredElementTags,
    declaredElementHostExports: ctx.phase1.declaredElementHostExports,
    declaredElementHostIdentities: phase1GeneratedHostFacts(ctx.phase1).declaredHostIdentities,
    renderer: inputs.renderer,
    i18n: inputs.i18n,
    routeDocumentStyleLinks: inputs.routeDocumentStyleLinks,
    ...(ctx.options.csrf !== undefined ? { csrf: ctx.options.csrf } : {}),
    ...(ctx.phase1.globalMiddlewareModule !== undefined
      ? { globalMiddlewareModule: ctx.phase1.globalMiddlewareModule }
      : {}),
  });
  ctx.phase1.ssrAdmissionPlan = descriptor.ssrAdmissionPlan;
  return descriptor;
}
