/**
 * @openelement/router — explicit Phase 1 → Phase 2 → Phase 3 production build pipeline.
 *
 * Orchestrated from Vite 8's `buildApp` hook AFTER Phase 1's environment build
 * has finished and closed (never recursively inside `closeBundle()`). Each
 * stage produces an explicit, typed stage snapshot consumed by the next stage:
 *
 *   Phase 1 (Vite client env scan + declared user inputs)
 *     → Phase1Snapshot
 *   Phase 2 (client island & stylesheet build)
 *     → ClientStageOutput
 *   Phase 3 (SSR bundle + SSG prerender + island manifest post-processing)
 *     → SsgStageOutput
 *   Finalize (BuildArtifacts + BuildPlan verification + publish-manifest.json)
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { orderAdapters, type BuildLedger } from './adapter.ts';
import { createBuildLedger } from './internal/build-ledger.ts';
import { walkFileEntries } from './internal/html-files.ts';
import process from 'node:process';
import { dirname, join, relative, resolve } from 'pathe';
import type { ResolvedConfig } from 'vite';
import { createLogger } from '@openelement/element/internal/logger';
import type { SsgBehaviorOptions } from '@openelement/protocol/ssg';
import type { FrameworkOptions } from './framework.ts';
import type { OpenElementBuildContext } from './build-context.ts';
import type { CompilerProject } from './internal/compiler-project.ts';
import type { ModuleWalkResolver } from './internal/module-graph-walk.ts';
import type { ClientBuildResult } from '../cli/build-client-setup.ts';
import { stylePlanForApp, type ResolvedStyleSelection } from './internal/style-plan.ts';
import { stylesheetLinkTag } from './head-injection.ts';
import { DEFAULT_OUT_DIR, SPECULATION_FILES } from './internal/paths.ts';
import {
  collectBuildArtifacts,
  createProductionBuildPlan,
  writeBuildEvidence,
} from './build-plan.ts';
import { postProcessClientIslandBuild } from './internal/ssg/build-postprocess.ts';
import { readSsgOutputManifest } from './internal/ssg/output-manifest.ts';
import {
  authoredPublicPaths,
  isReservedPublicPath,
  publishesPartialRecord,
  writePublishOutput,
} from './internal/publish-manifest.ts';
import { publishCliProject } from './internal/publish-invocation.ts';
import { compilerBehaviorDeclarations } from './internal/ssg/client-admission.ts';
import type { ComponentLivenessFact } from '@openelement/compiler';
import type { IslandManifestLivenessOptions } from './internal/ssg/island-manifest.ts';
import type { ComponentPropsContractFact } from '@openelement/compiler';
import { componentLivenessLedger } from './internal/liveness-ledger.ts';
import { componentCallSiteLedger } from './internal/component-call-sites.ts';

const log = createLogger('build');

export type BuildPluginOptions = FrameworkOptions & {
  allowHeadExtrasScripts?: boolean;
  headExtrasMayInjectIslands?: boolean;
  ssg?: SsgBehaviorOptions;
};

/** Immutable facts handed from Phase 1 into Phase 2 and Phase 3. */
export interface Phase1Snapshot {
  readonly config: ResolvedConfig;
  readonly options: BuildPluginOptions;
  readonly outputDir: string;
  readonly authoredPublicFiles: readonly string[];
  readonly phase1PublicFiles: readonly string[];
  readonly stylePlan: ResolvedStyleSelection | undefined;
  readonly needsClientBuild: boolean;
  readonly resolveModule: ModuleWalkResolver;
}

/** Explicit output of Phase 2 (client island and stylesheet build). */
export interface ClientStageOutput {
  readonly clientOutput: ClientBuildResult | null;
}

/** Explicit output of Phase 3 (SSG prerender and manifest post-processing). */
export interface SsgStageOutput {
  readonly publicDocuments: readonly string[];
  readonly islandManifestFiles: readonly string[];
  readonly viewTransitionStyle: string | undefined;
  readonly speculationHeaders: boolean;
}

export interface RunBuildPipelineInput {
  readonly ctx: OpenElementBuildContext;
  readonly options: BuildPluginOptions;
  readonly config: ResolvedConfig;
  readonly emittedPhase1Files: ReadonlySet<string>;
  readonly resolveModule: ModuleWalkResolver;
  readonly compilerProject?: CompilerProject;
}

/** Stage 1: freeze Phase 1 scan facts, build plan, style plan, and public inputs. */
export function preparePhase1Snapshot(input: RunBuildPipelineInput): Phase1Snapshot {
  const { ctx, options, config, emittedPhase1Files, resolveModule } = input;
  const ssrNoExternal = (
    options.ssr?.noExternal ||
    (config.ssr as { noExternal?: (string | RegExp)[] } | undefined)?.noExternal ||
    []
  ).map((item) => {
    if (item instanceof RegExp) {
      return { __type: 'RegExp', source: item.source, flags: item.flags };
    }
    return item;
  });

  ctx.populatePhase3(
    options,
    config,
    ssrNoExternal as (string | { __type: 'RegExp'; source: string; flags: string })[],
  );

  log.info('Phase 1 complete - build inputs collected');

  ctx.phase1.compilerBehaviorDecls = compilerBehaviorDeclarations(
    ctx.phase1.staticComponents,
    ctx.phase3.upgradeStrategy,
  );
  ctx.markComplete(1);
  ctx.buildPlan = createProductionBuildPlan(ctx);

  const root = ctx.phase3.root || process.cwd();
  const outputDir = join(root, ctx.phase3.outDir || DEFAULT_OUT_DIR);
  const authoredPublicFiles =
    config.build.copyPublicDir && config.publicDir && existsSync(config.publicDir)
      ? authoredPublicPaths(config.publicDir)
      : [];
  const phase1PublicFiles = [
    ...new Set([
      ...authoredPublicFiles,
      ...[...emittedPhase1Files].filter((name) => !isReservedPublicPath(name)),
    ]),
  ];

  const stylePlan = stylePlanForApp(ctx, root, options.tailwind);
  const needsClientBuild = Boolean(
    stylePlan ||
    ctx.phase1.islandTagNames.length > 0 ||
    ctx.phase1.packageIslandDecls.length > 0 ||
    ctx.phase1.cachedRoutes.some((route) => route.type === 'page'),
  );

  return {
    config,
    options,
    outputDir,
    authoredPublicFiles,
    phase1PublicFiles,
    stylePlan,
    needsClientBuild,
    resolveModule,
  };
}

/** Stage 2: client island bundle and document/component stylesheets. */
export async function runClientStage(
  ctx: OpenElementBuildContext,
  phase1: Phase1Snapshot,
  compilerProject?: CompilerProject,
): Promise<ClientStageOutput> {
  if (!phase1.needsClientBuild) {
    const { invalidateClientReports } = await import('./internal/client-output.ts');
    invalidateClientReports(phase1.outputDir);
    return { clientOutput: null };
  }

  log.info('[2/3] Client island build...');
  let clientOutput: ClientBuildResult | null;
  try {
    const { buildClient } = await import('../cli/build-client.ts');
    clientOutput = await buildClient(
      ctx,
      phase1.resolveModule,
      phase1.stylePlan,
      compilerProject,
      phase1.phase1PublicFiles,
    );
    ctx.clientAssetManifest = clientOutput?.delivery?.manifest ?? null;
    ctx.markComplete(2);
    log.info('[2/3] Client island build - complete');
  } catch (error) {
    log.error(`[2/3] Client island build - FAILED: ${error}`);
    throw error;
  }

  if (ctx.clientStyleAssets.length > 0) {
    const base = ctx.phase3.base;
    const links = ctx.clientStyleAssets
      .map((file) => stylesheetLinkTag(`${base}client/${file}`))
      .join('\n  ');
    ctx.phase3.headExtras = [ctx.phase3.headExtras, links].filter(Boolean).join('\n  ');
  }

  return { clientOutput };
}

/** Stage 3: SSR bundle, static site generation, and island manifest post-processing. */
export async function runSsgStage(
  ctx: OpenElementBuildContext,
  phase1: Phase1Snapshot,
  phase2: ClientStageOutput,
  compilerProject?: CompilerProject,
): Promise<SsgStageOutput> {
  log.info('[3/3] Static site generation...');
  try {
    const { buildSSG } = await import('../cli/build-ssg.ts');
    await buildSSG(
      ctx,
      phase1.resolveModule,
      phase1.options.ssg?.dynamicRouteFailure,
      compilerProject,
      phase1.phase1PublicFiles,
    );
    ctx.markComplete(3);
    log.info('[3/3] Static site generation - complete');
  } catch (error) {
    log.error(`[3/3] Static site generation - FAILED: ${error}`);
    throw error;
  }

  const { pages, viewTransitionStyle, speculationHeaders } = readSsgOutputManifest(
    phase1.outputDir,
  );
  const publicDocuments = [...phase1.phase1PublicFiles, ...pages];
  /** ADR-0207: liveness decisions for the per-page island manifests. */
  const livenessByTag: Record<string, ComponentLivenessFact> = {};
  const livenessFacts = componentLivenessLedger(ctx);
  const callSiteLedger = componentCallSiteLedger(ctx);
  const tagByFile = new Map<string, string>();
  const propsContractByTag: Record<string, ComponentPropsContractFact> = {};
  for (const [tag, meta] of Object.entries(ctx.phase1.islandMeta)) {
    const fact = (meta as { liveness?: ComponentLivenessFact }).liveness;
    if (fact !== undefined) {
      livenessByTag[tag] = fact;
      tagByFile.set(fact.file, tag);
    }
    const contract = callSiteLedger.propsContractByFile[fact?.file ?? ''];
    const tagContract = contract ?? fact?.propsContract;
    if (tagContract !== undefined) {
      propsContractByTag[tag] = tagContract;
    }
  }
  const componentsWithTags = livenessFacts.map((fact) => {
    const tag = tagByFile.get(fact.file) ?? fact.generatedTag;
    const propsContract = callSiteLedger.propsContractByFile[fact.file] ?? fact.propsContract;
    return {
      ...fact,
      ...(tag === undefined ? {} : { tagName: tag, generatedTag: fact.generatedTag ?? tag }),
      ...(propsContract === undefined ? {} : { propsContract }),
    };
  });
  const liveness: IslandManifestLivenessOptions | undefined =
    Object.keys(livenessByTag).length > 0 ||
    livenessFacts.length > 0 ||
    callSiteLedger.callSites.length > 0
      ? {
          byTag: livenessByTag,
          components: componentsWithTags,
          ...(Object.keys(callSiteLedger.callSitesByRoute).length === 0
            ? {}
            : {
                callSitesByRoute: callSiteLedger.callSitesByRoute,
              }),
          ...(Object.keys(propsContractByTag).length === 0 ? {} : { propsContractByTag }),
        }
      : undefined;
  let islandManifestFiles: string[] = [];
  const clientDelivery = phase2.clientOutput?.delivery;
  if (clientDelivery) {
    try {
      islandManifestFiles = await postProcessClientIslandBuild(
        {
          phase3: ctx.phase3,
          islands: clientDelivery.islands,
          clientAssetManifest: clientDelivery.manifest,
          ...(liveness === undefined ? {} : { liveness }),
        },
        clientDelivery.runtimePreloads,
        publicDocuments,
      );
    } catch (error) {
      log.error(`Failed to record client assets: ${error}`);
      throw error;
    }
  }

  return {
    publicDocuments,
    islandManifestFiles,
    viewTransitionStyle,
    speculationHeaders: Boolean(speculationHeaders),
  };
}

/** Finalize: collect build artifacts, validate BuildPlan, and seal publish-manifest.json. */
export function finalizeBuildOutput(
  ctx: OpenElementBuildContext,
  phase1: Phase1Snapshot,
  phase2: ClientStageOutput,
  phase3: SsgStageOutput,
): void {
  log.info('Build complete.');
  const publicFiles = [
    ...phase3.publicDocuments,
    ...(phase2.clientOutput?.files ?? []),
    ...phase3.islandManifestFiles,
    ...(phase3.speculationHeaders ? SPECULATION_FILES : []),
    ...(phase3.viewTransitionStyle ? [phase3.viewTransitionStyle] : []),
  ];
  ctx.buildArtifacts = collectBuildArtifacts(ctx.buildPlan!, publicFiles);
  writeBuildEvidence(ctx.buildPlan!, ctx.buildArtifacts);
  if (!ctx.buildArtifacts.success) {
    throw new Error(`BuildPlan failed: ${ctx.buildArtifacts.errors.join('; ')}`);
  }
  const invokingProject = publishCliProject(phase1.config.plugins);
  writePublishOutput(phase1.outputDir, publicFiles, {
    stable: new Set(phase1.authoredPublicFiles),
    complete: !publishesPartialRecord(),
    invokingProject: invokingProject ?? phase1.config.root,
    rememberOutput: invokingProject !== undefined,
    base: ctx.phase3.base,
    corsOriginConfigured: phase1.options.middleware?.corsOrigin !== undefined,
  });
}

/** Run adapter completion hooks before sealing the public output inventory. */
async function completeAdapters(
  ctx: OpenElementBuildContext,
  phase1: Phase1Snapshot,
  phase3: SsgStageOutput,
  clientFiles: readonly string[],
  wantsLedger = false,
): Promise<{ files: string[]; ledger: BuildLedger | null }> {
  const adapters = orderAdapters(phase1.options.adapters);
  const hasAdapterHooks = adapters.some((adapter) => adapter.onBuildComplete);
  if (!hasAdapterHooks && !wantsLedger) return { files: [], ledger: null };
  const snapshot = () =>
    new Map(
      walkFileEntries(phase1.outputDir).map((file) => [
        file.relativePath,
        createHash('sha256').update(readFileSync(file.absolutePath)).digest('hex'),
      ]),
    );
  const before = snapshot();
  const files = [
    ...phase3.publicDocuments,
    ...clientFiles,
    ...phase3.islandManifestFiles,
    ...(phase3.speculationHeaders ? SPECULATION_FILES : []),
    ...(phase3.viewTransitionStyle ? [phase3.viewTransitionStyle] : []),
  ];
  const artifacts = collectBuildArtifacts(ctx.buildPlan!, files);
  if (!artifacts.success) throw new Error(artifacts.errors.join('; '));
  const measured: BuildLedger = await createBuildLedger(
    artifacts.pages,
    artifacts.clientAssets,
    phase1.outputDir,
    ctx.phase3.base,
  );
  // ADR-0207 §2/§9: every liveness classification (live and static) rides the
  // ledger under `components`; the public `BuildLedger` type stays unchanged
  // (additive runtime metadata for `oe explain`).
  const tagByFile = new Map<string, string>();
  for (const [tag, meta] of Object.entries(ctx.phase1.islandMeta)) {
    const fact = (meta as { liveness?: ComponentLivenessFact }).liveness;
    if (fact !== undefined && !tagByFile.has(fact.file)) tagByFile.set(fact.file, tag);
  }
  const callSiteLedger = componentCallSiteLedger(ctx);
  const ledger = {
    ...measured,
    components: componentLivenessLedger(ctx).map((fact) => {
      const tag = tagByFile.get(fact.file) ?? fact.generatedTag;
      const propsContract = callSiteLedger.propsContractByFile[fact.file] ?? fact.propsContract;
      const componentCallSites = callSiteLedger.callSites.filter(
        (site) => site.file === fact.file || (tag !== undefined && site.tag === tag),
      );
      return {
        ...fact,
        ...(tag === undefined ? {} : { tagName: tag, generatedTag: fact.generatedTag ?? tag }),
        ...(propsContract === undefined ? {} : { propsContract }),
        ...(componentCallSites.length === 0
          ? {}
          : {
              callSites: componentCallSites,
              hydrateOverrides: componentCallSites.filter(
                (site) => site.hydrateExplicit && site.hydrate !== undefined,
              ),
            }),
      };
    }),
    callSites: callSiteLedger.callSites,
    ...(callSiteLedger.warnings.length === 0
      ? {}
      : {
          deprecationWarnings: callSiteLedger.warnings,
        }),
  } as BuildLedger;
  for (const adapter of adapters) await adapter.onBuildComplete?.(ledger, phase1.outputDir);
  const after = snapshot();
  for (const [path, hash] of before) {
    if (after.get(path) !== hash)
      throw new Error(`Adapter changed an existing build output: ${path}`);
  }
  return {
    files: [...after.keys()].filter((path) => !before.has(path)),
    ledger,
  };
}

/** Run the complete Phase 1 → Phase 2 → Phase 3 → Finalize pipeline. */
export async function runBuildPipeline(input: RunBuildPipelineInput): Promise<void> {
  const phase1 = preparePhase1Snapshot(input);
  const phase2 = await runClientStage(input.ctx, phase1, input.compilerProject);
  const phase3 = await runSsgStage(input.ctx, phase1, phase2, input.compilerProject);
  const ledgerOption = phase1.options.ledger;
  const wantsLedger = ledgerOption !== undefined && ledgerOption !== false;
  const adapterResult = await completeAdapters(
    input.ctx,
    phase1,
    phase3,
    phase2.clientOutput?.files ?? [],
    wantsLedger,
  );
  const ledgerFiles: string[] = [];
  if (wantsLedger && adapterResult.ledger !== null) {
    const target =
      ledgerOption === true
        ? join(phase1.outputDir, 'oe-ledger.json')
        : resolve(phase1.config.root || process.cwd(), String(ledgerOption));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, `${JSON.stringify(adapterResult.ledger, null, 2)}\n`, 'utf8');
    const outputRelative = relative(phase1.outputDir, target);
    if (!outputRelative.startsWith('..') && !outputRelative.startsWith('/')) {
      ledgerFiles.push(outputRelative);
    }
  }
  finalizeBuildOutput(input.ctx, phase1, phase2, {
    ...phase3,
    publicDocuments: [...phase3.publicDocuments, ...adapterResult.files, ...ledgerFiles],
  });
}
