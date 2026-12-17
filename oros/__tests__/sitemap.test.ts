import { expect, test } from 'vitest';
import { applicationSitemap, sitemapXml } from '../src/application/sitemap.ts';

const site = {
  origin: 'https://example.org/',
  locales: ['zh', 'en'],
  defaultLocale: 'en',
  routes: () => ['/docs', '/404', '/'],
  href: (path: string, lang: string) =>
    (lang === 'en' ? '' : '/' + lang) + (path === '/' ? path : path + '/'),
  lastmod: (path: string, lang: string) =>
    path === '/docs' && lang === 'zh' ? '2026-09-17' : undefined,
  changefreq: 'weekly',
  priority: (path: string) => (path === '/' ? 1 : 0.7),
};

test('emits canonical URLs and ordered locale alternates with source dates', async () => {
  const { xml, robots } = await applicationSitemap(site);
  expect(robots).toBe('User-agent: *\nAllow: /\n\nSitemap: https://example.org/sitemap.xml\n');
  expect(xml).toContain('xmlns:xhtml="http://www.w3.org/1999/xhtml"');
  const entries = xml.split('<url>').slice(1);
  expect(entries.map((entry) => entry.match(/<loc>([^<]+)/)?.[1])).toEqual(
    ['/', '/docs/', '/zh/', '/zh/docs/'].map((path) => 'https://example.org' + path),
  );
  for (const [i, entry] of entries.entries()) {
    const path = i % 2 ? '/docs/' : '/';
    expect(entry).toContain('<changefreq>weekly</changefreq>');
    expect(entry).toContain('<priority>' + (i === 0 ? '1.0' : '0.7') + '</priority>');
    expect(entry.indexOf('<xhtml:link')).toBeGreaterThan(entry.indexOf('</priority>'));
    for (const lang of ['en', 'zh', 'x-default']) {
      expect(entry).toContain(
        'hreflang="' +
          lang +
          '" href="https://example.org' +
          (lang === 'zh' ? '/zh' : '') +
          path +
          '"',
      );
    }
    expect(entry.includes('<lastmod>2026-09-17</lastmod>')).toBe(i === 3);
  }
  expect(xml.match(/<lastmod>/g)).toHaveLength(1);
});

test('plain URLs are escaped without locale markup', () => {
  const xml = sitemapXml([{ loc: 'https://example.org/?a=1&b=2' }]);
  expect(xml).toContain('<loc>https://example.org/?a=1&amp;b=2</loc>');
  expect(xml).not.toContain('xhtml');
});

test.each([[], ['en', 'en'], ['fr']].map((locales) => ({ locales })))(
  'rejects invalid locales $locales',
  async ({ locales }) => {
    await expect(applicationSitemap({ ...site, locales })).rejects.toThrow(/locales/);
  },
);

test('rejects duplicate localized URLs and unenumerated dynamic pages', async () => {
  await expect(
    applicationSitemap({ ...site, routes: () => ['/docs', '/zh/docs'] }),
  ).rejects.toThrow(/Duplicate sitemap route/);
  await expect(applicationSitemap({ ...site, routes: () => ['/shop/:id'] })).rejects.toThrow(
    '/shop/:id',
  );
});
