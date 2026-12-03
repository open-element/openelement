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
import { dirname, isAbsolute, join, relative, resolve } from 'pathe';
import { extractCustomElementTags } from '../vite/internal/ssg/index.ts';
import { analyzeModuleSemantics } from '@openelement/compiler';
import { ROUTER_MODULE_VOCABULARY } from '@openelement/protocol/module-vocabulary';
import { walkHtmlFileEntries } from '../vite/internal/html-files.ts';
import { resolveIslandDeliveryTags } from '../vite/internal/ssg/delivery.ts';
import type { IslandDeliveryMeta } from '../vite/internal/ssg/delivery.ts';
import type { OpenElementBuildContext } from '../vite/build-context.ts';
import type { IslandDecl } from '@openelement/protocol/ssg';
import {
  buildPageClassificationContext,
  resolvePageComponentIsland,
} from '../vite/internal/ssg/page-classification.ts';
import { realPathKey } from '../vite/internal/real-path-key.ts';
import { DEFAULT_ISLANDS_DIR } from '../vite/internal/paths.ts';
import type { ServerRenderedSeeds } from '../vite/internal/style-assets.ts';
import { buildError, ClientBuildErrorCode } from '../internal/error-codes.ts';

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

const SOURCE_EXTENSIONS = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs', '.cjs'];

function sourceCandidates(base: string): string[] {
  const withoutExtension = /\.(?:ts|tsx|js|jsx|mjs|cjs)$/.test(base)
    ? base.replace(/\.(?:ts|tsx|js|jsx|mjs|cjs)$/, '')
    : base;
  const stems = withoutExtension === base ? [base] : [base, withoutExtension];
  return [
    ...new Set(
      stems.flatMap((stem) => [
        stem,
        ...SOURCE_EXTENSIONS.slice(1).map((extension) => `${stem}${extension}`),
        ...SOURCE_EXTENSIONS.slice(1).map((extension) => join(stem, `index${extension}`)),
      ]),
    ),
  ];
}

function isWithinRoot(candidate: string, root: string): boolean {
  const fromRoot = relative(resolve(root), resolve(candidate));
  return fromRoot === '' || (!fromRoot.startsWith('..') && !isAbsolute(fromRoot));
}

function existingSourceFile(candidates: readonly string[]): string | null {
  for (const candidate of candidates) {
    if (!existsSync(candidate)) continue;
    try {
      readFileSync(candidate, 'utf8');
      return candidate;
    } catch {
      // A directory or unreadable path is not a source graph node.
    }
  }
  return null;
}

function resolveSourceImport(fromFile: string, specifier: string, root: string): string | null {
  if (!specifier.startsWith('.')) return null;
  const cleanSpecifier = specifier.split(/[?#]/, 1)[0];
  const base = resolve(dirname(fromFile), cleanSpecifier);
  if (!isWithinRoot(base, root)) return null;
  if (base.replaceAll('\\', '/').includes('/node_modules/')) return null;
  return existingSourceFile(sourceCandidates(base));
}

function resolveConfiguredSource(root: string, importPath: string): string | null {
  const candidate = importPath.startsWith('/')
    ? resolve(root, importPath.slice(1))
    : resolve(root, importPath);
  if (!isWithinRoot(candidate, root)) return null;
  return existingSourceFile(sourceCandidates(candidate));
}

/**
 * Select only admitted island tags that are observable in the rendered site
 * or in a request-time page source. This keeps a declaration from becoming a
 * client-bundle tax merely because it exists in app/islands/.
 */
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
 *  - the production build plan's route modules (`ctx.buildPlan.routes`), which
 *    exist whenever the build knows a route — including builds where the
 *    optional route cache the traversal reads is empty;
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
  declared: {
    readonly localTagNames: readonly string[];
    readonly localFiles: readonly string[];
    readonly packageDecls: readonly IslandDecl[];
  },
): ServerRenderedSeeds {
  const seeds = new Set(scanned);
  for (const route of ctx.buildPlan?.routes ?? []) {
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
  declared.localTagNames.forEach((tagName, index) => {
    const meta = ctx.phase1.islandMeta[tagName] as Partial<DeliveryIslandRecord> | undefined;
    if (!isRenderable(deliveryTagsForLocal(tagName, meta))) return;
    const islandFile = declared.localFiles[index];
    if (!islandFile) return;
    const file = resolve(root, islandsDir, islandFile);
    if (existsSync(file)) seeds.add(file);
  });
  const specifiers = new Set<string>();
  for (const island of declared.packageDecls) {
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

export function findReachableIslandTags(
  ctx: OpenElementBuildContext,
  root: string,
  outDir: string,
  candidates: string[],
): ReachableSourceScan {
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

  const visitedSourceFiles = new Set<string>();
  const recordSourceFile = (filePath: string): void => {
    const normalizedPath = resolve(filePath);
    if (visitedSourceFiles.has(normalizedPath)) return;
    visitedSourceFiles.add(normalizedPath);
    let source: string;
    try {
      source = readFileSync(normalizedPath, 'utf8');
    } catch {
      return;
    }
    const semantics = analyzeModuleSemantics(source, normalizedPath, {
      vocabulary: ROUTER_MODULE_VOCABULARY,
    });
    recordTags(semantics.referencedCustomElementTags);
    // Importing a local island module is an explicit registration-capability
    // edge even when its tag is created later by opaque third-party code.
    // The declaration itself is therefore observable reachability evidence.
    recordTags(semantics.definedCustomElementTags);
    recordTags(deliveryByFile.get(realPathKey(normalizedPath)) ?? []);
    for (const specifier of semantics.relativeImports) {
      const imported = resolveSourceImport(normalizedPath, specifier, root);
      if (imported) recordSourceFile(imported);
    }
  };

  for (const entry of walkHtmlFileEntries(resolve(root, outDir))) {
    recordTags(extractCustomElementTags(readFileSync(entry.absolutePath, 'utf8')));
  }

  const routesDir = ctx.phase3.routesDir || 'app/routes';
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
    resolveHostIdentity: (moduleId, tagName) => {
      const producer = ctx.phase1.declaredElementHostExports?.get(moduleId);
      return producer === undefined
        ? { kind: 'light-no-producer', component: tagName }
        : { kind: 'producer', component: tagName, ssrHostExport: producer };
    },
  });
  for (const route of ctx.phase1.cachedRoutes ?? []) {
    if (route.type !== 'page' || route.special) continue;
    recordSourceFile(resolve(root, routesDir, route.filePath));
    const pageIsland = resolvePageComponentIsland(route, pageClassificationContext);
    if (pageIsland !== undefined && candidateSet.has(pageIsland.tagName)) {
      reachable.add(pageIsland.tagName);
    }
  }

  const layoutConfigs = [ctx.phase3.layout, ...Object.values(ctx.phase3.layouts ?? {})];
  for (const shell of layoutConfigs) {
    if (!shell || typeof shell !== 'object') continue;
    const shellFile = resolveConfiguredSource(root, shell.import);
    if (shellFile) recordSourceFile(shellFile);
  }

  // A project without route metadata can still call buildClient() directly
  // (used by adapter integrations). In that case preserve admitted entries;
  // normal app builds always have HTML or route sources to establish reachability.
  if ((ctx.phase1.cachedRoutes ?? []).length === 0 && reachable.size === 0) {
    return { tags: new Set(allowed), sourceFiles: visitedSourceFiles };
  }
  return { tags: reachable, sourceFiles: visitedSourceFiles };
}

export async function removeClientDeliveryArtifacts(root: string, outDir: string): Promise<void> {
  await rm(resolve(root, outDir, 'client'), { recursive: true, force: true }).catch(() => {});
  await rm(resolve(root, outDir, 'island-manifests'), { recursive: true, force: true }).catch(
    () => {},
  );
}
