/**
 * @openelement/router - Build plugin
 * Build produces only static files; islands are the only JS. API routes
 * deploy separately.
 *
 * closeBundle writes metadata to ctx, then triggers Phase 2 (client) and
 * Phase 3 (SSG), in that order (#1471).
 * No globalThis bridge - ctx stays in createOpenPlugin() closure scope throughout.
 */

import { existsSync, realpathSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import type { Plugin, ResolvedConfig } from 'vite';
import type { FrameworkOptions } from './framework.ts';
import type { SsgBehaviorOptions } from '@openelement/protocol/ssg';
import type { ClientAssetManifest } from '@openelement/protocol/client-assets';
import { serializeClientAssetsModule } from '@openelement/protocol/client-assets';
import type { OpenElementBuildContext } from './build-context.ts';
import type { CompilerProject } from './internal/compiler-project.ts';
import type { ModuleWalkResolver } from './internal/module-graph-walk.ts';
import { basename, dirname, join, normalize, resolve } from 'pathe';
import { createLogger } from '@openelement/element';
import { stylePlanForApp } from './internal/style-plan.ts';
import { stylesheetLinkTag } from './head-injection.ts';
import { DEFAULT_OUT_DIR } from './internal/paths.ts';
import { RESOLVED_BUILD_TRIGGER_ID, VIRTUAL_BUILD_TRIGGER_ID } from './plugin-virtual-modules.ts';

const log = createLogger('build');

function canonicalizeBuildDir(dir: string): string {
  const abs = resolve(dir);
  if (existsSync(abs)) return normalize(realpathSync(abs));
  const parent = dirname(abs);
  return parent === abs ? abs : join(canonicalizeBuildDir(parent), basename(abs));
}

function extractInputSpecifiers(input: unknown): string[] {
  if (typeof input === 'string') return [input];
  if (Array.isArray(input)) return input.filter((item): item is string => typeof item === 'string');
  if (input && typeof input === 'object') {
    return Object.values(input).filter((item): item is string => typeof item === 'string');
  }
  return [];
}

function collectDeclaredInputPaths(config: ResolvedConfig, root: string): Set<string> {
  const raw = [
    ...extractInputSpecifiers(config.build.rollupOptions?.input),
    ...extractInputSpecifiers(
      (config.build as { rolldownOptions?: { input?: unknown } }).rolldownOptions?.input,
    ),
  ];
  const declared = new Set<string>();
  for (const specifier of raw) {
    if (specifier === VIRTUAL_BUILD_TRIGGER_ID || specifier === RESOLVED_BUILD_TRIGGER_ID) {
      continue;
    }
    declared.add(canonicalizeBuildDir(resolve(root, specifier)));
  }
  return declared;
}

interface BundleChunkLike {
  type: 'chunk';
  facadeModuleId?: string | null;
  imports?: string[];
  dynamicImports?: string[];
  sourcemapFileName?: string | null;
  viteMetadata?: {
    importedCss?: Iterable<string>;
    importedAssets?: Iterable<string>;
  };
}

interface BundleAssetLike {
  type: 'asset';
  originalFileNames?: string[];
  source?: string | Uint8Array;
}

type BundleItemLike = BundleChunkLike | BundleAssetLike;

function collectDeclaredBundleClosure(
  declaredInputs: ReadonlySet<string>,
  root: string,
  bundle: Readonly<Record<string, BundleItemLike>>,
): string[] {
  if (declaredInputs.size === 0) return [];
  const admitted = new Set<string>();
  const queue: string[] = [];
  const enqueue = (fileName: string | null | undefined): void => {
    if (!fileName || admitted.has(fileName) || !(fileName in bundle)) return;
    if (
      fileName.startsWith('.vite/') ||
      fileName.startsWith('client/') ||
      fileName.startsWith('island-manifests/')
    ) {
      return;
    }
    admitted.add(fileName);
    queue.push(fileName);
  };

  for (const [fileName, item] of Object.entries(bundle)) {
    if (item.type === 'chunk') {
      if (
        item.facadeModuleId &&
        declaredInputs.has(canonicalizeBuildDir(resolve(root, item.facadeModuleId)))
      ) {
        enqueue(fileName);
      }
    } else if (
      item.originalFileNames?.some((orig) =>
        declaredInputs.has(canonicalizeBuildDir(resolve(root, orig))),
      )
    ) {
      enqueue(fileName);
    }
  }

  while (queue.length > 0) {
    const current = queue.pop()!;
    const item = bundle[current];
    if (!item) continue;
    if (item.type === 'chunk') {
      for (const dep of item.imports ?? []) enqueue(dep);
      for (const dep of item.dynamicImports ?? []) enqueue(dep);
      enqueue(item.sourcemapFileName);
      enqueue(`${current}.map`);
      for (const css of item.viteMetadata?.importedCss ?? []) enqueue(css);
      for (const asset of item.viteMetadata?.importedAssets ?? []) enqueue(asset);
    } else if (current.endsWith('.css') && item.source !== undefined) {
      const cssText =
        typeof item.source === 'string' ? item.source : Buffer.from(item.source).toString('utf8');
      for (const [otherName, other] of Object.entries(bundle)) {
        if (
          other.type === 'asset' &&
          (other.originalFileNames?.length ?? 0) > 0 &&
          cssText.includes(basename(otherName))
        ) {
          enqueue(otherName);
        }
      }
    }
  }

  return [...admitted];
}

/** Phase 2: client island bundle. Shared by the SPA and SSG closeBundle paths. */
async function runClientIslandBuild(
  ctx: OpenElementBuildContext,
  resolve: ModuleWalkResolver,
  project?: CompilerProject,
) {
  log.info('[2/3] Client island build...');
  try {
    const { buildClient } = await import('../cli/build-client.ts');
    const result = await buildClient(ctx, project, { resolve });
    ctx.clientAssetManifest = result.manifest;
    ctx.markComplete(2);
    log.info('[2/3] Client island build - complete');
    return result;
  } catch (error) {
    log.error(`[2/3] Client island build - FAILED: ${error}`);
    throw error;
  }
}

/**
 * Write the structured client asset manifest for the request-time server
 * entry. dist/server/index.js imports the module at startup and hands the
 * client entry URL to the SSR entry (__setRequestTimeClientScript), so
 * request-time HTML embeds the same island client script at render time the
 * SSG render pass embedded into the static pages. The module is pure
 * structured manifest data (#1471) — no injection logic. No-op for
 * pure-static builds (no request-time server entry was emitted).
 */
export function writeRequestTimeClientAssets(
  ctx: OpenElementBuildContext,
  manifest: ClientAssetManifest,
): void {
  const root = ctx.phase3.root || process.cwd();
  const outDir = ctx.phase3.outDir || DEFAULT_OUT_DIR;
  const serverIndex = join(root, outDir, 'server', 'index.js');
  if (!existsSync(serverIndex)) return;
  writeFileSync(
    join(root, outDir, 'server', 'client-assets.js'),
    serializeClientAssetsModule(manifest),
    'utf8',
  );
  log.info(`Request-time client assets recorded: ${manifest.entry}`);
}

/** Vite plugin: writes build metadata to ctx, then runs Phase 2 + Phase 3 */
export function buildPlugin(
  options: FrameworkOptions & { allowHeadExtrasScripts?: boolean; ssg?: SsgBehaviorOptions } = {},
  ctx?: OpenElementBuildContext,
  compilerProject?: CompilerProject,
): Plugin {
  let config: ResolvedConfig;
  let failed = false;
  let phase1Files = new Set<string>();

  return {
    name: 'open:build',

    configResolved(resolvedConfig) {
      config = resolvedConfig;
      phase1Files = new Set();
    },

    async buildStart() {
      failed = false;
      // A production build replaces the public output a previous record
      // describes. Drop that record NOW, before any phase rewrites dist: while
      // the build runs — and if it fails half-way — no consumer may verify
      // (and publish) the previous snapshot. The pipeline's final producer
      // writes the one new record at the end (closeBundle).
      if (!config || config.command !== 'build') return;
      const { invalidatePublishOutput } = await import('./internal/publish-manifest.ts');
      const root = config.root || process.cwd();
      const outDir = options.build?.outDir || DEFAULT_OUT_DIR;
      invalidatePublishOutput(join(root, outDir));
    },

    generateBundle: {
      order: 'post',
      handler(outputOptions, bundle) {
        const root = config.root || process.cwd();
        const targetDir = canonicalizeBuildDir(
          resolve(root, options.build?.outDir || config.build.outDir || DEFAULT_OUT_DIR),
        );
        if (
          outputOptions.dir &&
          canonicalizeBuildDir(resolve(root, outputOptions.dir)) !== targetDir
        ) {
          return;
        }
        const declaredInputs = collectDeclaredInputPaths(config, root);
        for (const name of collectDeclaredBundleClosure(
          declaredInputs,
          root,
          bundle as unknown as Readonly<Record<string, BundleItemLike>>,
        )) {
          phase1Files.add(name);
        }
      },
    },

    buildEnd(error) {
      if (error) failed = true;
    },

    async closeBundle(error) {
      const emittedPhase1Files = phase1Files;
      phase1Files = new Set();
      // Vite 8 may close again without the error after Rolldown closes a failed
      // build. Both calls must leave the original failure in charge.
      if (error) failed = true;
      if (config.command !== 'build' || failed) return;

      if (!ctx) {
        log.warn('open:build skipped Phase 2/3 because no OpenElementBuildContext was provided.');
        return;
      }

      // The dev server uses the same plugin list, but it never finalizes build output.
      const [
        { collectBuildArtifacts, createProductionBuildPlan, writeBuildEvidence },
        { postProcessClientIslandBuild },
        { readSsgOutputManifest },
        { authoredPublicPaths, isReservedPublicPath, publishesPartialRecord, writePublishOutput },
        { publishCliProject },
      ] = await Promise.all([
        import('./build-plan.ts'),
        import('./internal/ssg/build-postprocess.ts'),
        import('./internal/ssg/output-manifest.ts'),
        import('./internal/publish-manifest.ts'),
        import('./internal/publish-invocation.ts'),
      ]);

      // Serialize SSR noExternal patterns (RegExp -> marker objects)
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

      // --- Write to OpenElementBuildContext ----------
      ctx.populatePhase3(
        options,
        config,
        ssrNoExternal as (string | { __type: 'RegExp'; source: string; flags: string })[],
      );

      const totalIslands =
        (ctx.phase1.islandTagNames?.length || 0) + (ctx.phase1.packageIslandDecls?.length || 0);

      log.info('Phase 1 complete - build inputs collected');

      ctx.markComplete(1);
      ctx.buildPlan = createProductionBuildPlan(ctx);

      // Phase 2 (client bundle) runs BEFORE Phase 3 (SSG) (#1471): the SSG
      // render pass and the request-time artifact then carry the final
      // client asset addresses from the Phase 2 build manifest. SSG needs
      // only Phase 1 facts — it renders HTML from the SSR bundle and the
      // Phase 1 metadata in ctx, and buildSSG hands the manifest's entry URL
      // to the SSR bundle so every rendered page embeds the final script
      // tag at document time (#1471, S4b).
      const ssgIslandTagNames = [...(ctx.phase1.islandTagNames ?? [])];
      const ssgIslandFiles = [...(ctx.phase1.islandFiles ?? [])];
      const hasEnhancedForms = (ctx.phase1.cachedRoutes ?? []).some(
        (route) => route.type === 'page' && route.hasEnhancedForms === true,
      );
      // The style entry (alpha15 S lane; demand is DECLARED): the pipeline
      // exists when the application declares it OR an admitted package
      // declaration requires/offers it — so a declared requirement is itself a
      // reason to run Phase 2 even when the app carries no islands, and which
      // ENGINE compiles it is the application's own declaration.
      const stylePlan = stylePlanForApp(
        ctx,
        ctx.phase3.root || process.cwd(),
        options.tailwind,
        options.unocss,
      );
      // S-C2/S-12: an app whose components are all server-rendered (no islands,
      // no enhanced forms, no style entry) still needs Phase 2 — the client build
      // is the ONE owner of the emitted style assets, and a server-rendered
      // component's authored `.css` edge is declared by the SSR build as a URL
      // (the inline fallback retired with S-C1.4). Without this term such an
      // app skipped Phase 2 entirely and Phase 3 failed closed on every one of
      // its sheets. buildClient's own shortcuts keep the "zero client JS"
      // contract: it runs the emission stage and removes the delivery
      // artifacts when the app turned out to own no sheet at all.
      const hasServerRenderedPages = (ctx.phase1.cachedRoutes ?? []).some(
        (route) => route.type === 'page',
      );
      // The reachability stage resolves every authored specifier through THIS
      // hook's bundler resolver — the same resolution the SSR build gave the
      // route/layout modules it is about to render (RK-11).
      const clientOutput =
        totalIslands > 0 || hasEnhancedForms || stylePlan || hasServerRenderedPages
          ? await runClientIslandBuild(
              ctx,
              {
                resolve: (specifier, importer) =>
                  this.resolve(specifier, importer) as ReturnType<ModuleWalkResolver['resolve']>,
              },
              compilerProject,
            )
          : undefined;

      // The document stylesheet: Phase 2 emitted it (content-hashed, in
      // dist/client/assets/). Point the head artifact at it BEFORE Phase 3
      // renders — the SSG pages and the request-time server bundle both bake
      // `headExtras` at their own build step, so the link lands in every
      // render channel from one serialization. Fail closed: a declared entry
      // with no emitted stylesheet already failed in buildClient.
      if (stylePlan) {
        if (ctx.clientStyleAssets.length === 0) {
          throw new Error(
            `[${stylePlan.provider}] the style entry is enabled but Phase 2 recorded no document ` +
              'stylesheet — the client build either did not run or emitted no CSS for the entry',
          );
        }
        const base = ctx.phase3.base || '/';
        const links = ctx.clientStyleAssets
          .map((file) => stylesheetLinkTag(`${base}client/${file}`))
          .join('\n  ');
        ctx.phase3.headExtras = [ctx.phase3.headExtras, links].filter(Boolean).join('\n  ');
      }

      log.info('[3/3] Static site generation...');
      try {
        const { buildSSG } = await import('../cli/build-ssg.ts');
        await buildSSG(
          {
            routes: ctx.phase1.cachedRoutes,
            islandTagNames: ssgIslandTagNames,
            islandFiles: ssgIslandFiles,
            islandMeta: ctx.phase1.islandMeta,
            staticComponents: ctx.phase1.staticComponents,
            // The SSG fallback scan (only reached when Phase 1 supplied no
            // static components) uses this build's own resolver, so its
            // reachability matches Phase 1's — never a narrower walk.
            resolve: {
              resolve: (specifier, importer) =>
                this.resolve(specifier, importer) as ReturnType<
                  import('./internal/module-graph-walk.ts').ModuleWalkResolver['resolve']
                >,
            },
            packageManifests: ctx.phase1.packageManifests,
            cemClassifications: ctx.phase1.cemClassifications,
            foreignTags: ctx.phase1.foreignTags,
            dynamicRouteFailure: options.ssg?.dynamicRouteFailure,
          },
          ctx,
          compilerProject,
        );
        ctx.markComplete(3);
        log.info('[3/3] Static site generation - complete');
      } catch (error) {
        log.error(`[3/3] Static site generation - FAILED: ${error}`);
        throw error;
      }

      let islandManifestFiles: string[] = [];
      // -- Per-page island manifests + record the request-time asset manifest --
      // Runs after Phase 3: the island manifests post-process the rendered
      // pages, and dist/server/client-assets.js overwrites the placeholder
      // the SSG render wrote. The asset URLs come from the Phase 2 client
      // asset manifest (#1471), keyed by compile-time island identity. The
      // script tags themselves needed no post-processing — the Phase 3
      // render pass embedded them at document time.
      if (ctx.isComplete(2)) {
        try {
          const manifest = ctx.clientAssetManifest;
          if (manifest) {
            islandManifestFiles = await postProcessClientIslandBuild(
              ctx,
              clientOutput?.runtimePreloads,
            );
            writeRequestTimeClientAssets(ctx, manifest);
            log.info(`Client scripts rendered from the asset manifest: ${manifest.entry}`);
          } else {
            log.info('No Phase 2 client asset manifest - island manifests skipped');
          }
        } catch (error) {
          log.error(`Failed to record client assets: ${error}`);
          throw error;
        }
      } else {
        log.info('No Phase 2 - island manifests and client assets skipped');
      }

      log.info('Build complete.');
      ctx.buildArtifacts = collectBuildArtifacts(ctx.buildPlan);
      writeBuildEvidence(ctx.buildPlan, ctx.buildArtifacts);
      if (!ctx.buildArtifacts.success) {
        throw new Error(`BuildPlan failed: ${ctx.buildArtifacts.errors.join('; ')}`);
      }
      const outputDir = join(
        ctx.phase3.root || process.cwd(),
        ctx.phase3.outDir || DEFAULT_OUT_DIR,
      );
      const authored =
        config.build.copyPublicDir && config.publicDir && existsSync(config.publicDir)
          ? authoredPublicPaths(config.publicDir)
          : [];
      const { pages, viewTransitionStyle } = readSsgOutputManifest(outputDir);
      const invokingProject = publishCliProject(config.plugins);
      // The one writer. This build is the pipeline's final producer for an
      // application build and seals a complete record; a pipeline that runs
      // further public producers after it (the Site build's Router step, via
      // --publish-partial) stages an INCOMPLETE record that every consumer
      // refuses until that pipeline's final producer re-seals it.
      writePublishOutput(
        outputDir,
        [
          ...authored,
          ...[...emittedPhase1Files].filter((name) => !isReservedPublicPath(name)),
          ...(clientOutput?.files ?? []),
          ...islandManifestFiles,
          ...pages,
          ...(viewTransitionStyle ? [viewTransitionStyle] : []),
        ],
        {
          complete: !publishesPartialRecord(),
          invokingProject: invokingProject ?? config.root,
          rememberOutput: invokingProject !== undefined,
        },
      );
    },
  };
}
