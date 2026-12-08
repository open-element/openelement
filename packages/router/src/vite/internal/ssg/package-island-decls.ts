/**
 * Build the package-side island declarations the admission plan consumes:
 * `source: 'package'` tagging, delivery aliases and the compiler-owned
 * generated host identity, resolved by ONE function
 * ({@linkcode resolvePackageIslandGeneratedHost}, V3-M3): the manifest-published
 * fact owns, a source compile answers only when the manifest publishes none.
 */
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { join } from 'pathe';
import { isJsxModuleId } from '@openelement/compiler';
import { buildError, PackageIslandErrorCode } from '../../../internal/error-codes.ts';
import {
  type GeneratedElementHostIdentity,
  readGeneratedElementHost,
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
 * The generated-host facts one package manifest row PUBLISHES: the compiler's
 * return-only `<Name>__ssrHost` name (projected by the package's own manifest
 * generator from its real compiler run) and the CEM class name used as the
 * component label.
 */
export interface PackageIslandHostFacts {
  /** The published `<Name>__ssrHost` entry name, when the package publishes one. */
  readonly ssrHostExport: string | undefined;
  /** The declaration's CEM class name, when the manifest publishes one. */
  readonly componentName: string | undefined;
}

/** Collect each tag's manifest-published generated-host facts. */
function packageIslandHostFacts(
  packageManifests: readonly OpenElementPackageManifest[],
): Map<string, PackageIslandHostFacts> {
  const facts = new Map<string, PackageIslandHostFacts>();
  for (const pkg of packageManifests) {
    for (const declaration of pkg.declarations) {
      facts.set(declaration.tagName, {
        ssrHostExport: declaration.openElement?.ssrHostExport,
        componentName: declaration.className,
      });
    }
  }
  return facts;
}

/** Each tag's authored descriptor root, as the manifest publishes it. */
function packageIslandDeclaredRoots(
  packageManifests: readonly OpenElementPackageManifest[],
): Map<string, 'light' | 'shadow' | 'closed' | undefined> {
  const roots = new Map<string, 'light' | 'shadow' | 'closed' | undefined>();
  for (const pkg of packageManifests) {
    for (const declaration of pkg.declarations) {
      roots.set(
        declaration.tagName,
        declaration.openElement?.root === 'shadow'
          ? 'shadow'
          : declaration.openElement?.root === 'light'
            ? 'light'
            : undefined,
      );
    }
  }
  return roots;
}

/**
 * The ONE resolver for a package island's `generatedElementHost` carrier
 * (V3-M3). Before this function, the manifest fact (`buildPackageIslandDecls`
 * read the published `ssrHostExport`) and a recompiled source verdict
 * (`attachPackageIslandHostIdentities`) each produced the carrier, so the two
 * could disagree — and the conservative single-module compile could overwrite
 * a valid published producer with `lane-refused`.
 *
 * Precedence, one direction only:
 * 1. the manifest-published compiler return value owns the identity — it is
 *    the package's own build fact and the only fact a precompiled package
 *    (shipped as JS) can carry;
 * 2. only when the manifest publishes none, the resolution reads the package's
 *    module source and asks the compiler for the identity (the workspace /
 *    source-package fallback). A module that cannot resolve keeps no identity
 *    (its own coded failure is reported by the island pipeline) and the entry
 *    keeps the class-only bytes.
 */
export function resolvePackageIslandGeneratedHost(input: {
  readonly declaration: { readonly tagName: string; readonly modulePath?: string };
  readonly facts: PackageIslandHostFacts | undefined;
  readonly declaredRoot: 'light' | 'shadow' | 'closed' | undefined;
  /** The resolved project root; undefined means "no filesystem resolution". */
  readonly projectRoot: string | undefined;
}): GeneratedElementHostIdentity | undefined {
  const published = input.facts?.ssrHostExport;
  if (typeof published === 'string' && published.length > 0) {
    return {
      kind: 'producer',
      // The name is the compiler's return-only metadata, published by the
      // package's own manifest generator. Re-deriving it from a
      // `<X>__ssrHost` convention here would be the drift ADR-0182 forbids.
      component: input.facts?.componentName ?? input.declaration.tagName,
      ssrHostExport: published,
    };
  }
  if (input.projectRoot === undefined) return undefined;
  const specifier = input.declaration.modulePath;
  if (specifier === undefined || specifier === '') return undefined;
  let file: string;
  try {
    file = createRequire(join(input.projectRoot, 'package.json')).resolve(specifier);
  } catch {
    return undefined;
  }
  if (!isJsxModuleId(file)) return undefined;
  let source: string;
  try {
    source = readFileSync(file, 'utf8');
  } catch {
    return undefined;
  }
  return resolveGeneratedElementHost({
    source,
    moduleId: file,
    filePath: file,
    root: input.declaredRoot,
    site: { tag: input.declaration.tagName },
  });
}

/**
 * Attach the generated host identity to every package island declaration.
 *
 * `buildPackageIslandDecls` already attached the manifest-published fact; this
 * pass fills ONLY the declarations the manifest left without one, through the
 * same {@linkcode resolvePackageIslandGeneratedHost} resolver (source
 * fallback). An identity is never recomputed over a published one (V3-M3).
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
  const facts = packageIslandHostFacts(packageManifests);
  const declaredRoots = packageIslandDeclaredRoots(packageManifests);
  return declarations.map((declaration) => {
    if (declaration.source !== 'package') return declaration;
    if (readGeneratedElementHost(declaration) !== undefined) return declaration;
    const identity = resolvePackageIslandGeneratedHost({
      declaration,
      facts: facts.get(declaration.tagName),
      declaredRoot: declaredRoots.get(declaration.tagName),
      projectRoot,
    });
    return identity === undefined
      ? declaration
      : { ...declaration, generatedElementHost: identity };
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
  const packageIslandHostFactsMap = packageIslandHostFacts(packageManifests);
  const declaredRoots = packageIslandDeclaredRoots(packageManifests);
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
        // The carrier comes from the ONE package-island resolver (V3-M3); here
        // only the manifest tier can answer (no resolved project root), and
        // attachPackageIslandHostIdentities fills a missing fact from source.
        const tagFacts = packageIslandHostFactsMap.get(d.tagName);
        const generatedElementHost = resolvePackageIslandGeneratedHost({
          declaration: { tagName: d.tagName, modulePath },
          facts: tagFacts,
          declaredRoot: declaredRoots.get(d.tagName),
          projectRoot: undefined,
        });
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
