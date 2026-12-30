import type { OpenElementBuildContext } from '../vite/build-context.ts';
import { clientIslandUtilityTags } from '../vite/internal/island-style-build-assets.ts';
import { islandStyleDeclarations } from '../vite/internal/island-style-declarations.ts';
import {
  deliveredIslandStyleTags,
  setRouteDocumentStyleLinks,
} from '../vite/internal/ssg/route-style-links.ts';
import { generateSsrPolyfillBanner, renderEntry } from '../vite/internal/ssg/index.ts';
import type { ModuleWalkResolver } from '../vite/internal/module-graph-walk.ts';
import { serverComponentAdmissionTags } from '../vite/internal/server-component-host.ts';
import { createLogger } from '@openelement/element/internal/logger';
import type { CompilerProject } from '../vite/internal/compiler-project.ts';
import { buildSsgEntryDescriptor, deriveRouteDocumentStyleLinks } from './build-ssg-descriptor.ts';

const log = createLogger('build-ssg');

interface SsgPreparedInputs {
  componentStyleSheetUrls: string[];
  styledShadowTags: ReadonlySet<string>;
  utilityRequiredTags: ReadonlySet<string>;
  ssrRenderableTags: readonly string[];
  ssgEntryCode: string;
}

/** Prepare the SSG entry from Phase 1 discovery and the emitted Phase 2 styles. */
export async function prepareSsgInputs(
  ctx: OpenElementBuildContext,
  resolve: ModuleWalkResolver,
  project?: CompilerProject,
): Promise<SsgPreparedInputs> {
  const { root, routesDir, islandsDir, base } = ctx.phase3;
  const {
    cachedRoutes: routes,
    islandFiles: ssgIslandFiles,
    islandTagNames: ssgIslandTagNames,
    islandMeta: ssgIslandMeta,
    staticComponents,
    packageManifests,
    cemClassifications,
    foreignTags,
  } = ctx.phase1;

  // The component stylesheet URL (alpha15 S lane): Phase 2 emitted one shared,
  // content-addressed asset for the compiler's shadow-root class candidates,
  // and its public address is base-joined exactly like the client asset
  // manifest's URLs — the DSD `<link>` and the client fetch adapter therefore
  // name one resource. Empty when the app declares no Tailwind entry or no
  // shadow candidates (the element seam then folds to no link).
  const componentStyleSheetUrls = ctx.componentStyleSheet
    ? [`${base}client/${ctx.componentStyleSheet.fileName}`]
    : [];
  // Every styled generated island, BOTH roots (F16). A shadow host's urls seed its
  // own DSD template; a LIGHT host's urls are also needed here because a light
  // child nested inside a shadow tree cannot declare anything itself — its content
  // lands in the ENCLOSING template, which finds the urls through this map. The
  // shadow-only filter that used to be here is what left a nested light card
  // unstyled.
  const deliveredStyleTags = deliveredIslandStyleTags(
    islandStyleDeclarations(ctx),
    ssgIslandMeta as Record<
      string,
      { tags?: readonly string[]; tagNames?: readonly string[] } | undefined
    >,
  );
  const utilityRequiredTags = clientIslandUtilityTags(ctx);
  const styledShadowTags = new Set([
    ...deliveredStyleTags.shadow,
    ...deliveredStyleTags.light,
    ...utilityRequiredTags,
    ...staticComponents
      .filter(
        (component) =>
          component.root === 'shadow' || component.root === 'closed' || component.root === 'light',
      )
      .map((component) => component.tagName),
  ]);
  if (componentStyleSheetUrls.length > 0) {
    log.info(`Component stylesheet linked into DSD: ${componentStyleSheetUrls.join(', ')}`);
  }

  // Per-route document stylesheet links for generated LIGHT-root islands
  // (Alpha16 retained stylesheet delivery): ONE module walk + in-memory closure,
  // derived before the descriptor so the entry's literal data channel is never
  // stale. The carrier is the internal build fact; no public context field.
  const routeStyleLinks = await deriveRouteDocumentStyleLinks({
    ctx,
    root,
    routesDir,
    routes,
    islandMeta: ssgIslandMeta,
    resolve,
    project,
  });
  setRouteDocumentStyleLinks(ctx, routeStyleLinks);
  // Single descriptor instantiation: the SSR admission plan and the emitted
  // SSG entry code come from the same descriptor, so they can never diverge.
  // cemClassifications come from Phase 1 (plugin.ts buildStart auto-detection)
  // so the SSG plan matches the dev/SSR plan.
  const ssgDescriptor = buildSsgEntryDescriptor(
    {
      routes,
      routeDocumentStyleLinks: routeStyleLinks,
      root,
      routesDir,
      islandsDir,
      middleware: ctx.phase3.middleware ?? undefined,
      islandTagNames: ssgIslandTagNames,
      islandFiles: ssgIslandFiles,
      islandMeta: ssgIslandMeta,
      staticComponents,
      packageManifests,
      cemClassifications,
      foreignTags,
      headExtras: ctx.phase3.headExtras,
      allowHeadExtrasScripts: ctx.phase3.allowHeadExtrasScripts,
      headExtrasMayInjectIslands: ctx.phase3.headExtrasMayInjectIslands,
      html: ctx.phase3.html ?? undefined,
      upgradeStrategy: ctx.phase3.upgradeStrategy,
      layout: ctx.phase3.layout,
      layouts: ctx.phase3.layouts,
      renderer: ctx.options.renderer ?? 'native',
      i18n: ctx.plugins.i18nOptions ?? undefined,
    },
    ctx,
  );
  // This is the exact server admission set the emitted entry registers: its
  // SSR-admitted islands plus its retained static components. Function-page
  // composition, the runtime nested-host expander, and the compiler must all
  // see the same set or a generated child can compile but remain an empty host
  // at render time.
  const ssrRenderableTags = serverComponentAdmissionTags(
    ssgDescriptor.staticComponents,
    ssgDescriptor.ssrAdmissionPlan.renderableTags,
  );

  // The native banner imports StyleSheet from @openelement/element/internal/style-sheet.
  const ssgEntryCode = generateSsrPolyfillBanner() + '\n' + renderEntry(ssgDescriptor);
  return {
    componentStyleSheetUrls,
    styledShadowTags,
    utilityRequiredTags,
    ssrRenderableTags,
    ssgEntryCode,
  };
}
