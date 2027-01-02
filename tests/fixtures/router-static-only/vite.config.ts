/**
 * Minimal openElement app with only static routes. No route or component is
 * live, so the build must emit zero-island documents (no script tags, no
 * island references); `check:zero-island` asserts the emitted documents and
 * publish output.
 */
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
      base: '/',
      routesDir: 'app/routes',
      islandsDir: 'app/components',
      layout: false,
      head: {
        title: 'static-only fixture',
      },
    }),
  ],
});
