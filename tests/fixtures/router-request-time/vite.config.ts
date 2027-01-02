import { openElement } from '@openelement/router/vite';
import { defineConfig } from 'vite';

export default defineConfig({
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
        title: 'request-time fixture',
      },
    }),
  ],
});
