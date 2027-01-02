/**
 * Minimal openElement Beta 4 Clean-Slate app proving the complete Native
 * Framework Mode application flow: a notes app with a static home page
 * (build-time data), request-time list/detail/create/edit pages, the clean
 * `<Form enhance>` + fail(422)/redirect(303) action protocol, loader 404 HTML
 * responses, ErrorBoundary 500 pages, WCCG context/keyed-list islands, and
 * visible hydration.
 */
import { openElement } from '@openelement/router/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  // Both the workspace fixture and packed dev probe exercise fs.watch.
  server: { watch: { useFsEvents: false, usePolling: false } },
  base: '/',
  oxc: {
    jsx: {
      runtime: 'automatic',
      importSource: '@openelement/element',
    },
  },
  plugins: [
    ...openElement({
      routesDir: 'app/routes',
      islandsDir: 'app/components',
      // No layout: the fixture stays minimal and does not pull @acme/components.
      layout: false,
      head: {
        title: 'app-flow-native fixture',
      },
    }),
  ],
});
