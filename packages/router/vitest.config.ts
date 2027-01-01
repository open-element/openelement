import { defineConfig } from 'vitest/config';

export default defineConfig({
  root: import.meta.dirname,
  test: {
    globals: false,
    allowOnly: false,
    fileParallelism: false,
    projects: [
      {
        test: {
          name: 'router-unit',
          environment: 'node',
          include: ['__tests__/**/*.test.ts'],
          exclude: ['__tests__/**/*.browser.test.ts'],
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
      {
        test: {
          name: 'router-browser',
          environment: 'node',
          include: ['__tests__/**/*.browser.test.ts'],
          testTimeout: 120_000,
          hookTimeout: 120_000,
        },
      },
    ],
  },
});
