/**
 * Playwright configuration for the request-time rendering fixture.
 *
 * Tests run against the sealed build served by `oe start`.
 *
 * Build and run all three browser engines with the fixture gate.
 *   vp run --no-cache --fail-if-no-match --filter @openelement/fixture-router-request-time gate
 */
import { defineConfig } from '@playwright/test';
import process from 'node:process';

const PORT = Number(process.env.REQUEST_TIME_E2E_PORT ?? 4180);
const baseURL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: '.',
  testMatch: '*.spec.ts',
  // Serial by design (#1232): one fixture server owns one port and delegates
  // to dist/server, so fullyParallel and workers agree on sequential runs.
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
    command: 'exec node ../../../packages/router/src/cli/cli.ts start',
    env: {
      OPEN_ELEMENT_DISABLE_CSRF: '1',
      OPEN_ELEMENT_HOST: '127.0.0.1',
      OPEN_ELEMENT_PORT: String(PORT),
    },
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
