/**
 * Page-component path resolution for build-time page classification (extracted
 * from page-classification.ts).
 *
 * Resolve a `definePage(...)` argument's specifier to a scanned LOCAL island by
 * module identity: the declared-component map wins over the path convention,
 * then relative/root-relative specifiers are probed against the scanned island
 * files with the same extension list the route scanner uses. A package/alias
 * specifier is outside this build-time fact's reach and resolves to undefined.
 */

import { dirname, join, normalize } from 'pathe';
import type { LocalPageIsland, PageClassificationContext } from './page-classification.ts';

// Mirrors the route scanner's own import-probing list (`IMPORT_EXTENSIONS`);
// the two lists cannot be shared without a module cycle (the scanner imports
// this module), so the bounded probe is stated once here for the page-import
// resolution only.
const PAGE_COMPONENT_EXTENSIONS = ['.tsx', '.ts', '.jsx', '.js'] as const;

/** Strip one trailing extension for the extensionless-specifier comparison. */
function withoutExtension(path: string): string {
  const index = path.lastIndexOf('.');
  const slash = path.lastIndexOf('/');
  return index > slash ? path.slice(0, index) : path;
}

/** Root-relative POSIX spelling without a leading slash (both dirs may be relative or absolute). */
function normalizedPath(value: string): string {
  return normalize(value.replaceAll('\\', '/')).replace(/^\.\//, '');
}

/**
 * The module path of one route file: `routesDir` joined with the route's
 * route-dir-relative file path, POSIX-normalized.
 */
function routeModulePath(routesDir: string, routeFilePath: string): string {
  return normalizedPath(join(routesDir, routeFilePath));
}

/**
 * The declared generated component a `definePage(...)` argument names, resolved
 * by MODULE IDENTITY rather than by islands-dir membership (P-4 fix).
 *
 * The specifier is resolved against the route module's directory to the same
 * project-relative spelling the scan recorded, then looked up in the declared
 * map. A miss falls through to the islands path convention, so a module without a
 * sidecar keeps the pre-fix classification exactly.
 */
function resolveDeclaredComponent(
  specifier: string,
  routePath: string,
  context: PageClassificationContext,
): LocalPageIsland | undefined {
  // A hand-built context (adapter integrations, tests) may predate the declared
  // map; absent means "only the islands view", which is the pre-fix behaviour.
  if (context.declaredComponents === undefined || context.declaredComponents.size === 0) {
    return undefined;
  }
  let base: string;
  if (specifier.startsWith('.')) {
    base = normalizedPath(join(dirname(routePath), specifier));
  } else if (specifier.startsWith('/')) {
    base = normalizedPath(specifier.slice(1));
  } else {
    return undefined;
  }
  const candidates = new Set<string>([base]);
  for (const extension of PAGE_COMPONENT_EXTENSIONS) {
    candidates.add(base + extension);
    candidates.add(`${base}/index${extension}`);
  }
  for (const [moduleId, declared] of context.declaredComponents) {
    if (!candidates.has(moduleId) && !candidates.has(withoutExtension(moduleId))) continue;
    return {
      filePath: moduleId,
      tagName: declared.tagName,
      generatedLaneKind: declared.identity.kind,
      generatedElementHost: declared.identity,
    };
  }
  return undefined;
}

/**
 * The local island a `definePage(ImportedComponent)` argument names, if any.
 *
 * Resolution is deliberately bounded to LOCAL islands: a relative specifier
 * (or a root-relative one) is resolved against the importing route module's
 * directory and matched against the scanned island files by path with the
 * same extension probing the route scanner uses. A package/alias specifier is
 * out of this build-time fact's reach and stays a class-page assumption (the
 * pre-M11 contract); the generated-element page shape is local by
 * construction (`createGeneratedElementSiteResolver` admits `islandsDir`
 * modules only).
 */
export function resolveLocalIsland(
  specifier: string,
  routeFilePath: string,
  context: PageClassificationContext,
): LocalPageIsland | undefined {
  const routePath = routeModulePath(context.routesDir, routeFilePath);
  // A registered DECLARED component wins over the path convention (P-4 fix): the
  // island list can only answer for modules inside the islands directory, while a
  // page's component may live anywhere. The declared map is the authored answer
  // and the compiler picks the same module, so classification and transform now
  // agree about what this page IS.
  const byDeclaration = resolveDeclaredComponent(specifier, routePath, context);
  if (byDeclaration !== undefined) return byDeclaration;
  let base: string;
  if (specifier.startsWith('.')) {
    base = normalizedPath(join(dirname(routePath), specifier));
  } else if (specifier.startsWith('/')) {
    base = normalizedPath(specifier.slice(1));
  } else {
    // A package/alias specifier is outside this build-time fact's reach; the
    // generated-element page shape is local by construction.
    return undefined;
  }
  const candidates = new Set<string>([base]);
  for (const extension of PAGE_COMPONENT_EXTENSIONS) {
    candidates.add(base + extension);
    // Extensionless specifiers: the island file may be the index module.
    candidates.add(`${base}/index${extension}`);
  }
  for (const island of context.islands) {
    const islandPath = normalizedPath(join(context.islandsDir, island.filePath));
    if (candidates.has(islandPath) || candidates.has(withoutExtension(islandPath))) {
      return island;
    }
  }
  return undefined;
}
