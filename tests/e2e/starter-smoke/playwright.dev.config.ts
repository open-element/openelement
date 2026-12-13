import { defineConfig } from '@playwright/test';
import process from 'node:process';
import { starterSmokeAppDir } from './paths.ts';

const PORT = Number(process.env.STARTER_SMOKE_DEV_PORT ?? 4299);
const baseURL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: '.',
  testMatch: 'dev.spec.ts',
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  workers: 1,
  reporter: 'list',
  timeout: 60_000,

  use: {
    baseURL,
    trace: 'on-first-retry',
  },

  webServer: {
    // Pin the host so the server and probe use the same address family.
    command: `exec pnpm run dev --port ${PORT} --host 127.0.0.1 --strictPort`,
    cwd: starterSmokeAppDir(),
    url: baseURL,
    reuseExistingServer: false,
    timeout: 120_000,
  },
});
