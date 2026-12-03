/**
 * The packed Router gate runs this after pack:dry-run.
 * A real generated island subscribes to a model imported from Element's public
 * entry. Run with and without Vite discovery so a late optimizer reload cannot
 * hide a split signal engine.
 */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { pathToFileURL } from 'node:url';
import { chromium, expect, firefox, webkit, type Page } from '@playwright/test';
import {
  DEV_SERVER_DEPENDENCY_OVERRIDES,
  DEV_SERVER_STARTER_PIN,
  HONO_STARTER_PIN,
} from '../../packages/create/src/version.ts';
import { VITE_DEV_PIN } from '../repo/deps-vite-check.ts';
import {
  assertConsumerDoesNotResolveIntoRepository,
  assertInstalledDevServerOverrides,
  reservePort,
  runProcess,
} from './consumer-packaged-process.ts';
import { resolvePackedAppTarballs } from './consumer-packaged-tarballs.ts';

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
  'app/model.ts': `import { computed, signal, type Signal } from '@openelement/element';
export let quantity: Signal<number>;
export function createModel() {
  const amount = signal(1);
  quantity = amount;
  return { quantity: amount, total: computed(() => amount.value * 25) };
}
`,
  'app/islands/dev-signal.tsx': `import { defineIslandConfig } from '@openelement/router';
import { createModel } from '../model.ts';
export const openElement = defineIslandConfig({ root: 'shadow', hydrate: 'load', ssr: true, dsd: true });
export default function DevSignal() {
  const model = createModel();
  return <div><output>{model.total.value}</output><button type="button" onClick={() => { model.quantity.value = 3; }}>Triple</button></div>;
}
`,
};

async function verifyBrowser(
  origin: string,
  browserType: typeof chromium,
  noDiscovery: boolean,
): Promise<void> {
  const browser = await browserType.launch();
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

    const page = await browser.newPage();
    const requests: string[] = [];
    let documents = 0;
    observe(page, 'first');
    page.on('request', (request) => {
      if (request.resourceType() === 'script') requests.push(request.url());
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) documents++;
    });
    assert.equal((await page.goto(origin + '/probe'))?.status(), 200);
    await page.waitForFunction(() => customElements.get('dev-signal') !== undefined);
    await page.evaluate(() => customElements.whenDefined('dev-signal'));
    const host = page.locator('dev-signal');
    const output = host.locator('output');
    await expect(output).toHaveText('25');
    await host.getByRole('button', { name: 'Triple' }).click();
    await expect(output).toHaveText('75');
    const initialDocuments = documents;
    if (noDiscovery) assert.equal(initialDocuments, 1, 'explicit optimization restarted the page');

    const modelUrl = requests.findLast((url) => new URL(url).pathname === '/app/model.ts');
    assert.ok(modelUrl, 'the generated island did not load the public-entry model');
    await host.evaluate(async (element, modelUrl) => {
      const output = element.shadowRoot!.querySelector('output')!;
      const parent = element.parentNode!;
      const { quantity } = await import(modelUrl);
      element.remove();
      quantity.value = 4;
      if (output.textContent !== '75') throw new Error('disconnected output still subscribed');
      parent.appendChild(element);
    }, modelUrl);
    await expect(output).toHaveText('100');
    const subsequentPage = await browser.newPage();
    const subsequentScripts = new Set<string>();
    observe(subsequentPage, 'repeat');
    subsequentPage.on('request', (request) => {
      if (request.resourceType() === 'script') subsequentScripts.add(request.url());
    });
    assert.equal((await subsequentPage.goto(origin + '/probe'))?.status(), 200);
    const subsequentIsland = subsequentPage.locator('dev-signal');
    const subsequentOutput = subsequentIsland.locator('output');
    await expect(subsequentOutput).toHaveText('25');
    await subsequentPage.waitForFunction(() => customElements.get('dev-signal') !== undefined);
    await subsequentIsland.getByRole('button', { name: 'Triple' }).click();
    await expect(subsequentOutput).toHaveText('75');

    const optimized = [...subsequentScripts].filter((url) => url.includes('/deps/'));
    const entry = (suffix: string) =>
      optimized.findLast((url) => new URL(url).pathname.endsWith(suffix));
    const publicEntry = entry('/@openelement_element.js');
    const leaf = entry('/@openelement_element_internal_compiled_leaf-runtime.js');
    const shell = entry('/@openelement_element_internal_compiled_generated-element_shell.js');
    assert.ok(publicEntry && leaf && shell, optimized.join('\n'));
    const sameSignal = await subsequentPage.evaluate(
      async ([publicEntry, leaf]) => {
        return (await import(publicEntry)).signal === (await import(leaf)).signal;
      },
      [publicEntry, leaf] as const,
    );
    assert.equal(sameSignal, true);
    assert.deepEqual(errors, []);
    console.log(
      `${browserType.name()} ${browser.version()}: 25→75, cleanup/reconnect, repeat visit, shared runtime; ${optimized.length} prebundled script URLs, ${initialDocuments} initial document request(s)`,
    );
  } catch (cause) {
    console.error(JSON.stringify({ browser: browserType.name(), noDiscovery, events }, null, 2));
    throw cause;
  } finally {
    await browser.close();
  }
}

const tarballs = await resolvePackedAppTarballs();
const initialRoot = process.cwd();
for (const vite of [VITE_DEV_PIN, '8.0.0']) {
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
      const port = await reservePort();
      const server = await createServer({
        configLoader: 'native',
        cacheDir: join(root, 'node_modules', noDiscovery ? '.vite-explicit' : '.vite'),
        optimizeDeps: { noDiscovery },
        server: { host: '127.0.0.1', port, strictPort: true },
      });
      try {
        await server.listen();
        const address = server.httpServer?.address();
        assert.ok(address && typeof address === 'object');
        assert.equal(address.port, port);
        console.log(`Vite ${vite}, discovery ${noDiscovery ? 'disabled' : 'enabled'}`);
        for (const engine of [chromium, firefox, webkit]) {
          await verifyBrowser(`http://127.0.0.1:${address.port}`, engine, noDiscovery);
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
