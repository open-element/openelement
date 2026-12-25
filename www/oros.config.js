import { SITE_DEFAULT_LOCALE, SITE_LOCALES } from './app/site-ui/i18n.ts';
import { SITE_ORIGIN, siteHref } from './app/site-ui/site-url.ts';
import { articleBehindRoute } from './lib/article-collection-routes.ts';
import dates from './lib/content-dates.json' with { type: 'json' };

for (const [article, { en, zh }] of Object.entries(dates.articles)) {
  if (![en, zh].every((stamp) => /^(?:\d{4}-\d{2}-\d{2}|uncommitted)$/.test(stamp))) {
    throw new Error(`Invalid update date for ${article}`);
  }
}

export default {
  search: true,
  application: {
    content: () => import('./tools/release-line.ts'),
    articles: () => import('./tools/site-content-data.ts'),
    routes: () => import('./tools/site-article-routes.ts'),
    navigation: () => import('./tools/site-nav.ts'),
    fonts: {
      sources: ['inter', 'jetbrains-mono'].map(
        (family) => `@fontsource-variable/${family}/files/${family}-latin-wght-normal.woff2`,
      ),
      matches: (html) => /<open-reading-shell(?=[\s/>])|id=["']home-title["']/i.test(html),
    },
    sitemap: {
      origin: SITE_ORIGIN,
      locales: SITE_LOCALES,
      defaultLocale: SITE_DEFAULT_LOCALE,
      href: siteHref,
      routes: async () => (await import('./tools/site-nav.ts')).routes.keys(),
      changefreq: 'weekly',
      priority: (path) => (path === '/' ? 1 : 0.7),
      lastmod(path, locale) {
        const article = articleBehindRoute(path);
        if (!article) return;
        const stamp = dates.articles[article.collection + '/' + article.slug]?.[locale];
        return stamp === 'uncommitted' ? undefined : stamp;
      },
    },
    headers: {
      '/assets/site-chrome.css': 'public, max-age=0, must-revalidate',
      '/brand/og-default.png': 'public, max-age=604800',
      '/pagefind/*': 'public, max-age=0, must-revalidate',
    },
    pages: process.env.CF_PAGES === '1',
  },
};
