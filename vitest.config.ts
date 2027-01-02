/**
 * Workspace test projects for the clean-slate engine and its consumers.
 * Package scripts select individual projects; browser projects use Chromium
 * through @vitest/browser-playwright.
 */
import { fileURLToPath } from 'node:url';
import { element } from './packages/compiler/src/vite.ts';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

// Restricted macOS runners can deny Firefox's nested content sandbox; the
// browser process still runs with its remaining isolation for the tests.
process.env.MOZ_DISABLE_CONTENT_SANDBOX ??= '1';

const browserInstances =
  process.env.OE_BROWSER_MATRIX === 'full'
    ? [{ browser: 'chromium' }, { browser: 'firefox' }, { browser: 'webkit' }]
    : [{ browser: 'chromium' }];

const virtualSsrId = 'virtual:oe-test-ssr';
const resolvedVirtualSsrId = `\0${virtualSsrId}`;

function ssrFixturesPlugin(): {
  name: string;
  resolveId: (id: string) => string | null;
  load: (id: string) => Promise<string | null>;
} {
  return {
    name: 'openelement:test-ssr-fixtures',
    resolveId(id: string): string | null {
      return id === virtualSsrId ? resolvedVirtualSsrId : null;
    },
    async load(id: string): Promise<string | null> {
      if (id !== resolvedVirtualSsrId) return null;
      const { renderVirtualSsrFixturesCached } =
        await import('./packages/compiler/__tests__/helpers/ssr-eval.ts');
      const fixtures = await renderVirtualSsrFixturesCached();
      return `export default ${JSON.stringify(fixtures)};\n`;
    },
  };
}

export default defineConfig({
  plugins: [element(), ssrFixturesPlugin()],
  oxc: {
    jsx: {
      runtime: 'automatic',
      importSource: '@openelement/element',
    },
  },
  test: {
    globals: false,
    environment: 'node',
    allowOnly: false,
    fileParallelism: false,
    projects: [
      {
        test: {
          name: 'element',
          include: ['packages/element/__tests__/**/*.test.ts'],
          exclude: ['packages/element/__tests__/**/*.browser.test.ts'],
          testTimeout: 60_000,
        },
      },
      {
        test: {
          name: 'element-browser',
          include: ['packages/element/__tests__/**/*.browser.test.ts'],
          testTimeout: 30_000,
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: browserInstances,
          },
        },
      },
      {
        test: {
          name: 'compiler',
          include: ['packages/compiler/__tests__/**/*.test.ts'],
          exclude: ['packages/compiler/__tests__/**/*.browser.test.ts'],
          testTimeout: 60_000,
        },
      },
      {
        root: fileURLToPath(new URL('./packages/compiler/', import.meta.url)),
        test: {
          name: 'compiler-browser',
          include: ['__tests__/**/*.browser.test.ts'],
          testTimeout: 30_000,
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: browserInstances,
          },
        },
      },
      {
        test: {
          name: 'router',
          include: ['packages/router/__tests__/**/*.test.ts'],
          exclude: ['packages/router/__tests__/**/*.browser.test.ts'],
          setupFiles: ['./tests/setup-urlpattern.ts'],
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
      {
        test: {
          name: 'router-browser',
          environment: 'node',
          include: ['packages/router/__tests__/**/*.browser.test.ts'],
          testTimeout: 120_000,
          hookTimeout: 120_000,
        },
      },
      {
        test: { name: 'create', include: ['packages/create/__tests__/**/*.test.ts'] },
      },
      {
        test: { name: 'oros', include: ['oros/__tests__/**/*.test.ts'] },
      },
      {
        test: { name: 'www', include: ['www/tests/**/*.test.ts'] },
      },
      {
        test: {
          name: 'benchmarks',
          include: ['benchmarks/**/*.test.ts'],
          testTimeout: 60_000,
        },
      },
      {
        test: {
          name: 'tools',
          include: [
            'tools/repo/**/*.test.ts',
            'tools/lib/**/*.test.ts',
            'tools/release/**/*.test.ts',
          ],
          testTimeout: 120_000,
        },
      },
    ],
  },
});
