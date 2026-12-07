/**
 * Build the package-side island declarations the admission plan consumes:
 * `source: 'package'` tagging, delivery aliases and the compiler-owned generated
 * host identity re-attached from each resolved module.
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'pathe';
import { isJsxModuleId } from '@openelement/compiler';
import { buildError, PackageIslandErrorCode } from '../../../internal/error-codes.ts';
import {
  type GeneratedElementHostIdentity,
  resolveGeneratedElementHost,
} from './generated-element-host-metadata.ts';
import {
  type IslandDeliveryStrategy,
  resolveIslandDeliveryTags,
  validateIslandDeliveryExportNames,
  validateIslandDeliveryTags,
  validateIslandMediaQuery,
  resolveIslandHydrate,
  resolveIslandSsrDsd,
  type DeliveryIslandDecl,
} from './delivery.ts';
import { type HydrationStrategy, type OpenElementPackageManifest } from '../../framework.ts';
import { type IslandDecl } from '@openelement/protocol/ssg';

/**
 * Attach the compiler-owned generated host identity to every package island
 * declaration whose module source resolves.
 *
 * The identity is what the generated entry pairs a tag with (`__registerSsrIsland`
 * writer); a local island gets it from its own source scan, and a package
 * component needs the same carrier even though its declaration comes from a
 * manifest. The compiler is the authority: the declaration supplies the tag and
 * the published root, the module source supplies everything else. A module the
 * host cannot resolve keeps no identity (its own coded failure is reported by
 * the island pipeline) and the entry keeps the class-only bytes.
 */
export function attachPackageIslandHostIdentities(
  declarations: readonly IslandDecl[],
  packageManifests: readonly OpenElementPackageManifest[],
  /**
   * The RESOLVED project root the package specifiers resolve from (Vite's
   * `configResolved` root, or the SSG build root). Node resolution is anchored
   * at `<root>/package.json` — NEVER at `process.cwd()`: a host that keeps its
   * cwd outside the project would resolve a different (or no) copy of the
   * package and silently drop the compiler-owned host identity.
   *
   * Absent means the host supplied no resolved root (a hand-built descriptor in
   * a unit harness): the declarations keep the identity their manifest already
   * published and no filesystem resolution is attempted.
   */
  projectRoot?: string,
): IslandDecl[] {
  const declaredRoots = new Map<string, 'light' | 'shadow' | 'closed' | undefined>();
  for (const pkg of packageManifests) {
    for (const declaration of pkg.declarations) {
      declaredRoots.set(
        declaration.tagName,
        declaration.openElement?.root === 'shadow'
          ? 'shadow'
          : declaration.openElement?.root === 'light'
            ? 'light'
            : undefined,
      );
    }
  }
  if (projectRoot === undefined) return [...declarations];
  const requireFromRoot = createRequire(join(projectRoot, 'package.json'));
  return declarations.map((declaration) => {
    if (declaration.source !== 'package') return declaration;
    const specifier = declaration.modulePath;
    if (specifier === undefined || specifier === '') return declaration;
    let file: string;
    try {
      file = requireFromRoot.resolve(specifier);
    } catch {
      return declaration;
    }
    if (!isJsxModuleId(file)) return declaration;
    let source: string;
    try {
      source = readFileSync(file, 'utf8');
    } catch {
      return declaration;
    }
    const identity = resolveGeneratedElementHost({
      source,
      moduleId: file,
      filePath: file,
      root: declaredRoots.get(declaration.tagName),
      site: { tag: declaration.tagName },
    });
    return { ...declaration, generatedElementHost: identity };
  });
}

/**
 * Build package island declarations from scanned package manifests.
 *
 * Shared implementation for plugin.ts (build-time scan) and
 * entry-descriptor.ts (descriptor build) so both paths apply the same
 * source:'package' tagging and hydrate/ssr/dsd resolution.
 */
export function buildPackageIslandDecls(
  packageManifests: OpenElementPackageManifest[],
  upgradeStrategy?: HydrationStrategy,
): IslandDecl[] {
  const decls: DeliveryIslandDecl[] = packageManifests.flatMap((pkg) =>
    pkg.declarations
      .filter((d) => d.openElement?.module)
      .map((d) => {
        const openElement = d.openElement;
        const modulePath = openElement?.module;
        if (!modulePath) {
          throw buildError(
            PackageIslandErrorCode.MODULE_MISSING,
            `Package manifest declaration "${d.tagName}" is missing openElement.module`,
          );
        }
        const declarationDelivery = d as typeof d & {
          tags?: readonly string[];
          tagNames?: readonly string[];
          exportNames?: Readonly<Record<string, string>>;
        };
        const delivery = openElement as typeof openElement & {
          hydrate?: IslandDeliveryStrategy;
          media?: unknown;
          tags?: readonly string[];
          tagNames?: readonly string[];
          exportNames?: Readonly<Record<string, string>>;
        };
        const tags = resolveIslandDeliveryTags(
          d.tagName,
          declarationDelivery.tags ?? delivery.tags,
          declarationDelivery.tagNames ?? delivery.tagNames,
          d.tagName,
        );
        validateIslandDeliveryTags(tags, d.tagName);
        const exportNames = validateIslandDeliveryExportNames(
          declarationDelivery.exportNames ?? delivery.exportNames,
          tags,
          d.tagName,
        );
        const hydrate = resolveIslandHydrate(
          delivery.hydrate as IslandDeliveryStrategy | undefined,
          upgradeStrategy,
        );
        const media =
          delivery.media === undefined
            ? undefined
            : validateIslandMediaQuery(delivery.media, d.tagName);
        if (hydrate === 'media' && media === undefined) {
          throw buildError(
            PackageIslandErrorCode.MEDIA_WITHOUT_DELIVERY,
            `Package island "${d.tagName}" uses media delivery without media`,
          );
        }
        if (hydrate !== 'media' && media !== undefined) {
          throw buildError(
            PackageIslandErrorCode.DELIVERY_WITHOUT_MEDIA,
            `Package island "${d.tagName}" declares media without media delivery`,
          );
        }
        // A package island whose manifest publishes the compiler's
        // `ssrHostExport` is a GENERATED element, so it must be paired through
        // `__registerSsrIsland` exactly like a local island — otherwise the
        // build registers it as a class, its SSR emits no DSD template, and the
        // client never claims it (the shell then installs no listener at all).
        //
        // The name is the compiler's return-only metadata, published by the
        // package's own manifest generator. Re-deriving it from a `<X>__ssrHost`
        // convention here would be the drift ADR-0182 forbids.
        const ssrHostExport = openElement?.ssrHostExport;
        const generatedElementHost: GeneratedElementHostIdentity | undefined =
          typeof ssrHostExport === 'string' && ssrHostExport.length > 0
            ? { kind: 'producer', component: d.className ?? d.tagName, ssrHostExport }
            : undefined;
        return {
          tagName: d.tagName,
          modulePath,
          isPackage: true,
          source: 'package' as const,
          ...(generatedElementHost === undefined ? {} : { generatedElementHost }),
          // #638: package island chunks dropped `export default`; the client
          // island factory must read the named export (CEM class name) instead.
          exportName: exportNames?.[d.tagName] ?? d.className,
          hydrate,
          ...(media === undefined ? {} : { media }),
          ...(tags.length > 0 ? { tags } : {}),
          ...(exportNames === undefined ? {} : { exportNames }),
          ...resolveIslandSsrDsd(openElement ?? {}),
        };
      }),
  );
  return decls;
}
