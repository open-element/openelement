// Module split (ADR-0189): this module owns the SERVER-RENDERED style-edge pass — the walk of the server-rendered module graph that registers each module's compiler admission facts (authored `.css` edges and statically admitted class candidates) and emits the discovered sheets through the client build's ONE emission state. The boundary is the server-rendered roots: it reads their sources and never imports server-only JavaScript into a client bundle.
/**
 * style-assets — the server-rendered style-edge discovery pass.
 *
 * Extracted from `style-assets.ts` (1421 lines) by the Alpha18 size pass:
 * the style-edge protocol is unchanged, only its module boundary moved. See
 * that entry module for the full contract.
 */
import { BuildEnvironment, createIdResolver, type Plugin } from 'vite';
import {
  analyzeModuleSemantics,
  type ClassCandidateRegistry,
  CompiledElementError,
  prepareServerComponentImports,
  recordCompilerDiagnostics,
  type GeneratedComponentModuleResolver,
  type GeneratedRecipeModuleAdmission,
  type RegisteredStyleRequest,
  stableModuleId,
  styleRequestsForImporter,
} from '@openelement/compiler';
import { ROUTER_MODULE_VOCABULARY } from '@openelement/protocol/module-vocabulary';
import { resolveViteServerComponentSource } from './server-component-host.ts';
import { walkModuleGraph, type ModuleWalkResolver } from './module-graph-walk.ts';
import { registerArtifactCandidates } from './collect-shadow-candidates.ts';
import { registerDiscoveredRecipeModuleCandidates } from './style-discovered-recipe-candidates.ts';
import { findBuildWorkspaceRootOrUndefined } from '../workspace-alias.ts';
import { islandStyleDeclarations } from './island-style-declarations.ts';
import { registerDeclaredIslandStyleEdges } from './style-declared-edges.ts';
import { readComponentDeclaration } from './component-declaration.ts';
import { owningPackageName, packageNameAt } from './package-identity.ts';
import type { StyleAssetEmission, StyleAssetEmitContext } from './style-assets-edge.ts';
import { sourceCompiler, type CompilerProject } from './compiler-project.ts';
import { scanSourcesForProject, type ModuleScanSources } from './scan-module-sources.ts';
import { readScannedSource } from './scan-pass.ts';

/**
 * The server-rendered graph's roots (S-C1.4): the module FILES the discovery
 * walk starts from, plus the module SPECIFIERS the generated SSR entry imports
 * for its islands. A specifier resolves through the bundler — the same
 * resolution the entry's own import gets — so a seed can never name a different
 * module than the SSR build bundles.
 */
export interface ServerRenderedSeeds {
  readonly files: readonly string[];
  readonly specifiers: readonly string[];
}

/**
 * The server-rendered style-edge pass (S-C1.4, #1609).
 *
 * The client build's graph contains the islands and only the islands, so a
 * Page, Layout or component that the server renders alone never entered it —
 * and neither did the authored `.css` edge it declares. The build already knows
 * the SERVER-rendered graph's roots (the route/page/layout sources, and the
 * island modules the generated SSR entry imports); this pass walks their static
 * module graph through the bundler's own resolver (`walkModuleGraph`: relative,
 * `#imports`, alias and package export paths alike), asks the compiler for each
 * module's admission facts, and loads every registered edge through
 * `clientStyleAssetPlugin` — the same plugin instance, Vite CSS processing,
 * content address, manifest record and adapters an island's sheet gets, in the
 * same client build. Modules are read, never imported: no server-only
 * JavaScript reaches a client bundle.
 *
 * Generated-island declarations (GH issue #1800) ride the same pass: the island
 * scan records each admitted `styles` list (`island-style-declarations.ts`), and
 * the discovery registers it into the compiler registry before the walk — a
 * declared sheet has no authored `.css` import to discover, and a client-only
 * island is not a server-rendered root at all. The emission half then serves
 * those edges exactly like a walked one: one emission state, one content hash,
 * one client asset manifest record. The sheet's delivery is one per shape: a
 * shadow root's DSD marked link (M09-2e), the light root's document sink, or —
 * for a client-only island — the compiler's module-graph import that this same
 * registry answers with the sheet adapter (2026-11-20).
 */
export function serverRenderedStyleEdgesPlugin(
  seeds: ServerRenderedSeeds,
  emission: Pick<StyleAssetEmission, 'emit'>,
  candidates: ClassCandidateRegistry,
  /**
   * The packages this app ADMITTED (the scanned manifests — explicit and
   * scan-derived alike). The discovery pass uses them for one thing: telling an
   * app that a component package it merely IMPORTS is not delivered. Under the
   * AUTO admission default the scan owns that reporting (it knows the derived
   * set and the manifest-less owners directly), so `admissionMode` 'auto'
   * silences this walk-based report; 'manual' keeps it verbatim.
   */
  admittedPackages: readonly string[] = [],
  /**
   * The module texts this walk read, offered to a provider that extracts
   * candidates from source (alpha15 stage 2B). The walk already reads every
   * module to ask the compiler for its facts, so the map costs no extra read:
   * it is the SAME fact, published for the engine that needs it. Omit it when
   * the selected engine's integration owns its own source detection (Tailwind).
   */
  sources?: Map<string, string>,
  /**
   * The admission mode the scan resolved (`packageIslands`, default 'auto'):
   * 'auto' silences the walk-based unadmitted-package report in favor of the
   * scan's own diagnostics; 'manual' keeps the report.
   */
  admissionMode: 'auto' | 'manual' = 'auto',
  /**
   * The admitted static component tags (alpha15 server lane): the walk's
   * server function component compile routes nested compiled hosts through
   * `__ssr` for exactly this set.
   */
  serverComponentTags: readonly string[] = [],
  /**
   * The client build's authoritative cross-module recipe facts (B5/F5), read
   * lazily at discovery time: the recipe scan is another plugin's `buildStart`
   * and the caller mounts it before this pass, so its holder is populated by
   * then. Absent (or answering `null`) means this host supplied no facts and the
   * generated-element compile keeps the single-module entry (whose refusal for
   * an imported-component reference is the pre-slice behavior; the transform
   * reports it).
   */
  componentModules: () => GeneratedComponentModuleResolver | null = () => null,
  /**
   * The client build's authoritative cross-module RECIPE module facts (BL-10 /
   * #1818): stable id -> recipe admission. Lazy for the same reason as
   * `componentModules`; `null`/absent keeps the pre-slice behavior.
   */
  recipeModules: () => ReadonlyMap<string, GeneratedRecipeModuleAdmission> | null = () => null,
  project?: CompilerProject,
  /**
   * The pass-scoped scan sources of the client build that mounts this plugin
   * (DUP-02): the discovery walk shares the build's ONE read/analysis memo with
   * the reachability and recipe walks instead of reading the server-rendered
   * graph again. Absent: direct sources over the same project.
   */
  scanSources?: ModuleScanSources,
): Plugin {
  let admitted = false;
  let edges: Map<string, RegisteredStyleRequest> | undefined;
  /**
   * The Vite build's resolved root, recorded by this plugin's own
   * `configResolved` — the workspace-root search below must start from the
   * build's root, not from the process working directory (a build launched
   * from elsewhere than its root would otherwise bound the workspace wrong).
   */
  let resolvedRoot: string | undefined;
  let serverResolver: ModuleWalkResolver | undefined;
  return {
    name: 'open:server-rendered-style-edges',
    enforce: 'pre',
    apply: 'build',
    configResolved(config) {
      resolvedRoot = config.root;
      serverResolver = undefined;
      const client = config.environments.client?.resolve.extensions;
      const ssr = config.environments.ssr?.resolve.extensions;
      if (
        ssr === undefined ||
        (client?.length === ssr.length &&
          client.every((extension, index) => extension === ssr[index]))
      )
        return;

      // This discovery runs inside the client build but reads the server's
      // source. Reuse Vite's resolver when the environments rank extensions
      // differently, so a client sibling cannot replace a server component.
      const resolve = createIdResolver(config);
      const environment = new BuildEnvironment('ssr', config);
      serverResolver = {
        async resolve(specifier, importer) {
          const id = await resolve(environment, specifier, importer);
          return id === undefined ? null : { id };
        },
      };
    },
    // The DISCOVERY phase runs in buildStart, which is why this plugin is
    // mounted BEFORE every consumer of its facts: the compiler facts it
    // registers — the authored `.css` edges AND the statically admitted class
    // candidates (defect B) — must be complete before the component stylesheet
    // compiles, and that happens in another plugin's buildStart.
    async buildStart() {
      if (admitted) return;
      admitted = true;
      edges = await discoverServerRenderedModules
        .call(
          this,
          seeds,
          candidates,
          new Set(admittedPackages),
          sources,
          resolvedRoot,
          admissionMode,
          serverComponentTags,
          serverResolver ?? this,
          componentModules,
          recipeModules,
          project,
          scanSources,
        )
        .catch((error: unknown) => {
          // Preserve the same source diagnostics as the Compiler's transform
          // when Rolldown flattens a Phase 2 discovery failure.
          if (error instanceof CompiledElementError) recordCompilerDiagnostics(error.diagnostics);
          throw error;
        });
    },
    // The module-LOADING phase: reaching a sheet's text through Vite's `?inline`
    // CSS module is only possible while the toolchain is loading modules (a
    // build's plugin context has no transform-phase equivalent). The emission
    // runs once, at the first module the graph asks for, from the facts the
    // discovery above registered.
    async load() {
      if (edges === undefined) return null;
      const discovered = edges;
      edges = undefined;
      await emitServerRenderedEdges.call(this, discovered, emission);
      return null;
    },
  };
}

/**
 * The DISCOVERY half: resolve the seeds with the server's extension order, walk
 * their static module graph once, and register every module's compiler facts —
 * the authored `.css` edges and the statically admitted class candidates —
 * into the build's registries. Returns the edge facts the emission half needs.
 */
async function discoverServerRenderedModules(
  this: {
    resolve(
      specifier: string,
      importer?: string,
    ): Promise<{ id: string; external?: boolean | 'absolute' | 'relative' } | null>;
    info(message: string): void;
    warn(message: string): void;
  },
  seeds: ServerRenderedSeeds,
  candidates: ClassCandidateRegistry,
  admittedPackages: ReadonlySet<string>,
  sources?: Map<string, string>,
  /** The Vite build's resolved root (the plugin's `configResolved`); the process working directory only stands in when absent. */
  root?: string,
  /** The admission mode the scan resolved; 'auto' owns the reporting, so the walk stays silent. */
  admissionMode: 'auto' | 'manual' = 'auto',
  /** The admitted static component tags the server function component lane routes through `__ssr`. */
  serverComponentTags: readonly string[] = [],
  resolver: ModuleWalkResolver = this,
  /**
   * The SSR build's authoritative cross-module recipe facts (B5/F5). Lazy
   * because the recipe scan runs in another plugin's `buildStart` AFTER this
   * plugin was constructed but BEFORE this discovery `buildStart` (the caller
   * mounts the scan plugin first, so the getter is populated by the time this
   * pass reads it). `null` means this build supplied no recipe facts: the
   * generated-element compile then keeps the single-module entry, whose refusal
   * for an imported-component reference is the pre-slice behavior (reported by
   * the transform).
   */
  componentModules: () => GeneratedComponentModuleResolver | null = () => null,
  /**
   * The build's authoritative cross-module RECIPE role facts (BL-10): a walked
   * module they name is classified by the RECIPE lane, never the server grammar.
   */
  recipeModules: () => ReadonlyMap<string, GeneratedRecipeModuleAdmission> | null = () => null,
  project?: CompilerProject,
  /** The client build's pass-scoped scan sources (DUP-02); absent = direct sources. */
  passSources?: ModuleScanSources,
): Promise<Map<string, RegisteredStyleRequest>> {
  // The generated-island style declarations (GH issue #1800): the island scan
  // is their ONE producer, and this pass is the ONE consumer that turns a
  // declaration into a registered style edge in the SAME registry every other
  // authored edge rides. They are registered before the walk because the
  // declaration — not the module graph — is the demand fact for this lane: a
  // generated island has no authored `.css` import, and a client-only island is
  // not an SSR entry import at all.
  const declaredEdges = registerDeclaredIslandStyleEdges();
  // The generated-element lane's class candidates (deletion prerequisite P-1,
  // 2026-11-21): a generated island's static class tokens are what its COMPONENT
  // stylesheet compiles utilities from, and only the server function lane and
  // packed artifacts also feed that set — a generated shadow component that the
  // walk did not register here therefore lost its utilities. The island scan's
  // declaration is the ONE site fact (tag + root) this walk needs to compile the
  // module through the lane it actually ships through.
  const generatedSites = new Map(
    islandStyleDeclarations().map((declaration) => [declaration.moduleId, declaration]),
  );
  const roots = [...seeds.files];
  for (const specifier of seeds.specifiers) {
    // The island modules the SSR entry imports, resolved exactly as that
    // import resolves. A specifier the resolver cannot answer is left to the
    // SSR build's own failure: it imports the same specifier.
    let resolved: { id: string; external?: boolean | 'absolute' | 'relative' } | null;
    try {
      resolved = await resolver.resolve(specifier);
    } catch {
      continue;
    }
    if (resolved === null || resolved.external) continue;
    roots.push(resolved.id.split('?', 1)[0]!);
  }
  if (roots.length === 0) {
    // Reported through the build's own channel, like every other boundary of
    // this pass: a build with no route, layout or SSR-renderable island module
    // emits no sheet, and saying so is the difference between a diagnosis and
    // a silent no-op. The declared edges are already registered, so the
    // emission half still emits them (a client-only generated island's sheet
    // has no server-rendered root to be walked from).
    if (declaredEdges.size === 0) {
      this.warn(
        'Server-rendered style discovery found no module roots (no route, layout or ' +
          'SSR-renderable island module); no stylesheet edge was emitted.',
      );
    }
    return declaredEdges;
  }
  const effectiveRoot = root ?? process.cwd();
  const workspaceRoot = findBuildWorkspaceRootOrUndefined(effectiveRoot);
  // The walk's module-graph facts ride the client build's compiler project (the
  // same one its transform compiles these modules with, DUP-01); a host with no
  // project (a direct scan) owns an explicit one.
  const walk = await walkModuleGraph(resolver, roots, {
    sources: passSources ?? scanSourcesForProject(project),
  });
  if (walk.truncated) {
    this.warn(
      'Server-rendered module discovery stopped at its module bound; some server-only ' +
        'sheets may not be emitted (reported, never silent).',
    );
  }
  /** The compiled ELEMENT modules the walk reached, package ones included. */
  const compiler = project ?? sourceCompiler;
  const elementFiles: string[] = [];
  for (const file of walk.files) {
    // DUP-02: the walk above already read this module through the pass (when the
    // build owns one), and the pass holds the exact bytes the walk analyzed.
    // Take them from the pass instead of reading the file from disk a second
    // time; the map published below is then the SAME text every other stage of
    // this pass saw. Absent pass / vanished file: skip, exactly as the old
    // direct read's catch did.
    let source: string | undefined;
    try {
      source = await readScannedSource(passSources, file);
    } catch {
      continue;
    }
    if (source === undefined) continue;
    // The text this walk just read is published for a provider that extracts
    // candidates from source. Absence stays authoritative: a module that left
    // the graph drops its entry, so an edited or deleted file cannot leave
    // stale tokens in the next compile.
    sources?.set(file, source);
    // The generated-element lane: an island module the scan declared carries the
    // function component + policy sidecar, so its class candidates are a SHADOW
    // fact exactly when the declared root is a shadow root. Registered here (and
    // not by the server function path below, which would call the same module a
    // light page) because the declaration is the authoritative site fact.
    // A PAGE-LOCAL generated component (P-2) has no island declaration: its
    // identity is the sidecar's own `tag`, and its scope is the sidecar's `root`.
    // Reading it here is what puts such a component's utilities in the shared
    // component sheet — measured on `router-ui-dogfood`'s TSX-only Tailwind probe,
    // whose shadow tree was unstyled until this branch registered it.
    // The compiler's stable module id for this module. The registration KEY and
    // the cross-module resolvers' IMPORTER key must be this same identity: the
    // transform normalizes with the same anchors, and the recipe graph table is
    // keyed by `stableModuleId`. The walk's id is absolute, so compiling with it
    // asked the resolver for a key the graph can never hold (B5r/F1: the
    // composing island stayed unresolved and its class tokens never reached the
    // sheet).
    const compilerModuleId = stableModuleId(file, effectiveRoot, workspaceRoot);
    const declared = generatedSites.get(file) ?? pageLocalGeneratedSite(source);
    if (declared !== undefined) {
      let generated: ReturnType<typeof compiler.compileGeneratedElement>;
      try {
        // B5/F5: a generated island that composes an IMPORTED component is
        // refused by the single-module entry (no host fact). The SSR build has
        // the authoritative recipe facts (the scan plugin's `buildStart` runs
        // before this discovery), so the module takes the same cross-module
        // entry the transform will compile it through and its class tokens reach
        // the component sheet; without facts the single-module compile keeps the
        // pre-slice behavior and its refusal is the transform's to report.
        const recipeFacts = componentModules();
        const id = project === undefined && recipeFacts === null ? file : compilerModuleId;
        generated = compiler.compileGeneratedElement(source, id, file, {
          site: { tag: declared.tagName },
          componentModules: recipeFacts,
        });
      } catch {
        // The authoritative transform reports the authored diagnostic.
        continue;
      }
      if (generated !== null) {
        // KEY = `compilerModuleId` (see above). The P-1b lookup normalizes the
        // island declaration's absolute path through the SAME function, so the
        // two spellings converge on one key; registering the raw absolute path
        // registered a fact no lookup could find (measured: 15 tokens in the
        // registry, 0 for the declaration's module).
        candidates.register(compilerModuleId, generated.classCandidates, {
          shadow: declared.root === 'shadow',
        });
        elementFiles.push(file);
        continue;
      }
      // Falling through — never `continue` — because a declaration the lane
      // DECLINED (a default export that is not a JSX-returning function, a
      // non-TSX id) still leaves the module to the server function lane and the
      // artifact read below, which register their own facts.
    }
    // Cross-module recipe modules (BL-10 / #1818): classify by the recipe-graph
    // role fact and collect candidates from THAT lane, never the server grammar.
    const recipeAdmission = recipeModules()?.get(compilerModuleId);
    if (
      recipeAdmission !== undefined &&
      registerDiscoveredRecipeModuleCandidates({
        source,
        file,
        project,
        compilerModuleId,
        admission: recipeAdmission,
        componentModules: componentModules(),
        candidates,
      })
    ) {
      continue;
    }
    // The server function component lane (alpha15): a route module carrying
    // an exported JSX-returning function compiles into `__h`/`__t`/`__ssr`
    // constructors. Its class candidates are LIGHT facts (no element class,
    // no shadow root), and its style EDGES are honestly skipped — a function
    // page owns no element class to hang the DSD `<link>` on, and a
    // registered edge with no consumer would emit an orphan CSS asset.
    const resolveModule = await prepareServerComponentImports(
      source,
      compilerModuleId,
      (specifier) =>
        resolveViteServerComponentSource(specifier, (target) => resolver.resolve(target, file)),
    );
    const serverOptions = {
      ...(resolveModule === undefined ? {} : { resolveModule }),
      compiledTags: serverComponentTags,
    };
    const serverCompiled = compiler.compileServerComponent(
      source,
      compilerModuleId,
      file,
      serverOptions,
    );
    if (serverCompiled !== null) {
      candidates.register(file, serverCompiled.classCandidates ?? [], { shadow: false });
      continue;
    }
    // Packed generated modules supply their class candidates. A generated
    // sidecar also identifies unadmitted components for the package warning.
    registerArtifactCandidates(source, file, candidates);
    if (moduleDeclaresGeneratedElement(source, file)) elementFiles.push(file);
  }
  reportUnadmittedComponentPackages.call(
    this,
    elementFiles,
    admittedPackages,
    effectiveRoot,
    admissionMode,
  );
  // The registered request objects themselves — never a re-derived key. The
  // previous form rebuilt each edge's graph id and decoded it back through
  // `getStyleRequest`, a round-trip that does not hold for every registry key
  // (11 starter sheets failed it: `NO REQUEST`), so their assets were never
  // emitted and the SSR phase failed closed. The registry already gave us the
  // requests; use them, keyed by their canonical module id. The generated-island
  // declarations are part of the same set: one emission state, one hash, one
  // manifest.
  const edges = new Map<string, RegisteredStyleRequest>(declaredEdges);
  for (const file of walk.files) {
    for (const request of styleRequestsForImporter(file)) {
      edges.set(request.moduleId, request);
    }
  }
  this.info(
    `Server-rendered discovery walked ${walk.files.length} module(s) and declared ${edges.size} ` +
      'stylesheet edge(s) for emission',
  );
  return edges;
}

/**
 * Tell the app that a component package it merely IMPORTS is not admitted.
 *
 * `packageIslands` is the admission channel: it is what makes a package's
 * declarations (SSR/DSD delivery, the style link, the declared Tailwind
 * requirement) part of the build. An ordinary import still reaches the
 * package's modules — the resolver walk finds them and emits their authored
 * sheets — but nothing renders them as components, so the app gets an unknown
 * element, no DSD, no stylesheet link, and (at best) an orphan CSS asset. The two
 * deliveries are not the same, and this is the boundary that says so out loud.
 *
 * A warning, never a failure: importing a package module is legal in its own
 * right (a shared helper, a type, an application that styles the raw tag), and
 * only the app can know which it meant. Under AUTO admission the scan owns the
 * reporting (a derived package is admitted, a manifest-less one is reported
 * there), so the walk keeps its mouth shut — this report is the manual-mode
 * boundary.
 */
/**
 * Whether this module declares a GENERATED element: it carries the island
 * policy sidecar the generated-element lane reads. The predicate is the
 * compiler's own module-semantics fact, so every consumer (this walk, the auto
 * admission derivation, the island scan) sees ONE definition of "component
 * module" instead of re-deriving it from a decorator spelling.
 */
function moduleDeclaresGeneratedElement(source: string, file: string): boolean {
  try {
    return analyzeModuleSemantics(source, file, {
      vocabulary: ROUTER_MODULE_VOCABULARY,
    }).hasGeneratedElementSidecar;
  } catch {
    // An unparseable module is not evidence of a component; the compiler lane
    // owns that refusal and reports it with its own code.
    return false;
  }
}

function reportUnadmittedComponentPackages(
  this: { warn(message: string): void; info(message: string): void },
  elementFiles: readonly string[],
  admittedPackages: ReadonlySet<string>,
  root: string,
  mode: 'auto' | 'manual',
): void {
  if (mode === 'auto') return;
  const appPackageName = packageNameAt(root);
  const offenders = new Set<string>();
  for (const file of elementFiles) {
    const packageName = owningPackageName(file);
    // The application's OWN component: the nearest package.json is the app's
    // own manifest. This is a PACKAGE-IDENTITY test, never a path test — a
    // dependency installed under `node_modules/` inside the project root is a
    // package like any other (the ordinary `npm install` layout, the pnpm
    // store layout, and a workspace link all resolve to the dependency's own
    // name). An app manifest with no `name` cannot make the identification, so
    // the path test is the conservative fallback there.
    if (appPackageName === undefined) {
      const rootPrefix = root.endsWith('/') ? root : `${root}/`;
      if (file.startsWith(rootPrefix)) continue;
    } else if (packageName === undefined || packageName === appPackageName) {
      continue;
    }
    if (packageName === undefined || admittedPackages.has(packageName)) continue;
    offenders.add(packageName);
  }
  for (const packageName of [...offenders].sort()) {
    this.warn(
      `The component package "${packageName}" is imported by this app but not admitted: its ` +
        'components render as unknown elements (no declarative shadow root, no stylesheet link), ' +
        `and any Tailwind requirement it declares is not compiled. Add "${packageName}" to ` +
        '`packageIslands` in openelement.config.ts to admit its declarations.',
    );
  }
}

/**
 * The EMISSION half: emit every discovered edge through the build's ONE
 * emission state. It needs the module-loading phase (a `?inline` load per
 * sheet), which is why it is the pass's `load` hook and not part of discovery.
 * Never by awaiting the virtual module's own `load` hook, which nests one load
 * inside another (the cycle that left packed sheets unemitted) — the await
 * happens inside this hook, so the work is owned by the build rather than
 * detached from it.
 */
async function emitServerRenderedEdges(
  this: { load(options: { id: string }): Promise<unknown> },
  edges: Map<string, RegisteredStyleRequest>,
  emission: Pick<StyleAssetEmission, 'emit'>,
): Promise<void> {
  for (const request of edges.values()) {
    await emission.emit(this as unknown as StyleAssetEmitContext, request);
  }
}

/**
 * Emit one registered edge's asset through the build's ONE emission state.
 *
 * Mechanical extraction of what the virtual style module's `load` hook always
 * did: process the sheet through Vite's CSS pipeline, derive the canonical
 * identity, compute the content-addressed file name, deduplicate, emit through
 * the same owner and record it in the same styles map. Two callers share it —
 * the graph path and the server-rendered discovery pass — so there is still one
 * emitter, one hash, one dedup map and one manifest.
 */
/**
 * The site fact a PAGE-LOCAL generated component declares, or undefined when the
 * module is not one.
 *
 * A page-local component is neither an island (no islands-dir path) nor a route
 * (its host is a nested tag), so its sidecar is its whole identity. ONE reader
 * answers it (component-declaration.ts), so this walk cannot disagree with the
 * scans that admit the same module.
 */
function pageLocalGeneratedSite(
  source: string,
): { tagName: string; root: 'light' | 'shadow' | 'closed' } | undefined {
  const reading = readComponentDeclaration(source);
  if (reading.kind !== 'declared' || reading.declaration.tag === undefined) return undefined;
  return { tagName: reading.declaration.tag, root: reading.declaration.root ?? 'light' };
}
