/**
 * Non-root-base delivery build (S-C2/S-12). One build of `app/base-path`
 * serves the base-path and light-probe Playwright cases at `/sub/`. The
 * default `vite.config.ts` builds the separate zero-island app for
 * `check:zero-island`.
 */
import { openElement } from '@openelement/router/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  base: '/sub/',
  oxc: {
    jsx: {
      runtime: 'automatic',
      importSource: '@openelement/element',
    },
  },
  plugins: [
    ...openElement({
      routesDir: 'app/base-path/routes',
      islandsDir: 'app/base-path/components',
      layout: false,
      head: {
        title: 'base-path fixture',
      },
    }),
  ],
});
