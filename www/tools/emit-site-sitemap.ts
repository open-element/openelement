/**
 * Generate site sitemap.xml + robots.txt from the route catalog (#1327).
 * Runs in `pnpm run site:build` after the router build: the public index is
 * enumerated from the route catalog without scanning built output or request-time Documents,
 * and never from a hand-synced index.
 * Fails closed: an unenumerable dynamic route or a duplicate fails the build.
 */
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SITE_DEFAULT_LOCALE, SITE_LOCALES } from '../site-config.ts';
import { scanSiteRoutes } from './lib/site-route-scan.ts';
import { enumeratePublicRoutes, renderRobotsTxt, renderSitemapXml } from './lib/site-sitemap.ts';
import { articleLastmodByRoute } from './lib/site-lastmod.ts';
import { access, readdir, rename, rm, writeFile } from 'node:fs/promises';
import process from 'node:process';
import { finalizeStaticOutput } from '@openelement/router/vite';
import { renameSync, writeFileSync } from 'node:fs';
import { renderCacheHeaders } from './lib/site-cache-headers.ts';
export const SITE_DIST = 'www/dist';
const SITE_ROUTES = 'www/app/routes';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));

export async function generateSiteSitemap(dist = join(repoRoot, SITE_DIST)): Promise<string[]> {
  const routes = await scanSiteRoutes(join(repoRoot, SITE_ROUTES));
  const { routes: publicRoutes, failures } = enumeratePublicRoutes({
    routes,
    locales: SITE_LOCALES,
    defaultLocale: SITE_DEFAULT_LOCALE,
  });
  if (failures.length > 0) {
    console.error('site sitemap generation failed:');
    for (const failure of failures) console.error(`- ${failure}`);
    process.exit(1);
  }
  // Real source dates, not the build clock: routes without a known content
  // date omit <lastmod> entirely, and the artifact stays byte-stable across
  // UTC days.
  const lastmod = await articleLastmodByRoute(publicRoutes);
  const sitemapPath = join(dist, 'sitemap.xml');
  const robotsPath = join(dist, 'robots.txt');
  await writeFile(
    sitemapPath,
    renderSitemapXml(publicRoutes, {
      lastmod,
      locales: SITE_LOCALES,
      defaultLocale: SITE_DEFAULT_LOCALE,
    }),
  );
  await writeFile(robotsPath, renderRobotsTxt());
  return [sitemapPath, robotsPath];
}

if (import.meta.main) {
  // Build-artifact emitter (writes www/dist only, rebuilt every site:build):
  // no committed output, so no drift check exists or is pretended.
  const written = await generateSiteSitemap();
  console.log(`site sitemap written (${written.join(', ')}).`);
  const dist = join(repoRoot, SITE_DIST);
  const search = await readdir(join(dist, 'pagefind'), { recursive: true, withFileTypes: true });
  const root = finalizeStaticOutput(dist, (files) => {
    const headers = join(dist, '_headers');
    const temporary = headers + '.' + process.pid + '.tmp';
    writeFileSync(temporary, renderCacheHeaders(files));
    renameSync(temporary, headers);
    const paths = [];
    for (const entry of search) {
      if (entry.isDirectory()) continue;
      if (!entry.isFile()) throw Error('Invalid Pagefind file ' + entry.name);
      paths.push(relative(dist, join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
    }
    return [...paths, '_headers', 'robots.txt', 'sitemap.xml'];
  });
  if (process.env['CF_PAGES'] === '1') {
    // Pages' existing upload destination is www/dist. This site deploys
    // statically, so replace its build workspace with the verified upload.
    const serverDir = join(dist, 'server');
    const hasServer = await access(serverDir).then(
      () => true,
      (error: NodeJS.ErrnoException) => {
        if (error.code !== 'ENOENT') throw error;
        return false;
      },
    );
    if (hasServer) throw new Error('Cloudflare Pages requires a static-only site build.');
    await rm(dist, { recursive: true });
    await rename(root, dist);
  }
}
