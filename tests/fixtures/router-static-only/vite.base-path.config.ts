/**
 * Non-root-base delivery build. One build of `app/base-path` serves the
 * base-path and light-probe browser cases at `/sub/`. The openElement option
 * carries the same base as Vite so document links, island assets, DSD shadow
 * stylesheets and the publish manifest all name `/sub`-prefixed resources.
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
      base: '/sub/',
      routesDir: 'app/base-path/routes',
      islandsDir: 'app/base-path/components',
      layout: false,
      viewTransitions: true,
      head: {
        title: 'base-path fixture',
      },
    }),
  ],
});
