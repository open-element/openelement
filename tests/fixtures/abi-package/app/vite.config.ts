import { openElement } from '@openelement/router/vite';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defineConfig, normalizePath, type Plugin } from 'vite';

/** Observe the stock dev transform before Vite rewrites its import specifiers. */
function captureComponentAbi(): Plugin | undefined {
  const captureDir = process.env.OE_ABI_CAPTURE_DIR;
  if (captureDir === undefined) return;
  const files = new Map([
    [normalizePath(join(import.meta.dirname, 'islands/stock-card.tsx')), 'island.js'],
    [normalizePath(join(import.meta.dirname, 'node_modules/@acme/leaf-kit/dist/leaf.js')), 'leaf.js'],
  ]);
  return {
    name: 'fixture:capture-component-abi',
    apply: 'serve',
    enforce: 'pre',
    transform(code, id) {
      if (this.environment.name !== 'client') return;
      const file = files.get(id.split('?', 1)[0]);
      if (file !== undefined) writeFileSync(join(captureDir, file), code);
    },
  };
}

/**
 * The stock consumer app config — what a real application writes to consume a
 * precompiled component package. It mounts the Router's own build/dev plugin
 * for package discovery and validation (ADR-0186 D-7, A18-04 I2). The
 * optional fixture hook only records the client modules for the dev check.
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
    captureComponentAbi(),
  ],
});
