/** Discover compiled static components reachable from local route imports. */
import { createDirectScanSources, type ModuleScanSources } from '../scan-module-sources.ts';
import { createScanPass, readScannedSource } from '../scan-pass.ts';
import { isAbsolute, relative, resolve } from 'pathe';
import type { RouteEntry } from '../../framework.ts';
import type { StaticComponentDecl } from '@openelement/protocol/ssg';
import { normalizeSeparators, pathToTagName } from '@openelement/element/internal/build-utils';
import { stableModuleId } from '@openelement/compiler';
import type { CompilerProject } from '../compiler-project.ts';
import {
  isPathOwnedIslandConfig,
  readComponentDeclaration,
  sidecarSourceFile,
  type ComponentDeclaration,
} from '../component-declaration.ts';
import { readIslandConfig } from './island-sidecar-config.ts';
import type { IslandStyleDeclaration } from '../island-style-declarations.ts';
import { readPageModuleFacts } from './page-classification.ts';
import { readPageArgument } from './page-module-source.ts';
import { resolveGeneratedElementHost } from './generated-element-host-metadata.ts';
import {
  walkModuleGraph,
  type ModuleWalkDiagnostic,
  type ModuleWalkResolver,
} from '../module-graph-walk.ts';

/**
 * Stable codes for what this scanner's walk could not do. The walk's own
 * boundaries (`truncated`, its per-module diagnostics) are REPORTED here, not
 * swallowed: a registry built from a truncated walk is a partial registry,
 * and the reason reaches the developer through the build-diagnostics envelope
 * channel (#1612) — reported, never silent.
 */
export const StaticScanDiagnosticCode = {
  /** The discovery walk stopped at its module bound; the registry is partial. */
  MODULE_BOUND_EXCEEDED: 'OE_STATIC_SCAN_MODULE_BOUND_EXCEEDED',
} as const;

function inside(root: string, candidate: string): boolean {
  const path = relative(root, candidate);
  return path === '' || (!path.startsWith('..') && !isAbsolute(path));
}

/**
 * Whether a reachable module is a path-addressed island under the unified
 * `app/components/` directory. An island's sidecar omits `tag` (the file path
 * owns the tag) or repeats the derived tag; a sidecar pinning a different tag
 * is an authored component identity and belongs to the static-component lane.
 */
function isPathOwnedIsland(
  source: string,
  file: string,
  islandRoot: string,
  sources: ModuleScanSources | undefined,
): boolean {
  if (!inside(islandRoot, file)) return false;
  let config;
  try {
    config = readIslandConfig(source, sidecarSourceFile(source, file, sources));
  } catch {
    // A malformed sidecar is the transform's authored diagnostic; the island
    // scan reports it at scan time. This classification only avoids claiming
    // the module as a static component by mistake.
    return false;
  }
  if (config === null) return false;
  const derived = pathToTagName(normalizeSeparators(relative(islandRoot, file)));
  return isPathOwnedIslandConfig(config, derived);
}

export interface ScanStaticComponentsOptions {
  root: string;
  routesDir: string;
  islandsDir: string;
  routes: readonly RouteEntry[];
  /**
   * The BUNDLER's resolver (`this.resolve`), so reachability follows every
   * specifier form the bundler itself understands — a relative path, a
   * `package.json` `imports` subpath, a configured alias — exactly as the graph
   * walk in the client build does (defect B: a component reached only through
   * an alias was not inventoried here, so the server rendered its host tag with
   * no DSD template while the build reported success).
   */
  resolve: ModuleWalkResolver;
  /**
   * The discovery walk's module bound, forwarded to `walkModuleGraph`. The
   * production default is the walker's own; the explicit field exists so the
   * truncation behavior is testable without pathological fixtures.
   */
  maxModules?: number;
  sources?: ModuleScanSources;
  /** Compiler project for imported-props-type resolution (the generated-element lane's TS host). */
  projectCompiler?: CompilerProject['compileGeneratedElement'];
  /** Workspace anchor for the stable module id the declared-tag scan keys by. */
  workspaceRoot?: string;
}

/** What one static-component scan produced, including what it could not. */
export interface StaticComponentScanResult {
  /** The compiled static components the walk reached, sorted by tag name. */
  readonly declarations: StaticComponentDecl[];
  /**
   * The page-local GENERATED components' declared sheets (P-2). The island scan
   * resets the build's style-declaration carrier — it owns that carrier's
   * authority for ISLANDS — so these records must be handed back to the caller
   * and re-registered after that reset, or a page-local component's sheet would
   * be dropped by an unrelated scan.
   */
  readonly styleDeclarations: IslandStyleDeclaration[];
  /**
   * The walk's reported exclusions: its own per-module diagnostics, plus one
   * graph-level bound record when the walk stopped at `maxModules`.
   */
  readonly notes: ReadonlyArray<ModuleWalkDiagnostic>;
}

/**
 * Every compiled static component the page routes can reach, following the
 * BUNDLER-RESOLVED static import graph (`walkModuleGraph`, the same traversal
 * the build's other discovery passes use). The result is a deterministic
 * explicit registry input for the generated Vite SSR entry; modules outside
 * this project root (package imports, linked packages) stay opaque — a
 * package's components are admitted through its manifest, not through this
 * scan.
 */
/**
 * The compiler-owned host producer for a page-local GENERATED component, or
 * undefined when the lane emits none (a light/absent root, or a module the lane
 * declines).
 *
 * Read through the SAME `resolveGeneratedElementHost` the island scan uses, so a
 * page-local component and an island cannot disagree about which export is the
 * host. A refusal is not thrown here: this scanner must not abort route
 * discovery for the whole app, and the transform remains the authoritative
 * reporter of the authored diagnostic.
 */
function generatedHostExportFor(
  source: string,
  file: string,
  tagName: string,
  options: {
    readonly root: string;
    readonly workspaceRoot?: string;
    readonly projectCompiler?: CompilerProject['compileGeneratedElement'];
  },
): string | undefined {
  const identity = resolveGeneratedElementHost({
    source,
    project:
      options.projectCompiler === undefined
        ? undefined
        : { file, compile: options.projectCompiler },
    moduleId: stableModuleId(file, options.root, options.workspaceRoot),
    filePath: file,
    root: undefined,
    site: { tag: tagName },
  });
  return identity.kind === 'producer' ? identity.ssrHostExport : undefined;
}

/**
 * A page-local GENERATED component's declaration: the ONE read this scanner
 * needs, and the two facts it feeds.
 *
 * A page-local component is neither an island (no islands-dir path) nor a route
 * (its host is a nested tag), so its sidecar is its whole identity. The root
 * decides where its class candidates belong; the specifiers are what the build's
 * style carrier serves.
 */
interface PageLocalDeclaration {
  readonly declaration: ComponentDeclaration;
  readonly styleDeclaration: IslandStyleDeclaration | undefined;
  readonly root: 'light' | 'shadow' | 'closed';
}

/**
 * Read a page-local generated component's declaration, or undefined when the
 * module is a class component (its sheets already travel through `static styles`
 * imports, and its root fact comes from the compiled program).
 *
 * A malformed sidecar reads as undefined here: the transform is the authoritative
 * reporter of that diagnostic, and one bad module must not abort route discovery
 * for the whole app.
 */
function pageLocalDeclaration(
  source: string,
  file: string,
  islandsRoot: string,
  tagName: string,
  semantics: { readonly defaultCompiledTag?: string; readonly hasGeneratedElementSidecar: boolean },
  sources: ModuleScanSources | undefined,
): PageLocalDeclaration | undefined {
  if (semantics.defaultCompiledTag !== undefined || !semantics.hasGeneratedElementSidecar) {
    return undefined;
  }
  const reading = readComponentDeclaration(source, tagName, file, sources);
  if (reading.kind !== 'declared') return undefined;
  const declaration = reading.declaration;
  const root: 'light' | 'shadow' | 'closed' = declaration.root ?? 'light';
  return {
    declaration,
    root,
    styleDeclaration:
      declaration.styles.length === 0
        ? undefined
        : {
            tagName: declaration.tag ?? tagName,
            root,
            moduleId: file,
            // Not islands-relative: a page-local component has no islands-dir
            // path. The module id is the identity every consumer reads.
            filePath: file,
            islandsDir: islandsRoot,
            specifiers: declaration.styles,
          },
  };
}

/**
 * The style declaration a PAGE MODULE carries, or undefined.
 *
 * A generated light page's sheet is a document resource, and the page has no
 * islands-dir entry and no static-component record — so its declaration is
 * registered here, keyed by the page's OWN tag, and the route's document link
 * fact resolves it from the route module rather than from a JSX reference.
 */
function pageModuleStyleDeclaration(
  source: string,
  file: string,
  islandsRoot: string,
  sources: ModuleScanSources | undefined,
): IslandStyleDeclaration | undefined {
  const reading = readComponentDeclaration(source, undefined, file, sources);
  if (reading.kind !== 'declared') return undefined;
  const declaration = reading.declaration;
  // A page module must pin its own tag: it has no islands-dir path to derive one.
  if (declaration.tag === undefined || declaration.styles.length === 0) return undefined;
  return {
    tagName: declaration.tag,
    root: 'light',
    // A PAGE owns no host element: its markup is the document content, so its
    // declared sheet is delivered UNSCOPED. Scoping it to a tag that never
    // appears would compile rules that match nothing.
    scopeTag: null,
    moduleId: file,
    filePath: file,
    islandsDir: islandsRoot,
    specifiers: declaration.styles,
  };
}

/**
 * The component specifier one page route names in its internal page-definition
 * call, or undefined when the route's page definition does not name a local
 * module (direct pages always name the local function they declare).
 *
 * Deliberately minimal: this asks for the FIRST argument's import specifier and
 * nothing else. Whether the module is a generated component is decided later by
 * the same declaration reader every other pass uses; classification owns the
 * verdict, this scan only makes sure the module is walked.
 */
async function readPageComponentSpecifier(
  route: RouteEntry,
  routeFile: string,
  sources: ModuleScanSources,
): Promise<{ readonly specifier: string } | undefined> {
  // The route scan already parsed the exact page-definition first argument
  // and carries its import binding here. Reuse that fact so this reachability
  // walk cannot disagree with the page classifier about generic calls or the
  // imported module path.
  const facts = readPageModuleFacts(route);
  let argument = facts?.pageArgument;
  if (facts === undefined) {
    // Adapter integrations and legacy tests may hand this scanner a plain
    // RouteEntry. Keep that input working through the same TypeScript parser
    // that owns the route-scan fact; do not maintain a second call-shape regex.
    const source = await readScannedSource(sources, routeFile).catch(() => undefined);
    if (source === undefined || !sources.analyzeRouterModule(source, routeFile).pageDefinition)
      return undefined;
    argument = readPageArgument(
      source,
      route.filePath,
      sidecarSourceFile(source, routeFile, sources),
    );
  }
  return argument?.kind === 'import' ? { specifier: argument.specifier } : undefined;
}

export async function scanStaticComponents(
  options: ScanStaticComponentsOptions,
): Promise<StaticComponentScanResult> {
  // The caller that owns the build's compiler project passes its scan sources;
  // a direct scan gets an explicit project of its own (no module-level global, DUP-01).
  const sources = options.sources ?? createScanPass(createDirectScanSources());
  const root = resolve(options.root);
  const routeRoot = resolve(root, options.routesDir);
  const islandRoot = resolve(root, options.islandsDir);
  const seeds = options.routes
    .filter((route) => (route.type === 'page' && !route.special) || route.special === 'error')
    .map((route) => resolve(routeRoot, route.filePath));
  const walk = await walkModuleGraph(options.resolve, seeds, {
    maxModules: options.maxModules,
    sources,
  });
  // The walk's boundaries travel on the result — the bound stop leads, and
  // the walk's own per-module diagnostics follow — so every caller reports
  // them through its structured channel instead of a truncated registry
  // shipping silently.
  const notes: ModuleWalkDiagnostic[] = [];
  if (walk.truncated) {
    notes.push({
      code: StaticScanDiagnosticCode.MODULE_BOUND_EXCEEDED,
      message:
        'Static component discovery stopped at its module bound; some reachable components ' +
        'may be missing from the registry (reported, never silent).',
    });
  }
  notes.push(...walk.diagnostics);
  const byTag = new Map<string, StaticComponentDecl>();
  const styleDeclarations: IslandStyleDeclaration[] = [];

  // The PAGE COMPONENTS themselves are components too (P-4): a route that
  // imports its page component passes it to the internal page definition, so
  // the module is neither a JSX reference nor an island. Keep the explicit
  // root identity for that case; all
  // of its reachable children, including children of a route-local function page,
  // come from the resolver walk below.
  const pageComponentFiles = new Set<string>();
  for (const route of options.routes) {
    if (route.type !== 'page' || route.special) continue;
    const routeFile = resolve(routeRoot, route.filePath);
    const pageFacts = await readPageComponentSpecifier(route, routeFile, sources);
    if (pageFacts === undefined) continue;
    const target = await options.resolve.resolve(pageFacts.specifier, routeFile).catch(() => null);
    const resolved = target?.external ? undefined : target?.id.split('?', 1)[0];
    // A route that passes a LOCAL FUNCTION it declares itself is a server
    // function page, not an imported component: its module is the route module,
    // and re-recording it here would make every such page a static component.
    if (resolved === undefined || resolved === routeFile || !inside(root, resolved)) continue;
    pageComponentFiles.add(resolved);
  }
  const reachableFiles = [...new Set([...walk.files, ...pageComponentFiles])];
  const routeFiles = new Set(
    options.routes
      .filter((route) => (route.type === 'page' && !route.special) || route.special === 'error')
      .map((route) => resolve(routeRoot, route.filePath)),
  );
  const pageComponentDependencies = new Set(
    reachableFiles.filter(
      (file) => inside(root, file) && !routeFiles.has(file) && !pageComponentFiles.has(file),
    ),
  );
  for (const file of reachableFiles) {
    if (!inside(root, file)) continue;
    let source: string;
    try {
      // DUP-02: the walk already read this module through the pass; read the
      // SAME bytes again only when no pass owns the scan.
      const scanned = await readScannedSource(sources, file);
      if (scanned === undefined) continue;
      source = scanned;
    } catch {
      continue;
    }
    // A PAGE MODULE that declares its own sheets (P-2b, 2026-11-21). A generated
    // light page owns a root box rule exactly like a class page's `:host`, but
    // it is neither an island nor a static component, so nothing registered its
    // declaration and the sheet reached no document. The declaration rides the
    // same carrier keyed by the PAGE's own tag; the route link fact resolves it
    // (see `deriveRouteDocumentStyleLinks`).
    const pathOwnedIsland = isPathOwnedIsland(source, file, islandRoot, sources);
    if (inside(routeRoot, file) && !pathOwnedIsland) {
      const pageDeclaration = pageModuleStyleDeclaration(source, file, root, sources);
      if (pageDeclaration !== undefined) styleDeclarations.push(pageDeclaration);
      continue;
    }
    const semantics = sources.analyzeRouterModule(source, file);
    const collect = !inside(routeRoot, file) && !pathOwnedIsland;
    // A CLASS static component carries its tag in the `@element` decorator
    // (`defaultCompiledTag`); a GENERATED-lane page-local component carries it in
    // its sidecar. ONE reader answers both the tag and the rest of the
    // declaration (component-declaration.ts), so this scanner cannot disagree
    // with the island scan, the declared-tag scan or the style walk about whether
    // a module is a component.
    //
    // A malformed sidecar reads as "not a component" here: the transform is the
    // authoritative reporter of that diagnostic, and one bad module must not
    // abort route discovery for the whole app.
    const pageLocal = collect
      ? pageLocalDeclaration(source, file, root, '', semantics, sources)
      : undefined;
    const tagName: string | undefined = collect
      ? (semantics.defaultCompiledTag ?? pageLocal?.declaration.tag)
      : undefined;
    if (tagName) {
      const modulePath = `/${normalizeSeparators(relative(root, file))}`;
      const existing = byTag.get(tagName);
      if (existing && existing.modulePath !== modulePath) {
        throw new Error(
          `[openElement] Static component tag <${tagName}> is declared by both ` +
            `${existing.modulePath} and ${modulePath}.`,
        );
      }
      // A GENERATED static component's host producer (P-2): the same compiler
      // call the island orchestrator makes, so a page-local generated component
      // is registered as a host PAIR rather than a bare class. Without it the
      // render reaches the class path and fails with PROGRAM_MISSING — measured:
      // a migrated nested component rendered as an EMPTY host.
      const generatedHostExport =
        semantics.defaultCompiledTag === undefined
          ? generatedHostExportFor(source, file, tagName, {
              root,
              workspaceRoot: options.workspaceRoot,
              projectCompiler: options.projectCompiler,
            })
          : undefined;
      byTag.set(tagName, {
        tagName,
        modulePath,
        compilerInteractionEvents: semantics.compilerInteractionEvents,
        ...(generatedHostExport === undefined ? {} : { generatedHostExport }),
        ...(pageLocal === undefined ? {} : { root: pageLocal.root }),
        // A PAGE COMPONENT marker is only meaningful for a GENERATED page: the
        // entry must register its host pair because the route renders that host.
        // A class page needs no pairing (its compiled program is registered
        // through the page tag), and marking it would add an island-attribution
        // input that the class lane never had.
        ...(pageComponentFiles.has(file) && generatedHostExport !== undefined
          ? { pageComponent: true }
          : {}),
        ...(pageComponentDependencies.has(file) && pageLocal !== undefined
          ? { pageComponentDependency: true }
          : {}),
      });
      // A page-local GENERATED component's `styles` declaration rides the SAME
      // build-time carrier an island's does: the declaration is the demand fact
      // the style-edge registry turns into a content-addressed asset, the SSG
      // render reports a light root's sheet to the document sink and a shadow
      // root's rides its DSD template.
      if (pageLocal?.styleDeclaration !== undefined) {
        styleDeclarations.push({
          ...pageLocal.styleDeclaration,
          tagName,
        });
      }
    }
  }

  const declarations = Array.from(byTag.values()).toSorted(
    (a, b) => a.tagName.localeCompare(b.tagName) || a.modulePath.localeCompare(b.modulePath),
  );
  return { declarations, styleDeclarations, notes };
}
