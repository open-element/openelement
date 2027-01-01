/**
 * One owner for the site's page-level social metadata.
 *
 * Every route (home, generated docs, generated reference, 404) derives its
 * title, description, canonical URL, locale alternates and Open Graph /
 * Twitter tags here. The site-level `head` config in `vite.config.ts`
 * supplies the shared `og:image` + `twitter:card` defaults; a route that
 * declares an `og:` property owns it (the Router suppresses the site default),
 * so each page carries exactly one `og:title`, `og:description` and `og:url`.
 */
import { escapeHtml } from './escape-html.ts';

export const SITE_ORIGIN = 'https://openelement.org';
export const SITE_NAME = 'openElement';
export const OG_IMAGE = SITE_ORIGIN + '/brand/og-default.png';
export const OG_IMAGE_WIDTH = 1200;
export const OG_IMAGE_HEIGHT = 630;

export interface PageHeadInput {
  /** Page title without the brand suffix. */
  title: string;
  description: string;
  /** Public path with a trailing slash, e.g. `/core/components/` or `/zh/`. */
  path: string;
  lang: string;
  /** Open Graph object type; articles use `article`, everything else `website`. */
  ogType?: 'website' | 'article';
  /** JSON-LD structured-data documents for the page. */
  structuredData?: readonly Record<string, unknown>[];
  /** Error documents keep social fields and robots=noindex, never canonical/hreflang. */
  error?: boolean;
  /** Root-relative stylesheet URLs to preload without blocking first paint. */
  preloadStyles?: readonly string[];
}

export interface SitePageHead {
  title: string;
  lang: string;
  description: string;
  meta: { property?: string; name?: string; content: string }[];
  canonical?: string;
  alternates?: { href: string; hreflang: string }[];
  structuredData?: readonly Record<string, unknown>[];
  dangerouslyHeadFragments?: string[];
}

/** Branded document title; the brand suffix keeps the site name in every title. */
export function brandedTitle(title: string): string {
  return /openelement/i.test(title) ? title : `${title} — ${SITE_NAME}`;
}

/** Ensure a public site path ends in `/` (the canonical URL form). */
export function publicPath(path: string): string {
  if (!path || path === '/') return '/';
  return path.endsWith('/') ? path : path + '/';
}

/** The unprefixed public path for a localized path (`/zh/core/` → `/core/`). */
export function defaultLocalePath(path: string): string {
  const normalized = publicPath(path);
  if (normalized === '/zh/') return '/';
  if (normalized.startsWith('/zh/')) return normalized.slice(3);
  return normalized;
}

/** Canonical + hreflang alternates (self, other locale, x-default → English). */
export function localeLinks(path: string): {
  canonical: string;
  alternates: { href: string; hreflang: string }[];
} {
  const enPath = defaultLocalePath(path);
  const zhPath = enPath === '/' ? '/zh/' : '/zh' + enPath;
  const en = SITE_ORIGIN + enPath;
  const zh = SITE_ORIGIN + zhPath;
  const canonical = SITE_ORIGIN + publicPath(path);
  return {
    canonical,
    alternates: [
      { href: en, hreflang: 'en' },
      { href: zh, hreflang: 'zh-CN' },
      { href: en, hreflang: 'x-default' },
    ],
  };
}

/**
 * Compose one page's head. `og:image` and `twitter:card` come from the site
 * config; the remaining social fields are page-specific so every page has a
 * correct title, description and URL.
 */
export function pageHead(input: PageHeadInput): SitePageHead {
  const zh = input.lang.toLowerCase().startsWith('zh');
  const title = brandedTitle(input.title);
  const alt = zh ? 'openElement 图形标记与字标' : 'openElement mark and wordmark';
  const canonical = SITE_ORIGIN + publicPath(input.path);
  const meta: SitePageHead['meta'] = [
    { name: 'color-scheme', content: 'light dark' },
    { property: 'og:title', content: title },
    { property: 'og:description', content: input.description },
    ...(input.error ? [] : [{ property: 'og:url', content: canonical }]),
    { property: 'og:type', content: input.ogType ?? 'website' },
    { property: 'og:site_name', content: SITE_NAME },
    { property: 'og:locale', content: zh ? 'zh_CN' : 'en_US' },
    { property: 'og:image', content: OG_IMAGE },
    { property: 'og:image:type', content: 'image/png' },
    { property: 'og:image:width', content: String(OG_IMAGE_WIDTH) },
    { property: 'og:image:height', content: String(OG_IMAGE_HEIGHT) },
    { property: 'og:image:alt', content: alt },
    { name: 'twitter:title', content: title },
    { name: 'twitter:description', content: input.description },
    { name: 'twitter:image', content: OG_IMAGE },
    { name: 'twitter:image:alt', content: alt },
  ];
  if (input.error) {
    meta.push({ name: 'robots', content: 'noindex' });
    return { title, lang: input.lang, description: input.description, meta };
  }
  const { canonical: canonicalUrl, alternates } = localeLinks(input.path);
  const preloadFragments = (input.preloadStyles ?? []).map(
    (href) => `<link rel="preload" as="style" href="${escapeHtml(href)}" />`,
  );
  return {
    title,
    lang: input.lang,
    description: input.description,
    meta,
    canonical: canonicalUrl,
    alternates,
    ...(input.structuredData === undefined ? {} : { structuredData: input.structuredData }),
    ...(preloadFragments.length === 0 ? {} : { dangerouslyHeadFragments: preloadFragments }),
  };
}
