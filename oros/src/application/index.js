import { execFileSync } from 'node:child_process';
// Router owns rendering. Oros prepares content and seals the complete static output.
import { join, relative, resolve } from 'node:path';
import { readdir, writeFile, rename, rm, lstat } from 'node:fs/promises';
import { resolveModulePath, resolveModuleURL } from 'exsolve';
import { writeFileSync } from 'node:fs';
import { preloadFonts } from './preload-fonts.ts';
import { syncModules } from './modules.ts';
import { renderCacheHeaders } from './headers.ts';
import { applicationSitemap } from './sitemap.ts';
import { indexSite } from '../search.js';

export async function runApplication(command, args, options) {
  const { application, output = 'dist', base = '/', search } = options;
  if (command === 'preview') {
    const { runServeCli } = await import(
      resolveModuleURL('@openelement/router/cli/start', { cache: false })
    );
    return runServeCli(['--mode=preview', ...args]);
  }
  for (const stage of ['content', 'articles', 'routes', 'navigation']) {
    if (!application[stage]) continue;
    const { default: plan } = await application[stage]();
    await syncModules(process.cwd(), plan, args.includes('--check'));
  }
  if (command === 'content') return;
  if (command === 'dev') {
    const { createServer } = await import('vite');
    const server = await createServer({ server: options.server });
    await server.listen();
    server.printUrls();
    return;
  }
  // The Router CLI terminates its process after rendering.
  execFileSync(
    process.execPath,
    [resolveModulePath('@openelement/router/cli/build', { cache: false }), '--publish-partial'],
    { stdio: 'inherit' },
  );
  const dist = resolve(output);
  if (application.fonts) await preloadFonts(dist, application.fonts);
  const assets = [];
  if (application.sitemap) {
    const { xml, robots } = await applicationSitemap(application.sitemap);
    await writeFile(join(dist, 'sitemap.xml'), xml);
    await writeFile(join(dist, 'robots.txt'), robots);
    assets.push('sitemap.xml', 'robots.txt');
  }
  if (search) {
    await indexSite(dist, base);
    for (const entry of await readdir(join(dist, 'pagefind'), {
      recursive: true,
      withFileTypes: true,
    })) {
      if (entry.isDirectory()) continue;
      if (!entry.isFile()) throw Error('Invalid Pagefind file ' + entry.name);
      assets.push(relative(dist, join(entry.parentPath, entry.name)).replaceAll('\\', '/'));
    }
  }
  const router = await import(resolveModuleURL('@openelement/router/vite', { cache: false }));
  const root = router.finalizeStaticOutput(dist, (files) => {
    if (application.headers || application.securityHeaders) {
      writeFileSync(
        join(dist, '_headers'),
        renderCacheHeaders(files, router, application.headers ?? {}, application.securityHeaders),
      );
      assets.push('_headers');
    }
    return assets;
  });
  if (application.pages) {
    // Pages uploads dist. Only replace a verified, static default Router build.
    if (
      dist !== resolve('dist') ||
      resolve(root) !== resolve('dist-public') ||
      !(await lstat(dist)).isDirectory() ||
      !(await lstat(root)).isDirectory() ||
      (await readdir(dist)).includes('server')
    )
      throw Error('Expected a static Router build for Pages');
    await rm(dist, { recursive: true });
    await rename(root, dist);
  }
}
