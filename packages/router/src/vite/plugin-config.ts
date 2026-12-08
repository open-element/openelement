/**
 * Framework-option resolution and the `config`/`configResolved` hooks of the
 * open build plugin (issue #1473 extraction).
 *
 * This module owns the shared {@linkcode OpenPluginState}: the resolved
 * options, the serialized head channel, the config-file resolution, and the
 * plugin-creation-time workspace-anchor discovery. The other plugin-*.ts
 * modules read and mutate this state through their hooks; plugin.ts only
 * composes.
 */

import process from 'node:process';
import { resolve } from 'pathe';
import {
  type Alias,
  type ConfigEnv,
  defaultClientConditions,
  loadConfigFromFile,
  type Plugin,
  type ResolvedConfig,
} from 'vite';
import type { FrameworkOptions } from './framework.ts';
import type { SsgBehaviorOptions } from '@openelement/protocol/ssg';

import { formatError } from '@openelement/element';
import { createLogger } from '@openelement/element';
import { type ClassCandidateRegistry, createClassCandidateRegistry } from '@openelement/compiler';
import type { ModuleScanSources } from './internal/scan-module-sources.ts';
import type { CompilerProject } from './internal/compiler-project.ts';
import type { ModuleWalkResolver } from './internal/module-graph-walk.ts';
import type { RecipeModuleGraphScan } from './internal/recipe-module-graph.ts';
import type { RecipeIslandPlan } from './internal/recipe-island-plan.ts';
import { hasInlineFrameworkOptions } from '../config.ts';
import { normalizeViteAliases } from './alias-utils.ts';
import { detectAppConfigFile, resolveAppConfig } from './app-config.ts';
import { resolveHeadConvention } from './head-convention.ts';
import { buildHeadExtras } from './head-injection.ts';
import {
  buildCriticalHeadExtras,
  minifyCriticalStyleBlocks,
} from './internal/ssg/critical-assets.ts';
import {
  CHUNK_SIZE_WARNING_LIMIT_KB,
  DEFAULT_ISLANDS_DIR,
  DEFAULT_ROUTES_DIR,
} from './internal/paths.ts';
import { OpenElementBuildContext } from './build-context.ts';
import type { EntryDescriptor } from '@openelement/protocol/ssg';
import { generateEntry } from './plugin-scanners.ts';
import { VIRTUAL_BUILD_TRIGGER_ID } from './plugin-virtual-modules.ts';
import { WorkspaceAnchorErrorCode } from '../internal/error-codes.ts';
import { findBuildWorkspaceRoot } from './workspace-alias.ts';
import { formatDiagnosticLine, recordBuildDiagnostic } from './internal/build-diagnostics.ts';

const log = createLogger('router-vite');

/**
 * The ONE project-root resolver for hooks that run AFTER `configResolved`:
 * Vite resolves the root once (`cfg.root`, mirrored into `state.viteRoot`) and
 * every scan/watcher anchor must read THAT value. A dev server may legitimately
 * keep a cwd that is not the project (a child dev server, a tool that never
 * chdirs), so reading `process.cwd()` silently scanned the wrong tree — 0
 * routes, no reload, a foreign CEM dir. The cwd fallback only serves hosts that
 * invoke hooks without a Vite config.
 */
export function projectRoot(state: Pick<OpenPluginState, 'viteRoot'>): string {
  return state.viteRoot ?? process.cwd();
}

/**
 * The root Vite WILL resolve for this run, computed as Vite does
 * (`resolve(config.root)` else cwd). The `config` hook runs BEFORE
 * `configResolved`, so this is the only root available there;
 * `configResolved` stays the authoritative writer of `state.viteRoot`.
 */
export function resolveProjectRoot(userConfigRoot: string | undefined): string {
  return userConfigRoot === undefined || userConfigRoot === ''
    ? process.cwd()
    : resolve(userConfigRoot);
}

type AliasOptionsInput = Record<string, string> | Alias[] | null | undefined;

function mergeAliasOptions(
  primary: AliasOptionsInput,
  fallback: AliasOptionsInput,
): Record<string, string> | Alias[] | null {
  if (!primary) return fallback ?? null;
  if (!fallback) return primary;

  const merged: Alias[] = [];
  const append = (aliases: AliasOptionsInput): void => {
    if (!aliases) return;
    if (Array.isArray(aliases)) {
      merged.push(...aliases);
      return;
    }
    for (const [find, replacement] of Object.entries(aliases)) {
      merged.push({ find, replacement });
    }
  };

  append(primary);
  append(fallback);
  return merged;
}

/**
 * Build the validated legacy head channel, then prepend the opt-in alpha.4
 * critical-assets channel. Both become one immutable document artifact; no
 * runtime renderer or client fallback is introduced by the convention.
 */
function computeHeadExtras(options: FrameworkOptions): {
  headExtras: string | undefined;
  allowHeadExtrasScripts: boolean;
} {
  const legacyHead = buildHeadExtras(options);
  const criticalHead = buildCriticalHeadExtras(options);
  const headExtrasParts = [
    criticalHead.headExtras,
    legacyHead.headExtras ? minifyCriticalStyleBlocks(legacyHead.headExtras) : undefined,
  ].filter((part): part is string => Boolean(part));
  return {
    headExtras: headExtrasParts.length > 0 ? headExtrasParts.join('\n  ') : undefined,
    allowHeadExtrasScripts:
      legacyHead.allowHeadExtrasScripts || criticalHead.allowHeadExtrasScripts,
  };
}

/**
 * The head-input view of a resolved options object: everything the user
 * configured, with the plugin's own serialized output replaced by the user's
 * raw `headExtras` (see the note in createOpenPlugin).
 */
function paramsFromRawHead(
  options: FrameworkOptions,
  rawHeadExtras: string | undefined,
): FrameworkOptions {
  return { ...options, headExtras: rawHeadExtras };
}

/**
 * The mutable per-plugin-instance state the open build plugin's hooks share.
 * Each plugin-*.ts module owns its hooks and reads/mutates exactly this data;
 * nothing else is shared between the modules.
 */
export interface OpenPluginState {
  /** The shared build context every phase reads and mutates. */
  readonly ctx: OpenElementBuildContext;
  /**
   * The validated options with the directory/head defaults applied. Captured
   * by reference by every downstream plugin, so the config-file resolution
   * can merge in place (see applyResolvedOptions).
   */
  readonly resolvedOptions: FrameworkOptions & {
    allowHeadExtrasScripts?: boolean;
    ssg?: SsgBehaviorOptions;
  };
  /**
   * `resolvedOptions.headExtras` is the plugin's SERIALIZED head channel
   * (head fragments + structured stylesheets/scripts). It is output, not
   * input: a re-validation pass must never see it, or the `<script>` tags
   * this plugin generates from `inject.scripts` would be rejected as raw user
   * markup (this repository's own site vite config is exactly that shape).
   * Keep the user's raw `headExtras` string separately as the only
   * re-validation input.
   */
  rawHeadExtras: string | undefined;
  headExtrasValue: string | undefined;
  allowHeadExtrasValue: boolean;
  /**
   * The document stylesheet hrefs THIS plugin instance contributed (the dev
   * Tailwind entry's compiled sheet). Kept apart from the user's own
   * `inject.stylesheets` so a re-resolution re-points the framework's link
   * instead of accumulating one per content hash.
   */
  frameworkStylesheets: string[];
  /**
   * Whether the caller supplied framework options inline. `openElement()`
   * forwards the user object verbatim, so it can be derived; `openPipeline()`
   * builds a full options object from its own config shape and must state it.
   */
  readonly inlineOptionsPresent: boolean;
  // Vite's command for this run ('build' | 'serve'). Drives the dev/production
  // split of the default-CORS advisory (#1411).
  produceMode: 'build' | 'serve';
  resolvedConfigFile: string | null;
  // The element compiler records a logical source identity in the Part Program
  // (metadata.sourceFile / sourceMap.file). Passing Vite's absolute module id
  // embedded the build machine's path in client and SSR output and made chunk
  // bytes depend on the checkout location. Use a project-relative POSIX id
  // instead, matching the packed staging compiler's basename identity.
  viteRoot: string | undefined;
  workspaceRoot: string | undefined;
  // The entry descriptor is instantiated once per buildStart and
  // shared between the emitted virtual entry code (renderEntry) and
  // ctx.phase1.ssrAdmissionPlan, so both carry the same options.
  entryDescriptor: EntryDescriptor | null;
  /**
   * This plugin instance's class-candidate registry (alpha15 S lane, defect C).
   * One per instance — i.e. one per dev server or build — so the compiled
   * modules' class facts cannot leak between two live projects in one process;
   * the dev transform is the writer and the dev component-sheet channel the
   * reader.
   */
  readonly classCandidates: ClassCandidateRegistry;
  /**
   * The plugin context's own module resolver, captured in `buildStart` (the
   * phase that owns route/static-component discovery). Reachability follows it
   * for every specifier form the bundler understands — relative, `package.json`
   * imports, alias (defect B) — both on the first scan and on a dev rescan.
   */
  resolveModule?: ModuleWalkResolver;
  /** Compiler-owned project facts for the production preflight. */
  compilerProject?: CompilerProject | undefined;
  /**
   * Scan-side view of the SAME compiler project the transform compiles in
   * (DUP-01): assigned by `createOpenPlugin`, read by every discovery pass so
   * they share one module-graph cache instead of a second compiler instance.
   */
  moduleScanSources?: ModuleScanSources;
  /** Dev client resolver with optimized IDs mapped to the source IDs Vite selected. */
  devScanResolver?: ModuleWalkResolver;
  /** Current package-admission source closure for dev edits to local dependencies. */
  packageAdmissionFiles?: readonly string[];
  /** Package names added to the options' SSR externalization override by discovery. */
  derivedNoExternal?: readonly string[];
  /**
   * The authoritative cross-module recipe graph for THIS plugin instance
   * (ADR-0185 D-1/D-2/D-5, PR2 B4). Filled by the buildStart scan and refreshed
   * by every island rescan (an island add/remove changes the island entry set);
   * the dev transform reads it for both the recipe-module admission and the
   * parent-side resolver. Null until the first scan.
   */
  recipeModuleGraph: RecipeModuleGraphScan | null;
  /**
   * The same scan's island plan (A18-04 I3). The dev transform asks it for a
   * client-only shadow island's composed package-sheet specifiers, which ride
   * the compiler's site fact as the module-graph import the shell adopts.
   */
  recipeIslandPlan?: RecipeIslandPlan | null;
  /**
   * The RESOLVED Vite config, captured in `configResolved`. The scan-time
   * package admission derivation runs AFTER this hook returned (in
   * `buildStart`), so the derived packages' SSR externalization cannot ride
   * the `config` hook's return value — it is appended to this live config's
   * `ssr.noExternal`, the same list the dev server's SSR environment reads.
   */
  resolvedConfig?: ResolvedConfig;
}

function applyResolvedOptions(state: OpenPluginState, merged: FrameworkOptions): void {
  if (merged.headExtras !== undefined) state.rawHeadExtras = merged.headExtras;
  Object.assign(state.resolvedOptions, merged);
  Object.assign(state.ctx.options, merged);
  // Options that PROJECT into plugin state (the locale declaration) must be
  // re-derived here: the context was constructed before the config file
  // resolved, so its constructor-time derivation would keep the pre-file
  // value and the build would emit a single-locale site.
  state.ctx.refreshDerivedState();
  const head = computeHeadExtras(paramsFromRawHead(state.resolvedOptions, state.rawHeadExtras));
  state.headExtrasValue = head.headExtras;
  state.allowHeadExtrasValue = head.allowHeadExtrasScripts;
  state.resolvedOptions.headExtras = state.headExtrasValue;
  state.resolvedOptions.allowHeadExtrasScripts = state.allowHeadExtrasValue;
}

/**
 * Point the framework's own document stylesheet links at `hrefs` — the
 * single late-contribution path (the dev Tailwind entry's compiled sheet; the
 * build's emitted asset joins Phase 3's head artifact directly).
 *
 * The setter re-points rather than accumulates: a re-resolution (dev server
 * restart, or a rebuild in one process) replaces the hrefs this function
 * contributed, so a content hash change never leaves a stale link behind. The
 * link is built by `buildHeadExtras`'s own serializer — one `<link>` emitter,
 * whose href passes the protocol blocklist.
 */
export function setFrameworkStylesheets(state: OpenPluginState, hrefs: readonly string[]): void {
  if (hrefs.length === 0 && state.frameworkStylesheets.length === 0) return;
  const previous = new Set(state.frameworkStylesheets);
  const existing = state.resolvedOptions.inject?.stylesheets ?? [];
  const kept = existing.filter(
    (entry) => !previous.has(typeof entry === 'string' ? entry : entry.href),
  );
  state.frameworkStylesheets = [...hrefs];
  applyResolvedOptions(state, {
    inject: { ...state.resolvedOptions.inject, stylesheets: [...kept, ...hrefs] },
  });
}

/**
 * #1411: `openelement.config.ts` is the framework options' single home. The
 * file is loaded through Vite's own config loader in its native mode (Node's
 * native TypeScript import — zero new dependencies), so dev, `cli/build` and
 * the SSG phases read one options object, and an edit to it re-resolves the
 * build.
 */
function appConfigPath(root: string): string | null {
  return detectAppConfigFile(root);
}

async function resolveAndApplyAppConfig(
  state: OpenPluginState,
  options: FrameworkOptions & { ssg?: SsgBehaviorOptions },
  root: string,
  env: {
    command: 'build' | 'serve';
    mode: string;
  },
): Promise<void> {
  state.produceMode = env.command;
  state.resolvedConfigFile = appConfigPath(root);
  let importedConfig: unknown;
  if (state.resolvedConfigFile !== null) {
    const loaded = await loadConfigFromFile(
      {
        mode: env.mode,
        command: env.command,
        isSsrBuild: false,
        isPreview: false,
      } as ConfigEnv,
      state.resolvedConfigFile,
      root,
      'silent',
      undefined,
      'native',
    );
    importedConfig = loaded?.config;
  }
  const resolved = resolveAppConfig({
    root,
    configFile: state.resolvedConfigFile,
    importedConfig,
    inlineOptions: options as Record<string, unknown>,
    inlineOptionsPresent: state.inlineOptionsPresent,
  });
  applyResolvedOptions(state, resolved.options);
  // The `app/head.tsx` convention is structural head content: it is compiled
  // through the app's own module graph (a `?inline` CSS import cannot load
  // through the config-file loader) and appended to the head channel AFTER
  // the resolved options are in place, so its fragments land in the same
  // serialized artifact as every other head entry.
  if (resolved.headConventionFile !== null) {
    const fragments = await resolveHeadConvention({
      root,
      relativePath: resolved.headConventionFile,
    });
    applyResolvedOptions(state, {
      inject: {
        ...state.resolvedOptions.inject,
        headFragments: [...(state.resolvedOptions.inject?.headFragments ?? []), ...fragments],
      },
    });
  }
  if (resolved.conventions.length > 0) {
    log.info(
      `openelement.config.ts conventions: ${resolved.conventions
        .map((use) => `${use.path} (${use.provides})`)
        .join(', ')}`,
    );
  }
}

/**
 * Build the shared plugin state for one {@linkcode createOpenPlugin} call:
 * the resolved options, the serialized head channel, the build context, and
 * the plugin-creation-time workspace-anchor discovery. Runs the exact setup
 * sequence createOpenPlugin always ran, in the same order.
 */
export function createOpenPluginState(
  options: FrameworkOptions & { ssg?: SsgBehaviorOptions } = {},
  externalCtx?: OpenElementBuildContext,
  internal: { inlineOptionsPresent?: boolean } = {},
): OpenPluginState {
  const rawHeadExtras: string | undefined = options.headExtras;
  const initialHead = computeHeadExtras(paramsFromRawHead(options, rawHeadExtras));
  const headExtrasValue = initialHead.headExtras;
  const allowHeadExtrasValue = initialHead.allowHeadExtrasScripts;

  const resolvedOptions: FrameworkOptions & {
    allowHeadExtrasScripts?: boolean;
    ssg?: SsgBehaviorOptions;
  } = {
    ...options,
    routesDir: options.routesDir || DEFAULT_ROUTES_DIR,
    islandsDir: options.islandsDir || DEFAULT_ISLANDS_DIR,
    headExtras: headExtrasValue,
    allowHeadExtrasScripts: allowHeadExtrasValue,
  };

  const inlineOptionsPresent =
    internal.inlineOptionsPresent ?? hasInlineFrameworkOptions(options as Record<string, unknown>);

  const ctx = externalCtx || new OpenElementBuildContext(resolvedOptions);

  // The workspace anchor for machine-independent identities (stable module
  // ids in HMR error copy, source maps, route-scan anchors). Ancestor
  // discovery of the pnpm-workspace.yaml marker only — no alias synthesis:
  // workspace packages resolve through the package manager's node_modules
  // layout, and a consumer that needs an alias declares it in its own vite
  // config.
  //
  // This is a WORKSPACE anchor, not the project root: the compiler plugin
  // instance is built from it before any Vite config exists. The project root
  // is Vite's resolved `root` (`configResolved`), read through `projectRoot`.
  let workspaceRoot: string | undefined;
  const workspaceLookup = findBuildWorkspaceRoot(process.cwd());
  if (workspaceLookup.status === 'found') {
    workspaceRoot = workspaceLookup.root;
  } else if (workspaceLookup.status === 'error') {
    // Three-way read of the lookup: `absent` is the LEGAL silence (standalone
    // single-package consumers have no workspace marker — nothing to say), and
    // only `error` surfaces, as a coded diagnostic: identities silently
    // unanchoring because the marker could not be probed is a degradation the
    // developer must see, not a quiet fallback.
    const diagnostic = {
      code: WorkspaceAnchorErrorCode.LOOKUP_FAILED,
      severity: 'warning',
      phase: 'build',
      message:
        'The workspace-root lookup failed, so identity anchors (stable module ids, ' +
        `source maps, HMR error copy) stay unanchored: ${workspaceLookup.reason}`,
      hint: 'Check the permissions of the project directory and its ancestors.',
    } as const;
    recordBuildDiagnostic(diagnostic);
    log.warn(formatDiagnosticLine(diagnostic));
  }

  return {
    ctx,
    resolvedOptions,
    rawHeadExtras,
    headExtrasValue,
    allowHeadExtrasValue,
    frameworkStylesheets: [],
    inlineOptionsPresent,
    produceMode: 'build',
    resolvedConfigFile: null,
    viteRoot: undefined,
    workspaceRoot,
    entryDescriptor: null,
    classCandidates: createClassCandidateRegistry(),
    recipeModuleGraph: null,
  };
}

/** Create the `config`/`configResolved` hooks of `open:core` over the state. */
export function createConfigHooks(
  state: OpenPluginState,
  options: FrameworkOptions & { ssg?: SsgBehaviorOptions },
): Pick<Plugin, 'config' | 'configResolved'> {
  return {
    async config(userConfig, env) {
      // Inline Vite plugin instances can survive a server restart. The new
      // config supplies its own framework stylesheet links and admission set.
      setFrameworkStylesheets(state, []);
      if (state.derivedNoExternal !== undefined) {
        const previous = new Set(state.derivedNoExternal);
        const ssr = state.resolvedOptions.ssr;
        state.resolvedOptions.ssr = {
          ...ssr,
          noExternal: ssr?.noExternal?.filter((id) => typeof id !== 'string' || !previous.has(id)),
        };
        state.derivedNoExternal = undefined;
      }
      if (userConfig.resolve?.alias) {
        state.ctx.phase1.userResolveAlias = mergeAliasOptions(
          userConfig.resolve.alias as Record<string, string> | Alias[],
          state.ctx.phase1.userResolveAlias,
        );
      }

      // The root this run WILL resolve to: `configResolved` is the ONE writer
      // of `state.viteRoot` (not assigned yet), so these reads use the value
      // Vite is about to resolve, never the process cwd.
      const root = resolveProjectRoot(userConfig.root);
      const aliases = state.ctx.phase1.userResolveAlias as Alias[] | Record<string, string> | null;
      const normalizedAliases = normalizeViteAliases(aliases, root);
      if (normalizedAliases) {
        state.ctx.phase1.userResolveAlias = normalizedAliases;
      }

      // #1411: resolve `openelement.config.ts` + the file conventions before
      // the aliases are frozen into this hook's return value, so the resolved
      // options are visible to every later phase (SSG, client build) and to
      // the plugin closure itself. The file lives at the PROJECT root.
      try {
        await resolveAndApplyAppConfig(state, options, root, {
          command: env?.command === 'serve' ? 'serve' : 'build',
          mode: env?.mode ?? 'production',
        });
      } catch (error) {
        // A config-file failure is a build failure, never a warning: the
        // resolution is fail-closed by design (P6). Unit harnesses invoke this
        // hook directly (no Vite plugin context), so `this.error` is optional.
        const fail = (this as { error?: (message: string) => never } | undefined)?.error;
        if (typeof fail === 'function') fail.call(this, formatError(error));
        throw error;
      }

      // KR-10 (a): a package the app declares as a package-island is BUNDLED
      // into the SSR graph, never externalized — its shipped modules import
      // their own `.css` sheets, which Node's ESM loader cannot load
      // (`Unknown file extension ".css"`, the packed-consumer failure).
      // The derivation itself is the config loader's (packageIslands →
      // ssr.noExternal, app-config.ts); this hook is where it must reach the
      // RESOLVED config, because the dev server's SSR environment externalizes
      // by that list and nothing else carried it before — every workspace
      // consumer masked the gap through the pnpm symlink layout, and only the
      // packed consumer (tarballs under node_modules) felt it.
      // Vite's merge treats `noExternal: true` as an absorbing value
      // (mergeConfigRecursively, `ssr.noExternal`), so a user's broader
      // declaration is never narrowed by this list.
      const derivedNoExternal = state.resolvedOptions.ssr?.noExternal ?? [];
      const noExternal = derivedNoExternal.length > 0 ? [...derivedNoExternal] : undefined;

      return {
        resolve: normalizedAliases ? { alias: normalizedAliases } : undefined,
        ...(noExternal === undefined ? {} : { ssr: { noExternal } }),
        // Chokidar's fs.watch backend drops consecutive change events within
        // 50ms. A quick fix after a syntax error can otherwise leave Vite's
        // SSR error cached forever (the packed consumer on Linux).
        // Use its native write-stability queue, which delivers the final
        // write instead of throttling it away. Explicit watcher settings win.
        ...(userConfig.server?.watch === null ||
        userConfig.server?.watch?.awaitWriteFinish !== undefined
          ? {}
          : {
              server: {
                watch: { awaitWriteFinish: { stabilityThreshold: 50, pollInterval: 10 } },
              },
            }),
        build: {
          // The generated virtual entry intentionally contains the whole route graph.
          // Keep the budget explicit so Vite does not report it as an unexpected warning.
          chunkSizeWarningLimit: CHUNK_SIZE_WARNING_LIMIT_KB,
          rollupOptions: {
            input: [VIRTUAL_BUILD_TRIGGER_ID],
          },
        },
      };
    },

    configResolved(cfg) {
      // The ONE project-root owner: post-resolution hooks read it through
      // `projectRoot(state)`; the `config` hook only anticipates it.
      state.viteRoot = cfg.root;
      // Vite merges top-level resolve settings into each environment before
      // this hook. Use the top-level order if a host omits that environment.
      state.ctx.phase1.clientResolveExtensions =
        cfg.environments?.client?.resolve?.extensions ?? cfg.resolve?.extensions;
      state.ctx.phase1.ssrResolveExtensions =
        cfg.environments?.ssr?.resolve?.extensions ?? cfg.resolve?.extensions;
      // Captured for the scan-time admission derivation: the derived packages'
      // SSR externalization is appended to this live config's `ssr.noExternal`
      // in buildStart (after this hook returned), the same list the dev
      // server's SSR environment externalizes by (see the state field's note).
      state.resolvedConfig = cfg;
      // The resolved config's alias table is the ACTUAL one — the user config
      // merged with every plugin's `config` hook output and normalized by
      // Vite. Save it unconditionally: an earlier partial state (only what
      // this plugin saw in its own `config` hook) must never shadow what the
      // build really resolves through.
      if (cfg.resolve?.alias) {
        state.ctx.phase1.userResolveAlias = cfg.resolve.alias;
      }
      // The browser-client resolve policy the outer resolved config actually
      // carries. The Phase 2 client build runs with configFile:false (it owns
      // its plugin list), so nothing else carries this policy into it: the
      // user's effective `resolve.conditions` list and `preserveSymlinks`
      // choice are captured here and the client build applies them verbatim.
      // Only the client-scoped `cfg.resolve` is read — SSR conditions live in
      // the ssr environment's own resolve options and are never consulted, so
      // no SSR-only default can leak into browser resolution. When the
      // effective list is Vite's client default, nothing is stored: the
      // client build supplies its own client defaults.
      const resolvedConditions = cfg.resolve?.conditions ?? [];
      const isClientDefault =
        resolvedConditions.length === defaultClientConditions.length &&
        resolvedConditions.every(
          (condition, index) => condition === defaultClientConditions[index],
        );
      state.ctx.phase1.clientResolveConditions = isClientDefault ? [] : [...resolvedConditions];
      state.ctx.phase1.clientPreserveSymlinks = cfg.resolve?.preserveSymlinks || undefined;
      // Generate placeholder entry code with empty routes in configResolved.
      // This is a Vite requirement - the virtual entry must exist before buildStart().
      // The real entry with actual routes is generated in buildStart() which runs later.
      // The returned code string is discarded: the call's job is to populate
      // entryDescriptor, which virtualEntryPlugin.load() renders from.
      generateEntry(
        state,
        [],
        state.ctx.phase1.islandTagNames,
        state.ctx.phase1.packageManifests,
        state.ctx.phase1.islandFiles,
      );
    },
  };
}
