import { execFileSync } from 'node:child_process';
// Router owns rendering. Oros prepares content and seals the complete static output.
import { dirname, join, relative, resolve } from 'node:path';
import { readdir, writeFile, rename, rm, lstat } from 'node:fs/promises';
import { resolveModulePath, resolveModuleURL } from 'exsolve';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { preloadFonts } from './preload-fonts.ts';
import { syncModules } from './modules.ts';
import { renderCacheHeaders } from './headers.ts';
import { applicationSitemap } from './sitemap.ts';
import { indexSite } from '../search.js';

/**
 * Locate the installed Router manifest. The public exports intentionally do not
 * publish a `package.json` subpath, so a direct manifest lookup is attempted
 * first and the package root entry is used as the portable fallback: both the
 * workspace layout (`packages/router/src/index.ts`) and the packed layout
 * (`node_modules/@openelement/router/src/index.js`) let the walk find the
 * manifest that owns that entry.
 */
function resolveRouterManifestPath() {
  try {
    return fileURLToPath(resolveModuleURL('@openelement/router/package.json', { cache: false }));
  } catch {
    let directory = dirname(resolveModulePath('@openelement/router', { cache: false }));
    for (;;) {
      const candidate = join(directory, 'package.json');
      try {
        const manifest = JSON.parse(readFileSync(candidate, 'utf8'));
        if (manifest.name === '@openelement/router') return candidate;
      } catch {
        // Not the owner manifest; walk up.
      }
      const parent = dirname(directory);
      if (parent === directory) break;
      directory = parent;
    }
  }
  throw new Error('Oros: cannot locate the @openelement/router package manifest.');
}

/** The Router CLI executable declared by the installed manifest. */
function resolveRouterCli() {
  const manifestPath = resolveRouterManifestPath();
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));
  const target =
    manifest.bin?.oe ??
    manifest.bin?.openelement ??
    (typeof manifest.bin === 'string' ? manifest.bin : undefined);
  if (typeof target !== 'string') {
    throw new Error('Oros: @openelement/router declares no CLI bin.');
  }
  return resolve(dirname(manifestPath), target);
}

/** Arguments for running a manifest-declared Router bin under this Node. */
function routerCliArgs(command, args = []) {
  const cli = resolveRouterCli();
  // The workspace manifest names the TypeScript source; the packed manifest
  // names the emitted JavaScript. Node's type stripping is the workspace-only
  // bridge, and is a no-op when the runtime strips by default.
  return [
    ...(cli.endsWith('.ts') && !process.features.typescript ? ['--experimental-strip-types'] : []),
    cli,
    command,
    ...args,
  ];
}

export async function runApplication(command, args, options) {
  const { application, output = 'dist', base = '/', search } = options;
  if (command === 'preview') {
    // Router owns its CLI; invoke the declared bin exactly as an installed
    // project's `oe` script would, so workspace source and packed manifests
    // share one entry.
    execFileSync(process.execPath, routerCliArgs('start', ['--mode=preview', ...args]), {
      stdio: 'inherit',
    });
    return;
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
  execFileSync(process.execPath, routerCliArgs('build', ['--publish-partial']), {
    stdio: 'inherit',
  });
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
