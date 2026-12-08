/**
 * Shared content-locale selector for site routes and site-ui shells.
 *
 * The site builds exactly the SITE_LOCALES set and reads its default from
 * www/site-config.ts (consumed by openelement.config.ts i18n); a route locale
 * that is not a built locale falls back to the default-locale content record.
 * The built set and the default are read from that module, never restated
 * here — adding a locale is a site-config edit plus content/route work, and a
 * selector that hardcoded one locale would keep serving the default record
 * for the new locale.
 */
import { isSiteLocale, SITE_DEFAULT_LOCALE, type SiteLocale } from '../../site-config.ts';

export function contentLocale(locale: string): SiteLocale {
  return isSiteLocale(locale) ? locale : SITE_DEFAULT_LOCALE;
}
