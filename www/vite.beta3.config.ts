import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import { openElement } from '@openelement/router/vite';
import { oros } from '@openelement/oros/vite';
import { historicalText, mapSitePath, siteNavigation } from './beta3/site.ts';
import { siteReference } from './beta3/reference.ts';

const root = fileURLToPath(new URL('./beta3/', import.meta.url));
mkdirSync(join(root, '.openElement'), { recursive: true });
if (!existsSync(join(root, '.openElement/beta3-ledger.ts')))
  writeFileSync(
    join(root, '.openElement/beta3-ledger.ts'),
    'export const homepageMetrics = { pages: 0, javascriptBytes: 0, gzipBytes: 0 };\n',
    { flag: 'wx' },
  );

export default defineConfig({
  root,
  plugins: [
    openElement({
      routesDir: 'routes',
      islandsDir: 'islands',
      layout: false,
      tailwind: false,
      head: {
        title: 'OpenElement',
        stylesheets: ['/site.css'],
        scripts: [{ src: '/search.js', defer: true }],
        favicon: '/favicon.svg',
      },
      adapters: [
        oros({
          input: [
            join(root, 'content/**/*.md'),
            join(root, '../content/docs/**/*.md'),
            join(root, '../content/blog/**/*.md'),
          ],
          search: true,
          reservedIds: ['page-outline'],
          language: (path) => (path.endsWith('.zh') ? 'zh' : 'en'),
          mapPath: (article) => mapSitePath(article.path, article.lang),
          navigation: siteNavigation(),
          transformText: historicalText,
          notice: (article) =>
            /^\/(guide|architecture)\//.test(article.path)
              ? article.lang === 'zh'
                ? 'Beta 2 历史文档。请先阅读 /zh/guides/migration。'
                : 'Archived Beta 2 documentation. See /guides/migration before using these examples.'
              : undefined,
          title: 'OpenElement',
        }),
        siteReference(),
        {
          name: 'site-ledger',
          async onBuildComplete(ledger, outDir) {
            const home = ledger.pages.find((page) => page.path === '/');
            if (
              !home ||
              home.unresolvedScripts.some((script) => !script.startsWith('/pagefind/'))
            ) {
              throw Error(
                'Homepage scripts could not be measured: ' +
                  JSON.stringify(home?.unresolvedScripts),
              );
            }
            const metrics = {
              pages: ledger.pages.length,
              javascriptBytes: home.javascriptBytes,
              gzipBytes: home.javascriptGzipBytes,
            };
            const urls = ledger.pages.map(
              ({ path }) =>
                '<url><loc>https://openelement.org' +
                path.replaceAll('&', '&amp;') +
                '</loc></url>',
            );
            await writeFile(
              join(outDir, 'sitemap.xml'),
              '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
                urls.join('') +
                '</urlset>',
            );
            await writeFile(
              join(outDir, 'oe-ledger.json'),
              JSON.stringify({ ...ledger, homepage: metrics }, null, 2) + '\n',
            );
          },
        },
      ],
    }),
  ],
});
