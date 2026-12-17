import { escapeHtml } from '@openelement/element/html';

interface Entry {
  loc: string;
  lastmod?: string;
  alternates?: Map<string, string>;
  priority?: number;
  changefreq?: string;
}

export function sitemapXml(entries: Entry[]): string {
  const namespace = entries.some((entry) => entry.alternates?.size)
    ? ' xmlns:xhtml="http://www.w3.org/1999/xhtml"'
    : '';
  const lines = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"${namespace}>`,
  ];
  for (const { loc, lastmod, alternates, priority, changefreq } of entries) {
    lines.push('  <url>', `    <loc>${escapeHtml(loc)}</loc>`);
    if (lastmod) lines.push(`    <lastmod>${escapeHtml(lastmod)}</lastmod>`);
    if (changefreq) lines.push(`    <changefreq>${escapeHtml(changefreq)}</changefreq>`);
    if (priority !== undefined) lines.push(`    <priority>${priority.toFixed(1)}</priority>`);
    // Extension elements follow all sitemap fields in the XML schema.
    for (const [lang, href] of alternates ?? []) {
      lines.push(
        `    <xhtml:link rel="alternate" hreflang="${escapeHtml(lang)}" href="${escapeHtml(href)}"/>`,
      );
    }
    lines.push('  </url>');
  }
  return [...lines, '</urlset>'].join('\n');
}

interface ApplicationSitemap {
  origin: string;
  locales: readonly string[];
  defaultLocale: string;
  routes(): Iterable<string> | Promise<Iterable<string>>;
  href(path: string, locale: string): string;
  lastmod?(path: string, locale: string): string | undefined;
  priority?(href: string): number;
  changefreq?: string;
}

export async function applicationSitemap(options: ApplicationSitemap) {
  const { locales, defaultLocale, href } = options;
  if (!locales.includes(defaultLocale) || new Set(locales).size !== locales.length)
    throw Error('Oros: sitemap needs distinct locales including the default locale');
  const origin = options.origin.replace(/\/$/, '');
  const entries = new Map<string, Entry>();
  for (const path of await options.routes()) {
    if (path.endsWith('/404')) continue;
    if (path.includes(':')) throw Error('Unenumerated sitemap route ' + path);
    const alternates = new Map(locales.map((lang) => [lang, origin + href(path, lang)]));
    alternates.set('x-default', alternates.get(defaultLocale)!);
    for (const lang of locales) {
      const loc = alternates.get(lang)!;
      const key = loc.slice(origin.length).replace(/\/$/, '') || '/';
      if (entries.has(key)) throw Error('Duplicate sitemap route ' + key);
      entries.set(key, {
        loc,
        alternates,
        lastmod: options.lastmod?.(path, lang),
        priority: options.priority?.(key),
        changefreq: options.changefreq,
      });
    }
  }
  return {
    xml: sitemapXml([...entries.keys()].sort().map((key) => entries.get(key)!)),
    robots: `User-agent: *\nAllow: /\n\nSitemap: ${origin}/sitemap.xml\n`,
  };
}
