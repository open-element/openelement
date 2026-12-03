/**
 * Non-root-base delivery build (alpha15 S lane, S-C2/S-12), merged into this
 * fixture in the Alpha18 fixtures reducibility S3.
 *
 * Every other CSS fixture runs at `base: '/'`. This build delivers the same
 * contract at a path prefix (`/sub/`) over the `app/base-path` tree: the
 * emitted asset URLs, the marked `<link>` resources (document head for light
 * roots, the DSD template for shadow roots), and the three-engine no-JS
 * computed styles must all carry the configured base — `e2e/base-path.spec.ts`
 * asserts that over real HTTP.
 *
 * ONE fixture package, TWO builds: the default `vite.config.ts` builds the
 * zero-island app at the root (the `check:zero-island` half), and this config
 * builds the base-path app. `build-base-path.ts` is the driver; `gate` runs
 * the root build first (dropping its `dist/` for the zero-island assertion),
 * then this build.
 *
 * The app tree is separate on purpose: the root build must stay zero-island,
 * which it cannot if the base-path app's islands are part of it.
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
      islandsDir: 'app/base-path/islands',
      layout: false,
      head: {
        title: 'base-path fixture',
      },
    }),
  ],
});
