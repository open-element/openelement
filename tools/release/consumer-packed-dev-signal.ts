/**
 * The packed Router gate runs this after pack:dry-run.
 * A real generated island subscribes to a model imported from Element's public
 * entry. Run with and without Vite discovery so a late optimizer reload cannot
 * hide a split signal engine.
 */
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { chromium, expect, firefox, webkit, type Browser, type Page } from '@playwright/test';
import {
  DEV_SERVER_DEPENDENCY_OVERRIDES,
  DEV_SERVER_STARTER_PIN,
  HONO_STARTER_PIN,
} from '../../packages/create/src/version.ts';
import { VITE_DEV_PIN } from '../repo/deps-vite-check.ts';
import {
  assertConsumerDoesNotResolveIntoRepository,
  assertInstalledDevServerOverrides,
  runProcess,
} from './consumer-packaged-process.ts';
import { resolvePackedAppTarballs, type PackedAppTarball } from './consumer-packaged-tarballs.ts';

const files = {
  'tsconfig.json': JSON.stringify({
    compilerOptions: {
      jsx: 'react-jsx',
      jsxImportSource: '@openelement/element',
      moduleResolution: 'bundler',
    },
    include: ['app'],
  }),
  'vite.config.ts': `import { openElement } from '@openelement/router/vite';
export default { plugins: openElement({ layout: false }) };
`,
  'app/routes/index.tsx': `import { definePage } from '@openelement/router';
export function Page() { return <main>Read-only route</main>; }
export default definePage(Page);
`,
  'app/routes/probe.tsx': `import { definePage } from '@openelement/router';
import '../islands/dev-signal.tsx';
export function Page() { return <main><dev-signal></dev-signal></main>; }
export default definePage(Page);
`,
  'app/model.ts': `import { computed, signal } from '@openelement/element';
export function createModel() {
  const amount = signal(1);
  function reconnect() {
    const hosts = document.querySelectorAll('dev-signal');
    if (hosts.length !== 1) throw new Error('expected one dev-signal host');
    const host = hosts[0];
    const output = host.shadowRoot.querySelector('output');
    const parent = host.parentNode;
    host.remove();
    amount.value = 4;
    if (output.textContent !== '75') throw new Error('disconnected output still subscribed');
    parent.appendChild(host);
    if (host.shadowRoot.querySelector('output') !== output) throw new Error('output replaced');
    host.setAttribute('data-reconnected', 'true');
  }
  return { reconnect, quantity: amount, total: computed(() => amount.value * 25) };
}
`,
  'app/islands/dev-signal.tsx': `import { defineIslandConfig } from '@openelement/router';
import { createModel } from '../model.ts';
export const openElement = defineIslandConfig({ root: 'shadow', hydrate: 'load', ssr: true, dsd: true });
export default function DevSignal() {
  const model = createModel();
  return <div>
    <output>{model.total.value}</output>
    <button type="button" onClick={() => { model.quantity.value = 3; }}>Triple</button>
    <button type="button" onClick={() => model.reconnect()}>Reconnect</button>
  </div>;
}
`,
};

async function verifyBrowser(
  origin: string,
  browser: Browser,
  noDiscovery: boolean,
): Promise<void> {
  const browserName = browser.browserType().name();
  const errors: string[] = [];
  const events: object[] = [];
  function observe(page: Page, visit: string): void {
    page.on('pageerror', (error) => {
      errors.push(error.message);
      events.push({ visit, event: 'pageerror', message: error.message, stack: error.stack });
    });
    page.on('requestfailed', (request) => {
      events.push({
        visit,
        event: 'requestfailed',
        url: request.url(),
        reason: request.failure()?.errorText,
      });
    });
    page.on('response', (response) => {
      if (response.request().resourceType() === 'script' || response.status() >= 400) {
        events.push({ visit, event: 'response', url: response.url(), status: response.status() });
      }
    });
    page.on('console', (message) => {
      if (message.type() === 'error' || message.type() === 'warning') {
        events.push({
          visit,
          event: 'console',
          severity: message.type(),
          message: message.text(),
          location: message.location(),
        });
      }
    });
  }

  try {
    const readOnlyPage = await browser.newPage();
    const readOnlyScripts: string[] = [];
    observe(readOnlyPage, 'read-only');
    readOnlyPage.on('request', (request) => {
      if (request.resourceType() === 'script') readOnlyScripts.push(request.url());
    });
    assert.equal((await readOnlyPage.goto(origin))?.status(), 200);
    assert.deepEqual(
      readOnlyScripts.filter((url) => /\/client\/islands\/|\/deps\//.test(url)),
      [],
    );
    await readOnlyPage.close();

    const page = await browser.newPage();
    const requests: string[] = [];
    let documents = 0;
    observe(page, 'first');
    page.on('request', (request) => {
      if (request.resourceType() === 'script') requests.push(request.url());
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents++;
    });
    assert.equal((await page.goto(origin + '/probe'))?.status(), 200);
    // Test registration on the actual host without polling animation frames.
    // The locator also follows the current document on a native Vite reload.
    await page.locator('dev-signal:defined').waitFor({ state: 'attached', timeout: 30_000 });
    const host = page.locator('dev-signal');
    const output = host.locator('output');
    await expect(output).toHaveText('25');
    await host.getByRole('button', { name: 'Triple' }).click();
    await expect(output).toHaveText('75');
    const initialDocuments = documents;
    if (noDiscovery) assert.equal(initialDocuments, 1, 'explicit optimization restarted the page');

    assert.ok(requests.some((url) => new URL(url).pathname === '/app/model.ts'));
    // Exercise cleanup from the installed application's own event handler.
    await host.getByRole('button', { name: 'Reconnect' }).click();
    await expect(host).toHaveAttribute('data-reconnected', 'true');
    await expect(output).toHaveText('100');
    await page.close();

    const subsequentPage = await browser.newPage();
    const subsequentScripts = new Set<string>();
    observe(subsequentPage, 'repeat');
    subsequentPage.on('request', (request) => {
      if (request.isNavigationRequest() && request.frame() === subsequentPage.mainFrame()) {
        subsequentScripts.clear();
      }
      if (request.resourceType() === 'script') subsequentScripts.add(request.url());
    });
    // Import exactly the URLs the repeat visit used, before adding any
    // dependencies to its graph. Avoid adopting a module script handle.
    const optimized: string[] = [];
    await subsequentPage.route(origin + '/identity.js', async (route) => {
      optimized.push(...[...subsequentScripts].filter((url) => url.includes('/deps/')));
      const entry = (suffix: string) =>
        optimized.findLast((url) => new URL(url).pathname.endsWith(suffix));
      const publicEntry = entry('/@openelement_element.js');
      const leaf = entry('/@openelement_element_internal_compiled_leaf-runtime.js');
      const shell = entry('/@openelement_element_internal_compiled_generated-element_shell.js');
      if (!publicEntry || !leaf || !shell) return route.abort();
      await route.fulfill({
        contentType: 'text/javascript',
        body: `import { signal as publicSignal } from ${JSON.stringify(publicEntry)};
import { signal as leafSignal } from ${JSON.stringify(leaf)};
document.documentElement.setAttribute('data-packed-probe-same-signal', String(publicSignal === leafSignal));`,
      });
    });
    await subsequentPage.addInitScript(() => {
      window.addEventListener(
        'click',
        () => {
          const script = document.createElement('script');
          script.type = 'module';
          script.src = '/identity.js';
          document.head.append(script);
        },
        { once: true },
      );
    });
    assert.equal((await subsequentPage.goto(origin + '/probe'))?.status(), 200);
    const subsequentIsland = subsequentPage.locator('dev-signal');
    const subsequentOutput = subsequentIsland.locator('output');
    await expect(subsequentOutput).toHaveText('25');
    await subsequentPage.locator('dev-signal:defined').waitFor({
      state: 'attached',
      timeout: 30_000,
    });
    await subsequentIsland.getByRole('button', { name: 'Triple' }).click();
    await expect(subsequentOutput).toHaveText('75');

    await expect(subsequentPage.locator('html')).toHaveAttribute(
      'data-packed-probe-same-signal',
      'true',
      { timeout: 30_000 },
    );
    assert.deepEqual(errors, []);
    console.log(
      `${browserName} ${browser.version()}: 25→75, cleanup/reconnect, repeat visit, shared runtime; ${optimized.length} prebundled script URLs, ${initialDocuments} initial document request(s)`,
    );
  } catch (cause) {
    console.error(JSON.stringify({ browser: browserName, noDiscovery, events }, null, 2));
    throw cause;
  }
}

async function verifyVite(
  vite: string,
  tarballs: readonly PackedAppTarball[],
  browsers: Map<typeof chromium, Browser>,
): Promise<void> {
  const initialRoot = process.cwd();
  const root = await mkdtemp(join(tmpdir(), 'oe-packed-dev-signal-'));
  try {
    const dependencies = Object.fromEntries(
      tarballs.map(({ name, path }) => [name, `file:${path}`]),
    );
    await writeFile(
      join(root, 'package.json'),
      JSON.stringify({
        private: true,
        type: 'module',
        dependencies: {
          ...dependencies,
          vite,
          hono: HONO_STARTER_PIN,
          '@hono/vite-dev-server': DEV_SERVER_STARTER_PIN,
        },
        overrides: { '@hono/vite-dev-server': DEV_SERVER_DEPENDENCY_OVERRIDES },
      }),
    );
    for (const [name, content] of Object.entries(files)) {
      const path = join(root, name);
      await mkdir(dirname(path), { recursive: true });
      await writeFile(path, content);
    }
    const install = await runProcess(
      'npm',
      ['install', '--ignore-scripts', '--no-audit', '--no-fund'],
      root,
    );
    assert.equal(install.success, true, install.output);
    await assertConsumerDoesNotResolveIntoRepository(join(root, 'node_modules'), 'dev signal', {
      requiredPackages: [...Object.keys(dependencies), 'vite'],
    });
    await assertInstalledDevServerOverrides(root);
    const resolveInstalled = createRequire(join(root, 'package.json'));
    assert.equal(resolveInstalled('vite/package.json').version, vite);
    const viteModule = pathToFileURL(resolveInstalled.resolve('vite')).href;
    const { createServer }: typeof import('vite') = await import(viteModule);
    process.chdir(root);
    for (const noDiscovery of [true, false]) {
      const host = '127.0.0.1';
      const server = await createServer({
        configLoader: 'native',
        cacheDir: join(root, 'node_modules', noDiscovery ? '.vite-explicit' : '.vite'),
        optimizeDeps: { noDiscovery },
        server: { host, port: 0, strictPort: true },
      });
      try {
        const { httpServer } = server;
        assert.ok(httpServer, 'Vite must expose its HTTP server');
        // Vite's dev-server listen() falls back to its default port for 0.
        const listening = once(httpServer, 'listening');
        httpServer.listen(0, host);
        await listening;
        const address = httpServer.address();
        assert.ok(address && typeof address === 'object', 'Vite must listen on a TCP address');
        assert.equal(address.address, host);
        const { port } = address;
        assert.ok(
          Number.isInteger(port) && port > 0 && port <= 65_535,
          `Invalid Vite port ${port}`,
        );
        console.log(`Vite ${vite}, discovery ${noDiscovery ? 'disabled' : 'enabled'}`);
        for (const engine of [chromium, firefox, webkit]) {
          // macOS CI has timed out in Firefox cells that reused a browser process.
          const reuse = engine !== firefox;
          const browser = (reuse ? browsers.get(engine) : undefined) ?? (await engine.launch());
          if (reuse) browsers.set(engine, browser);
          try {
            await verifyBrowser(`http://${host}:${port}`, browser, noDiscovery);
          } finally {
            if (reuse) {
              for (const context of browser.contexts()) await context.close();
            } else {
              await browser.close();
            }
          }
        }
      } finally {
        await server.close();
      }
    }
  } finally {
    process.chdir(initialRoot);
    await rm(root, { recursive: true, force: true });
  }
}

const tarballs = await resolvePackedAppTarballs();
const browsers = new Map<typeof chromium, Browser>();
try {
  for (const vite of [VITE_DEV_PIN, '8.0.0']) {
    await verifyVite(vite, tarballs, browsers);
  }
} finally {
  await Promise.all([...browsers.values()].map((browser) => browser.close()));
}
