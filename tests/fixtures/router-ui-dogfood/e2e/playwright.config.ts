/**
 * Playwright configuration for the @openelement/ui dogfood qualification
 * fixture (#1226, v0.44 Beta.2).
 *
 * Tests run against the sealed static-only build served by `oe start --mode=preview`.
 *
 * Build and run all three browser engines with the fixture gate.
 *   vp run --no-cache --fail-if-no-match --filter @openelement/fixture-router-ui-dogfood gate
 */
import { defineConfig } from '@playwright/test';
import process from 'node:process';

const PORT = Number(process.env.UI_DOGFOOD_E2E_PORT ?? 4197);
const baseURL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  // The dev-server acceptance has its own config + server (playwright.dev.config.ts).
  testIgnore: 'shadow-tailwind-dev.spec.ts',
  // Serial by design (#1232): one fixture server owns one port, so
  // fullyParallel and workers agree on sequential execution.
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  // N3: a qualified fixture gate must not absorb a flake. Retries turn a
  // real regression into a green run with no record, and these gates have no
  // flaky sidecar (site-E2E does); run once and report the failure.
  retries: 0,
  workers: 1,
  // CI-visible reporting (#1232): 'github' annotates failures on the run.
  reporter: process.env.CI ? [['list'], ['github']] : 'list',
  timeout: 60_000,

  use: {
    baseURL,
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
  },

  webServer: {
    // `exec` replaces the shell with the node server process, so the webServer
    // child is killed (not orphaned) when the suite finishes or is interrupted.
    cwd: '..',
    command: `exec node ../../../packages/router/src/cli/cli.ts start --mode=preview --host 127.0.0.1 --port ${PORT} --strictPort`,
    url: baseURL,
    reuseExistingServer: false,
    timeout: 60_000,
  },

  projects: [
    {
      name: 'chromium',
      use: { browserName: 'chromium' },
    },
    {
      name: 'firefox',
      use: { browserName: 'firefox' },
    },
    {
      name: 'webkit',
      use: { browserName: 'webkit' },
    },
  ],
});
