import { defineConfig, type PlaywrightTestConfig } from '@playwright/test';
import { basename, join } from 'node:path';

// Restricted macOS sandboxes deny Firefox's nested content/utility sandboxes;
// repeated launches otherwise hang or crash in the config/worker process.
process.env.MOZ_DISABLE_CONTENT_SANDBOX ??= '1';
process.env.MOZ_DISABLE_RDD_SANDBOX ??= '1';
process.env.MOZ_DISABLE_SOCKET_PROCESS_SANDBOX ??= '1';
process.env.MOZ_DISABLE_UTILITY_SANDBOX ??= '1';
process.env.MOZ_DISABLE_GMP_SANDBOX ??= '1';

const root = process.cwd();
const testDir = join(root, 'e2e');
const fixture = basename(root);
const staticOnly = fixture === 'router-static-only';
const env = process.env;

function server(): NonNullable<PlaywrightTestConfig['webServer']> & { url: string } {
  const options = { cwd: root, reuseExistingServer: false, timeout: 60_000 };
  switch (fixture) {
    case 'router-native-framework': {
      const port = Number(env.APP_FLOW_NATIVE_E2E_PORT ?? 4280);
      return {
        ...options,
        cwd: testDir,
        url: `http://127.0.0.1:${port}`,
        env: { OPEN_ELEMENT_DISABLE_CSRF: '1' },
        command: `exec node server.ts --port ${port} --dir ../dist`,
      };
    }
    case 'router-request-time': {
      const port = Number(env.REQUEST_TIME_E2E_PORT ?? 4180);
      return {
        ...options,
        url: `http://127.0.0.1:${port}`,
        command: 'exec node ../../../packages/router/src/cli/cli.ts start',
        env: {
          OPEN_ELEMENT_DISABLE_CSRF: '1',
          OPEN_ELEMENT_HOST: '127.0.0.1',
          OPEN_ELEMENT_PORT: String(port),
        },
      };
    }
    case 'router-static-only': {
      const port = Number(env.BASE_PATH_E2E_PORT ?? 4181);
      return {
        ...options,
        cwd: testDir,
        url: `http://127.0.0.1:${port}/sub/`,
        command: `exec node server.ts --port ${port} --dir ../dist --base /sub`,
      };
    }
    default:
      throw new Error('Run Playwright from a router fixture directory');
  }
}

const port = fixture === 'router-native-framework' && env.OE_PACKED_SERVER_PORT;
const webServer = server();
export default defineConfig({
  testDir,
  outputDir: join(root, 'test-results'),
  testMatch: staticOnly ? '**/*.spec.ts' : '*.spec.ts',
  testIgnore: [],
  forbidOnly: !!env.CI,
  retries: env.CI ? 2 : 0,
  workers: staticOnly && !env.CI ? 3 : 1,
  reporter: env.CI ? [['list'], ['github']] : 'list',
  timeout: 60_000,
  use: {
    baseURL: port ? `http://127.0.0.1:${Number(port)}` : webServer.url,
    actionTimeout: 15_000,
    navigationTimeout: 20_000,
    screenshot: 'only-on-failure',
    trace: env.CI ? 'on-first-retry' : 'off',
  },
  webServer: port ? undefined : webServer,
  projects: (['chromium', 'firefox', 'webkit'] as const).map((browserName) => ({
    name: browserName,
    workers: 1,
    use: { browserName },
  })),
});
