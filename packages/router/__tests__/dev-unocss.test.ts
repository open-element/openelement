import { createServer as createHttpServer } from 'node:http';
import { readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Plugin, ViteDevServer } from 'vite';
import { afterAll, afterEach, expect, test, vi } from 'vitest';
import { openElement } from '../src/vite/index.ts';
import { createUnocssTestApp } from './unocss-test-app.ts';

/** The synthesized app root every dev server in this suite renders. */
const app = createUnocssTestApp({ tempDir: tmpdir() });
const ROOT = app.root;

interface DevHandle {
  base: string;
  server: ViteDevServer;
  close: () => Promise<void>;
}

const handles: DevHandle[] = [];

afterEach(async () => {
  for (const handle of handles.splice(0)) await handle.close();
});
afterAll(() => app.cleanup());

/** Boot a real dev server over the fixture, loopback-only. */
async function bootDev(plugins: Plugin[]): Promise<DevHandle> {
  const { createServer } = await import('vite');
  const previousCwd = process.cwd();
  process.chdir(ROOT);
  let server: ViteDevServer;
  try {
    server = await createServer({
      root: ROOT,
      logLevel: 'silent',
      configFile: false,
      oxc: { jsx: { runtime: 'automatic', importSource: '@openelement/element' } },
      server: { middlewareMode: true, ws: false },
      plugins,
    });
  } finally {
    process.chdir(previousCwd);
  }
  const httpServer = createHttpServer((request, response) => {
    server.middlewares(request, response, () => {
      response.statusCode = 404;
      response.end('not found');
    });
  });
  await new Promise<void>((resolve, reject) => {
    httpServer.once('error', reject);
    httpServer.listen(0, '127.0.0.1', resolve);
  });
  const address = httpServer.address();
  if (address === null || typeof address !== 'object') throw new Error('dev server did not bind');
  const handle: DevHandle = {
    base: `http://127.0.0.1:${address.port}`,
    server,
    close: async () => {
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      await server.close();
    },
  };
  handles.push(handle);
  return handle;
}

/** The document one dev URL answers. */
async function fetchText(url: string): Promise<string> {
  return await fetch(url).then((response) => response.text());
}

test('UnoCSS delivers the document and shadow sheets as external resources', async () => {
  const handle = await bootDev(openElement());
  const doc = await fetchText(`${handle.base}/`);
  const href = /<link rel="stylesheet" href="([^"]*unocss-document\.[^"]+\.css)" \/>/.exec(
    doc,
  )?.[1];
  expect(href, 'the head links the generated document sheet').toBeDefined();

  const response = await fetch(`${handle.base}${href}`);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  expect(response.headers.get('content-type')).toContain('text/css');
  const css = await response.text();
  expect(css, 'the declared token source and its import are compiled').toContain(
    '--color-foreground',
  );
  expect(css).toContain(':where(html)');
  expect(css, 'the page utilities are compiled').toMatch(/\.px-6\s*\{/);
  expect(css, 'an application declaration includes the reset').toContain('box-sizing: border-box');
  expect(await fetchText(`${handle.base}/`), 'the same facts keep the same resource URL').toContain(
    href!,
  );

  const target = /--probe-swatch:\s*url\('([^']+)'\)/.exec(css)?.[1];
  expect(target, 'the source-relative swatch is rebased onto the served sheet').toBeDefined();
  expect(target).not.toBe('./probe-swatch.svg');
  const swatch = await fetch(new URL(target!, `${handle.base}${href}`));
  expect(swatch.status).toBe(200);
  expect(swatch.headers.get('content-type')).toContain('image/svg');
  expect(await swatch.text()).toContain('<rect');

  const card = doc.slice(doc.indexOf('<probe-unocss-card'), doc.indexOf('</probe-unocss-card>'));
  expect(card).toContain('<template shadowrootmode="open">');
  expect(card).not.toContain('<style');
  const componentHref = /href="([^"]*unocss-components\.[^"]+\.css)"/.exec(card)?.[1];
  expect(componentHref, 'the declarative shadow root links the component sheet').toBeDefined();
  const sheet = await fetchText(`${handle.base}${componentHref}`);
  expect(sheet, 'the shadow utilities compiled').toMatch(/\.gap-2\s*\{/);
  expect(sheet, 'the shadow sheet has no document reset').not.toContain('box-sizing: border-box');

  const adapter = (
    await handle.server.environments.client.transformRequest('\0oe-style-components-dev.js')
  )?.code;
  expect(adapter).toContain('__openElementDevStyleSheets');
  expect(adapter).toContain('sheet.replace(');
  expect(adapter).not.toContain('createElement');
});

test('the generated shadow island keeps the provider sheet after dev upgrade', async () => {
  const { chromium } = await import('@playwright/test');
  const handle = await bootDev(openElement());
  const browser = await chromium.launch();
  const previousCwd = process.cwd();
  // The virtual client entry resolves its island imports from the dev process root.
  process.chdir(ROOT);
  try {
    const page = await browser.newPage();
    await page.addInitScript(() => {
      const define = customElements.define.bind(customElements);
      customElements.define = (tag, constructor, options) => {
        if (tag === 'probe-unocss-card') {
          const article = document.querySelector(tag)?.shadowRoot?.querySelector('article');
          article?.setAttribute('data-test-before-upgrade', '');
        }
        define(tag, constructor, options);
      };
    });
    await page.goto(handle.base);
    const article = page.locator('probe-unocss-card article[data-test-before-upgrade]');
    await page.waitForFunction(() =>
      document.querySelector('probe-unocss-card')?.matches(':defined'),
    );
    expect(await article.textContent()).toContain('The shadow control compiles through UnoCSS.');
    expect(await article.evaluate((element) => getComputedStyle(element).columnGap)).toBe('8px');
    expect(await article.evaluate((element) => getComputedStyle(element).borderTopWidth)).toBe(
      '1px',
    );
    const entry = await fetchText(`${handle.base}/client/islands/client.js`);
    expect(entry).not.toContain('oe-style-components-dev');
  } finally {
    process.chdir(previousCwd);
    await browser.close();
  }
});

/** Both dev sheets as the served document declares them. */
async function devSheets(
  handle: DevHandle,
): Promise<{ documentHref: string; componentHref: string; document: string; component: string }> {
  const doc = await fetchText(`${handle.base}/`);
  const documentHref = /href="([^"]*unocss-document\.[^"]+\.css)"/.exec(doc)?.[1];
  const card = doc.slice(doc.indexOf('<probe-unocss-card'), doc.indexOf('</probe-unocss-card>'));
  const componentHref = /href="([^"]*unocss-components\.[^"]+\.css)"/.exec(card)?.[1];
  expect(documentHref, 'the document declares its sheet').toBeDefined();
  expect(componentHref, 'the DSD declares the component sheet').toBeDefined();
  return {
    documentHref: documentHref!,
    componentHref: componentHref!,
    document: await fetchText(`${handle.base}${documentHref}`),
    component: await fetchText(`${handle.base}${componentHref}`),
  };
}

test('editing UnoCSS configuration in an OS temp root refreshes both sheets', async () => {
  const configPath = join(ROOT, 'uno.config.ts');
  const original = readFileSync(configPath, 'utf8');
  const handle = await bootDev(openElement());
  const sent: unknown[] = [];
  handle.server.ws.send = (...args: unknown[]) => {
    sent.push(args[0]);
  };
  const before = await devSheets(handle);
  expect(before.component).toContain('.bg-primary\\/14');
  expect(original).toContain('presets: [presetWind4()]');
  const importantCount = (css: string) => (css.match(/!important/g) ?? []).length;
  const timeout = { timeout: 15_000, interval: 100 };

  try {
    sent.length = 0;
    writeFileSync(
      configPath,
      original.replace('presets: [presetWind4()]', 'presets: [presetWind4({ important: true })]'),
      'utf8',
    );
    const after = await vi.waitFor(async () => {
      const sheets = await devSheets(handle);
      expect(sheets.documentHref, 'the served head points at the new document sheet').not.toBe(
        before.documentHref,
      );
      expect(sheets.componentHref, 'the component sheet updates in place').toBe(
        before.componentHref,
      );
      expect(importantCount(sheets.document)).toBeGreaterThan(importantCount(before.document));
      expect(importantCount(sheets.component)).toBeGreaterThan(importantCount(before.component));
      expect(sent.length, 'the server announces the stylesheet change').toBeGreaterThan(0);
      return sheets;
    }, timeout);

    const moved = await fetch(`${handle.base}${after.documentHref}`);
    expect(moved.status).toBe(200);
    expect(moved.headers.get('content-type')).toContain('text/css');
    await moved.text();

    writeFileSync(configPath, original, 'utf8');
    await vi.waitFor(async () => {
      const sheets = await devSheets(handle);
      expect(importantCount(sheets.document), 'the second edit reaches the document sheet').toBe(
        importantCount(before.document),
      );
      expect(importantCount(sheets.component), 'the second edit reaches the component sheet').toBe(
        importantCount(before.component),
      );
    }, timeout);
  } finally {
    writeFileSync(configPath, original, 'utf8');
  }
});
