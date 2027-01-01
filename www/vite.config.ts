import { randomBytes } from 'node:crypto';
import { linkSync, mkdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, type Plugin } from 'vite';
import tailwindcss from '@tailwindcss/vite';
import { openElement } from '@openelement/router/vite';
import { siteDocs } from './site-docs.ts';
import { siteReference } from './reference.ts';
import { sitePages } from './site-pages.ts';
import { measureSite, ledgerModuleSource } from './site-metrics.ts';
import { EMPTY_SITE_METRICS } from './site-metrics-format.ts';
import { publicPath, SITE_ORIGIN } from './head.ts';
import { buildSiteScripts, type SiteScriptAsset } from './site-scripts.ts';
import { LIT_QUOTE_CSS, LIT_QUOTE_CSS_URL } from './lit/lit-quote-css-asset.ts';
import { HERO_CSS, HERO_CSS_URL } from './hero-css-asset.ts';

const root = fileURLToPath(new URL('./', import.meta.url));
const siteScripts = buildSiteScripts();
const scriptUrl = (name: SiteScriptAsset['name']): string =>
  siteScripts.find((script) => script.name === name)!.url;

/** Emit the hashed site scripts and serve them from memory in dev. */
function siteScriptsPlugin(assets: readonly SiteScriptAsset[]): Plugin {
  const byUrl = new Map(assets.map((asset) => [asset.url, asset]));
  return {
    name: 'site-scripts',
    generateBundle(_options, bundle) {
      // The document build is the one that owns site.css.
      if (!Object.keys(bundle).some((key) => key.endsWith('site.css'))) return;
      for (const asset of assets) {
        if (bundle[asset.file]) continue;
        this.emitFile({ type: 'asset', fileName: asset.file, source: asset.code });
      }
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        const pathname = request.url?.split('?')[0] ?? '';
        const asset = byUrl.get(pathname);
        if (!asset) return next();
        response.setHeader('Content-Type', 'text/javascript; charset=utf-8');
        response.end(asset.code);
      });
    },
  };
}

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

/** Serve the Lit quote lane's external DSD stylesheet in dev at its built URL. */
function litQuoteStyleDev(): Plugin {
  return {
    name: 'lit-quote-style-dev',
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url?.split('?')[0] !== LIT_QUOTE_CSS_URL) return next();
        response.setHeader('Content-Type', 'text/css; charset=utf-8');
        response.end(LIT_QUOTE_CSS);
      });
    },
  };
}

/** Serve the content-hashed hero shadow stylesheet in dev and point the island at it. */
function heroCssAsset(): Plugin {
  return {
    name: 'hero-css-asset',
    enforce: 'pre',
    transform(code, id) {
      if (id.includes('?raw')) return null;
      const file = id.split('?')[0];
      if (!file.endsWith('/components/oe-hero-island.tsx') && !file.endsWith('/hero-css-url.ts')) {
        return null;
      }
      const next = code.replaceAll("'/assets/oe-hero-island.css'", `'${HERO_CSS_URL}'`);
      return next === code ? null : { code: next, map: null };
    },
    configureServer(server) {
      server.middlewares.use((request, response, next) => {
        if (request.url?.split('?')[0] !== HERO_CSS_URL) return next();
        response.setHeader('Content-Type', 'text/css; charset=utf-8');
        response.end(HERO_CSS);
      });
    },
  };
}
mkdirSync(join(root, '.openElement'), { recursive: true });
const ledgerPath = join(root, '.openElement/site-ledger.ts');
const ledgerTmp = `${ledgerPath}.${process.pid}.${randomBytes(6).toString('hex')}.tmp`;
try {
  writeFileSync(ledgerTmp, ledgerModuleSource(EMPTY_SITE_METRICS));
  try {
    linkSync(ledgerTmp, ledgerPath);
  } catch (error) {
    // Another process seeded it first; that ledger stays authoritative.
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
  }
} finally {
  try {
    unlinkSync(ledgerTmp);
  } catch {
    // The temporary file was never created or is already gone.
  }
}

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
    heroCssAsset(),
    siteScriptsPlugin(siteScripts),
    siteCssDev(),
    litQuoteStyleDev(),
    tailwindcss(),
    openElement({
      routesDir: 'routes',
      islandsDir: 'components',
      externalIslands: {
        'oe-lit-quote': { entry: 'components/oe-lit-quote.ts', activate: 'visible' },
      },
      layout: false,
      tailwind: false,
      // Font preloads live in app/head.tsx (the structured head convention)
      // so they emit before the document stylesheet and head scripts.
      head: {
        title: 'openElement',
        description:
          'openElement — build apps with native Web Components. Pages arrive as ready-to-read HTML, and JavaScript loads only where users interact.',
        ogImage: 'https://openelement.org/brand/og-default.png',
        stylesheets: ['/site.css'],
        scripts: [
          // Static chrome: they never insert island hosts, so zero-island
          // documents keep the zero-JS client contract.
          { src: scriptUrl('preference'), injectsIslands: false, classic: true },
          { src: scriptUrl('controls'), defer: true, injectsIslands: false, classic: true },
          { src: scriptUrl('search'), defer: true, injectsIslands: false, classic: true },
        ],
        favicon: '/favicon.svg',
      },
      adapters: [
        siteDocs(),
        siteReference(),
        sitePages(),
        {
          name: 'site-ledger',
          async onBuildComplete(ledger, outDir) {
            // The localized error documents are host-level 404 conventions,
            // not indexable pages: keep them out of the page ledger and sitemap.
            const pages = ledger.pages.filter(
              (page) => page.path !== '/404' && page.path !== '/zh/404',
            );
            const published = { ...ledger, pages };
            const home = pages.find((page) => page.path === '/');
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
              pages: pages.length,
              javascriptBytes: home.javascriptBytes,
              gzipBytes: home.javascriptGzipBytes,
            };
            const siteMetrics = await measureSite(outDir, { ...published, homepage: metrics });
            await writeFile(
              join(outDir, 'oe-site-metrics.json'),
              JSON.stringify(siteMetrics, null, 2) + '\n',
            );
            const escapeXml = (value: string) =>
              value
                .replaceAll('&', '&amp;')
                .replaceAll('<', '&lt;')
                .replaceAll('>', '&gt;')
                .replaceAll('"', '&quot;')
                .replaceAll("'", '&apos;');
            const urls = pages.map(
              ({ path }) =>
                '<url><loc>' + escapeXml(SITE_ORIGIN + publicPath(path)) + '</loc></url>',
            );
            await writeFile(
              join(outDir, 'sitemap.xml'),
              '<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' +
                urls.join('') +
                '</urlset>',
            );
            await writeFile(
              join(outDir, 'oe-ledger.json'),
              JSON.stringify({ ...published, homepage: metrics }, null, 2) + '\n',
            );
          },
        },
      ],
    }),
  ],
});
