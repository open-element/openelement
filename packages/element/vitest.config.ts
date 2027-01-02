import { fileURLToPath } from 'node:url';
import { playwright } from '@vitest/browser-playwright';
import { defineConfig } from 'vitest/config';

const root = fileURLToPath(new URL('.', import.meta.url));

export default defineConfig({
  root,
  test: {
    root,
    globals: false,
    environment: 'node',
    allowOnly: false,
    fileParallelism: false,
    projects: [
      {
        test: {
          name: 'element-unit',
          environment: 'node',
          include: ['__tests__/*.test.ts'],
          exclude: ['__tests__/*.browser.test.ts'],
          testTimeout: 60_000,
        },
      },
      {
        test: {
          name: 'element-browser',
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
