/**
 * Minimal openElement app proving the complete Native Framework Mode
 * application flow (Beta.2.2 #1339): a notes app with a static home page
 * (build-time data), request-time list/detail/create/edit pages, the
 * ADR-0120 action protocol with native validation, the ADR-0129
 * response-header channel, loader notFound(), and a styled 404.
 *
 * No client-script workaround: the generated request-time server entry injects
 * the island client entry into request-time HTML itself, so the counter island
 * hydrates on dynamic pages exactly like on prerendered pages.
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
