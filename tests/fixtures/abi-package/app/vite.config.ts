import { openElement } from '@openelement/router/vite';
import { defineConfig } from 'vite';

/**
 * The stock consumer app config — what a real application writes to consume a
 * precompiled component package. It mounts the Router's own build/dev plugin
 * and nothing else: no host adapter, no workspace path remapping, no package
 * I/O code. Package discovery/validation is the Router's job (ADR-0186 D-7,
 * A18-04 I2).
 */
export default defineConfig({
  base: '/',
  oxc: { jsx: { runtime: 'automatic', importSource: '@openelement/element' } },
  plugins: [
    ...openElement({
      routesDir: 'routes',
      islandsDir: 'islands',
      layout: false,
      head: { title: 'stock consumer' },
    }),
  ],
});
