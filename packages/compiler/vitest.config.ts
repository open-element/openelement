import { fileURLToPath } from 'node:url';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';
import { element } from './src/vite.ts';

const root = fileURLToPath(new URL('.', import.meta.url));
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
      if (id === virtualSsrId) return resolvedVirtualSsrId;
      return null;
    },
    async load(id: string): Promise<string | null> {
      if (id !== resolvedVirtualSsrId) return null;
      const { renderVirtualSsrFixturesCached } = await import('./__tests__/helpers/ssr-eval.ts');
      const fixtures = await renderVirtualSsrFixturesCached();
      return `export default ${JSON.stringify(fixtures)};\n`;
    },
  };
}

export default defineConfig({
  root,
  plugins: [element(), ssrFixturesPlugin()],
  oxc: {
    jsx: {
      runtime: 'automatic',
      importSource: '@openelement/element',
    },
  },
  test: {
    root,
    globals: false,
    environment: 'node',
    allowOnly: false,
    fileParallelism: false,
    projects: [
      {
        test: {
          name: 'compiler-unit',
          environment: 'node',
          include: ['__tests__/*.test.ts'],
          exclude: ['__tests__/*.browser.test.ts'],
          testTimeout: 60_000,
        },
      },
      {
        test: {
          name: 'compiler-browser',
          include: ['__tests__/*.browser.test.ts'],
          testTimeout: 30_000,
          browser: {
            enabled: true,
            headless: true,
            provider: playwright(),
            instances: [{ browser: 'chromium' }],
          },
        },
      },
    ],
  },
});
