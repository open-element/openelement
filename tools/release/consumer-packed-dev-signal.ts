/**
 * The packed Router gate runs this after pack:dry-run.
 * A real generated island subscribes to a model imported from Element's public
 * entry. Run with and without Vite discovery so a late optimizer reload cannot
 * hide a split signal engine.
 */
import { resolveModuleURL } from 'exsolve';
import assert from 'node:assert/strict';
import { readFile, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { chromium, expect, firefox, webkit, type Browser, type Page } from '@playwright/test';
import { ROOT_DEV_PINS } from '../lib/root-dev-pins.ts';
import {
  assertConsumerDoesNotResolveIntoRepository,
  assertRouterPeersAbsent,
} from './consumer-packaged-process.ts';
import {
  packedFileSpecs,
  resolvePackedAppTarballs,
  installPacked,
} from './consumer-packaged-tarballs.ts';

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
  // Load this through Vite only after the island is interactive. It must
  // reuse the modules already loaded by the application.
  'identity.js': `import { signal as publicSignal } from '@openelement/element';
import { signal as leafSignal } from '@openelement/element/internal/compiled/leaf-runtime';
import '@openelement/element/internal/compiled/generated-element/shell';
document.documentElement.setAttribute('data-packed-probe-same-signal', String(publicSignal === leafSignal));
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

async function verifyBrowser(origin: string, browser: Browser, cachePath: string): Promise<void> {
  const browserName = browser.browserType().name();
  const isPrebundled = (url: string) => new URL(url).pathname.includes('/' + cachePath + '/');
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
      readOnlyScripts.filter(
        (url) => isPrebundled(url) || new URL(url).pathname.startsWith('/client/islands/'),
      ),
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
    await page.locator('dev-signal:defined').waitFor({ state: 'attached', timeout: 30_000 });
    const host = page.locator('dev-signal');
    const output = host.locator('output');
    await expect(output).toHaveText('25');
    await host.getByRole('button', { name: 'Triple' }).click();
    await expect(output).toHaveText('75');

    assert.ok(requests.some(isPrebundled), 'the island must load optimized dependencies');
    assert.ok(requests.some((url) => new URL(url).pathname === '/app/model.ts'));
    // Exercise cleanup from the installed application's own event handler.
    await host.getByRole('button', { name: 'Reconnect' }).click();
    await expect(host).toHaveAttribute('data-reconnected', 'true');
    await expect(output).toHaveText('100');
    assert.equal(documents, 1, 'dependency optimization restarted the page');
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

    const beforeProbe = new Set(subsequentScripts);
    await subsequentPage.addScriptTag({ type: 'module', url: origin + '/identity.js' });
    await expect(subsequentPage.locator('html')).toHaveAttribute(
      'data-packed-probe-same-signal',
      'true',
      { timeout: 30_000 },
    );
    assert.deepEqual(
      [...subsequentScripts].filter((url) => !beforeProbe.has(url)),
      [origin + '/identity.js'],
      'the identity probe must reuse all three runtime imports',
    );
    assert.deepEqual(errors, []);
    console.log(
      `${browserName} ${browser.version()}: 25→75, cleanup/reconnect, repeat visit, shared runtime; ${documents} initial document request(s)`,
    );
  } catch (cause) {
    console.error(JSON.stringify({ browser: browserName, cachePath, events }, null, 2));
    throw cause;
  }
}

const tarballs = await resolvePackedAppTarballs();
const vite = ROOT_DEV_PINS.vite;
const initialRoot = process.cwd();
const root = await mkdtemp(join(tmpdir(), 'oe-packed-dev-signal-'));
try {
  const dependencies = packedFileSpecs(tarballs);
  await writeFile(
    join(root, 'package.json'),
    JSON.stringify({
      private: true,
      type: 'module',
      dependencies: {
        ...dependencies,
        vite,
      },
    }),
  );
  for (const [name, content] of Object.entries(files)) {
    const path = join(root, name);
    await mkdir(dirname(path), { recursive: true });
    await writeFile(path, content);
  }
  await installPacked(root, tarballs);
  await assertConsumerDoesNotResolveIntoRepository(join(root, 'node_modules'), 'dev signal', {
    requiredPackages: ['vite'],
  });
  assertRouterPeersAbsent(root, ['@hono/vite-dev-server', 'hono']);

  assert.equal(
    JSON.parse(
      await readFile(
        new URL(resolveModuleURL('vite/package.json', { from: root, cache: false })),
        'utf8',
      ),
    ).version,
    vite,
  );
  const viteModule = resolveModuleURL('vite', { from: root, cache: false });
  const { createServer }: typeof import('vite') = await import(viteModule);
  process.chdir(root);
  for (const noDiscovery of [true, false]) {
    const host = '127.0.0.1';
    const cachePath = noDiscovery ? 'node_modules/.vite-explicit' : 'node_modules/.vite';
    const server = await createServer({
      configLoader: 'native',
      cacheDir: join(root, cachePath),
      optimizeDeps: { noDiscovery },
      server: { host, port: 0 },
    });
    try {
      await server.listen();
      const address = server.httpServer?.address();
      assert.ok(address && typeof address === 'object', 'Vite must listen on a TCP address');
      assert.equal(address.address, host);
      const { port } = address;
      assert.ok(Number.isInteger(port) && port > 0 && port <= 65_535, `Invalid Vite port ${port}`);
      console.log(`Vite ${vite}, discovery ${noDiscovery ? 'disabled' : 'enabled'}`);
      for (const engine of [chromium, firefox, webkit]) {
        await using browser = await engine.launch();
        await verifyBrowser(`http://${host}:${port}`, browser, cachePath);
      }
    } finally {
      await server.close();
    }
  }
} finally {
  process.chdir(initialRoot);
  await rm(root, { recursive: true, force: true });
}
