/**
 * @openelement/element — open:compiled-element v1 plugin (#1160).
 *
 * Vite integration boundary for the generated Native Custom Element, generated
 * component-recipe and server function component lanes. All are ADMISSION
 * bridges with their own predicate, so this transform asks each lane in turn
 * and a module no lane owns passes through untouched. The recipe lane is asked
 * before the server function lane (a marked component-recipe module is content
 * an island imports, never a page), and the generated island and recipe roles
 * are exclusive: one module marked in both fails closed with the coded role
 * conflict.
 *
 * Packed generated modules supply class candidates recorded at pack time.
 * The Router registers generated styles through the island declaration.
 *
 * Internal generated-lane pipeline: not part of the public adapter API.
 */

import type { Environment, Plugin } from 'vite';
import { isAbsoluteModulePath, toPosixModulePath } from './vite-module-path.ts';
import { createVitePropsTypeWatch } from './vite-props-types.ts';
import { createCompilerProjectHandle } from './project-props-types.ts';
import { CompiledElementError } from './semantic-core/compiler-diagnostics.ts';
import {
  compileServerComponentInProject,
  type ServerComponentCompileOptions,
  prepareServerComponentImports,
  type ResolvedServerComponentSource,
} from './semantic-core/server-component.ts';
import {
  compileGeneratedElementForVite,
  type CompileGeneratedElementCrossModuleOptions,
} from './semantic-ir/generated-element/compile.ts';
import {
  compileGeneratedRecipeModuleIfAdmitted,
  IN_BUILD_RECIPE_MODULE_OPTIONS,
} from './semantic-ir/generated-element/recipe-module.ts';
import type {
  GeneratedComponentModuleResolver,
  GeneratedElementSite,
  GeneratedRecipeModuleAdmission,
} from './semantic-ir/generated-element/contract.ts';
import {
  diagnosticPluginError,
  recordCompilerDiagnostics,
} from './semantic-core/diagnostics/index.ts';
import { typeCheckEmittedModule } from './semantic-core/type-check.ts';
import { compiledArtifactClassCandidates } from './compiled-artifact-class-candidates.ts';
import { registerStyleRequest, styleRequestFile, styleRequestModuleId } from './style-requests.ts';
import { type ClassCandidateRegistry } from './tailwind-candidates.ts';

/**
 * Compile-time source identity for a module: absolute Vite ids are converted
 * to project-relative POSIX paths so Part Program `metadata.sourceFile` and
 * `sourceMap.file` never embed the build machine's path. Module resolution,
 * diagnostics, and HMR keys keep using the caller's own id.
 *
 * Anchors are explicit, never guessed from path substrings (a checkout living
 * under e.g. `/srv/www/` must not fool the cut): the Vite project root first,
 * then the workspace root when the caller knows it (a module outside the
 * project root is typically a linked workspace package). Callers that hand
 * the compiler a path outside every known root (synthetic ids, projects
 * without a Vite root) get the id back unchanged — there is no
 * correct relative form to invent, and the library boundary must not reject
 * paths it cannot anchor. This module stays runtime-neutral: resolving a
 * workspace root from disk is the caller's job.
 *
 * Windows is the reason the anchor comparison is not string equality: Vite
 * normalizes ids to `C:/...` while a caller-supplied root may still be the
 * native `C:\...`, and drive-letter casing is not significant on win32.
 * Comparing the POSIX, case-folded forms (win32 only; POSIX stays exact) is
 * what makes a Windows id anchor at all — without it every win32 id is
 * returned absolute, so hosts keyed by the documented project-relative
 * identity never admit the module (the Windows ABI gate's island never
 * reached the generated lane and the authored component import survived to
 * the bundler).
 */
export function stableModuleId(
  file: string,
  root: string | undefined,
  workspaceRoot?: string,
): string {
  const clean = file.split('?', 1)[0];
  const posix = toPosixModulePath(clean);
  if (!isAbsoluteModulePath(posix)) return clean;
  const win32 = /^[A-Za-z]:\//u.test(posix);
  const fold = win32 ? (value: string): string => value.toLowerCase() : (value: string) => value;
  const id = fold(posix);
  for (const base of [root, workspaceRoot]) {
    if (!base) continue;
    const anchor = fold(toPosixModulePath(base));
    const prefix = anchor.endsWith('/') ? anchor : `${anchor}/`;
    if (id.startsWith(prefix)) return posix.slice(prefix.length);
  }
  return clean;
}

/**
 * The SCOPE of a generated element's class candidates: a shadow descriptor root
 * needs the component stylesheet, a light (or absent) root does not.
 *
 * The site fact the transform received is the host's admission decision, and it
 * carries the root the shell will create. Reading it here — rather than assuming
 * light, the pre-P-1 default — is what keeps a shadow generated island's
 * utilities in the sheet that can actually reach them.
 */
function generatedSiteRootIsShadow(
  site: { readonly root?: 'light' | 'shadow' | 'closed' } | null | undefined,
): boolean {
  return site?.root === 'shadow';
}

export interface CompiledElementPluginOptions {
  /**
   * Workspace root used as the second identity anchor: Vite ids outside the
   * project root are typically linked workspace packages, and anchoring them
   * on the workspace keeps machine paths out of emitted source maps. Callers
   * that do not know a workspace root omit it and get ids passed through.
   */
  workspaceRoot?: string;
  /**
   * Type-check every module the compiler emits and fail the build when one
   * does not compile (#1386 item 2). Off by default: it runs a TypeScript
   * program per emitted module, which a dev-server transform must not pay.
   * A build or verification pass turns it on, so the emitted program is
   * checked against the declarations the consumer compiles against.
   */
  typeCheckEmitted?: boolean;
  /** Specifier → candidate files map used when `typeCheckEmitted` is on. */
  resolutionPaths?: Record<string, string[]>;
  /**
   * The class-candidate registry this plugin instance writes its compiled
   * modules' statically admitted class tokens into (alpha15 S lane). The
   * registry is OWNED by the host that created it — one per build, one per dev
   * server — so two live builds in one process never inherit each other's
   * facts (defect C). Omitted: this instance collects no candidates, which is
   * the right shape for a build that consumes none (e.g. the SSR half).
   */
  candidates?: ClassCandidateRegistry;
  /**
   * Host-supplied resolver for the server function component lane's nested
   * imports (`resolveModule` of {@link compileServerComponentModule}): given
   * a specifier and the importing module id, return that module's source so
   * a nested server function component composes by direct call. Omitting it
   * (or answering undefined) keeps nested composition a coded rejection.
   * The compiler itself never reads the filesystem — resolution stays the
   * host's job, so this option carries the host's capability rather than a
   * path convention. The third argument resolves a specifier in the active
   * Vite environment with the actual importing id.
   */
  resolveServerComponentModule?: (
    specifier: string,
    importer: string,
    resolve: (specifier: string) => Promise<{
      id: string;
      external?: boolean | 'absolute' | 'relative';
    } | null>,
  ) =>
    | string
    | ResolvedServerComponentSource
    | null
    | undefined
    | Promise<string | ResolvedServerComponentSource | null | undefined>;
  /**
   * The custom-element host tags the host build admitted as @element compiled
   * components: JSX children in a server function component ride
   * `__ssr(tag, props)` for those tags and an emitted-as-is tag otherwise.
   */
  compiledTags?: readonly string[];
  /**
   * Host-supplied site fact for the generated Native Custom Element lane
   * (M09-1b): return `{ tag }` for a module the host resolved as an island
   * whose registration tag is already decided, and null for every other
   * module. Returning null (or omitting the option) keeps the lane inert and
   * the module with the class/server/passthrough lanes.
   *
   * This is a host capability, never author syntax: the compiler transform
   * runs before the island transform, so the tag cannot be derived here. The
   * router supplies the one production closure
   * (`createGeneratedElementSiteResolver`); the lane itself still requires the
   * island sidecar and a local default-exported function component, and fails
   * closed on a props parameter or a required host binding.
   */
  generatedElementSite?: (moduleId: string) => GeneratedElementSite | null;
  /**
   * Host fact marking one module as a component-recipe module (ADR-0185 D-2):
   * answer the module's recipe admission (`{ components }`, or `{}` for every
   * exported named function component), and null for every other module.
   *
   * A marked module is compiled by the RECIPE lane, before the server function
   * lane: it is content an island imports, never a page. The emitted module is
   * the content-only leaf plus one frozen compiler-private `__oe_component_<Name>`
   * entry per admitted export — no shell import, no descriptor, no default export
   * and no `customElements.define`; exactly one module (the island root) owns the
   * element class. Omitting the option keeps the lane inert (the pre-slice paths
   * are byte-identical), and a module marked in BOTH composition roles (this fact
   * and {@link generatedElementSite}) fails closed with
   * `OEIR_GENERATED_ELEMENT_MODULE_ROLE_CONFLICT`.
   *
   * The host owns the set: the compiler never reads the filesystem and never
   * guesses that a JSX module is a recipe module — only modules this build
   * compiles are composable.
   */
  generatedRecipeModule?: (moduleId: string) => GeneratedRecipeModuleAdmission | null;
  /**
   * Host capability resolving an island's imported JSX tag to the recipe module
   * this build compiled for it (ADR-0185 D-1), mirroring
   * {@link resolveServerComponentModule}: given the authored specifier and the
   * importing module's stable id, answer the resolved module's stable id plus the
   * named function-component exports its recipe lane admitted, or null.
   *
   * Omitting it (or answering null) keeps an imported tag on the pre-slice
   * refusal path (`OEIR_LEAF_UNKNOWN_COMPONENT`), exactly as before; with it, a
   * resolved reference emits ONE static import of the child entry from the
   * authored specifier. The host must keep this answer consistent with
   * {@link generatedRecipeModule}: a resolver that names an unmarked module emits
   * an import the child lane never produces.
   */
  generatedComponentModule?: GeneratedComponentModuleResolver;
}

/**
 * Register an island declaration's stylesheet edges. The scope tag is part
 * of the key for a light-root sheet emitted inside an `@scope` wrapper.
 */
export function registerStyleEdges(
  id: string,
  specifiers: readonly string[],
  scopeTag: string | undefined,
): void {
  for (const specifier of specifiers) {
    registerStyleRequest({
      moduleId: styleRequestModuleId(id, specifier, scopeTag),
      importer: id,
      specifier,
      file: styleRequestFile(id, specifier),
      ...(scopeTag === undefined ? {} : { scopeTag }),
    });
  }
}

/**
 * The `open:compiled-element` Vite plugin: runs at `enforce: 'pre'` so the
 * compiler sees authored TSX before Vite's own TS/JSX lowering, compiles every
 * module one of the admission lanes owns, and leaves all other modules
 * untouched. `workspaceRoot` anchors generated source-map ids for linked
 * workspace packages.
 *
 * Every lane's admission is a host capability: hosts that resolve islands
 * before the compiler transform supply the generated-element site fact
 * (M09-1b); hosts that know this build's component-recipe modules supply the
 * recipe fact and the importing resolver (ADR-0185); hosts that do neither (a
 * plain standalone build) omit them and those lanes stay inert.
 */
export function compiledElementPlugin(options: CompiledElementPluginOptions = {}): Plugin {
  return createCompiledElementPlugin(options);
}

interface CompilerProjectScope {
  readonly root: string;
  readonly workspaceRoot?: string;
  readonly environment?: Environment;
  readonly addWatchFile?: (file: string) => void;
}

function createCompiledElementPlugin(options: CompiledElementPluginOptions = {}): Plugin {
  let viteRoot: string | undefined;
  const workspaceRoot = options.workspaceRoot;
  const projectTypes = createCompilerProjectHandle();
  const propsTypeWatch = createVitePropsTypeWatch(projectTypes.invalidate);

  function moduleTypes(
    source: string,
    id: string,
    file: string,
    root: string | undefined,
    workspace: string | undefined,
    watch?: (file: string) => void,
    watchProbe?: (file: string, missing: boolean) => void,
  ) {
    const toModuleId = (path: string) => stableModuleId(path, root, workspace);
    const project = projectTypes.get().forModule({
      source,
      id,
      file,
      root,
      toModuleId,
      watch,
      watchProbe,
    });
    function withDiagnostics<T>(compile: () => T): T {
      try {
        return compile();
      } catch (error) {
        if (!(error instanceof CompiledElementError)) throw error;
        throw new CompiledElementError(
          error.diagnostics.map((diagnostic) => ({
            ...diagnostic,
            file: toModuleId(diagnostic.file),
          })),
        );
      }
    }
    return {
      source: project.source,
      compile(
        compileOptions: CompileGeneratedElementCrossModuleOptions,
        retainModulePreamble: boolean,
      ) {
        return withDiagnostics(() =>
          compileGeneratedElementForVite(
            source,
            id,
            compileOptions,
            project.resolve,
            retainModulePreamble,
          ),
        );
      },
      compileServer(compileOptions: ServerComponentCompileOptions) {
        return withDiagnostics(() =>
          compileServerComponentInProject(source, id, compileOptions, project.resolve),
        );
      },
    };
  }

  function hostedModule(source: string, id: string, file: string, scope?: CompilerProjectScope) {
    return moduleTypes(
      source,
      id,
      file,
      scope?.root ?? viteRoot,
      scope?.workspaceRoot ?? workspaceRoot,
      scope?.addWatchFile,
      propsTypeWatch.begin(scope?.environment, file),
    );
  }

  return {
    name: 'open:compiled-element',
    api: {
      openElementProject: {
        ...projectTypes.capability,
        compileGeneratedElement(
          source: string,
          id: string,
          file: string,
          compileOptions: CompileGeneratedElementCrossModuleOptions,
          scope?: CompilerProjectScope,
        ) {
          return hostedModule(source, id, file, scope).compile(compileOptions, false);
        },
        compileServerComponent(
          source: string,
          id: string,
          file: string,
          compileOptions: ServerComponentCompileOptions = {},
          scope?: CompilerProjectScope,
        ) {
          return hostedModule(source, id, file, scope).compileServer(compileOptions);
        },
        invalidate: projectTypes.invalidate,
        clearWatch: propsTypeWatch.clear,
      },
    },
    ...propsTypeWatch.hooks,
    configResolved(config) {
      if (viteRoot !== undefined) projectTypes.reset();
      viteRoot = config.root;
    },
    // The compiler owns the whole TSX module and must see the authored source:
    // enforce 'pre' so this hook runs before Vite's builtin TS/JSX lowering
    // (which would rewrite JSX into runtime _jsx() calls no lane admits).
    enforce: 'pre',

    async transform(code, id) {
      const moduleId = stableModuleId(id, viteRoot, workspaceRoot);
      const watchTypeFile = propsTypeWatch.begin(this.environment, id);
      let typeModules: ReturnType<typeof moduleTypes> | undefined;
      const projectModule = () =>
        (typeModules ??= moduleTypes(
          code,
          moduleId,
          id,
          viteRoot,
          workspaceRoot,
          (file) => this.addWatchFile(file),
          watchTypeFile,
        ));
      try {
        // The generated Native Custom Element site fact (M09-1b): a module the
        // host resolved as an island is a generated component, never a recipe
        // module (roles are exclusive) and never a server component. A host
        // without the fact (a standalone build) keeps the lane inert.
        const site =
          options.generatedElementSite === undefined
            ? null
            : options.generatedElementSite(moduleId);
        // ADR-0185 D-2: the RECIPE module lane is admitted BEFORE the server
        // function lane. A host-marked component-recipe module is content an
        // island imports, never a page. It is asked before the island lane too,
        // so a module the host marked in BOTH roles fails closed with the coded
        // role conflict instead of silently shipping as an island.
        const recipeModule =
          options.generatedRecipeModule === undefined
            ? null
            : options.generatedRecipeModule(moduleId);
        const recipe =
          recipeModule === null
            ? null
            : compileGeneratedRecipeModuleIfAdmitted(code, moduleId, {
                recipeModule,
                site,
                // Depth-2 (A18-06): a recipe child resolves ITS imported JSX
                // tags through the same host capability the island lane uses, so
                // the graph's transitive closure is composable without a second
                // resolver or a second admission path.
                componentModules: options.generatedComponentModule ?? null,
                // A18-06: the in-build recipe lane carries the caller-owned
                // children channel (props.children) across the emitted import
                // and the child's OWN per-projection state
                // (signal/computed/local/ref + the event/ref write channels).
                // ONE policy shared with the client build's style discovery
                // (BL-10): both hosts compile the same module, so they must
                // admit the same shapes. The package producer does not pass
                // this, so package ABI v1 bytes and refusals are unchanged.
                ...IN_BUILD_RECIPE_MODULE_OPTIONS,
              });
        // The generated island lane (M09-1) runs on the host's site fact. The
        // cross-module entry is the same compile plus the host resolver that
        // turns an imported JSX tag into a static import of the child entry; a
        // host that supplies no resolver passes null and the lane keeps the
        // pre-cross-module bytes exactly.
        let generated: ReturnType<typeof compileGeneratedElementForVite> = null;
        if (recipe === null && site !== null) {
          generated = projectModule().compile(
            { site, componentModules: options.generatedComponentModule ?? null },
            true,
          );
        }
        const resolveServerModule = options.resolveServerComponentModule;
        const resolveModule =
          generated === null && recipe === null && resolveServerModule !== undefined
            ? await prepareServerComponentImports(
                code,
                moduleId,
                async (specifier) =>
                  (await resolveServerModule(specifier, moduleId, (target) =>
                    this.resolve(target, id),
                  )) ?? undefined,
              )
            : undefined;
        // The server function component lane (alpha15) answers for what the
        // generated and recipe lanes declined: an exported JSX-returning function
        // the compiler lowers into __h/__t/__ssr constructors. The class
        // candidates a function module proves are LIGHT-root facts (no
        // element class, no shadow root). Style edges are honestly
        // SKIPPED: a function page owns no element to hang the DSD
        // `<link>` on, and a registered edge with no consumer would emit an
        // orphan CSS asset (the demand-shape discipline the style pipeline
        // documents).
        const serverCompiled =
          generated === null && recipe === null
            ? projectModule().compileServer({
                ...(resolveModule === undefined ? {} : { resolveModule }),
                ...(options.compiledTags === undefined
                  ? {}
                  : { compiledTags: options.compiledTags }),
              })
            : null;
        // A component's statically admitted class tokens (alpha15 S lane)
        // travel through the candidate registry: the host build hands them to
        // the OFFICIAL Tailwind compiler as explicit candidates and emits the
        // generated CSS as an external stylesheet asset. The compiler attaches
        // no Tailwind semantics to them (opaque strings).
        //
        // The registration is AUTHORITATIVE for the module, including "none":
        // a module re-transformed to carry no static class token drops its
        // previous facts, so an edit that deleted every class cannot leave a
        // stale candidate in the next stylesheet (defect C).
        if (options.candidates !== undefined) {
          if (serverCompiled !== null) {
            // A server function component has no element class and no root —
            // its output is document DOM, so its classes are LIGHT facts.
            options.candidates.register(id, serverCompiled.classCandidates ?? [], {
              shadow: false,
            });
          } else if (generated !== null) {
            // A generated Native Custom Element (P-1, 2026-11-21). The lane now
            // collects its static class tokens, and the SCOPE is the descriptor
            // root: a shadow root's classes need the component stylesheet, a
            // light root's are document-DOM facts. Before P-1 this branch
            // registered "none" because the frontend carried no collector — that
            // is why a migrated shadow island painted unstyled.
            options.candidates.register(id, generated.classCandidates, {
              // The site fact is optional (a host may not ask), and "no fact"
              // means the lane kept its pre-P-1 light assumption.
              shadow: generatedSiteRootIsShadow(site),
            });
          } else if (recipe !== null) {
            // ADR-0185 D-5: a recipe module has NO root of its own — its static
            // class tokens belong to the sheet scope of each importing root
            // kind, and one module may be imported by shadow- and light-root
            // islands alike. The host's graph scan states the consumer kinds
            // (`consumers`), so the tokens are registered once per kind with
            // identity dedupe instead of a guessed scope (B4 closes the B2c
            // `[]` placeholder).
            options.candidates.registerRootKinds(
              id,
              recipe.classCandidates,
              recipeModule?.consumers ?? [],
            );
          } else {
            // An already-compiled artifact (a shipped package module): its
            // candidates were proven at pack time and travel in the module
            // (S5-B), so the same registry admits the packed form exactly as the
            // authored form — no second parser over the shipped markup.
            options.candidates.register(id, compiledArtifactClassCandidates(code, id) ?? [], {
              shadow: true,
            });
          }
        }
        // The generated lane owns the module: return its code and the leaf's
        // unchanged map. The appended tail has no authored source and no map
        // segments. The shell specifier resolves through the element package's
        // `./internal/compiled/generated-element/shell` export subpath, which
        // M09-1b adds to the packed manifest.
        if (generated !== null) {
          return { code: generated.code, map: generated.map };
        }
        // The recipe module is the content-only leaf plus its frozen entries:
        // it ships as a plain module a parent island imports, so the transform
        // is the same `{ code, map }` shape. No type-check lane yet (B4 owns the
        // emitted graph check); a recipe module carries no element tail to strip.
        if (recipe !== null) {
          return { code: recipe.code, map: recipe.map };
        }
        if (serverCompiled !== null) {
          if (options.typeCheckEmitted) {
            const diagnostics = typeCheckEmittedModule(serverCompiled.code, moduleId, {
              paths: options.resolutionPaths,
            });
            const first = diagnostics[0];
            if (first) {
              this.error({
                id,
                loc: { file: id, line: first.line, column: first.character },
                message:
                  `[open:compiled-element] the server component lane emitted a module that does ` +
                  `not type-check (${diagnostics.length} diagnostic(s); TS${first.code}: ` +
                  `${first.message}). This is a compiler defect — report it with the authored ` +
                  'module that triggered it.',
              });
            }
          }
          // The lane emits no inline map comment (the artifact is standalone
          // TS without a map tail), so no strip is needed.
          return { code: serverCompiled.code, map: serverCompiled.map };
        }
        // The edge registration above is the whole job for an adopted
        // artifact: it ships as its own emitted module, nothing to compile or
        // type-check here.
        return null;
      } catch (error) {
        if (error instanceof CompiledElementError) {
          // #1413: hand the build the structured diagnostic record
          // ({id, loc, frame} plus the diagnostics array) instead of the
          // pre-joined display string — the overlay underlines the authored
          // line, and a programmatic consumer reads the location instead of
          // parsing a message back apart.
          // #1612: rolldown flattens the record off the THROWN error, so the
          // envelopes are recorded at this boundary and the build exit drains
          // them — the machine-readable aggregate keeps every OEC code.
          recordCompilerDiagnostics(error.diagnostics);
          const diagnostic = error.diagnostics[0];
          const source =
            diagnostic === undefined ? code : (typeModules?.source(diagnostic.file) ?? code);
          this.error(diagnosticPluginError(error.diagnostics, source, id) ?? error.message);
        }
        throw error;
      }
    },
  };
}
