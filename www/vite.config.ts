import { openElement } from '@openelement/router/vite';
import { defineConfig, type Plugin } from 'vite';
import { fileURLToPath } from 'node:url';
import redirectsJson from './tools/site-redirects.json' with { type: 'json' };
import { createSiteRedirectMiddleware, type SiteRedirect } from './lib/site-redirects.ts';

function siteRedirects(): Plugin {
  const redirects = (redirectsJson as { redirects: SiteRedirect[] }).redirects;
  return {
    name: 'openelement-site-redirects',
    configureServer(server) {
      server.middlewares.use(createSiteRedirectMiddleware(redirects));
    },
  };
}

// Vite configuration only. Every framework option — including the Tailwind
// preset, whose `tailwind` key serves both the dev and the build channel —
// lives in openelement.config.ts (which the plugin reads itself), and the
// structural document-head content lives in app/head.tsx, so the plugin call
// stays `openElement()` with no arguments: framework options have one home.
//
// www is an npm-first consumer; local workspace resolution during dev,
// npm tarballs in production. The Site's own `#site-ui/*` subpath imports resolve through package.json
// `imports`; these aliases keep the bundler on the same targets even where
// imports-field resolution is not wired up.

export default defineConfig({
  build: {
    rollupOptions: {
      // This document-only CSS must not enter the shared shadow Tailwind sheet.
      // Vite compiles it alongside the framework's virtual build entry.
      input: [fileURLToPath(new URL('./assets/site-chrome.css', import.meta.url))],
      output: {
        assetFileNames: (asset) =>
          asset.names.includes('site-chrome.css')
            ? 'assets/site-chrome.css'
            : 'assets/[name]-[hash][extname]',
      },
    },
  },
  resolve: {
    alias: {
      // fileURLToPath, not URL.pathname: the pathname keeps the URL spelling
      // (`/C:/…` on Windows), which Vite would alias as a non-filesystem path.
      '#site-ui': fileURLToPath(new URL('./app/site-ui', import.meta.url)),
    },
  },
  base: '/',
  // Keep Vite's automatic JSX transform aligned with the workspace compiler.
  oxc: {
    jsx: {
      runtime: 'automatic',
      importSource: '@openelement/element',
    },
  },
  // The site-owned redirect consumer runs before the framework's route
  // middleware and shares the manifest/target normalizer with deployment.
  plugins: [siteRedirects(), openElement()],
});
