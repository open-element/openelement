/**
 * @openelement/router - CLI: SSG Build
 *
 * SSG rendering + post-processing.
 * Builds a self-contained SSR bundle via viteBuild(ssr:true, noExternal),
 * then imports it to render all pages to static HTML, and post-processes
 * island paths.
 *
 * Library module: exports buildSSG(), invoked from closeBundle() in the
 * open:build plugin (the `oe build` task of a generated project runs the
 * unified multi-phase build). ctx parameter is required (no globalThis
 * fallback).
 */

import { clearStyleRequests } from '../vite/internal/style-requests.ts';
import { normalizePath } from 'vite';
import { join, resolve } from 'pathe';
import { ISLAND_ADMISSION } from '@openelement/protocol/island-admission';
import type { OpenElementBuildContext } from '../vite/build-context.ts';
import { type CompilerProject, compilerProjectOf } from '../vite/internal/compiler-project.ts';
import { elementStyleLinksPlugin } from '../vite/internal/element-style-links.ts';
import { findBuildWorkspaceRootOrUndefined } from '../vite/workspace-alias.ts';
import { clientIslandStyleAssets } from '../vite/internal/island-style-build-assets.ts';
import { islandStyleEntryLinks } from '../vite/internal/ssg/route-style-links.ts';
import { buildPackageIslandDecls } from '../vite/internal/ssg/island-scanner.ts';
import { ssgRender } from '../vite/internal/ssg/index.ts';
import { SsrRenderError } from '@openelement/element/build-utils';
import { createLogger, formatError } from '@openelement/element';
import { createSsgRenderEvidence } from './ssg-render.ts';
import { mdxPlugin } from '../vite/plugin-mdx.ts';
import { quoteGeneratedJavaScriptValue } from '../vite/internal/ssg/codegen-literals.ts';
import { generateCustomElementsPolyfill } from '../vite/internal/ssg/index.ts';
import { compiledElementPlugin, stableModuleId } from '@openelement/compiler';
import {
  collectPackageIslandModuleSites,
  createGeneratedElementSiteResolver,
} from '../vite/generated-element-site.ts';
import type { RecipeModuleIslandSeed } from '../vite/internal/recipe-module-graph.ts';
import {
  createRecipeModuleGraphHost,
  recipeModuleGraphPlugin,
} from '../vite/internal/recipe-module-graph-plugin.ts';
import { serverStyleAssetPlugin } from '../vite/internal/style-assets.ts';
import { resolveViteServerComponentSource } from '../vite/internal/server-component-host.ts';
import { normalizeViteAliases } from '../vite/alias-utils.ts';
import { CHUNK_SIZE_WARNING_LIMIT_KB } from '../vite/internal/paths.ts';
import { finalizePureStaticOutput, ssrBundleImportUrl } from './build-ssg-output.ts';
import { prepareSsgInputs, type BuildSSGOptions } from './build-ssg-prep.ts';

export { buildSsgEntryDescriptor } from './build-ssg-descriptor.ts';
export { finalizePureStaticOutput, ssrBundleImportUrl } from './build-ssg-output.ts';

const VIRTUAL_SSG_ENTRY_ID = 'virtual:open-ssg-entry';
const RESOLVED_SSG_ENTRY_ID = '\0' + VIRTUAL_SSG_ENTRY_ID;

const log = createLogger('build-ssg');

async function buildSSG(
  options: BuildSSGOptions | undefined = {},
  ctx: OpenElementBuildContext,
  project?: CompilerProject,
): Promise<void> {
  const {
    root,
    outDir,
    routesDir,
    islandsDir,
    ssgIslandFiles,
    ssgIslandTagNames,
    ssgIslandMeta,
    componentStyleSheetUrls,
    styledShadowTags,
    utilityRequiredTags,
    ssrRenderableTags,
    ssgEntryCode,
    metadataResolveAlias,
  } = await prepareSsgInputs(options, ctx, project);

  try {
    const { build: viteBuild } = await import('vite');

    // the registry bookkeeping is this build's lifetime; the SSR
    // build's own compiled-element transforms re-register every request the
    // island graph carries.
    clearStyleRequests(ctx);

    // Handle alias - prefer CLI options, then ctx from Phase 1
    const alias = metadataResolveAlias;
    const viteResolveAlias = normalizeViteAliases(alias, root);

    // Build the self-contained SSR bundle via viteBuild + import(): the entry
    // is bundled, not loaded module-by-module.
    // noExternal ensures all dependencies are inlined into a single bundle,
    // so module-level variables are shared across the entire graph.
    const ssrOutDir = join(root, outDir, 'server');
    log.info(`Building SSR bundle -> ${ssrOutDir}`);
    // Client-only islands get stub modules — collect the normalized
    // module ids and the filePath -> tagName map in one pass (#847).
    const clientOnlyIslandIds = new Set<string>();
    const clientOnlyTagMap = new Map<string, string>();
    for (const [tag, meta] of Object.entries(ssgIslandMeta)) {
      if (meta.ssr !== false) continue;
      const file = ssgIslandFiles[ssgIslandTagNames.indexOf(tag)];
      if (!file) continue;
      const moduleId = normalizePath(resolve(root, islandsDir, file));
      clientOnlyIslandIds.add(moduleId);
      clientOnlyTagMap.set(moduleId, tag);
    }

    // Conflict detection: same tag must not be both SSR and client:only.
    const ssrTags = new Set(
      Object.entries(ssgIslandMeta)
        .filter(([, meta]) => meta.ssr !== false)
        .map(([tag]) => tag),
    );
    const conflictTags = [...clientOnlyTagMap.values()].filter((t) => ssrTags.has(t));
    if (conflictTags.length > 0) {
      throw new Error(
        `[openElement] SSR+client:only conflict detected for tags: ${conflictTags.join(', ')}. ` +
          'A tag cannot be both SSR-capable and client:only on the same page.',
      );
    }

    // ADR-0185 D-1/D-2/D-5 (PR2 B4): the SSR half of the cross-module recipe
    // graph. The SSR entry imports the island modules, and an island's emitted
    // module statically imports its child recipe modules — so this build must
    // compile them through the recipe lane and resolve the parent's tags through
    // the same authoritative facts the client half derived. The scan plugin's
    // `buildStart` runs before the first transform, exactly as in the client
    // build; the site resolver is built once and shared by both facts.
    const recipeModuleGraph = createRecipeModuleGraphHost();
    const recipeModuleWorkspaceRoot = findBuildWorkspaceRootOrUndefined(root);
    const generatedElementSite = createGeneratedElementSiteResolver(
      islandsDir,
      // Admission facts for the SSR compile come from the manifest set, not
      // from the client build's delivery narrowing: the generated entry pairs
      // an SSR-admitted package host producer regardless of whether a page uses
      // the tag, so every package module it may import must be admitted here or
      // the import cannot resolve.
      collectPackageIslandModuleSites(buildPackageIslandDecls(ctx.phase1.packageManifests ?? []), {
        root,
        workspaceRoot: recipeModuleWorkspaceRoot,
      }),
      // The same declared-tag provider the client and dev hosts pass (alpha16
      // tag-source slice): the SSR half must lower the very modules the client
      // half compiled, so the source order is shared.
      ctx.phase1.declaredElementTags,
      // An .mdx route's tag derives from its route-relative path, anchored at
      // this build's RESOLVED root (never the process cwd).
      routesDir,
      root,
      ctx,
    );
    const recipeIslandSeeds = (): readonly RecipeModuleIslandSeed[] =>
      ssgIslandTagNames.map((tagName, index) => {
        const file = resolve(root, islandsDir, ssgIslandFiles[index] ?? `${tagName}.ts`);
        const site = generatedElementSite(stableModuleId(file, root, recipeModuleWorkspaceRoot));
        // Same root-kind rule the generated lane's class-candidate
        // registration uses: only an open shadow root reads the component sheet.
        return { file, rootKind: site?.root === 'shadow' ? 'shadow' : 'light' };
      });

    // Keep SSR lowering identical to the outer Vite and client builds;
    // this inline build has its own plugin list. The compiled modules
    // read the same declared style edges through the SSR plugin. The server function
    // component lane (alpha15) rides the same transform: nested
    // composition resolves through the host source resolver and admitted
    // component tags route nested hosts through `__ssr`.
    const compiler = compiledElementPlugin({
      // Linked workspace packages sit outside the project root; without the
      // workspace anchor their absolute ids would land in the source maps.
      workspaceRoot: findBuildWorkspaceRootOrUndefined(root),
      // Route/island sources carry the island delivery policy statement;
      // the compiler admits it only through the injected descriptor.
      resolveServerComponentModule: (specifier, _importer, resolve) =>
        resolveViteServerComponentSource(specifier, resolve),
      // The union the entry's SSR registry carries — renderable islands
      // plus static compiled components (the same union
      // entry-orchestrator binds as the render's ssrRenderableTags), so a
      // function page's nested host rides the expansion a class page's
      // does.
      compiledTags: ssrRenderableTags,
      // The generated Native Custom Element site (M09-1b): the SSR build
      // must lower an admitted island's function default export to the
      // same generated class the client build emits. The SAME closure feeds
      // the recipe graph scan's root-kind facts.
      generatedElementSite,
      // ADR-0185 D-1/D-2 (PR2 B4): the recipe set + parent-side resolver
      // derived from the buildStart scan above; with no islands both stay
      // empty and the lanes keep their pre-slice refusals.
      generatedRecipeModule: (moduleId) => recipeModuleGraph.current?.modules.get(moduleId) ?? null,
      generatedComponentModule: (specifier, importer) =>
        recipeModuleGraph.current?.resolve(specifier, importer) ?? null,
    });
    const mountedProject = compilerProjectOf(compiler);
    if (project !== undefined) mountedProject.adoptProjectFrom(project);

    await viteBuild({
      configFile: false,
      root,
      logLevel: 'error',
      // The SSR bundle is a build-time artifact, not a deployable tree:
      // copying public/ into dist/server would duplicate every static asset
      // under /server/ (observed in www: CNAME, favicon, search-index).
      publicDir: false,
      build: {
        ssr: true,
        outDir: ssrOutDir,
        chunkSizeWarningLimit: CHUNK_SIZE_WARNING_LIMIT_KB,
        rollupOptions: {
          input: { entry: VIRTUAL_SSG_ENTRY_ID },
          // Suppress IMPORT_IS_UNDEFINED for optional route-module exports;
          // the generated code uses typeof checks which correctly handle
          // undefined exports.
          onwarn(warning, warn) {
            if (warning.code === 'IMPORT_IS_UNDEFINED') return;
            warn(warning);
          },
          output: {
            format: 'esm',
            // customElements polyfill must run before ESM imports.
            // Uses Map-backed define()/get(); renderToStringByName() looks up
            // components via customElements.get(tagName) during SSG rendering.
            // The HTMLElement stub is self-contained in @openelement/element.
            banner: generateCustomElementsPolyfill(),
          },
        },
      },
      // The generated SSR entry is a portable deployment artifact. Bundle all
      // runtime dependencies so the deploy target (Node, Workers or Bun via
      // the Nitro mount) never depends on the build machine's module
      // resolution.
      ssr: { noExternal: true },
      // Inject headExtras via Vite define: the generated entry code uses
      // __HEAD_EXTRAS__, replaced at build time. This avoids the Vite SSR
      // AsyncFunction syntax errors that large inline strings (with
      // backticks/${}) cause.
      define: options.headExtras
        ? { __HEAD_EXTRAS__: JSON.stringify(options.headExtras) }
        : { __HEAD_EXTRAS__: '""' },
      oxc: {
        // JSX automatic runtime, same reason as build-client.ts.
        // SSG build also processes .tsx island files for SSR rendering.
        jsx: {
          runtime: 'automatic',
          importSource: '@openelement/element',
        },
      },
      plugins: [
        // The component stylesheet URLs (alpha15 S lane): the generated entry
        // imports this module, which hands the emitted asset addresses to the
        // element runtime before the render pass (and at request-time startup,
        // because the module is bundled into dist/server/index.js).
        elementStyleLinksPlugin(
          componentStyleSheetUrls,
          islandStyleEntryLinks(
            clientIslandStyleAssets(ctx),
            styledShadowTags,
            componentStyleSheetUrls,
            utilityRequiredTags,
          ),
          // A server function page's compiled `render` calls `__ssr` directly and
          // so had no nested-host expander (F16). This is the same admission plan
          // the server-component compile uses, so a tag expandable there is
          // expandable at render time — one fact, one list.
          ssrRenderableTags,
        ),
        // MDX route support must mirror the outer plugin list (plugin.ts),
        // otherwise .mdx routes fail Phase 3 parse (the oxc transform treats
        // them as JS).
        // The routesDir keeps the compiled page tag aligned with the
        // path-derived registration tag the entry uses. The MDX transform
        // emits the compiled page module source, so it must run BEFORE the
        // compiler (both are enforce:'pre'; array order decides).
        // The relative routesDir anchors at the root this build's Vite config
        // resolves (never the process cwd), so a nested `.mdx` route compiles
        // under the same route-relative tag the generated entry registers.
        mdxPlugin({ routesDir }),
        // ADR-0185 D-1/D-2: the same authoritative recipe graph the client build
        // derives, scanned from the SSR build's own island entries and resolver.
        // Mounted before the compiler so its `buildStart` facts are complete
        // before the first transform.
        recipeModuleGraphPlugin({
          root,
          ...(recipeModuleWorkspaceRoot === undefined
            ? {}
            : { workspaceRoot: recipeModuleWorkspaceRoot }),
          host: recipeModuleGraph,
          project: mountedProject,
          islandSeeds: recipeIslandSeeds,
        }),
        compiler,
        // serves the server half of the style edge protocol — the
        // sheet adapter embeds the authored .css file's bytes, the same bytes
        // the client build emitted content-hashed, so the DSD text and the
        // client sheet cannot drift.
        serverStyleAssetPlugin(ctx, {
          files: ctx.clientStyleAssetFiles,
          base: options.base ?? '/',
        }),
        // Virtual SSG entry module
        {
          name: 'open:virtual-ssg-entry',
          resolveId(id) {
            if (id === VIRTUAL_SSG_ENTRY_ID) return RESOLVED_SSG_ENTRY_ID;
          },
          load(id) {
            if (id === RESOLVED_SSG_ENTRY_ID) return ssgEntryCode;
          },
        },
        {
          name: 'open:ssg-client-only-island-stubs',
          enforce: 'pre',
          load(id) {
            const normalized = normalizePath(id.split('?')[0]);
            if (!clientOnlyIslandIds.has(normalized)) return;
            const tagName = clientOnlyTagMap.get(normalized) || 'open-client-only-stub';
            // Client-only stub marker uses an unbranded attribute.
            // SSR outputs <tag-name data-client-only="true"></tag-name>
            // Client runtime imports the real module and upgrades the element.
            return [
              `import { ${ISLAND_ADMISSION.exportName} } from '${ISLAND_ADMISSION.moduleSpecifier}';`,
              `export const tagName = ${quoteGeneratedJavaScriptValue(tagName)};`,
              `export const openElement = ${ISLAND_ADMISSION.exportName}({ ssr: false });`,
              `export default class OpenClientOnlyStub extends HTMLElement {
  connectedCallback() {
    if (!this.hasAttribute('data-client-only')) {
      this.setAttribute('data-client-only', 'true');
    }
  }
}`,
            ].join('\n');
          },
        },
      ],
      resolve: {
        preserveSymlinks: false,
        ...(ctx.phase1.ssrResolveExtensions === undefined
          ? {}
          : { extensions: ctx.phase1.ssrResolveExtensions }),
        ...(viteResolveAlias ? { alias: viteResolveAlias } : {}),
      },
    });
    log.info('SSR bundle built successfully');

    // Load the SSR bundle and run SSG rendering pipeline
    const ssrBundlePath = resolve(ssrOutDir, 'entry.js');
    const module = (await import(ssrBundleImportUrl(ssrBundlePath))) as Record<string, unknown>;

    if (!module.default) {
      throw new SsrRenderError(
        'virtual:open-ssg-entry',
        new Error('Failed to load server entry (no default export)'),
      );
    }

    // #1471: the document renders the client scripts. Phase 2 ran
    // before Phase 3 (client-before-SSG build order), so the client asset
    // manifest's entry URL is final here. Hand it to the entry once — every
    // render channel (the SSG GET handlers, renderRoute, the styled 404)
    // then resolves it into the document and serializes the final script
    // tag at document time. No post-build HTML injection. An empty entry
    // (no client bundle shipped) embeds nothing.
    const setRequestTimeClientScript = (
      module as {
        __setRequestTimeClientScript?: (
          src: string | null | undefined,
          islands?: NonNullable<typeof ctx.clientAssetManifest>['islands'],
          entryPreloads?: readonly string[],
        ) => void;
      }
    ).__setRequestTimeClientScript;
    setRequestTimeClientScript?.(
      ctx.clientAssetManifest?.entry ?? null,
      ctx.clientAssetManifest?.islands,
      ctx.clientAssetManifest?.entryPreloads,
    );
    if (ctx.clientAssetManifest?.entry) {
      log.info(`Client scripts embedded at render time from: ${ctx.clientAssetManifest.entry}`);
    }

    // Delegate to shared ssgRender() - zero Vite dependency from this point
    await ssgRender(
      module as Parameters<typeof ssgRender>[0],
      {
        root,
        outDir,
        base: options.base || '/',
        headExtras: options.headExtras,
        html: options.html,
        middleware: options.middleware,
        islandTagNames: ssgIslandTagNames,
        viewTransition: options.viewTransition,
        speculation: options.speculation as boolean | Record<string, unknown> | undefined,
        dynamicRouteFailure: options.dynamicRouteFailure,
      },
      createSsgRenderEvidence(ctx),
    );

    // #953: the SSR bundle in dist/server is a build-time-only artifact.
    // ssgRender() adds the request-time entry (dist/server/index.js) when the
    // project declares renderIntent 'dynamic' routes or any page exports an
    // action (hybrid static-GET pages still need the server for POST); for a
    // pure-static project nothing under dist/server is deployable, so remove
    // the directory instead of shipping the server bundle to static hosting.
    // finalizePureStaticOutput() is fail-closed: it logs the removal only when
    // the directory is verifiably gone and fails the build otherwise.
    await finalizePureStaticOutput(ssrOutDir);

    log.info('Static site generated -> ' + join(root, outDir));
  } catch (err) {
    const cause = err instanceof Error ? err : new Error(formatError(err));
    throw new SsrRenderError('SSG pipeline', cause);
  }
}

export { buildSSG };
