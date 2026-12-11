// Module split (ADR-0189): this module owns the client build's REACHABILITY stage — which declared islands are observable in the rendered site or request-time sources, and which server-renderable roots seed the style-edge discovery walk. The stage is one traversal over the resolver's own graph, so the source scan, the island-delivery tag projection and the server-rendered seed set live together; the boundary is that this module reads authored sources and files only — it never builds, transforms or emits.
/**
 * @openelement/router - CLI: Client Island Build — source-graph reachability
 *
 * The admission half of the client island build: admitted island tags are only
 * observable in the rendered site or in a request-time page source, so this
 * traversal (not a declaration list) decides the client bundle's membership.
 *
 * Extracted from `cli/build-client.ts` (1698 lines) by the Alpha18 size pass:
 * the build stage is unchanged, only its module boundary moved.
 */
import { existsSync, readFileSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { resolve } from 'pathe';
import { extractCustomElementTags } from '../vite/internal/ssg/index.ts';
import { walkHtmlFileEntries } from '../vite/internal/html-files.ts';
import {
  walkModuleGraph,
  type ModuleGraphFacts,
  type ModuleWalkResolver,
} from '../vite/internal/module-graph-walk.ts';
import type { ModuleScanSources } from '../vite/internal/scan-module-sources.ts';
import { createLogger } from '@openelement/element';
import { resolveIslandDeliveryTags } from '../vite/internal/ssg/delivery.ts';
import type { IslandDeliveryMeta } from '../vite/internal/ssg/delivery.ts';
import type { OpenElementBuildContext } from '../vite/build-context.ts';
import type { IslandDecl } from '@openelement/protocol/ssg';
import {
  buildPageClassificationContext,
  resolvePageComponentIsland,
} from '../vite/internal/ssg/page-classification.ts';
import { phase1GeneratedHostFacts } from '../vite/internal/ssg/generated-host-facts.ts';
import { realPathKey } from '../vite/internal/real-path-key.ts';
import { DEFAULT_ISLANDS_DIR } from '../vite/internal/paths.ts';
import type { ServerRenderedSeeds } from '../vite/internal/style-assets.ts';
import { buildError, ClientBuildErrorCode } from '../internal/error-codes.ts';

const log = createLogger('build-client');

export type DeliveryIslandRecord = IslandDeliveryMeta & { tagName?: string };

export function deliveryTagsForLocal(
  tagName: string,
  meta: Partial<DeliveryIslandRecord> | undefined,
): string[] {
  return resolveIslandDeliveryTags(tagName, meta?.tags, meta?.tagNames, tagName);
}

export function deliveryTagsForPackage(island: IslandDecl): string[] {
  const delivery = island as IslandDecl & DeliveryIslandRecord;
  return resolveIslandDeliveryTags(
    island.tagName,
    delivery.tags,
    delivery.tagNames,
    island.tagName,
  );
}

/**
 * The chunk-grouping identity for one declared package island: the module id
 * the client build's identity pass resolved for the island's declared
 * specifier — the same id the asset manifest joins on. Every admitted
 * specifier is resolved before chunk grouping runs, so a missing id here is
 * an internal ordering bug and fails with a coded build error instead of
 * grouping chunks on the raw specifier.
 */
export function packageIslandIdentity(
  island: IslandDecl,
  islandModuleIds: ReadonlyMap<string, string>,
): { tagName: string; identity: string } {
  const identity = islandModuleIds.get(island.modulePath);
  if (!identity) {
    throw buildError(
      ClientBuildErrorCode.PACKAGE_IDENTITY_UNRESOLVED,
      `[openElement] Package island "${island.tagName}" declared specifier ` +
        `"${island.modulePath}" was never resolved by the client build's identity pass — ` +
        `refusing to group chunks on an unresolved identity`,
    );
  }
  return { tagName: island.tagName, identity };
}

/**
 * The server-renderable module roots the CSS discovery pass walks (S-C1.4).
 *
 * Route/page/layout sources are SERVER-renderable roots and have nothing to do
 * with browser hydration: this list must never be NARROWED to the island set
 * the client bundle admits (a component whose JavaScript is never admitted to a
 * client bundle still owns stylesheets that must be emitted). Three
 * authoritative, hydration-independent sources are unioned with the traversal's
 * own file set:
 *
 *  - the discovered routes, including special pages and APIs;
 *  - the configured layout shells (`layout` / `layouts`), which render on the
 *    server for every route but are not route modules themselves;
 *  - every SSR-RENDERABLE island module, which is exactly the set the generated
 *    SSR entry imports: the entry registers each admitted tag so any of them
 *    can appear in server-rendered markup, whether or not a page references it.
 *    A package island no page references (the packed consumer's installed
 *    `@openelement/ui/open-input`) is such a root — its `.css` edge is loaded by
 *    the SSR build like any other, and the client build owns that emitted asset.
 *
 * Island modules are returned as SPECIFIERS: a package island is addressable
 * only through the bundler's own resolution, and the discovery pass resolves
 * them exactly as the entry's import does.
 */
export function serverRenderedSeeds(
  ctx: OpenElementBuildContext,
  root: string,
  scanned: ReadonlySet<string>,
): ServerRenderedSeeds {
  const seeds = new Set(scanned);
  for (const route of ctx.phase1.cachedRoutes) {
    if (route.type !== 'page' && route.type !== 'api') continue;
    const file = resolve(root, route.filePath);
    if (existsSync(file)) seeds.add(file);
  }
  const shells = [ctx.phase3.layout, ...Object.values(ctx.phase3.layouts ?? {})];
  for (const shell of shells) {
    const source = (shell as { import?: unknown } | null | undefined)?.import;
    if (typeof source !== 'string') continue;
    const file = resolve(root, source.startsWith('/') ? source.slice(1) : source);
    if (existsSync(file)) seeds.add(file);
  }
  // The SSR entry's island imports, read from the same two facts the entry
  // generator reads: the DECLARED islands (the client bundle's reachability
  // selection runs later and must not narrow this) and the admission plan's
  // renderable set. A `hydrate: 'only'` island renders no server markup and is
  // excluded by that set, so its sheets never become a build tax.
  const renderableTags =
    ctx.phase1.ssrAdmissionPlan === null
      ? undefined
      : new Set(ctx.phase1.ssrAdmissionPlan.renderableTags);
  const isRenderable = (tags: readonly string[]): boolean =>
    renderableTags === undefined || tags.some((tag) => renderableTags.has(tag));
  const islandsDir = ctx.phase3.islandsDir || DEFAULT_ISLANDS_DIR;
  ctx.phase1.islandTagNames.forEach((tagName, index) => {
    const meta = ctx.phase1.islandMeta[tagName] as Partial<DeliveryIslandRecord> | undefined;
    if (!isRenderable(deliveryTagsForLocal(tagName, meta))) return;
    const islandFile = ctx.phase1.islandFiles[index];
    if (!islandFile) return;
    const file = resolve(root, islandsDir, islandFile);
    if (existsSync(file)) seeds.add(file);
  });
  const specifiers = new Set<string>();
  for (const island of ctx.phase1.packageIslandDecls) {
    if (!isRenderable(deliveryTagsForPackage(island))) continue;
    specifiers.add(island.modulePath);
  }
  return { files: [...seeds], specifiers: [...specifiers] };
}

export interface ReachableSourceScan {
  /** The admitted island tags observable in the rendered site or page sources. */
  readonly tags: Set<string>;
  /**
   * Every local source file the traversal visited — the route/page/layout
   * modules the server renders and everything they import. It is the SEED set
   * of the server-rendered style-edge pass (S-C1.4, #1609), which then walks
   * the static module graph through the bundler's own resolver.
   */
  readonly sourceFiles: Set<string>;
}

/** The resolver and pass a reachability scan reads through. */
export interface ReachableIslandScanOptions {
  /** Public files produced by the current Phase 1, relative to the output directory. */
  readonly publicFiles?: readonly string[] | undefined;
  /**
   * The BUNDLER's resolver (the build hook's own `this.resolve`, handed down by
   * the client build entry). Required as soon as the app has a traversal root —
   * a page route or a layout shell — because the reachability contract is
   * SPECIFIER-COMPLETE: relative, `#imports`, alias and package export paths
   * are the bundler's answers, and no hand-written path convention can
   * reproduce them (RK-11). A caller with no route/layout metadata needs no
   * resolver: its admitted set is the declaration list itself.
   */
  readonly resolve?: ModuleWalkResolver;
  /**
   * The pass-scoped scan sources (DUP-02): the reachability walk and the
   * client build's style-discovery walk share ONE read and ONE analysis per
   * module per build pass instead of each reading the server-rendered graph
   * again.
   */
  readonly sources?: ModuleScanSources;
}

/**
 * Select only admitted island tags that are observable in the rendered site
 * or in a request-time page source. This keeps a declaration from becoming a
 * client-bundle tax merely because it exists in app/islands/.
 *
 * The traversal is the resolver-driven `walkModuleGraph` (S-C1.4, #1609): the
 * previous hand walk followed `.`-relative specifiers only and probed
 * extensions on disk, so a Page/Layout that reached an island through a
 * configured alias, a `package.json` `imports` subpath, a package export path
 * or a tsconfig path lost the island's chunk and its stylesheet — the silent
 * deliverable gap RK-11 names. Resolution is the bundler's; this stage owns
 * only the reachability POLICY (which observed tag is admitted).
 */
export async function findReachableIslandTags(
  ctx: OpenElementBuildContext,
  root: string,
  outDir: string,
  candidates: string[],
  options: ReachableIslandScanOptions = {},
): Promise<ReachableSourceScan> {
  const plan = ctx.phase1.ssrAdmissionPlan;
  const admitted = plan
    ? new Set([...plan.renderableTags, ...plan.clientOnlyTags])
    : new Set(candidates);
  const allowed = candidates.filter((tag) => admitted.has(tag));
  const reachable = new Set<string>();
  const candidateSet = new Set(allowed);
  const recordTags = (tags: Iterable<string>): void => {
    for (const tag of tags) {
      if (candidateSet.has(tag)) reachable.add(tag);
    }
  };

  // Generated islands need not contain a registration call or an authored
  // tag string. Join the import walk to the scanner's admitted file identity.
  const islandsDir = ctx.phase3.islandsDir || DEFAULT_ISLANDS_DIR;
  const deliveryByFile = new Map<string, string[]>();
  ctx.phase1.islandTagNames.forEach((tag, index) => {
    const islandFile = ctx.phase1.islandFiles[index];
    if (islandFile === undefined) return;
    const key = realPathKey(resolve(root, islandsDir, islandFile));
    deliveryByFile.set(key, [
      ...(deliveryByFile.get(key) ?? []),
      ...deliveryTagsForLocal(tag, ctx.phase1.islandMeta[tag]),
    ]);
  });

  // Production builds scan the current public inventory. The working directory
  // can still hold a removed route's SSG output until Phase 3 prunes it.
  const outputDir = resolve(root, outDir);
  const htmlFiles =
    options.publicFiles
      ?.filter((file) => file.endsWith('.html'))
      .map((file) => resolve(outputDir, file)) ??
    walkHtmlFileEntries(outputDir).map((entry) => entry.absolutePath);
  for (const file of htmlFiles) {
    recordTags(extractCustomElementTags(readFileSync(file, 'utf8')));
  }

  // The traversal roots: the page route modules the server renders plus the
  // configured layout shells. Both are resolved by the BUNDLER when they are
  // specifiers; a route module is known as an absolute file already.
  const routesDir = ctx.phase3.routesDir || 'app/routes';
  const pageRoutes = (ctx.phase1.cachedRoutes ?? []).filter(
    (route) => route.type === 'page' && !route.special,
  );
  const roots = new Set<string>();
  for (const route of pageRoutes) {
    roots.add(resolve(root, routesDir, route.filePath));
  }
  const shellSpecifiers: string[] = [];
  for (const shell of [ctx.phase3.layout, ...Object.values(ctx.phase3.layouts ?? {})]) {
    const source = (shell as { import?: unknown } | null | undefined)?.import;
    if (typeof source === 'string') shellSpecifiers.push(source);
  }

  const resolver = options.resolve;
  if (roots.size + shellSpecifiers.length > 0 && resolver === undefined) {
    // Fail closed: falling back to a relative-only traversal here is exactly
    // the silent narrowing RK-11 removed — an aliased/`#imports` island would
    // drop out of the client bundle with a green build.
    throw buildError(
      ClientBuildErrorCode.REACHABILITY_RESOLVER_MISSING,
      '[openElement] client island reachability requires the bundler resolver ' +
        "(the build hook's own resolve). Refusing to narrow the traversal to " +
        'relative imports: an island reached through an alias, a package.json ' +
        'imports subpath or a package export path would silently lose its ' +
        'client chunk and stylesheet.',
    );
  }
  if (resolver !== undefined) {
    // A layout shell may be spelled as a specifier (alias/`#imports`/package
    // export) or root-relative (`/app/layout.tsx`); both are the bundler's to
    // answer, exactly as the generated SSR entry resolves them.
    for (const specifier of shellSpecifiers) {
      try {
        const resolved = await resolver.resolve(specifier);
        if (resolved === null || resolved.external) continue;
        roots.add(resolved.id.split('?', 1)[0]!);
      } catch {
        // The SSR build owns the failure for a shell it cannot import: this
        // traversal simply carries no root for it (reported by that build).
      }
    }
  }

  const visitedSourceFiles = new Set<string>();
  if (roots.size > 0 && resolver !== undefined) {
    const walk = await walkModuleGraph(resolver, roots, {
      recordGraph: true,
      ...(options.sources === undefined ? {} : { sources: options.sources }),
    });
    if (walk.truncated) {
      log.warn(
        'Client island reachability stopped at its module bound; an island only reachable ' +
          'beyond it is not admitted (reported, never silent).',
      );
    }
    const graph: ModuleGraphFacts = walk.graph!;
    for (const file of walk.files) {
      visitedSourceFiles.add(file);
      recordTags(graph.referencedTags.get(file) ?? []);
      // Importing a local island module is an explicit registration-capability
      // edge even when its tag is created later by opaque third-party code.
      // The declaration itself is therefore observable reachability evidence.
      recordTags(graph.definedTags.get(file) ?? []);
      recordTags(deliveryByFile.get(realPathKey(file)) ?? []);
    }
  }

  // A generated page route imports its island component as a VALUE
  // (`definePage(ImportedCard)`): the route source carries no tag string and the
  // island module registers no element, so the source walk above cannot see the
  // tag. The page-classification context (ONE builder, shared with the entry
  // descriptor) resolves that import edge to the local island, and the tag joins
  // the reachable set only when it is already admitted (`candidateSet`).
  const pageClassificationContext = buildPageClassificationContext({
    routesDir,
    islandsDir: ctx.phase3.islandsDir || DEFAULT_ISLANDS_DIR,
    islandTagNames: ctx.phase1.islandTagNames ?? [],
    islandFiles: ctx.phase1.islandFiles ?? [],
    islandMeta: ctx.phase1.islandMeta ?? {},
    // Same declared-component map the entry descriptor uses (P-4 fix): the client
    // reachability seed must agree with the classifier about which module a page
    // resolves to, or a generated page's island never joins the client entry.
    ...(ctx.phase1.declaredElementTags === undefined
      ? {}
      : { declaredTags: ctx.phase1.declaredElementTags }),
    ...(ctx.phase1.declaredElementHostExports === undefined
      ? {}
      : { declaredHostExports: ctx.phase1.declaredElementHostExports }),
    declaredHostIdentities: phase1GeneratedHostFacts(ctx.phase1).declaredHostIdentities,
  });
  for (const route of pageRoutes) {
    const pageIsland = resolvePageComponentIsland(route, pageClassificationContext);
    if (pageIsland !== undefined && candidateSet.has(pageIsland.tagName)) {
      reachable.add(pageIsland.tagName);
    }
  }

  // A project without route metadata can still call buildClient() directly
  // (used by adapter integrations). In that case preserve admitted entries;
  // normal app builds always have HTML or route sources to establish reachability.
  if (
    options.publicFiles === undefined &&
    (ctx.phase1.cachedRoutes ?? []).length === 0 &&
    reachable.size === 0
  ) {
    return { tags: new Set(allowed), sourceFiles: visitedSourceFiles };
  }
  return { tags: reachable, sourceFiles: visitedSourceFiles };
}

export async function removeClientDeliveryArtifacts(root: string, outDir: string): Promise<void> {
  await rm(resolve(root, outDir, 'client'), { recursive: true, force: true }).catch(() => {});
}
