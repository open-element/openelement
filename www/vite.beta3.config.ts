import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { openElement } from '@openelement/router/vite';
import { siteDocs } from './beta3/site-docs.ts';
import { siteReference } from './beta3/reference.ts';
import { sitePages } from './beta3/site-pages.ts';
import { measureSite, ledgerModuleSource } from './beta3/site-metrics.ts';
import { EMPTY_SITE_METRICS } from './beta3/site-metrics-format.ts';

const root = fileURLToPath(new URL('./beta3/', import.meta.url));

/** Serve the Tailwind document entry in dev at the same /site.css URL the build emits. */
function siteCssDev(): Plugin {
  return {
    name: 'site-css-dev',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((request, _response, next) => {
        if (request.url?.split('?')[0] === '/site.css') request.url = '/app/styles/site.css?direct';
        next();
      });
    },
  };
}
mkdirSync(join(root, '.openElement'), { recursive: true });
if (!existsSync(join(root, '.openElement/beta3-ledger.ts')))
  writeFileSync(
    join(root, '.openElement/beta3-ledger.ts'),
    ledgerModuleSource(EMPTY_SITE_METRICS),
    { flag: 'wx' },
  );

export default defineConfig({
  root,
  build: {
    rollupOptions: {
      input: [join(root, 'app/styles/site.css')],
      output: {
        assetFileNames: (asset) =>
          asset.names.some((name) => name.endsWith('site.css'))
            ? 'site.css'
            : 'assets/[name]-[hash][extname]',
      },
    },
  },
  plugins: [
    siteCssDev(),
    tailwindcss(),
    openElement({
      routesDir: 'routes',
      islandsDir: 'components',
      layout: false,
      tailwind: false,
      head: {
        title: 'OpenElement',
        description:
          'openElement — build apps with native Web Components. Beta 3 ships Element, Router and Create; pages arrive as ready-to-read HTML and JavaScript loads only where users interact.',
        ogImage: 'https://openelement.org/brand/og-default.png',
        stylesheets: ['/site.css'],
        scripts: [{ src: '/preference.js' }, { src: '/search.js', defer: true }],
        favicon: '/favicon.svg',
      },
      adapters: [
        siteDocs(),
        siteReference(),
        sitePages(),
        {
          name: 'site-head',
          transformHead(head) {
            return {
              ...head,
              dangerouslyHeadFragments: [
                ...(head.dangerouslyHeadFragments ?? []),
                '<meta name="color-scheme" content="light dark">',
                '<link rel="preload" as="font" type="font/woff2" crossorigin="anonymous" href="/assets/inter.woff2">',
                '<link rel="preload" as="font" type="font/woff2" crossorigin="anonymous" href="/assets/jetbrains-mono.woff2">',
              ],
            };
          },
        },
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
            const siteMetrics = await measureSite(outDir, { ...ledger, homepage: metrics });
            await writeFile(
              join(outDir, 'oe-site-metrics.json'),
              JSON.stringify(siteMetrics, null, 2) + '\n',
            );
            const urls = ledger.pages
              .filter(({ path }) => path !== '/404')
              .map(({ path }) => {
                const publicPath = path === '/' ? '/' : path.endsWith('/') ? path : path + '/';
                return (
                  '<url><loc>https://openelement.org' +
                  publicPath.replaceAll('&', '&amp;') +
                  '</loc></url>'
                );
              });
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
