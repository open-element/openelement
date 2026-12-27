/**
 * Island declaration derivation for the generated entry (extracted from
 * entry-descriptor.ts).
 *
 * Re-attaches the compiler-owned generated-host identity to the scanned island
 * meta, derives the local/package/compiler-behavior/page-root island
 * declarations, expands their delivery aliases, builds the SSR admission plan
 * and enforces the M11-2 generated-page-root admission boundaries.
 */

import { normalizeSeparators } from '@openelement/element/internal/build-utils';
import type { IslandDecl, SsrAdmissionPlan } from '@openelement/protocol/ssg';
import type { CompatibilityClassification } from '../../framework.ts';
import type { PageRouteDecl } from '@openelement/protocol/ssg';
import {
  attachPackageIslandHostIdentities,
  buildPackageIslandDecls,
  expandIslandDeliveryDecl,
  resolveIslandHydrate,
  resolveIslandSsrDsd,
} from './island-scanner.ts';
import {
  type IslandDeliveryMeta,
  type IslandDeliveryStrategy,
  resolveIslandDeliveryTags,
  validateIslandDeliveryExportNames,
} from './delivery.ts';
import { compilerBehaviorDeclarations } from './client-admission.ts';
import {
  readGeneratedElementHost,
  type GeneratedElementHostCarrier,
  type GeneratedElementHostIdentity,
} from './generated-element-host-metadata.ts';
import { PageClassificationCode, type PageKindCarrier } from './page-classification.ts';
import { buildError, DescriptorErrorCode } from '../../../internal/error-codes.ts';
import type { EntryDescriptorOptions } from './entry-imports.ts';
import { buildSsrAdmissionPlan } from './ssr-admission-plan.ts';

/** The island facts the descriptor consumes, derived in one place. */
export interface EntryIslandDecls {
  islands: IslandDecl[];
  ssrAdmissionPlan: SsrAdmissionPlan;
  cemClassifications: CompatibilityClassification[];
}

export function buildIslandDecls(
  pageRoutes: PageRouteDecl[],
  options: EntryDescriptorOptions,
  islandsDir: string,
): EntryIslandDecls {
  const islandTagNames = options.islandTagNames || [];
  const islandFiles = options.islandFiles || [];
  const islandMeta = options.islandMeta || {};
  const packageManifests = options.packageManifests || [];
  // --- Islands ---
  // #460: islandsDir comes from user config and islandFiles from scanIslands;
  // both must be POSIX-normalized before they become module specifiers.
  const islandsSpecifierDir = normalizeSeparators(islandsDir);
  // M11 prerequisite consumer: the island scan resolves every local island's
  // compiler-owned generated-host identity onto `islandMeta`
  // (`LocalIslandMeta.generatedElementHost`); this descriptor is the existing
  // internal carrier, so the scan fact is re-attached here through the one
  // typed accessor instead of stopping at the scan. The public `IslandDecl`
  // protocol type stays unchanged: the identity rides the declaration object
  // as build-only metadata, and `expandIslandDeliveryDecl`'s spread below keeps
  // it on every delivery alias. Nothing consumes it yet — no admission verdict,
  // no registration and no entry codegen — so generated-entry bytes are
  // unchanged.
  const localIslands: Array<IslandDecl & GeneratedElementHostCarrier> = islandTagNames.map(
    (tagName, i) => {
      const meta = islandMeta[tagName];
      const deliveryMeta = (meta ?? {}) as Partial<IslandDecl> &
        IslandDeliveryMeta & {
          hydrate?: IslandDeliveryStrategy;
        };
      const hydrate = resolveIslandHydrate(
        deliveryMeta.hydrate as IslandDeliveryStrategy | undefined,
        options.upgradeStrategy,
      );
      const hasDeliveryTags =
        deliveryMeta.tags !== undefined || deliveryMeta.tagNames !== undefined;
      const deliveryTags = hasDeliveryTags
        ? resolveIslandDeliveryTags(tagName, deliveryMeta.tags, deliveryMeta.tagNames, tagName)
        : undefined;
      const exportNames = validateIslandDeliveryExportNames(
        deliveryMeta.exportNames,
        deliveryTags ?? [tagName],
        tagName,
      );
      const localIsland = {
        tagName,
        modulePath: islandFiles[i]
          ? `/${islandsSpecifierDir}/${normalizeSeparators(islandFiles[i])}`
          : `/${islandsSpecifierDir}/${tagName}.ts`,
        source: 'local',
        ...resolveIslandSsrDsd(deliveryMeta),
        hydrate,
        ...(hydrate === 'media' && deliveryMeta.media !== undefined
          ? { media: deliveryMeta.media }
          : {}),
        ...(deliveryTags === undefined ? {} : { tags: deliveryTags }),
        ...(exportNames === undefined ? {} : { exportNames }),
        reason: meta?.reason,
      } as IslandDecl;
      const generatedElementHost = readGeneratedElementHost(meta);
      return generatedElementHost === undefined
        ? localIsland
        : { ...localIsland, generatedElementHost };
    },
  );

  const packageIslandDecls: IslandDecl[] = attachPackageIslandHostIdentities(
    buildPackageIslandDecls(packageManifests, options.upgradeStrategy),
    packageManifests,
    // The resolved project root anchors Node's resolution of the package
    // specifiers; absent on hand-built descriptors (no cwd fallback).
    options.projectRoot,
  );

  // A generated PAGE ROOT must be SSR-admitted even with zero interaction events:
  // its server artifact is the compiler-emitted host producer, and the route
  // cannot render without it. The classifier already proved the identity
  // (`generatedElementPage`), so this set is a FACT, not an inference.
  const generatedPageRootTags = new Set(
    pageRoutes
      .map(
        (route) =>
          (route as PageRouteDecl & PageKindCarrier).generatedElementPage?.tagName as
            | string
            | undefined,
      )
      .filter((tag): tag is string => tag !== undefined),
  );
  const compilerBehaviorIslands = compilerBehaviorDeclarations(
    options.staticComponents ?? [],
    options.upgradeStrategy,
    generatedPageRootTags,
  );
  // A generated PAGE ROOT that no earlier pass recorded still has to be SSR-admitted:
  // it renders through its compiler-emitted host producer, exactly like an island. An
  // `.mdx` route is that case — its module is VIRTUAL, so the island scan and the
  // static-component scan (both file-system walks) never see it, while the classifier
  // resolves it from the declared-tag scan that now lowers the source itself. The
  // classifier's verdict is the fact; this row turns it into the ONE declaration shape
  // the admission plan reads.
  const islandDeclarations: IslandDecl[] = [
    ...localIslands,
    ...compilerBehaviorIslands,
    ...packageIslandDecls,
  ];
  // #1827: a generated PAGE ROOT renders only through the compiler-emitted host
  // producer its classifier proved. A dev descriptor rescan re-reads the page
  // component from disk; while the author is mid-edit that source can be
  // transiently unparseable, and the static-component scan can then only record
  // a DEGRADED row for it — no host export, no page-component marker — even
  // though the classifier's fact still names the producer (a route rescan does
  // not re-derive the declared-tag scan). Consuming the degraded row registered
  // the page root class-only; the dev SSR registry guard then clears the tag's
  // host renderer pair, and every later render fails PROGRAM_MISSING with no
  // recovery path (a component edit never re-derives this descriptor). The
  // classifier's identity is the fact, so re-attach it to the recorded
  // declaration when the scan could not supply it. A healthy scan keeps the
  // static-component row and the emitted entry bytes are unchanged.
  const generatedPageProducers = new Map<
    string,
    Extract<GeneratedElementHostIdentity, { kind: 'producer' }>
  >();
  for (const route of pageRoutes) {
    const generated = (route as PageRouteDecl & PageKindCarrier).generatedElementPage;
    if (generated === undefined || generated.identity.kind !== 'producer') continue;
    if (!generatedPageProducers.has(generated.tagName)) {
      generatedPageProducers.set(generated.tagName, generated.identity);
    }
  }
  if (generatedPageProducers.size > 0) {
    const scannedProducerTags = new Set(
      (options.staticComponents ?? [])
        .filter((component) => component.generatedHostExport !== undefined)
        .map((component) => component.tagName),
    );
    for (let index = 0; index < islandDeclarations.length; index += 1) {
      const declaration = islandDeclarations[index]!;
      const producer = generatedPageProducers.get(declaration.tagName);
      if (producer === undefined) continue;
      if (scannedProducerTags.has(declaration.tagName)) continue;
      if (readGeneratedElementHost(declaration) !== undefined) continue;
      islandDeclarations[index] = {
        ...declaration,
        generatedElementHost: producer,
      } as IslandDecl & GeneratedElementHostCarrier;
    }
  }
  const recordedTags = new Set(islandDeclarations.map((island) => island.tagName));
  const pageRootIslands: IslandDecl[] = pageRoutes.flatMap((route) => {
    const generated = (route as PageRouteDecl & PageKindCarrier).generatedElementPage;
    if (generated === undefined || recordedTags.has(generated.tagName)) return [];
    return [
      {
        tagName: generated.tagName,
        modulePath: (route as { importPath?: string }).importPath ?? `/${route.filePath}`,
        hydrate: options.upgradeStrategy ?? 'idle',
        ssr: true,
        dsd: true,
        authoring: 'basic-element' as const,
        source: 'local' as const,
        reason: 'generated page root (no file-system walk records a virtual module)',
        generatedElementHost: generated.identity,
      } as IslandDecl,
    ];
  });
  islandDeclarations.push(...pageRootIslands);

  const islands: IslandDecl[] = islandDeclarations.flatMap(expandIslandDeliveryDecl);
  const cemClassifications = options.cemClassifications || [];
  const ssrAdmissionPlan = buildSsrAdmissionPlan(
    islandDeclarations,
    cemClassifications,
    options.foreignTags || [],
  );

  // M11-2 bounded admission (temporary boundary): ONE generated island per page
  // route. The page definition attaches the descriptor to the component class
  // object, so two routes importing the same generated island would overwrite
  // each other's page metadata (head/props/error/renderIntent) at module
  // evaluation. Reject at build with the existing coded refusal instead of
  // silently shipping whichever route evaluated last.
  {
    const generatedPageRoutes = new Map<string, string[]>();
    for (const route of pageRoutes) {
      const generated = (route as PageRouteDecl & PageKindCarrier).generatedElementPage;
      if (generated === undefined) continue;
      const paths = generatedPageRoutes.get(generated.tagName);
      if (paths === undefined) generatedPageRoutes.set(generated.tagName, [route.path]);
      else paths.push(route.path);
    }
    for (const [tag, paths] of generatedPageRoutes) {
      if (paths.length < 2) continue;
      throw buildError(
        PageClassificationCode.GENERATED_ELEMENT_PAGE_UNSUPPORTED,
        `[openElement] generated element <${tag}> is the page component of multiple routes ` +
          `(${paths.join(', ')}). A generated page's descriptor is attached to its class by ` +
          'the page definition, so sharing one generated component across routes would make their page ' +
          'metadata overwrite each other. Temporary boundary: one route one generated component — ' +
          'give each page route its own generated island (each route imports its own generated ' +
          'function component).',
      );
    }
  }

  // M11-2 bounded admission: a generated page root renders through the
  // compiler-emitted host producer paired by the entry's island registration,
  // so the island must be SSR-admitted (producer identity was already proven by
  // the classifier) — a `ssr: false` / rejected island cannot serve a page root
  // and is refused explicitly instead of being silently downgraded.
  for (const route of pageRoutes) {
    const generated = (route as PageRouteDecl & PageKindCarrier).generatedElementPage;
    if (generated === undefined) continue;
    if (!ssrAdmissionPlan.renderableTags.includes(generated.tagName)) {
      throw buildError(
        DescriptorErrorCode.MODULE_IMPORT,
        `[openElement] generated page route ${route.path} (${route.filePath}) renders generated ` +
          `element <${generated.tagName}>, but that island is not SSR-admitted in this build ` +
          '(set openElement.ssr: true on the island). A page root needs the compiler-emitted ' +
          'host producer; disabling SSR would leave the page without its server render.',
      );
    }
  }

  return { islands, ssrAdmissionPlan, cemClassifications };
}
