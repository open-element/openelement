/**
 * Site-local locale path helper.
 *
 * The site's chrome needs the router's locale-prefix normalization, but the
 * router deliberately does not expose an `/i18n` entry point (the
 * `@openelement/app` `/i18n` subpath, retired in the 1.0 line). The site owns
 * two locale conventions (`en` / `zh` route prefixes), so the normalization
 * lives here rather than widening the framework's public surface.
 *
 * CONTRACT vs IMPLEMENTATION (audit S6-01): the `LocalePath` shape is NOT a
 * site-local copy — it is the protocol contract
 * (`@openelement/protocol/framework` `LocalePath`), re-exported through the
 * element root's public surface and imported here as a type. The site owns the
 * only implementation because no framework package implements locale-path
 * normalization any more; the www app typecheck (`typecheck`) pins the
 * implementation's return type to the protocol contract, and
 * `www/__tests__/locale-path-contract.test.ts` pins the behaviour matrix.
 */
import type { LocalePath as ProtocolLocalePath } from '@openelement/element';

/** The protocol's locale-path contract; the site carries no second copy. */
export type LocalePath = ProtocolLocalePath;

export const SITE_LOCALES = ['en', 'zh'] as const;

export type SiteLocale = (typeof SITE_LOCALES)[number];

export const SITE_DEFAULT_LOCALE: SiteLocale = 'en';

/** Narrow an arbitrary string (route param, attribute) to a built locale. */
export function isSiteLocale(value: string): value is SiteLocale {
  return (SITE_LOCALES as readonly string[]).includes(value);
}

export function contentLocale(locale: string): SiteLocale {
  return isSiteLocale(locale) ? locale : SITE_DEFAULT_LOCALE;
}

export function normalizeLocalePath(
  pathname: string,
  options: { locales: string[]; defaultLocale: string },
): LocalePath {
  const locales = options.locales.length > 0 ? options.locales : [options.defaultLocale];
  // The default locale is the caller's explicit input, never array order;
  // a caller passing a default outside the list is a configuration bug that
  // should stay visible rather than silently switching the default.
  const defaultLocale = options.defaultLocale;
  const cleanPath = pathname.startsWith('/') ? pathname : `/${pathname}`;
  const parts = cleanPath.split('/').filter(Boolean);
  const first = parts[0];
  const hasLocalePrefix = first !== undefined && locales.includes(first);
  const locale = hasLocalePrefix ? first : defaultLocale;
  const rest = hasLocalePrefix ? parts.slice(1) : parts;
  const path = rest.length === 0 ? '/' : `/${rest.join('/')}`;
  return {
    locale,
    path,
    localizedPath: locale === defaultLocale ? path : `/${locale}${path === '/' ? '' : path}`,
    isDefaultLocalePath: locale === defaultLocale,
  };
}
