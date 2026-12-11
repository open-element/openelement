// Module split (ADR-0189): this module owns the client build's MANIFESTS stage — the post-build joins: emitted chunks and element-runtime guards, the client asset manifest, activation URLs, the document stylesheet, the authored-sheet asset map and utility-tag join, the component stylesheet and the style-only JS drop. It is one post-processing pass over one build's outputs, so the joins stay together; the boundary is that it only reads the build result and ctx — it never runs the bundler.
/**
 * @openelement/router - CLI: Client Island Build — manifest and asset joins
 *
 * Extracted from `cli/build-client.ts` (1698 lines) by the Alpha18 size pass:
 * the build stage is unchanged, only its module boundary moved.
 */
import { existsSync, readFileSync, realpathSync } from 'node:fs';
import { rm } from 'node:fs/promises';
import { join, resolve } from 'pathe';
import { build as viteBuild } from 'vite';
import { createLogger } from '@openelement/element';
import { closedIslandSource } from '../vite/internal/ssg/document-island-source.ts';
import { resolveIslandDeliveryTags } from '../vite/internal/ssg/delivery.ts';
import { admittedTailwindDeclarations } from '../vite/internal/ssg/island-scanner.ts';
import type { ClientAssetManifest } from '@openelement/protocol/client-assets';
import { stableModuleId } from '@openelement/compiler';
import { styleRequestModuleId } from '../vite/internal/style-requests.ts';
import { buildError, ClientAssetErrorCode } from '../internal/error-codes.ts';
import {
  buildClientAssetManifest,
  collectClientBuildChunks,
  findClientEntryStyles,
  readViteClientManifest,
} from '../vite/client-asset-manifest.ts';
import {
  collectElementRuntimeChunks,
  elementRuntimePreloads,
  requireEntryStaticGraphFreeOfRuntime,
} from '../vite/internal/element-runtime-chunk.ts';
import { requireViteHelperChunk } from '../vite/internal/vite-helper-chunk.ts';
import {
  islandStyleDeclarations,
  islandStyleScopeTag,
} from '../vite/internal/island-style-declarations.ts';
import {
  setClientIslandStyleAssets,
  setClientIslandUtilityTags,
} from '../vite/internal/island-style-build-assets.ts';
import { findBuildWorkspaceRootOrUndefined } from '../vite/workspace-alias.ts';
import { VITE_CLIENT_MANIFEST } from '../vite/internal/client-output.ts';
import { removeClientDeliveryArtifacts } from './build-client-graph.ts';
import { RESOLVED_CLIENT_ENTRY_ID } from './build-client-plugins.ts';
import type { ClientBuildResult, ClientBuildState } from './build-client-setup.ts';
const log = createLogger('build-client');

/** Run the post-build manifest/asset joins and return the client deliverable. */
export async function finalizeClientBuild(
  state: ClientBuildState,
  outputs: Awaited<ReturnType<typeof viteBuild>>,
): Promise<ClientBuildResult | null> {
  const {
    ctx,
    root,
    outDir,
    clientOutDir,
    clientBase,
    islandEntries,
    selectedPackageDecls,
    entryHasClientJs,
    islandModuleIds,
    styleAssetRecords,
    stylePlan,
    styleIntegration,
    shadowCandidateRegistry,
    componentSheetCandidates,
    activationModules,
    activationFiles,
    clientAssetIslands,
    serializedAlias,
    runtimeState,
  } = state;
  const publicFiles = (Array.isArray(outputs) ? outputs : [outputs]).flatMap((result) =>
    'output' in result
      ? result.output.map((entry) => entry.fileName).filter((name) => !name.startsWith('.vite/'))
      : [],
  );
  log.info('Client bundle built -> ' + clientOutDir);

  const emittedChunks = collectClientBuildChunks(outputs);
  const shipsGeneratedIsland = islandEntries.some(
    (entry) => entry.generatedLane === true && entry.strategy !== 'none',
  );
  const runtimeFiles = collectElementRuntimeChunks(
    emittedChunks,
    runtimeState.identity,
    shipsGeneratedIsland,
  );
  const runtimePreloads = elementRuntimePreloads(emittedChunks, runtimeFiles, clientBase);
  requireViteHelperChunk(emittedChunks);
  if (entryHasClientJs) {
    requireEntryStaticGraphFreeOfRuntime(
      emittedChunks,
      runtimeState.identity,
      RESOLVED_CLIENT_ENTRY_ID,
    );
  }

  // The stylesheet-only placeholder can disappear during bundling. Its CSS
  // still has an asset record, but there's no browser entry to publish.
  const manifestPath = join(clientOutDir, VITE_CLIENT_MANIFEST);
  const viteManifest =
    entryHasClientJs || styleIntegration?.provider.documentDelivery === 'graph-entry'
      ? await readViteClientManifest(manifestPath)
      : {};
  let manifest: ClientAssetManifest | null = null;
  if (entryHasClientJs) {
    // #1471: the client asset manifest — compile-time island identity joined
    // with the build manifest and Rollup module metadata (never output file
    // names). Post-processing and the request-time artifact consume
    // the same record. The island identities
    // travel with it: the map this build's identity pass resolved — declared
    // specifier to actual module id — is what the manifest joins on, and a
    // resolved id the emitted module graph does not carry fails the build.
    // Fails closed: a missing/corrupted manifest, a missing client entry, or
    // an island that cannot be attributed to exactly one emitted module fails
    // Phase 2.
    const assets = buildClientAssetManifest({
      root,
      base: clientBase,
      islands: clientAssetIslands,
      manifestPath,
      viteManifest,
      chunks: emittedChunks,
      resolvedIslandModuleIds: islandModuleIds,
      styleFileNames: [...styleAssetRecords.values()].map((record) => record.fileName),
    });

    const generatedSpecifiers = new Set(
      islandEntries
        .filter((entry) => entry.generatedLane && !entry.isPackage)
        .map((entry) => entry.modulePath),
    );
    // An application alias can redirect even a framework-looking import.
    const hasSourceAlias = serializedAlias.some(({ find }) =>
      ['@openelement/element', '@openelement/router'].some((source) =>
        typeof find === 'string'
          ? source === find || source.startsWith(find + '/')
          : new RegExp(find).test(source),
      ),
    );
    const potentialHosts = (specifier: string): readonly string[] | undefined => {
      if (hasSourceAlias || !generatedSpecifiers.has(specifier)) return undefined;
      const moduleId = islandModuleIds.get(specifier);
      if (!moduleId || !existsSync(moduleId)) return undefined;
      const source = readFileSync(moduleId, 'utf8');
      const tags = closedIslandSource(source, moduleId);
      if (!tags || tags.some((tag) => !Object.hasOwn(assets.islands, tag))) {
        return undefined;
      }
      return tags;
    };

    const activationUrls = new Set<string>();
    for (const [id, activation] of activationModules) {
      const emitted = activationFiles.get(id);
      if (
        emitted === undefined ||
        !emittedChunks.some(
          (chunk) => chunk.fileName === emitted.file && chunk.facadeModuleId === '\0' + id,
        )
      ) {
        throw buildError(
          ClientAssetErrorCode.ISLAND_UNMAPPED,
          `No emitted activation module for ${activation.tags.join(', ')}`,
        );
      }
      const children = potentialHosts(activation.modulePath);
      const file = `${clientBase}client/${emitted.file}`;
      activationUrls.add(file);
      for (const tag of activation.tags) {
        assets.islands[tag]!.activation = {
          file,
          ...(emitted.css.length === 0 ? {} : { css: emitted.css }),
          ...(activation.media === undefined ? {} : { media: activation.media }),
          ...(children === undefined ? {} : { children }),
        };
      }
    }

    assets.shared = assets.shared.filter((url) => !activationUrls.has(url));

    manifest = assets;
  }

  // The document stylesheet (S lane): the client entry chunk's emitted CSS
  // files, read from the same manifest the asset manifest consumes — or, for
  // an engine that generates its own sheet, the asset this build emitted
  // directly. Fail closed either way: a declared entry that emitted no
  // stylesheet would ship pages styled by nothing, silently.
  if (stylePlan && styleIntegration) {
    if (styleIntegration.provider.documentDelivery === 'generated') {
      const fileName = styleIntegration.documentRecord?.fileName;
      if (fileName === undefined) {
        throw buildError(
          ClientAssetErrorCode.STYLESHEET_MISSING,
          `The ${stylePlan.provider} style entry is enabled but the client build emitted no ` +
            'document stylesheet — the engine compiled no CSS for the declared sources, ' +
            'candidates or preflight layers. A missing document sheet is a build defect, ' +
            'never a silently unstyled page.',
        );
      }
      ctx.clientStyleAssets = [fileName];
    } else {
      ctx.clientStyleAssets = findClientEntryStyles(viteManifest, manifestPath, {
        root,
        chunks: emittedChunks,
      });
      if (ctx.clientStyleAssets.length === 0) {
        throw buildError(
          ClientAssetErrorCode.STYLESHEET_MISSING,
          `The ${stylePlan.provider} style entry is enabled but the client build emitted no ` +
            `document stylesheet (manifest: ${manifestPath}) — the generated entry imports ` +
            `${styleIntegration.provider.documentSheetModule}, so a missing CSS asset is a ` +
            'build defect, never a silently unstyled page',
        );
      }
    }
    log.info(
      `${stylePlan.provider} document stylesheet emitted: ${ctx.clientStyleAssets.join(', ')}`,
    );
  }

  // The authored sheets' emitted files (S5-C): the SSR adapter declares each
  // as an external resource instead of inlining the bytes.
  ctx.clientStyleAssetFiles = new Map(
    [...styleAssetRecords.entries()].map(([key, record]) => [key, record.fileName]),
  );

  // M09-2e / #1803 shadow links + Alpha16 retained stylesheet delivery: join EVERY admitted
  // generated island's declared sheets to the client asset this build
  // emitted. The join is the ONE check that a declared link and the emitted
  // bytes agree — a declared sheet with no emitted asset fails the build
  // closed here, before any consumer can point at a missing resource. One
  // map, two consumers of the SAME plan: a shadow root's DSD template declares
  // its links (task4's channel), and a LIGHT root's sheet feeds the per-route
  // document fact (route-style-links.ts, seeded into the existing head
  // `styleLinks` sink). Delivery aliases are recorded too, because a page's
  // JSX may reference the delivered alias tag rather than the primary one.
  const islandStyleAssets = new Map<string, string[]>();
  for (const declaration of islandStyleDeclarations(ctx)) {
    const urls: string[] = [];
    const joinedSheets = new Set<string>();
    for (const specifier of declaration.specifiers) {
      // The declared sheet's asset is joined by its registry KEY, not by
      // importer attribution: a shadow edge is keyed by its sheet file, so a
      // sheet shared with a class island's authored import carries ONE
      // registry entry under whichever importer registered last — the
      // per-importer request list cannot be the join for a shared sheet
      // (open-dialog and open-dropdown share overlay-recipe.css). The
      // emitted asset is per key (content-addressed per sheet file), so the
      // declaration → asset join recomputes the same key the registration
      // used and reads the emission state directly.
      const key = styleRequestModuleId(
        declaration.moduleId,
        specifier,
        islandStyleScopeTag(declaration),
      );
      const emitted = ctx.clientStyleAssetFiles.get(key);
      if (emitted === undefined) {
        throw buildError(
          ClientAssetErrorCode.STYLESHEET_MISSING,
          `Generated ${declaration.root} island <${declaration.tagName}> declares ` +
            `openElement.styles "${specifier}" but the client build emitted no ` +
            'stylesheet asset for it. A declared sheet is never silently dropped: fix the ' +
            'stylesheet edge or remove the declaration.',
        );
      }
      if (!joinedSheets.has(key)) {
        joinedSheets.add(key);
        urls.push(`${clientBase}client/${emitted}`);
      }
    }
    if (urls.length !== declaration.specifiers.length) {
      throw buildError(
        ClientAssetErrorCode.STYLESHEET_MISSING,
        `Generated ${declaration.root} island <${declaration.tagName}> declares ` +
          `${declaration.specifiers.length} stylesheet(s) but joined ` +
          `${urls.length} sheet file(s); a duplicated declared specifier cannot be ` +
          'told apart from its sibling, and the style plan and the declaration disagree.',
      );
    }
    if (urls.length === 0) {
      throw buildError(
        ClientAssetErrorCode.STYLESHEET_MISSING,
        `Generated ${declaration.root} island <${declaration.tagName}> is styled but ` +
          'produced no stylesheet URL; an unstyled island must not be rendered silently.',
      );
    }
    const meta = ctx.phase1.islandMeta[declaration.tagName] as
      | { tags?: readonly string[]; tagNames?: readonly string[] }
      | undefined;
    // The delivered tag set is the sidecar's own one-to-many list through the
    // ONE resolver (primary tag when the sidecar declares no aliases), so a
    // consumer that looks up the delivered tag never misses the sheet.
    for (const tag of resolveIslandDeliveryTags(
      declaration.tagName,
      meta?.tags,
      meta?.tagNames,
      declaration.tagName,
    )) {
      if (islandStyleAssets.has(tag)) continue;
      islandStyleAssets.set(tag, urls);
    }
  }
  setClientIslandStyleAssets(ctx, islandStyleAssets);

  // P-1b (2026-11-21): a generated shadow island's class tokens compile into
  // the build's ONE shared component stylesheet, and its DSD template must link
  // that sheet in addition to its authored `styles` assets — the class lane does
  // the same by construction, and without this a migrated shadow component
  // paints unstyled. The registry is the authority for "this module's tokens
  // reached the component sheet".
  // The registry is keyed by the bundler's absolute module id while the island
  // declaration records the SCAN's spelling of the same file; both are the same
  // module, so the lookup tries the declaration's spelling AND its real path
  // (the same fallback `islandStyleDeclarationFor` documents) instead of
  // assuming one root spelling.
  const moduleHasCandidates = (declaration: { moduleId: string }): boolean => {
    // The discovery pass registers with the compiler's STABLE module id; the
    // declaration records the scan's absolute path (and a symlinked root can
    // spell it differently). Normalizing the declaration through the same
    // function is what makes the two spellings one key.
    if (shadowCandidateRegistry.forModule(declaration.moduleId).length > 0) return true;
    try {
      return (
        shadowCandidateRegistry.forModule(
          stableModuleId(
            realpathSync(declaration.moduleId),
            root,
            findBuildWorkspaceRootOrUndefined(root),
          ),
        ).length > 0
      );
    } catch {
      return false;
    }
  };
  setClientIslandUtilityTags(
    ctx,
    new Set([
      ...admittedTailwindDeclarations(ctx.phase1.packageManifests, selectedPackageDecls)
        .filter((fact) => fact.required)
        .map((fact) => fact.tagName),
      ...islandStyleDeclarations(ctx)
        .filter((declaration) => declaration.root === 'shadow' && moduleHasCandidates(declaration))
        .map((declaration) => declaration.tagName),
      // A page-local GENERATED shadow component (P-2) has no island declaration:
      // its `styles` may be empty (TSX-only Tailwind), so the class-candidate
      // registry is the only fact that says "this shadow tree's utilities live in
      // the shared component sheet". Without this row such a component ships an
      // unstyled shadow root — measured on `router-ui-dogfood`'s tailwind probe.
      ...(ctx.phase1.staticComponents ?? [])
        .filter(
          (component) =>
            component.root === 'shadow' &&
            // `modulePath` is the SSR entry's project-relative `/app/...` spelling;
            // the registry is keyed by the compiler's stable id, so the probe's own
            // anchor is applied through the same function the registration used.
            shadowCandidateRegistry.forModule(
              stableModuleId(resolve(root, `.${component.modulePath}`), root),
            ).length > 0,
        )
        .map((component) => component.tagName),
    ]),
  );

  // The component stylesheet (alpha15 S lane): a discovered shadow-candidate
  // set whose entry emitted no CSS would ship unstyled shadow components —
  // fail closed instead. The candidates are THIS build's own discovered facts
  // (defect C: no other build's registry is consulted).
  const discoveredSheetCandidates = componentSheetCandidates();
  if (discoveredSheetCandidates.length > 0) {
    const componentSheetFile = styleIntegration?.componentRecord.fileName;
    if (componentSheetFile === undefined) {
      throw buildError(
        ClientAssetErrorCode.STYLESHEET_MISSING,
        'The compiler admitted class candidates but the client build emitted no ' +
          `component stylesheet — the ${stylePlan?.provider ?? 'style'} compile produced no ` +
          'CSS for the entry',
      );
    }
    ctx.componentStyleSheet = { fileName: componentSheetFile };
    log.info(
      `${stylePlan?.provider ?? 'style'} component stylesheet emitted: ${componentSheetFile} ` +
        `(${discoveredSheetCandidates.length} admitted class candidate(s))`,
    );
  }

  const { printBuildManifest } = await import('../vite/build-manifest.ts');
  const phase2BuildManifest = printBuildManifest({
    root,
    outDir,
    phase: 2,
    budget: ctx.phase3.manifestBudget,
    clientAssets: manifest,
  });
  // Retain the report: Phase 3 reuses its client scan instead of re-reading
  // and re-gzipping the identical final client output (audit S5-04). The
  // zero-client-JS cleanup below removes the emitted islands dir, so a cache
  // taken before it would describe files that no longer exist — leave the
  // cache empty on that path and let Phase 3 scan the final tree.
  if (manifest !== null) ctx.phase2BuildManifest = phase2BuildManifest;

  // S-C2/S-12 (and defect D): an island-free entry emitted no client bundle
  // worth shipping — its generated entry was the placeholder that imports the
  // document stylesheet only. Drop the JS half so the zero-client-JS contract
  // holds exactly as it does on the shortcut paths; every emitted style asset
  // stays (that is the whole point of the pass — including the Tailwind
  // document sheet and the shadow components' sheet), and nothing references
  // the removed files (no island entry exists to be script-tagged).
  if (manifest === null) {
    await rm(join(clientOutDir, 'islands'), { recursive: true, force: true }).catch(() => {});
    // Every style resource this build emitted, not just the authored `.css`
    // edges: an app whose only styles are the Tailwind entries must keep them
    // (the check below decides whether the app owns any style at all).
    const emittedStyleResources =
      styleAssetRecords.size +
      (ctx.clientStyleAssets?.length ?? 0) +
      (ctx.componentStyleSheet === null ? 0 : 1);
    if (emittedStyleResources === 0) {
      // No sheet on any server-rendered root either: this app is the pinned
      // zero-JS shape after all, so leave no trace.
      await removeClientDeliveryArtifacts(root, outDir);
      log.info('No server-rendered style edges - zero client JS output');
      return null;
    }
    log.info(
      `Style-only emission complete: ${emittedStyleResources} style asset(s), zero client JS`,
    );
    return {
      files: publicFiles
        .filter((name) => !name.startsWith('islands/'))
        .map((name) => `client/${name}`),
    };
  }
  return {
    files: publicFiles.map((name) => `client/${name}`),
    delivery: {
      manifest,
      runtimePreloads,
      islands: islandEntries,
    },
  };
}
