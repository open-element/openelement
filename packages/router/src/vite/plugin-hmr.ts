/**
 * The compiler hooks of the open build plugin (issue #1473 extraction).
 *
 * `transform` runs the generated Native Custom Element lane and the server
 * function lanes and registers class candidates.
 * `handleHotUpdate` decides between ordinary module HMR and a full reload by
 * comparing the emitted generated-module text. The per-plugin-instance shape
 * map stays an instance-local closure, so no shape can leak between Vite
 * builds.
 */

import { readFile } from 'node:fs/promises';
import type { Plugin } from 'vite';
import {
  CompiledElementError,
  compiledArtifactClassCandidates,
  compileGeneratedElementCrossModuleIfAdmitted,
  compileGeneratedRecipeModuleIfAdmitted,
  compileServerComponentIfAdmitted,
  diagnosticPluginError,
  isJsxModuleId,
  IN_BUILD_RECIPE_MODULE_OPTIONS,
  prepareServerComponentImports,
  recordCompilerDiagnostics,
  stableModuleId,
  styleEdgesForFile,
} from '@openelement/compiler';
import {
  appendRecipeReexports,
  rewriteRecipeReexports,
} from './internal/recipe-component-edges.ts';
import { createStateGeneratedElementSiteResolver } from './internal/generated-element-site-state.ts';
import { styleAssetGraphId } from './internal/style-assets-identity.ts';
import { devClientModulePath } from './internal/dev-client-path.ts';
import {
  resolveViteServerComponentSource,
  serverComponentAdmissionTags,
} from './internal/server-component-host.ts';
import type { OpenPluginState } from './plugin-config.ts';
import type { CompilerModuleObservation } from './internal/compiler-project.ts';
import {
  packageFactForModuleId,
  registerPackageComponentCandidates,
} from './internal/package-class-candidates.ts';

/**
 * Create the `transform`/`handleHotUpdate` hooks of `open:core` over the
 * shared plugin state. The generated-module shape map is per-plugin-instance
 * state: it distinguishes an ordinary module HMR from a changed class
 * construction, and no module-global cache may leak a shape between Vite
 * builds.
 */
export function createCompilerHooks(
  state: OpenPluginState,
): Pick<Plugin, 'transform' | 'handleHotUpdate'> {
  // The emitted text is the shape: source maps and authored offsets shift on
  // ANY edit, so the map holds the module's generated text only.
  const generatedModuleShapes = new Map<string, string>();
  // One site closure per plugin instance (one dev server), built from the
  // resolved islands dir — the same invariant the island transform plugin
  // captures. The generated lane needs the tag the island pipeline will
  // register; the compiler transform runs before the island transform, so the
  // host supplies it (M09-1b). The SAME closure feeds the recipe graph scan's
  // root-kind facts (see plugin-scanners.ts `scanRecipeModuleGraphInto`).
  const generatedElementSite = createStateGeneratedElementSiteResolver(state);
  /**
   * The ONE option set the dev host hands the recipe lane, shared by the
   * transform hook and the hot-update shape comparison. Keeping it one function
   * is what makes the two call sites compile the same module: the hot-update
   * check used to pass only `{ recipeModule, site }`, so any edit to a
   * children-projecting or depth-2 recipe module threw inside its own comparison
   * and the module could never be recognised as shape-unchanged (the A18-06
   * verifier's G1). It also carries the A18-06 increment-B own-state admission,
   * so dev composes exactly what the builds compose.
   */
  const recipeCompileOptions = (
    moduleId: string,
    site: ReturnType<typeof generatedElementSite>,
  ): Parameters<typeof compileGeneratedRecipeModuleIfAdmitted>[2] | null => {
    const recipeModule = state.recipeModuleGraph?.modules.get(moduleId) ?? null;
    if (recipeModule === null) return null;
    return {
      recipeModule,
      site,
      // Depth-2 (A18-06): a recipe child's own imported JSX tags resolve through
      // the same scan facts the island transform uses, so dev and build compose
      // the same closure.
      componentModules: state.recipeModuleGraph?.resolve ?? null,
      ...IN_BUILD_RECIPE_MODULE_OPTIONS,
    };
  };

  const compileRecipeInDev = (
    source: string,
    moduleId: string,
    file: string,
    options: NonNullable<ReturnType<typeof recipeCompileOptions>>,
    observation?: CompilerModuleObservation,
  ) => {
    const compile = state.compilerProject?.compileRecipe;
    return compile === undefined
      ? compileGeneratedRecipeModuleIfAdmitted(source, moduleId, options)
      : compile(source, moduleId, file, options, observation);
  };

  const compileGeneratedInDev = (
    source: string,
    moduleId: string,
    file: string,
    site: NonNullable<ReturnType<typeof generatedElementSite>>,
    observation?: CompilerModuleObservation,
  ) => {
    const options = { site, componentModules: state.recipeModuleGraph?.resolve ?? null };
    return state.compilerProject === undefined
      ? compileGeneratedElementCrossModuleIfAdmitted(source, moduleId, options)
      : state.compilerProject.compile(source, moduleId, file, options, observation);
  };

  // A generated module's emitted text IS the shape: any edit re-evaluates the
  // class construction and the appended tail, and an already-upgraded element
  // keeps the constructor it was defined with, so a changed generated module
  // takes the bounded full-reload path (M09-1b). A recipe module is the other
  // generated shape (content-only leaf + frozen entries): its importers hold the
  // frozen entries by binding, so a changed recipe module takes the same bounded
  // path rather than an in-place patch.
  const generatedShape = (code: string): string => JSON.stringify({ generatedElement: code });
  const recipeShape = (code: string): string => JSON.stringify({ generatedRecipe: code });

  return {
    async transform(code, id) {
      const observation = {
        environment: this.environment,
        addWatchFile: (file: string) => this.addWatchFile(file),
      };
      state.compilerProject?.clearWatch?.(this.environment, id);
      try {
        const moduleId = stableModuleId(id, state.viteRoot, state.workspaceRoot);
        // The generated Native Custom Element lane (M09-1b): when the host
        // resolved an island tag for this module, the lane emits the generated
        // class instead of leaving the island's function default export to throw
        // at `customElements.define`. The site closure is the host's admission
        // decision and the only one the lane has.
        const site = generatedElementSite(moduleId);
        // ADR-0185 D-2 (PR2 B4): the RECIPE lane is asked BEFORE the server
        // function lane, with the admission fact the buildStart recipe-graph scan
        // derived from the island entries' import closure. A marked module is a
        // content-only generated leaf plus its frozen entries, never a page; a
        // module marked in BOTH roles fails closed with the coded role conflict.
        const recipeOptions = recipeCompileOptions(moduleId, site);
        const forwards = state.recipeModuleGraph?.reexports.get(moduleId);
        const rewritten = rewriteRecipeReexports(code, id, forwards);
        if (rewritten !== null && recipeOptions === null && site === null) return rewritten;
        const recipeResult =
          recipeOptions === null
            ? null
            : compileRecipeInDev(code, moduleId, id, recipeOptions, observation);
        const generatedResult =
          recipeResult === null && site !== null
            ? compileGeneratedInDev(code, moduleId, id, site, observation)
            : null;
        // The server function component lane (alpha15): when the generated lane
        // declined, a route module carrying an exported JSX-returning function
        // compiles into `__h`/`__t`/`__ssr` constructors. Nested composition
        // resolves through the host resolver (the compiler never reads the
        // filesystem); the tags the render can expand — renderable islands plus
        // static compiled components — route nested hosts through `__ssr`.
        const resolveModule =
          generatedResult === null && recipeResult === null
            ? await prepareServerComponentImports(code, moduleId, (specifier) =>
                resolveViteServerComponentSource(specifier, (target) => this.resolve(target, id)),
              )
            : undefined;
        let serverResult: ReturnType<typeof compileServerComponentIfAdmitted> = null;
        if (generatedResult === null && recipeResult === null) {
          const options = {
            ...(resolveModule === undefined ? {} : { resolveModule }),
            compiledTags: serverComponentAdmissionTags(
              state.ctx.phase1.staticComponents,
              state.ctx.phase1.ssrAdmissionPlan?.renderableTags,
            ),
          };
          serverResult =
            state.compilerProject?.compileServer === undefined
              ? compileServerComponentIfAdmitted(code, moduleId, options)
              : state.compilerProject.compileServer(code, moduleId, id, options, observation);
        }
        // The class-candidate channel (alpha15 S lane) travels with the same
        // host binding: the compile's statically admitted class tokens are
        // registered exactly as the style edges are, so the build layer can
        // hand them to the official Tailwind compiler as explicit candidates.
        // The registration is authoritative for the module, including "none":
        // an edit that removed every class drops the previous facts instead of
        // leaving a stale candidate in the served sheet (defect C). The
        // registry belongs to this plugin instance (one dev server), so a
        // second project in the same process never inherits these facts.
        if (recipeResult !== null) {
          // ADR-0185 D-5: a recipe module has no root of its own, so its class
          // tokens belong to the sheet scope of EACH importing root kind the
          // recipe-graph scan recorded — registered once per kind with identity
          // dedupe instead of the B2c `[]` placeholder.
          state.classCandidates.registerRootKinds(
            id,
            recipeResult.classCandidates,
            state.recipeModuleGraph?.modules.get(moduleId)?.consumers ?? [],
          );
        } else if (generatedResult !== null) {
          // A generated Native Custom Element (P-1 / P-1c, 2026-11-21). The lane
          // collects its static class tokens and the host's site fact names the
          // descriptor root, so the scope is a real fact: a shadow root's classes
          // belong to the component stylesheet, a light root's to the document
          // sheet. Before this the dev host registered "none" — which is why a
          // migrated shadow island's dev sheet compiled empty while the build
          // stayed correct.
          state.classCandidates.register(id, generatedResult.classCandidates, {
            shadow: site?.root === 'shadow',
          });
        } else if (serverResult !== null) {
          // A server function component has no element class and no root —
          // its output is document DOM, so its classes are LIGHT facts.
          state.classCandidates.register(id, serverResult.classCandidates ?? [], {
            shadow: false,
          });
        } else {
          const packageFact = packageFactForModuleId(state.recipeModuleGraph, moduleId, (file) =>
            stableModuleId(file, state.viteRoot, state.workspaceRoot),
          );
          if (packageFact !== undefined) {
            // A18-04 I2: a PRECOMPILED package component carries no class
            // tokens in its shipped bytes, so the shipped-artifact branch below
            // would register "none" and erase the tokens its componentManifest
            // declares. The manifest facts are the truth here; they were
            // already admitted by the scan and this write restates them for the
            // sheet scope of each composing root kind.
            registerPackageComponentCandidates(
              state.classCandidates,
              state.recipeModuleGraph,
              packageFact,
            );
          } else {
            // A shipped artifact module carries its candidates (S5-B): the dev
            // binding registers the packed form exactly as the build binding.
            state.classCandidates.register(id, compiledArtifactClassCandidates(code, id) ?? [], {
              shadow: true,
            });
          }
        }
        if (recipeResult !== null) {
          // Same shape as the build host: the content-only leaf plus its frozen
          // entries, unchanged map.
          return {
            code: appendRecipeReexports(
              recipeResult.code,
              rewritten === null ? undefined : forwards,
            ),
            map: recipeResult.map,
          };
        }
        if (generatedResult !== null) {
          // Same shape as the build host: the leaf's unchanged map, no authored
          // source for the appended tail, no inline map comment to strip.
          return {
            code: appendRecipeReexports(
              generatedResult.code,
              rewritten === null ? undefined : forwards,
            ),
            map: generatedResult.map,
          };
        }
        if (serverResult !== null) {
          return { code: serverResult.code, map: serverResult.map };
        }
        return null;
      } catch (error) {
        // The SAME projection the standalone compiler plugin reports through
        // (#1413): a structured `{id, loc, frame, diagnostics}` record, so the
        // dev overlay underlines the authored line and a programmatic consumer
        // reads the location instead of parsing it back out of a message. Both
        // hosts of one compiler must hand the build the same shape — this hook
        // used to pass `error.message`, which dropped the location, the frame
        // and the diagnostic code for every Router dev build.
        if (error instanceof CompiledElementError) {
          // #1612: the same boundary record the standalone plugin keeps — the
          // build exit drains it when the bundler flattens the thrown error.
          recordCompilerDiagnostics(error.diagnostics);
          this.error(diagnosticPluginError(error.diagnostics, code, id) ?? error.message);
        }
        throw error;
      }
    },

    async handleHotUpdate(hmr) {
      // A sheet file edit moves the RESOURCE's bytes; it does not change a
      // module's generated shape and must not reload the page (S-C1.3). The
      // edge's adapter is re-evaluated: its hot-accept refetches the dev
      // resource and `replace()`s the same live sheet object, so every root that
      // holds it re-renders. The server half is invalidated too, so the next
      // document render declares the same resource with the new bytes behind it.
      if (/\.css$/.test(hmr.file) && styleEdgesForFile(hmr.file).length > 0) {
        for (const edge of styleEdgesForFile(hmr.file)) {
          const graphId = styleAssetGraphId(edge.moduleId);
          for (const environment of Object.values(hmr.server.environments)) {
            const loaded = environment.moduleGraph.idToModuleMap.get(graphId);
            if (loaded === undefined) continue;
            const url = devClientModulePath(loaded);
            environment.moduleGraph.invalidateModule(loaded);
            // The client module is the one a browser holds: hand it the update
            // so its hot-accept refetches. Sending an update for a module the
            // client never loaded would make Vite fall back to a full reload,
            // which this lane must never be the cause of.
            if (environment.name === 'client' && url !== undefined) {
              environment.hot.send({
                type: 'update',
                updates: [
                  {
                    type: 'js-update',
                    path: url,
                    acceptedPath: url,
                    timestamp: Date.now(),
                  },
                ],
              });
            }
          }
        }
        return [];
      }
      if (!isJsxModuleId(hmr.file)) return;
      let source: string;
      try {
        source = await readFile(hmr.file, 'utf8');
      } catch {
        generatedModuleShapes.delete(hmr.file);
        return;
      }
      try {
        const moduleId = stableModuleId(hmr.file, state.viteRoot, state.workspaceRoot);
        // The generated and recipe lanes are part of the dev transform (M09-1b,
        // ADR-0185), so the HMR comparison must see the same module: its emitted
        // text is its shape, because a changed class construction (island) or a
        // changed frozen entry (recipe) is unsafe to patch in place.
        const site = generatedElementSite(moduleId);
        // The SAME options the transform used (G1): the hot-update comparison
        // must compile the module it is comparing, or a children-projecting /
        // depth-2 recipe edit always falls into the catch below and loses its
        // shape record.
        const recipeOptions = recipeCompileOptions(moduleId, site);
        const recipeResult =
          recipeOptions === null
            ? null
            : compileRecipeInDev(source, moduleId, hmr.file, recipeOptions);
        const generatedResult =
          recipeResult === null && site !== null
            ? compileGeneratedInDev(source, moduleId, hmr.file, site)
            : null;
        if (recipeResult === null && generatedResult === null) {
          generatedModuleShapes.delete(hmr.file);
          return;
        }
        const nextShape =
          recipeResult !== null
            ? recipeShape(recipeResult.code)
            : generatedShape(generatedResult!.code);
        const previousShape = generatedModuleShapes.get(hmr.file);
        generatedModuleShapes.set(hmr.file, nextShape);
        if (previousShape !== undefined && previousShape !== nextShape) {
          // Any changed generated class cannot be safely patched in place. Full
          // reload is the bounded fail-closed path; an edit inside the same
          // emitted text shape retains the element module's live state through
          // ordinary Vite HMR.
          // The browser can request its new document as soon as this hook
          // sends the reload. Evict the edited recipe and its ESM importers
          // now, before Vite's normal post-hook update walks the graphs.
          if (recipeResult !== null) {
            for (const { moduleGraph } of Object.values(hmr.server.environments ?? {})) {
              for (const module of moduleGraph.getModulesByFile(hmr.file) ?? []) {
                moduleGraph.invalidateModule(module, new Set(), hmr.timestamp, true);
              }
            }
          }
          hmr.server.ws.send({ type: 'full-reload' });
          return [];
        }
        return hmr.modules;
      } catch {
        // The next normal transform reports the source-located compiler error.
        // Do not keep a stale compiled module alive after an invalid edit.
        generatedModuleShapes.delete(hmr.file);
        hmr.server.ws.send({ type: 'full-reload' });
        return [];
      }
    },
  };
}
