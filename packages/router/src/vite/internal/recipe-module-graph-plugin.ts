/**
 * The recipe graph's `buildStart` scan plugin and its per-build holder
 * (extracted from recipe-module-graph.ts).
 *
 * The Router's two inline builds (client and SSR) mount this plugin BEFORE the
 * compiler plugin: Vite/rolldown runs every `buildStart` hook before the first
 * `transform`, so the recipe facts are complete before any island is compiled,
 * and the plugin is the only writer of the build's facts. The holder exists
 * because a Vite plugin's options are fixed at creation time while the scan is
 * resolver-driven and only runs in `buildStart`.
 */

import type { Plugin } from 'vite';
import type { CompilerProject } from './compiler-project.ts';
import { scanSourcesForProject, type ModuleScanSources } from './scan-module-sources.ts';
import { stableModuleId } from '@openelement/compiler';
import { appendRecipeReexports, rewriteRecipeReexports } from './recipe-component-edges.ts';
import { scanRecipeModuleGraph } from './recipe-module-graph.ts';
import type { RecipeModuleGraphScan, RecipeModuleIslandSeed } from './recipe-module-graph.ts';

/**
 * The mutable per-build/per-dev-server holder the hosts create BEFORE the
 * compiler plugin options exist and fill in `buildStart` (the recipe scan is
 * resolver-driven, and a Vite plugin's options are fixed at creation time). The
 * compiler transform runs only after every `buildStart` hook, so the holder is
 * always populated before the first module is compiled.
 */
export interface RecipeModuleGraphHost {
  current: RecipeModuleGraphScan | null;
}

/** Create one host's empty recipe-graph holder. */
export function createRecipeModuleGraphHost(): RecipeModuleGraphHost {
  return { current: null };
}

/** What {@link recipeModuleGraphPlugin}'s scan needs from its host. */
export interface RecipeModuleGraphPluginOptions {
  readonly root: string;
  readonly workspaceRoot?: string;
  readonly project?: CompilerProject | undefined;
  /**
   * The pass-scoped scan sources of the host that owns this build (DUP-02).
   * The client build creates ONE pass for its whole lifecycle, so this scan's
   * reads/analyses are shared with the reachability and style walks instead of
   * reading the island closure a fourth time. Absent: direct sources.
   */
  readonly sources?: ModuleScanSources | undefined;
  /** The host's holder; its `current` is replaced by the finished scan. */
  readonly host: RecipeModuleGraphHost;
  /** The island entries as the same host admits them (files + root kinds). */
  readonly islandSeeds: () => readonly RecipeModuleIslandSeed[];
  /**
   * Called once per published scan, after `host.current` holds it.
   *
   * The Router's client build is its one consumer (A18-04 I3): the join that
   * turns the scan's per-island declared package sheets into island style
   * declarations must run before the same build's style discovery reads the
   * carrier. A scan the host publishes elsewhere (the dev server's own carrier)
   * supplies its own join call, so the plugin stays free of style policy.
   */
  readonly onScan?: (scan: RecipeModuleGraphScan) => void;
}

/**
 * The `buildStart` scan plugin for the Router's two INLINE builds (client and
 * SSR). It must be mounted BEFORE the compiler plugin: Vite/rolldown runs every
 * `buildStart` hook before the first `transform`, so the recipe facts are complete
 * before any island is compiled — and it is the only writer of the build's facts.
 */
export function recipeModuleGraphPlugin(options: RecipeModuleGraphPluginOptions): Plugin {
  return {
    name: 'open:recipe-module-graph',
    enforce: 'pre',
    transform: {
      // The compiler handles a module's own local components first. A normal
      // barrel still has its authored re-exports, while compiled modules need
      // the private forwarding exports added to their emitted phases.
      order: 'post',
      handler(code, id) {
        const moduleId = stableModuleId(id, options.root, options.workspaceRoot);
        const forwards = options.host.current?.reexports.get(moduleId);
        if (forwards === undefined) return null;
        const rewritten = rewriteRecipeReexports(code, id, forwards);
        if (rewritten !== null) return rewritten;
        if (
          options.host.current?.modules.has(moduleId) ||
          options.islandSeeds().some((seed) => seed.file === id)
        ) {
          return { code: appendRecipeReexports(code, forwards), map: null };
        }
        return null;
      },
    },
    async buildStart() {
      const scan = await scanRecipeModuleGraph({
        root: options.root,
        workspaceRoot: options.workspaceRoot,
        project: options.project,
        // The walk's module-graph facts ride the SAME compiler project this
        // inline build's transform compiles with (DUP-01); when the host owns a
        // scan pass (DUP-02) the pass's shared reads are used instead of a
        // fresh direct read per walk.
        sources: options.sources ?? scanSourcesForProject(options.project),
        resolve: {
          resolve: (specifier, importer) => this.resolve(specifier, importer),
        },
        islandSeeds: options.islandSeeds(),
      });
      options.host.current = scan;
      options.onScan?.(scan);
      for (const note of scan.notes) {
        this.warn(
          `[${note.code}] ${note.message}${note.file === undefined ? '' : ` (${note.file})`}`,
        );
      }
      if (scan.recipeModuleCount > 0) {
        this.info(
          `Cross-module recipe graph: ${scan.recipeModuleCount} recipe module(s) reached from ` +
            `${scan.islandSeedCount} island(s)`,
        );
      }
    },
  };
}
