/**
 * `defineElement` modules in the Router dev server.
 *
 * The Router dev host runs its own `open:core` transform (`plugin-hmr.ts`)
 * instead of the compiler plugin's transform. A `defineElement` declaration
 * must be normalized on that path too, through the same compiler adapter the
 * build path uses: a pure declaration registers its generated class, a mixed
 * page/element module keeps its page default and helper exports, and an edit
 * reloads instead of re-executing an already-defined tag in place.
 *
 * This drives the real Vite dev server: SSR document requests for both module
 * shapes, then Chromium importing the dev-transformed modules and interacting
 * with the upgraded elements, then HMR/reload after editing each module.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import { afterAll, expect, test } from 'vitest';
import { openElement } from '../src/vite/index.ts';

const pureCounterSource = (initial: number) => `
import { defineElement, signal } from '@openelement/element';

function PureCounter(props: { label: string }) {
  const count = signal(${initial});
  return <button type="button" onClick={() => count.value++}>{props.label}: {count.value}</button>;
}

export default defineElement(PureCounter, {
  tag: 'pure-dev-counter',
  props: { label: { reflect: true } },
});
`;

const mixedPageSource = (body: string) => `
import { defineElement, signal } from '@openelement/element';

export const PAGE_TITLE = 'mixed-dev-title';
export function formatCount(n: number) {
  return '#' + n;
}

function Widget() {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>{count.value}</button>;
}

export const MixedWidget = defineElement(Widget, { tag: 'mixed-dev-widget' });

export default function MixedPage() {
  return (
    <main data-mixed-page>
      <span data-title>${body}</span>
      <mixed-dev-widget></mixed-dev-widget>
    </main>
  );
}
`;

const FILES: Record<string, string> = {
  'package.json': '{"type":"module","private":true}',
  'public/dev-loader.js': `
import('/app/components/pure-counter.tsx').catch((error) => {
  window.__devLoaderError = String((error && error.stack) || error);
});
`,
  'app/components/pure-counter.tsx': pureCounterSource(0),
  'app/routes/index.tsx': `
export default function Home() {
  return (
    <main data-home>
      <pure-dev-counter label="Pure"></pure-dev-counter>
    </main>
  );
}
`,
  'app/routes/mixed.tsx': mixedPageSource('page-body'),
};

/** Import a dev module in the page via a real module script (not eval). */
async function importInPage(
  page: Awaited<ReturnType<Awaited<ReturnType<typeof chromium.launch>>['newPage']>>,
  specifier: string,
  key: string,
): Promise<Record<string, unknown>> {
  await page.addScriptTag({
    type: 'module',
    content:
      `import(${JSON.stringify(specifier)})` +
      `.then((m) => { window[${JSON.stringify(key)}] = m; })` +
      `.catch((e) => { window[${JSON.stringify(key + 'Err')}] = String((e && e.stack) || e); });`,
  });
  await page.waitForFunction(
    ([moduleKey, errorKey]) =>
      (window as unknown as Record<string, unknown>)[moduleKey] !== undefined ||
      (window as unknown as Record<string, unknown>)[errorKey] !== undefined,
    [key, key + 'Err'],
    { timeout: 10_000 },
  );
  const state = await page.evaluate(
    ([moduleKey, errorKey]) => {
      const globals = window as unknown as Record<string, unknown>;
      return {
        error: globals[errorKey] ?? null,
        keys: globals[moduleKey] ? Object.keys(globals[moduleKey] as object) : [],
      };
    },
    [key, key + 'Err'],
  );
  if (state.error !== null) throw new Error(String(state.error));
  return state;
}

const tempRoots: string[] = [];
afterAll(async () => {
  for (const root of tempRoots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function createProject(): Promise<string> {
  const parent = join(import.meta.dirname, '../../../www/.openElement');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'defined-element-dev-'));
  tempRoots.push(root);
  for (const [path, source] of Object.entries(FILES)) {
    const file = join(root, path);
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, source, 'utf8');
  }
  return root;
}

test('dev server normalizes defineElement modules, registers them in the DOM, and reloads after edits', async () => {
  const root = await createProject();
  const pageErrors: string[] = [];
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  let server: Awaited<ReturnType<typeof createServer>> | undefined;
  try {
    server = await createServer({
      configFile: false,
      root,
      logLevel: 'silent',
      plugins: [
        openElement({
          layout: false,
          tailwind: false,
          head: { scripts: [{ src: '/dev-loader.js' }] },
        }),
      ],
      server: { port: 0, host: '127.0.0.1' },
    });
    await server.listen();
    const address = server.httpServer!.address();
    if (!address || typeof address === 'string') throw Error('Missing address');
    const base = 'http://127.0.0.1:' + address.port;

    // SSR: a pure defineElement module rendered as a tag (no side-effect
    // import on the server) and a page module that itself declares an element.
    const home = await fetch(base + '/');
    const homeHtml = await home.text();
    expect(home.status, homeHtml.slice(0, 800)).toBe(200);
    expect(homeHtml).toContain('data-home');
    expect(homeHtml).toContain('<pure-dev-counter');
    expect(homeHtml).toContain('/dev-loader.js');

    const mixed = await fetch(base + '/mixed');
    const mixedHtml = await mixed.text();
    expect(mixed.status, mixedHtml.slice(0, 1200)).toBe(200);
    expect(mixedHtml).toContain('data-mixed-page');
    expect(mixedHtml).toContain('page-body');
    expect(mixedHtml).toContain('<mixed-dev-widget');

    browser = await chromium.launch({ headless: true });
    const page = await browser.newPage();
    page.on('pageerror', (error) => pageErrors.push(error.message));

    // Client: the browser requests the dev-transformed pure module through the
    // document loader, upgrades the SSR tag, and runs the generated handler.
    await page.goto(base + '/', { waitUntil: 'networkidle' });
    await page.waitForFunction(() => customElements.get('pure-dev-counter') !== undefined);
    const pureButton = page.locator('pure-dev-counter button');
    await expect.poll(() => pureButton.textContent()).toBe('Pure: 0');
    await pureButton.click();
    await expect.poll(() => pureButton.textContent()).toBe('Pure: 1');
    expect(
      await page.evaluate(() => (window as { __devLoaderError?: string }).__devLoaderError ?? null),
    ).toBeNull();

    // Client: a page+element module requested from the dev server must keep
    // the page default/helper exports while registering its element.
    await importInPage(page, '/app/routes/mixed.tsx', '__mixedMod');
    await page.waitForFunction(() => customElements.get('mixed-dev-widget') !== undefined);
    const mixedModule = await page.evaluate(() => {
      const mod = (
        window as unknown as {
          __mixedMod: {
            default: unknown;
            MixedWidget: unknown;
            PAGE_TITLE: string;
            formatCount: (n: number) => string;
          };
        }
      ).__mixedMod;
      return {
        pageIsElement: mod.default === (customElements.get('mixed-dev-widget') as unknown),
        widgetMatches: mod.MixedWidget === customElements.get('mixed-dev-widget'),
        title: mod.PAGE_TITLE,
        formatted: mod.formatCount(7),
      };
    });
    expect(mixedModule).toEqual({
      pageIsElement: false,
      widgetMatches: true,
      title: 'mixed-dev-title',
      formatted: '#7',
    });

    // Navigate to the page whose SSR document carries the mixed element, then
    // load the route module in this document and exercise the upgraded widget.
    await page.goto(base + '/mixed', { waitUntil: 'networkidle' });
    await page.waitForFunction(() => customElements.get('pure-dev-counter') !== undefined);
    await importInPage(page, '/app/routes/mixed.tsx', '__mixedMod2');
    await page.waitForFunction(() => customElements.get('mixed-dev-widget') !== undefined);
    const widgetButton = page.locator('mixed-dev-widget button');
    await expect.poll(() => widgetButton.textContent()).toBe('0');
    await widgetButton.click();
    await expect.poll(() => widgetButton.textContent()).toBe('1');

    // HMR/reload: editing the pure module must reload the page and register a
    // fresh class; re-executing the old registration in place would throw
    // "Custom element tag already registered".
    await page.goto(base + '/', { waitUntil: 'networkidle' });
    await page.waitForFunction(() => customElements.get('pure-dev-counter') !== undefined);
    const counterPath = join(root, 'app/components/pure-counter.tsx');
    await writeFile(counterPath, pureCounterSource(5));
    await expect
      .poll(
        async () => {
          try {
            return await page.locator('pure-dev-counter button').textContent();
          } catch {
            return null;
          }
        },
        { timeout: 15_000 },
      )
      .toBe('Pure: 5');
    expect(
      await page.evaluate(() => (window as { __devLoaderError?: string }).__devLoaderError ?? null),
    ).toBeNull();

    // HMR/reload: editing the mixed page+element module must pick up the new
    // page text and still allow a fresh element registration after reload.
    await page.goto(base + '/mixed', { waitUntil: 'networkidle' });
    await page.waitForFunction(() => customElements.get('pure-dev-counter') !== undefined);
    await importInPage(page, '/app/routes/mixed.tsx', '__mixedMod3');
    await page.waitForFunction(() => customElements.get('mixed-dev-widget') !== undefined);
    const mixedPath = join(root, 'app/routes/mixed.tsx');
    const priorMixed = await readFile(mixedPath, 'utf8');
    await writeFile(mixedPath, priorMixed.replace('page-body', 'page-body-2'));
    await expect
      .poll(
        async () => {
          try {
            return await page.locator('[data-mixed-page]').textContent();
          } catch {
            return null;
          }
        },
        { timeout: 15_000 },
      )
      .toContain('page-body-2');
    await importInPage(page, '/app/routes/mixed.tsx', '__mixedMod4');
    await page.waitForFunction(() => customElements.get('mixed-dev-widget') !== undefined);
    const reloadedWidget = page.locator('mixed-dev-widget button');
    await expect.poll(() => reloadedWidget.textContent()).toBe('0');
    await reloadedWidget.click();
    await expect.poll(() => reloadedWidget.textContent()).toBe('1');
    expect(pageErrors).toEqual([]);
  } finally {
    await browser?.close();
    await server?.close();
  }
}, 120_000);
