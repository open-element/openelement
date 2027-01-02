import { defineConfig } from '@playwright/test';
import { fileURLToPath } from 'node:url';

// Restricted macOS runners can deny Firefox's nested content sandbox.
process.env.MOZ_DISABLE_CONTENT_SANDBOX ??= '1';
process.env.MOZ_DISABLE_RDD_SANDBOX ??= '1';
process.env.MOZ_DISABLE_SOCKET_PROCESS_SANDBOX ??= '1';
process.env.MOZ_DISABLE_UTILITY_SANDBOX ??= '1';
process.env.MOZ_DISABLE_GMP_SANDBOX ??= '1';

const port = Number(process.env.openElement_E2E_PORT ?? 4174);
export default defineConfig({
  testDir: './e2e',
  timeout: 60_000,
  retries: process.env.CI ? 1 : 0,
  use: { baseURL: 'http://127.0.0.1:' + port },
  projects: (['chromium', 'firefox', 'webkit'] as const).map((browserName) => ({
    name: browserName,
    use: { browserName },
  })),
  webServer: {
    command: 'node e2e/static-server.ts --port ' + port + ' --dir dist-public',
    cwd: fileURLToPath(new URL('.', import.meta.url)),
    url: 'http://127.0.0.1:' + port,
    reuseExistingServer: false,
  },
});
