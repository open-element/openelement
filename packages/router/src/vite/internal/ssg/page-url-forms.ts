/**
 * page-url-forms.ts - the page URL set the build emits, as route-layer facts.
 *
 * The SSG build and the static dispatch define which URLs a site serves: the
 * static pass writes one document per page route at its canonical path, the
 * i18n expansion (`expandI18nLocales`, ssg-dynamic.ts) writes one prefixed
 * copy per non-default locale, and `staticFileCandidates` resolves every
 * document from both its clean-URL spelling and its trailing-slash spelling.
 *
 * The generated request-time route layer (the dev server and the
 * `dist/server` entry) is the other half of that contract. It registers ONE
 * strict routing table, `__routeRecords`: every declared route at its own
 * exact path, then the page URL variants `pageUrlVariants` derives from the
 * same descriptor the build's i18n expansion reads, each as an ordinary
 * GET-only record of that same table. The variants are appended after every
 * canonical record because the matching core takes the first full match in
 * registration order, so a declared route stays the owner of its URL; the
 * drop rule inside `pageUrlVariants` keeps the table free of records no
 * request can reach.
 *
 * @module ./page-url-forms.ts
 */

import type { EntryDescriptor, RouteInfoEntry } from '@openelement/protocol/ssg';
import { buildRequestPath } from '../../../internal/deployment-base.ts';

/** The not-found page's path convention (`renderNotFoundRoute` keys on it). */
export const NOT_FOUND_ROUTE_PATH = '/404';

/** The page route's first path segment: '' for the root, 'docs' for '/docs'. */
function firstSegment(path: string): string {
  return path.split('/')[1] ?? '';
}

/** The locale copy of a template or resolved path, if the page has no locale prefix. */
export function localePagePath(
  path: string,
  locale: string,
  locales: readonly string[],
): string | undefined {
  if (locales.includes(firstSegment(path))) return undefined;
  return path === '/' ? `/${locale}` : `/${locale}${path}`;
}

function localeVariantId(id: string, locale: string): string {
  return `${id}::locale:${locale}`;
}

export type SsgRouteLookup = (url: URL) => string | undefined;

export interface PageUrlOwnershipOptions {
  /**
   * Configured deployment base (for example `/sub/`). Ownership is decided
   * against the PUBLIC URL, because the generated route table strips the
   * base before matching; a route path that itself begins with the base
   * segment (or with the base's first segment) would otherwise be looked up
   * as a base-less URL and lose ownership.
   */
  base?: string;
  /** Locale copy being rendered; omitted for the canonical document. */
  locale?: string;
}

/** Compare a structured render's concrete URL against the HTTP table's winning page. */
export function ownsPageUrl(
  matchRouteId: SsgRouteLookup | undefined,
  route: RouteInfoEntry,
  path: string,
  options: PageUrlOwnershipOptions = {},
): boolean {
  if (!matchRouteId || route.filePath === undefined) return true;
  const { base, locale } = options;
  const winner = matchRouteId(new URL(`http://localhost${buildRequestPath(base, path)}`));
  if (locale !== undefined && route.path === NOT_FOUND_ROUTE_PATH) {
    // Localized error documents belong to the terminal when no route matches.
    return winner === undefined;
  }
  const id = locale === undefined ? route.filePath : localeVariantId(route.filePath, locale);
  return winner === id || winner === `${id}::slash`;
}

/**
 * One page URL beside the page's own route record: the other slash spelling
 * of a page, or a locale-prefixed copy of it (or that copy's other spelling).
 */
export interface PageUrlVariant {
  /**
   * Stable route identity: the canonical route's file path plus the variant
   * kind (`::slash`, `::locale:<locale>`, or both). The matching core refuses
   * a duplicate identity, so each is unique per variant, and none can collide
   * with a canonical record's own identity (the file path alone).
   */
  readonly id: string;
  /** The variant's URLPattern path, e.g. `/docs/`, `/zh` or `/zh/docs`. */
  readonly path: string;
  /** The canonical route path whose GET handler answers the variant. */
  readonly canonicalPath: string;
}

/** The other slash spelling of a page URL (never called on the root `/`). */
function otherSpelling(path: string): string {
  return path.length > 1 && path.endsWith('/') ? path.slice(0, -1) : `${path}/`;
}

/**
 * Every page URL variant the build emits, in emission order, as records of the
 * one strict table.
 *
 * The slash twins come first, in page order; then — only for a project with
 * more than one locale — each non-default locale in declared order, and for
 * each page its locale alias immediately followed by that alias's own twin.
 *
 * Each variant points at the canonical route's GET handler: the handler
 * derives the locale from the REQUEST path (`localeFromPath`), so the variant
 * needs no handler body of its own — the same `/docs` render answers
 * `/zh/docs` with locale `zh`, exactly as the prerendered copy does.
 *
 * The drop rule: a candidate whose path is a declared route path (an API
 * route's or a page's) or an earlier variant's path is not emitted. One URL
 * has one owner — a page the author declared under a non-default locale
 * prefix keeps its URL and its twin, and the locale alias another page would
 * place there is dropped — so the table carries no record no request can
 * reach (the matching core answers the first full match in registration
 * order).
 *
 * No variant is emitted for:
 * - the root page's own spelling: `/` has no other slash spelling (its locale
 *   alias `/<locale>` and that alias's twin are emitted);
 * - the not-found page: `/<locale>/404` is the error document, served with a
 *   404 status. The route layer's notFound terminal already answers it with
 *   that status and the requested locale;
 * - the default locale: the build serves it unprefixed only (a `/en/...` URL
 *   is a 404 in the built output);
 * - a route the author already declared under a declared locale prefix: the
 *   build's expansion skips those paths (`locales.includes(pathSegment)`), so
 *   prefixing them again would invent URLs the built site does not serve.
 */
export function pageUrlVariants(desc: EntryDescriptor): PageUrlVariant[] {
  // The drop rule: a declared route (an API route or a page) owns its URL, and
  // so does the first variant that claimed a path.
  const declared = new Set<string>();
  for (const route of desc.apiRoutes) declared.add(route.path);
  for (const route of desc.pageRoutes) declared.add(route.path);
  const seen = new Set<string>();
  const variants: PageUrlVariant[] = [];
  const add = (id: string, path: string, canonicalPath: string): void => {
    if (declared.has(path) || seen.has(path)) return;
    seen.add(path);
    variants.push({ id, path, canonicalPath });
  };
  // 1. Slash twins, in page order: the other spelling of every page URL.
  for (const route of desc.pageRoutes) {
    if (route.path === '/' || route.path === NOT_FOUND_ROUTE_PATH) continue;
    add(`${route.filePath}::slash`, otherSpelling(route.path), route.path);
  }
  // 2. Locale aliases: only a project with more than one locale has them. Each
  //    alias is immediately followed by its own twin.
  const i18n = desc.i18n;
  if (!i18n) return variants;
  const locales = [...new Set(i18n.locales)];
  if (locales.length <= 1) return variants;
  for (const locale of locales) {
    if (locale === i18n.defaultLocale) continue;
    for (const route of desc.pageRoutes) {
      if (route.path === NOT_FOUND_ROUTE_PATH) continue;
      const aliasPath = localePagePath(route.path, locale, locales);
      if (aliasPath === undefined) continue;
      const id = localeVariantId(route.filePath, locale);
      add(id, aliasPath, route.path);
      add(`${id}::slash`, otherSpelling(aliasPath), route.path);
    }
  }
  return variants;
}

/**
 * Page URL forms a project serves, matching the build's output set: every
 * canonical document plus one prefixed copy per non-default locale for every
 * route the author did not already declare under a locale prefix.
 *
 * The two passes that write documents (the static pass and
 * `expandI18nLocales`) apply exactly these rules, so this is the count the
 * dev startup line reports instead of the canonical route-module count — the
 * dev route layer now answers the same URL set.
 */
export function pageUrlCount(
  pageRoutes: readonly { readonly path: string }[],
  i18n: { readonly locales: readonly string[] } | null | undefined,
): number {
  const locales = [...new Set(i18n?.locales ?? [])];
  if (!i18n || locales.length <= 1) return pageRoutes.length;
  const expandable = pageRoutes.filter(
    (route) => !locales.includes(firstSegment(route.path)),
  ).length;
  return pageRoutes.length + expandable * (locales.length - 1);
}
