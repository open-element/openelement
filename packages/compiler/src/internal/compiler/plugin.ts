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
import {
  definedElementSite,
  finalizeDefinedElementModule,
  isNodeModulesModuleId,
  normalizeDefinedElement,
  normalizeZeroConfigStandaloneComponent,
  resolveDefinedElementBaseSource,
} from './defined-element.ts';
import { stableModuleId } from './vite-module-path.ts';
import { createVitePropsTypeWatch } from './vite-props-types.ts';
import { createCompilerProjectHandle, type ProjectTypeObservation } from './project-props-types.ts';
import type { PrecomputedProjectFrontend } from './project-module-cache.ts';
import { CompiledElementError } from './semantic-core/compiler-diagnostics.ts';
import { assertTypeScriptAvailable } from '../optional-typescript.ts';
import { compileParsedFunctionModule } from './semantic-core/function-frontend.ts';
import type { ModuleVocabularyDescriptor } from './semantic-core/module-analysis.ts';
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
  compileGeneratedRecipeModuleInProject,
  type CompileGeneratedRecipeModuleOptions,
  IN_BUILD_RECIPE_MODULE_OPTIONS,
} from './semantic-ir/generated-element/recipe-module.ts';
import { analyzeGeneratedComponentModuleInProject } from './semantic-ir/generated-element/component-modules.ts';
import {
  GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  type GeneratedComponentModuleResolver,
  type GeneratedElementSite,
  type GeneratedRecipeModuleAdmission,
} from './semantic-ir/generated-element/contract.ts';
import {
  diagnosticPluginError,
  recordCompilerDiagnostics,
} from './semantic-core/diagnostics/index.ts';
import { typeCheckEmittedModule } from './semantic-core/type-check.ts';
import { compiledArtifactClassCandidates } from './compiled-artifact-class-candidates.ts';
import { type ClassCandidateRegistry } from './tailwind-candidates.ts';

export { stableModuleId } from './vite-module-path.ts';

/**
 * The SCOPE of a generated element's class candidates: a shadow descriptor root
 * needs the component stylesheet, a light (or absent) root does not.
 *
 * The site fact the transform received is the host's admission decision, and it
 * carries the root the shell will create. Reading it here — rather than assuming
 * light, the pre-P-1 default — is what keeps a shadow generated island's
 * utilities in the sheet that can actually reach them.
 */
export function generatedSiteRootIsShadow(
  site: { readonly root?: 'light' | 'shadow' | 'closed' } | null | undefined,
): boolean {
  return site?.root === 'shadow' || site?.root === 'closed';
}

/** Options for the compiled-element Vite plugin. */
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
   * Host fact marking one module as a component-recipe module:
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
   * this build compiled for it, mirroring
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
  /**
   * Emit browser-only generated islands and component-recipe modules without
   * server serialization code (`<Name>__ssr`, `ssrProducer`, `<Name>__ssrHost`,
   * and `ssr:` recipe-entry fields). Off (`false`/omitted) by default so
   * standalone, SSR, and package builds preserve their exact SSR exports.
   * Omit this option in dev servers that install live styles for HMR.
   * Browser bundles can drop stylesheet adoption for direct shadow hosts.
   */
  clientBundle?: boolean;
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
 * recipe fact and the importing resolver; hosts that do neither (a
 * plain standalone build) omit them and those lanes stay inert.
 */
export function compiledElementPlugin(options: CompiledElementPluginOptions = {}): Plugin {
  assertTypeScriptAvailable();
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
    observe?: ProjectTypeObservation,
  ) {
    const toModuleId = (path: string) => stableModuleId(path, root, workspace);
    const owner = projectTypes.get();
    const project = owner.forModule({
      source,
      id,
      file,
      root,
      toModuleId,
      watch,
      observe,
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
    const precomputed: PrecomputedProjectFrontend = {
      parsed: project.parsed,
      frontend: (admitDefault) =>
        project.frontend(admitDefault, (parsed) =>
          compileParsedFunctionModule(
            parsed,
            {
              importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
              lifecycleAdmission: { admission: 'module' },
              resolveTypeModule: project.resolve,
            },
            admitDefault,
          ),
        ),
    };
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
            precomputed,
          ),
        );
      },
      analyzeComponentModule() {
        return project.componentAnalysis(() =>
          analyzeGeneratedComponentModuleInProject(source, id, project.resolve, precomputed),
        );
      },
      compileRecipe(compileOptions: CompileGeneratedRecipeModuleOptions) {
        return withDiagnostics(() =>
          compileGeneratedRecipeModuleInProject(
            source,
            id,
            compileOptions,
            project.resolve,
            precomputed,
          ),
        );
      },
      compileServer(compileOptions: ServerComponentCompileOptions) {
        return withDiagnostics(() =>
          compileServerComponentInProject(
            source,
            id,
            compileOptions,
            project.resolve,
            project.parsed,
            (text, path) =>
              owner
                .forModule({
                  source: text,
                  id: toModuleId(path),
                  file: path,
                  root,
                  toModuleId,
                })
                .parsed(),
          ),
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
      analyzeModuleForGraph(
        source: string,
        fileName: string,
        vocabulary: readonly ModuleVocabularyDescriptor[],
      ) {
        return projectTypes.get().analyzeModuleForGraph(source, fileName, vocabulary);
      },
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
        analyzeGeneratedComponentModule(
          source: string,
          id: string,
          file: string,
          scope?: CompilerProjectScope,
        ) {
          return hostedModule(source, id, file, scope).analyzeComponentModule();
        },
        compileGeneratedRecipeModule(
          source: string,
          id: string,
          file: string,
          compileOptions: CompileGeneratedRecipeModuleOptions,
          scope?: CompilerProjectScope,
        ) {
          return hostedModule(source, id, file, scope).compileRecipe(compileOptions);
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
      const observeTypes = propsTypeWatch.begin(this.environment, id);
      let typeModules: ReturnType<typeof moduleTypes> | undefined;
      let definition: ReturnType<typeof normalizeDefinedElement> = null;
      const projectModule = () =>
        (typeModules ??= moduleTypes(
          code,
          moduleId,
          id,
          viteRoot,
          workspaceRoot,
          (file) => this.addWatchFile(file),
          observeTypes,
        ));
      try {
        definition = isNodeModulesModuleId(id) ? null : normalizeDefinedElement(code, moduleId);
        // Standalone zero-config components (`element()` with no host site
        // resolver): infer liveness through the same B4-03 classifier and
        // derive the same deterministic tag Router uses, then emit the
        // self-registering generated element module.
        if (definition === null && options.generatedElementSite === undefined) {
          definition = normalizeZeroConfigStandaloneComponent(code, moduleId);
        }
        if (definition) code = definition.source;
        const clientBundle = options.clientBundle === true;
        // Host-resolved islands are generated components; recipe modules run before
        // server components, and dual role admission fails closed.
        const site = definition
          ? definedElementSite(definition)
          : (options.generatedElementSite?.(moduleId) ?? null);
        const recipeModule =
          options.generatedRecipeModule === undefined
            ? null
            : options.generatedRecipeModule(moduleId);
        const recipe =
          recipeModule === null
            ? null
            : projectModule().compileRecipe({
                recipeModule,
                site,
                componentModules: options.generatedComponentModule ?? null,
                ...IN_BUILD_RECIPE_MODULE_OPTIONS,
                ...(clientBundle ? { clientBundle: true } : {}),
              });
        let generated: ReturnType<typeof compileGeneratedElementForVite> = null;
        if (recipe === null && site !== null) {
          generated = projectModule().compile(
            {
              site,
              componentModules: options.generatedComponentModule ?? null,
              ...(clientBundle ? { clientBundle: true } : {}),
            },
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
        // A `defineElement` module that also keeps a default export or extra
        // exports is compiled in two views: the element lane above, and a base
        // module (server-component lane for a page default, otherwise the
        // authored module with the element declaration replaced by a
        // placeholder). The two are merged before returning, so the page/default
        // and unrelated exports survive alongside the generated element.
        let mergedBaseCode: string | undefined;
        if (definition?.merge !== undefined) {
          mergedBaseCode = await resolveDefinedElementBaseSource(definition, async (baseSource) => {
            const baseModule = moduleTypes(
              baseSource,
              moduleId,
              id,
              viteRoot,
              workspaceRoot,
              (file) => this.addWatchFile(file),
              observeTypes,
            );
            const resolveBase =
              options.resolveServerComponentModule === undefined
                ? undefined
                : await prepareServerComponentImports(
                    baseSource,
                    moduleId,
                    async (specifier) =>
                      (await options.resolveServerComponentModule!(specifier, moduleId, (target) =>
                        this.resolve(target, id),
                      )) ?? undefined,
                  );
            const baseCompiled = baseModule.compileServer({
              ...(resolveBase === undefined ? {} : { resolveModule: resolveBase }),
              ...(options.compiledTags === undefined ? {} : { compiledTags: options.compiledTags }),
            });
            return baseCompiled?.code ?? baseSource;
          });
        }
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
        const emitWarnings = (
          warnings:
            | readonly {
                file: string;
                line: number;
                character: number;
                code: string;
                message: string;
              }[]
            | undefined,
        ): void => {
          if (!warnings?.length) return;
          recordCompilerDiagnostics(warnings);
          for (const warning of warnings) {
            this.warn({
              id,
              loc: { file: warning.file, line: warning.line, column: warning.character },
              message: `${warning.file}:${warning.line}:${warning.character} - warning ${warning.code}: ${warning.message}`,
            });
          }
        };
        // The generated lane owns the module: return its code and the leaf's
        // unchanged map. The appended tail has no authored source and no map
        // segments. The shell specifier resolves through the element package's
        // `./internal/compiled/generated-element/shell` export subpath, which
        // M09-1b adds to the packed manifest.
        if (generated !== null) {
          emitWarnings(generated.warnings);
          if (definition) {
            const finalized = finalizeDefinedElementModule({
              definition,
              generatedCode: generated.code,
              ...(mergedBaseCode === undefined ? {} : { mergedBaseCode }),
            });
            return {
              code: finalized.code,
              map: finalized.merged ? null : generated.map,
            };
          }
          return { code: generated.code, map: generated.map };
        }
        // The recipe module is the content-only leaf plus its frozen entries:
        // it ships as a plain module a parent island imports, so the transform
        // is the same `{ code, map }` shape. No type-check lane yet (B4 owns the
        // emitted graph check); a recipe module carries no element tail to strip.
        if (recipe !== null) {
          emitWarnings(recipe.warnings);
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
        return null;
      } catch (error) {
        if (error instanceof CompiledElementError) {
          // The failed revision may be stale; rebuild from disk next time.
          projectTypes.reset();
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
