/**
 * S-C1.3 — CSS delivery from an SSR link to a live constructable sheet.
 * Exercise shadow and light instances, styles, assets, imports, media queries
 * and page text edits against the same real browser session.
 */

import { mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, test, vi } from 'vitest';
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserContext,
  type Page,
} from '@playwright/test';
import type { BrowserEngine } from 'playwright-core';
import type { ViteDevServer } from 'vite';
import { styleRequestModuleId } from '../src/vite/internal/style-requests.ts';
import {
  devSheetAdapterModule,
  devStyleDigest,
  devAuthoredStyleUrl,
} from '../src/vite/internal/style-assets-dev.ts';
import { styleAssetGraphId } from '../src/vite/internal/style-assets-identity.ts';
import { openElement } from '../src/vite/app-vite.ts';
import { VIRTUAL_ENTRY_ID } from '../src/vite/plugin-virtual-modules.ts';
import { STYLE_SHEET_READY } from '@openelement/protocol/style-sheet';

const FIXTURE_DIR = join(import.meta.dirname!, '../__test_fixtures__/dev-authored-css');
const SUBPATH = '/sub/';
const ABOUT_ROUTE = join(FIXTURE_DIR, 'app/routes/about.tsx');

/** The 1×1 PNG the authored sheet references through `url('./card.png')`. */
const CARD_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==';

const CARD_EXTRA_CSS = `/* The imported dependency: Vite's CSS pipeline inlines it
   into the served resource, so this rule must be observable in the browser. */
.card-extra {
  letter-spacing: 3px;
}
`;

const CARD_CSS = `@import './card-extra.css';

.card {
  --card-tone: rgb(11, 22, 33);
  color: var(--card-tone);
  /* A public asset: one URL form that works in dev and after a build. */
  background-image: url('/card.png');
  background-repeat: repeat;
}

.card-relative {
  /* The relative-resolution probe: Vite's CSS pipeline rewrites this to a
     base-absolute dev URL, so a <link> delivery and an adopted sheet resolve
     it identically — the semantic external delivery must preserve. */
  background-image: url('./card-sibling.png');
}

@media (min-width: 1px) {
  .card {
    padding-block-start: 4px;
  }
}

.card {
  & > .card-inner {
    text-transform: uppercase;
  }
}
`;

/** The S-C1.3 RED marker: a token only the authored sheet declares. */
const AUTHORED_CSS_TOKEN = '--card-tone';

const LIGHT_CARD_CSS = `:host {
  display: block;
}

.light-card {
  --light-tone: rgb(0, 0, 200);
  --selector: :host;
  color: var(--light-tone);
}

.icon\\:host {
  color: rgb(0, 0, 0);
}

.light-card-shared {
  color: rgb(200, 0, 0);
}
`;

// The generated island owns a shadow sheet and consumes the label attribute.
const CARD_TSX = `import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  hydrate: 'load',
  ssr: true,
  dsd: true,
  tag: 'dev-css-card',
  root: 'shadow',
  styles: ['./card.css'],
  properties: {
    label: { default: '' },
  },
});

export default function DevCssCard(props: { label: string }) {
  return (
    <article class='card card-extra px-4'>
      <span class='card-inner'>{props.label ?? ''}</span>
      <span class='card-relative'></span>
    </article>
  );
}
`;

const LIGHT_CARD_TSX = `import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  hydrate: 'load',
  ssr: true,
  tag: 'dev-css-light-card',
  root: 'light',
  styles: ['./light-card.css'],
  properties: {
    label: { default: '' },
  },
});

export default function DevCssLightCard(props: { label: string }) {
  return <section class='light-card m-2'>{props.label ?? ''}</section>;
}
`;

// Only the two islands own sheets.
const INDEX_ROUTE = `import '../server.ts';
import { definePage } from '@openelement/router';
import '../islands/dev-css-card.tsx';
import '../islands/dev-css-light-card.tsx';

export const DevCssPage = () => {
  const padding = 'p-6';
  return (
    <main id='dev-css-page' class={padding}>
      <p class='light-card-shared' id='unrelated'>unrelated document text</p>
      <dev-css-card label='one'></dev-css-card>
      <dev-css-card label='two'></dev-css-card>
      <dev-css-light-card label='light'></dev-css-light-card>
    </main>
  );
}

export default definePage(DevCssPage, { head: { title: 'dev authored css fixture' } });
`;

function writeFixture(): void {
  rmSync(FIXTURE_DIR, { recursive: true, force: true });
  for (const dir of [
    'app/routes',
    'app/components',
    'app/islands',
    'public',
    'node_modules/@openelement',
  ]) {
    mkdirSync(join(FIXTURE_DIR, dir), { recursive: true });
  }
  writeFileSync(join(FIXTURE_DIR, 'index.html'), '<html><body></body></html>', 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/islands/card-extra.css'), CARD_EXTRA_CSS, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/islands/card.css'), CARD_CSS, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/islands/light-card.css'), LIGHT_CARD_CSS, 'utf8');
  // The stylesheet exercises both a public URL and a source-relative asset.
  const png = Buffer.from(CARD_PNG_BASE64, 'base64');
  writeFileSync(join(FIXTURE_DIR, 'public/card.png'), png);
  writeFileSync(join(FIXTURE_DIR, 'app/islands/card-sibling.png'), png);
  writeFileSync(join(FIXTURE_DIR, 'app/islands/dev-css-card.tsx'), CARD_TSX, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/islands/dev-css-light-card.tsx'), LIGHT_CARD_TSX, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/server.ts'), 'export {};');
  writeFileSync(join(FIXTURE_DIR, 'app/routes/index.tsx'), INDEX_ROUTE);
  writeFileSync(ABOUT_ROUTE, INDEX_ROUTE);
  writeFileSync(
    join(FIXTURE_DIR, 'app/layout.tsx'),
    `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({tag:'fixture-layout'});
export default function Layout(){ return <div><slot></slot></div>; }
`,
  );
  writeFileSync(
    join(FIXTURE_DIR, 'package.json'),
    JSON.stringify({ name: 'dev-authored-css-fixture', private: true, type: 'module' }),
    'utf8',
  );
  symlinkSync('../../../..', join(FIXTURE_DIR, 'node_modules/@openelement/router'), 'dir');
}

const CARD_CSS_PATH = join(FIXTURE_DIR, 'app/islands/card.css');
const LIGHT_CARD_CSS_PATH = join(FIXTURE_DIR, 'app/islands/light-card.css');

interface DevHandle {
  /** Origin + the configured base (`/sub` under a non-root base). */
  base: string;
  /** The bare origin the dev document answers on (see the base test). */
  origin: string;
  server: ViteDevServer;
  /** Every payload the dev server pushed to clients. */
  hotPayloads: Array<{
    event?: string;
    type?: string;
    updates?: Array<{ type?: string; path?: string }>;
  }>;
  close: () => Promise<void>;
}

async function bootDev(base: '/' | typeof SUBPATH): Promise<DevHandle> {
  const { createServer } = await import('vite');
  // Standalone Vite enforces the public base on module requests. A
  // middleware-mode harness silently accepts a missing prefix here.
  const server = await createServer({
    root: FIXTURE_DIR,
    base,
    logLevel: 'silent',
    configFile: false,
    oxc: { jsx: { runtime: 'automatic', importSource: '@openelement/element' } },
    server: { host: '127.0.0.1', port: 0 },
    plugins: openElement({
      routesDir: 'app/routes',
      islandsDir: 'app/islands',
      layout: base === SUBPATH ? { tagName: 'fixture-layout', import: './app/layout.tsx' } : false,
      ...(base === SUBPATH ? { tailwind: {} } : {}),
    }),
  });
  try {
    await server.listen();
  } catch (error) {
    await server.close();
    throw error;
  }
  const hotPayloads: DevHandle['hotPayloads'] = [];
  const hot = server.environments.client.hot;
  const originalSend = hot.send.bind(hot);
  hot.send = (payload: unknown) => {
    hotPayloads.push(payload as DevHandle['hotPayloads'][number]);
    return originalSend(payload as never);
  };
  const address = server.httpServer?.address();
  if (address === null || typeof address !== 'object') throw new Error('dev server did not bind');
  const origin = `http://127.0.0.1:${address.port}`;
  return {
    base: `${origin}${base === '/' ? '' : base.replace(/\/$/, '')}`,
    origin,
    server,
    hotPayloads,
    close: () => server.close(),
  };
}

async function fetchDocument(handle: DevHandle): Promise<string> {
  const response = await fetch(`${handle.base}/`);
  expect(response.status, 'GET /').toEqual(200);
  return await response.text();
}

interface FetchedResource {
  status: number;
  contentType: string;
  body: string;
}

async function fetchResource(handle: DevHandle, path: string): Promise<FetchedResource> {
  const response = await fetch(new URL(path, handle.origin), {
    headers: { accept: 'text/css,*/*;q=0.1', 'sec-fetch-dest': 'style' },
  });
  return {
    status: response.status,
    contentType: response.headers.get('content-type') ?? '',
    body: await response.text(),
  };
}

/** The static stylesheet resource URLs a served document declares. */
function declaredStyleLinks(doc: string): string[] {
  return [...doc.matchAll(/<link rel="stylesheet" href="([^"]+)" data-oe-static-styles \/>/g)].map(
    (match) => match[1]!,
  );
}

/** The edge's registry key, as the compiled transform registered it. */
function cardEdgeKey(importer: string, specifier: string): string {
  return styleRequestModuleId(join(FIXTURE_DIR, 'app/islands', importer), specifier);
}

/** The authored resource URL whose bytes are the CARD (shadow) sheet. */
async function cardResourceUrl(handle: DevHandle, doc: string): Promise<string> {
  for (const href of new Set(declaredStyleLinks(doc))) {
    const resource = await fetchResource(handle, href);
    if (resource.body.includes(AUTHORED_CSS_TOKEN)) return href;
  }
  throw new Error(
    `the fixture did not declare the card sheet resource (declared ${declaredStyleLinks(doc).length} links)`,
  );
}

let subpathHandle: DevHandle | undefined;
let rootHandle: DevHandle | undefined;

async function rootDev(): Promise<DevHandle> {
  return (rootHandle ??= await bootDev('/'));
}

async function subpathDev(): Promise<DevHandle> {
  return (subpathHandle ??= await bootDev(SUBPATH));
}

// Keep the Vite root distinct from process.cwd() for both configurations.
beforeAll(() => {
  writeFixture();
  // Vite still optimizes dependencies on browser requests after listen().
  // Changing NODE_ENV mid-session can trigger a full page reload.
  vi.stubEnv('NODE_ENV', 'development');
});

afterAll(async () => {
  try {
    await Promise.all([rootHandle?.close(), subpathHandle?.close()]);
  } finally {
    vi.unstubAllEnvs();
    rmSync(FIXTURE_DIR, { recursive: true, force: true });
  }
});

test('dev SSR and the adapter share external authored CSS resources', async () => {
  const handle = await rootDev();
  const doc = await fetchDocument(handle);

  const cardUrl = await cardResourceUrl(handle, doc);
  const resources = await Promise.all(
    [...new Set(declaredStyleLinks(doc))].map(async (href) => ({
      href,
      ...(await fetchResource(handle, href)),
    })),
  );
  const resource = resources.find((entry) => entry.href === cardUrl)!;
  expect(resource, 'the SSR links contain the shadow card’s CSS URL').toBeDefined();
  expect(resource.status).toEqual(200);
  expect(resource.contentType, 'a real external stylesheet response').toContain('text/css');
  expect(resource.body, 'the authored declaration value').toContain(AUTHORED_CSS_TOKEN);
  expect(resource.body, 'the imported dependency is inlined').toContain('.card-extra');
  // …kept the base-absolute public asset URL (one form that works in dev and
  // Preserve public URLs and rebase relative assets.
  expect(resource.body, 'the relative url() is rewritten to a dev URL').toMatch(
    /url\((['"]?)\/app\/islands\/card-sibling\.png\1\)/,
  );
  expect(resource.body, 'the media query survives').toContain('@media');
  expect(resource.body, 'nested CSS survives').toContain('& > .card-inner');
  // The served bytes are the sheet and nothing else: no module scaffolding.
  expect(resource.body, 'no module scaffolding in the sheet').not.toContain('export const');

  const scoped = resources.find((entry) => entry.body.includes('@scope (dev-css-light-card)'));
  expect(scoped, 'the light edge resource carries its scope').toBeTruthy();
  expect(scoped!.body, 'the light scope projects :host onto :scope').toContain(':scope');
  // Only selectors are projected, never escaped identifiers or values.
  expect(scoped!.body, 'escaped identifier class stays authored').toContain(
    String.raw`.icon\:host`,
  );
  expect(scoped!.body, 'declaration value stays authored').toContain('--selector: :host;');
  expect(scoped!.body, 'escaped identifier was not projected').not.toContain('.icon\\:scope');
  expect(resource.body, 'the shadow sheet ships unscoped').not.toContain('@scope (dev-css-card)');
  expect(resource.body, 'the shadow sheet ships the authored rules').toContain('.card');

  const urls = [...new Set(declaredStyleLinks(doc))];
  expect(urls.length, 'one resource per authored edge').toEqual(2);
  for (const href of urls) {
    expect(href, 'the resource URL is a framework-controlled dev path').toMatch(
      /^\/\.openElement\/authored-css\.[0-9a-f]{16}\.css$/,
    );
  }
  // The shadow edge's two instances each declare the resource in their own DSD
  // template — the existing per-instance link protocol, one resource.
  expect(declaredStyleLinks(doc).length, 'each shadow instance declares its sheet').toEqual(3);

  const head = doc.slice(0, doc.indexOf('</head>'));
  const template = doc.slice(doc.indexOf('<template shadowrootmode="open"'));
  expect(head, 'the light component declares its sheet in the document head').toContain(
    `href="${scoped!.href}" data-oe-static-styles`,
  );
  expect(template, 'the shadow component declares its sheet in its DSD template').toContain(
    `href="${cardUrl}" data-oe-static-styles`,
  );
  // No generated inline CSS, and no authored rule text in the document.
  expect(doc, 'no authored rule text in the served document').not.toContain(AUTHORED_CSS_TOKEN);
  expect(doc, 'no light rule text in the served document').not.toContain('--light-tone');

  const key = cardEdgeKey('dev-css-card.tsx', './card.css');
  const adapter = await handle.server.environments.client.transformRequest(styleAssetGraphId(key));
  expect(adapter, 'the dev server serves the edge adapter module').not.toBeNull();
  const code = adapter!.code;
  expect(code, 'the adapter fetches the resource').toContain('fetch(');
  expect(code, 'the adapter carries the resource URL').toContain('.openElement/authored-css.');
  // The retired inline adapter: authored rules verbatim in the module.
  expect(code, 'no authored rule text in the adapter').not.toContain(AUTHORED_CSS_TOKEN);
  expect(code, 'no authored selector text in the adapter').not.toContain('.card-extra');
  expect(code, 'no replaceSync of embedded CSS').not.toContain('replaceSync');
  expect(code, 'no import of the stylesheet constructor for text filling').not.toContain(
    "import { StyleSheet } from '@openelement/element'",
  );
});

const ENGINE_FACTORIES: Array<[string, BrowserEngine]> = [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
];
const browsers = new Map<string, Browser>();

async function browserFor(name: string, engine: BrowserEngine): Promise<Browser> {
  let browser = browsers.get(name);
  if (browser === undefined) {
    browser = await engine.launch();
    browsers.set(name, browser);
  }
  return browser;
}

interface PageState {
  shadowColor: string;
  lightColor: string;
  unrelatedColor: string;
  letterSpacing: string;
  background: string;
  relativeBackground: string;
  nested: string;
  mediaPadding: string;
  hostDisplay: string;
  runtimeNodes: number;
  documentSheets: number;
  shadowSheets: number;
  sharedShadowSheet: boolean;
}

function readPageState(page: Page): Promise<PageState> {
  return page.evaluate(() => {
    const card = document.querySelector('dev-css-card');
    const root = card?.shadowRoot ?? null;
    const article = root?.querySelector('.card') ?? null;
    const relative = root?.querySelector('.card-relative') ?? null;
    const inner = root?.querySelector('.card-inner') ?? null;
    const light = document.querySelector('dev-css-light-card');
    const lightSection = light?.querySelector('.light-card') ?? null;
    const unrelated = document.querySelector('#unrelated');
    const cards = [...document.querySelectorAll('dev-css-card')].map((host) => host.shadowRoot);
    return {
      shadowColor: article ? getComputedStyle(article).color : 'no-article',
      lightColor: lightSection ? getComputedStyle(lightSection).color : 'no-light',
      unrelatedColor: unrelated ? getComputedStyle(unrelated).color : 'no-unrelated',
      letterSpacing: article ? getComputedStyle(article).letterSpacing : 'no-article',
      background: article ? getComputedStyle(article).backgroundImage : 'no-article',
      relativeBackground: relative ? getComputedStyle(relative).backgroundImage : 'no-relative',
      nested: inner ? getComputedStyle(inner).textTransform : 'no-inner',
      mediaPadding: article ? getComputedStyle(article).paddingBlockStart : 'no-article',
      hostDisplay: light ? getComputedStyle(light).display : 'no-light-host',
      runtimeNodes: document.querySelectorAll('style[data-open-element-compiled-style]').length,
      documentSheets: document.adoptedStyleSheets.length,
      shadowSheets: root?.adoptedStyleSheets?.length ?? -1,
      sharedShadowSheet:
        cards.length === 2 &&
        cards[0]?.adoptedStyleSheets?.[0] !== undefined &&
        cards[0]?.adoptedStyleSheets?.[0] === cards[1]?.adoptedStyleSheets?.[0],
    };
  });
}

async function openPages(
  browser: Browser,
  base: string,
): Promise<{ context: BrowserContext; page: Page; served: Set<string>; failed: string[] }> {
  const context = await browser.newContext();
  const failed: string[] = [];
  const aborted: string[] = [];
  const errors: string[] = [];
  let loads = 0;
  try {
    const page = await context.newPage();
    const served = new Set<string>();
    // A counter on window would reset on each full reload.
    page.on('request', (request) => {
      if (request.isNavigationRequest() && request.frame() === page.mainFrame()) loads++;
    });
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    page.on('response', (response) => {
      if (response.status() >= 400) failed.push(`${response.status()} ${response.url()}`);
      else served.add(response.url());
    });
    page.on('requestfailed', (request) => aborted.push(request.url()));
    await page.goto(`${base}/`, { waitUntil: 'load' });
    await expect
      .poll(
        () =>
          page.evaluate(() =>
            ['dev-css-card', 'dev-css-light-card'].filter((tag) => !customElements.get(tag)),
          ),
        { timeout: 30_000 },
      )
      .toEqual([]);
    expect(loads, 'the main document was requested once').toBe(1);
    // A Vite transform superseded during the initial module load may abort,
    // but every requested URL still needs a successful response.
    failed.push(...aborted.filter((url) => !served.has(url)));
    return { context, page, served, failed };
  } catch (error) {
    console.error('Dev CSS startup failed', { base, loads, failed, aborted, errors });
    await context.close();
    throw error;
  }
}

for (const [name, engine] of ENGINE_FACTORIES) {
  test(`[${name}] authored CSS is delivered from the external dev resources`, async () => {
    const handle = await rootDev();
    const browser = await browserFor(name, engine);
    const { context, page, served } = await openPages(browser, handle.base);
    try {
      const state = await readPageState(page);
      expect(state.shadowColor, 'the shadow component is styled from its sheet').toBe(
        'rgb(11, 22, 33)',
      );
      expect(state.letterSpacing, 'the imported dependency reached the browser').toBe('3px');
      expect(state.nested, 'nested CSS applies').toBe('uppercase');
      expect(state.mediaPadding, 'the media query applies').toBe('4px');
      expect(state.lightColor, 'the light component is styled from its scoped sheet').toBe(
        'rgb(0, 0, 200)',
      );
      expect(state.hostDisplay, 'the scoped :host rule reaches the light host').toBe('block');
      // Scope isolation: the unrelated document element keeps its own color.
      expect(state.unrelatedColor, 'no leakage into the document element').not.toBe(
        'rgb(200, 0, 0)',
      );
      // Public and relative assets resolve identically across both deliveries.
      expect(state.background, 'the url() asset resolved').toContain('/card.png');
      expect(state.relativeBackground, 'the rewritten relative url() reached the sheet').toContain(
        '/app/islands/card-sibling.png',
      );
      expect(served, 'the browser fetched the referenced asset').toContain(
        `${handle.origin}/card.png`,
      );
      expect(
        [...served].some((url) => url.includes('.openElement/authored-css.')),
        'the browser fetched the external stylesheet resource',
      ).toBe(true);
      // Delivery form: no node, and the shared live sheet is adopted.
      expect(state.runtimeNodes, 'no framework stylesheet node exists').toEqual(0);
      expect(state.shadowSheets, 'the shadow root adopted the live dev sheet').toEqual(1);
      expect(state.documentSheets, 'the document adopted the light dev sheet').toEqual(1);
      expect(state.sharedShadowSheet, 'both instances share one sheet object').toBe(true);
    } finally {
      await context.close();
    }
  });

  test(`[${name}] the dev realm cache keeps one sheet per edge and rejects a stale refill`, async () => {
    const handle = await rootDev();
    const browser = await browserFor(name, engine);
    const { context, page } = await openPages(browser, handle.base);
    try {
      // Evaluate the same generated module twice without rewriting Vite's
      // injected HMR client. The real server edit is covered separately.
      const key = cardEdgeKey('dev-css-card.tsx', './card.css');
      const body = devSheetAdapterModule({
        identity: devStyleDigest(key),
        url: devAuthoredStyleUrl('/', key),
      });
      const result = await page.evaluate(
        async ({ body, readyKey }) => {
          const holder = (
            globalThis as unknown as {
              __openElementDevStyleSheets?: Map<string, { sheet: CSSStyleSheet }>;
            }
          ).__openElementDevStyleSheets;
          if (holder === undefined) throw new Error('the realm sheet cache is missing');
          const before = holder.size;
          const realFetch = window.fetch.bind(window);
          let call = 0;
          const delayed = Promise.withResolvers<Response>();
          const cssResponse = (css: string) =>
            new Response(css, { headers: { 'content-type': 'text/css; charset=utf-8' } });
          window.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
            if (!String(input).includes('.openElement/authored-css.'))
              return realFetch(input, init);
            return ++call === 1
              ? delayed.promise
              : Promise.resolve(cssResponse('.fresh-refill-probe{color:rgb(4,5,6)}'));
          };
          // Built at runtime: a literal `import()` inside an evaluate() body is
          // rewritten by the test runner's own transform.
          const loadModule = new Function('url', 'return import(url)') as (
            url: string,
          ) => Promise<{ default: CSSStyleSheet }>;
          const evaluate = async (suffix: string) => {
            const moduleUrl = URL.createObjectURL(new Blob([body], { type: 'text/javascript' }));
            try {
              return await loadModule(`${moduleUrl}${suffix}`);
            } finally {
              URL.revokeObjectURL(moduleUrl);
            }
          };
          try {
            const first = await evaluate('#stale');
            const staleReady = (first.default as unknown as Record<string, unknown>)[readyKey];
            if (!(staleReady instanceof Promise))
              throw new Error('the first sheet has no readiness promise');
            const second = await evaluate('#fresh');
            const freshReady = (second.default as unknown as Record<string, unknown>)[readyKey];
            if (!(freshReady instanceof Promise))
              throw new Error('the second sheet has no readiness promise');
            await freshReady;
            delayed.resolve(cssResponse('.stale-refill-probe{color:rgb(1,2,3)}'));
            await staleReady;
            return {
              before,
              after: holder.size,
              sameSheet: first.default === second.default,
              rules: [...second.default.cssRules].map((rule) => rule.cssText).join('\n'),
            };
          } finally {
            window.fetch = realFetch;
          }
        },
        { body, readyKey: STYLE_SHEET_READY },
      );

      expect(result.before, 'one entry per registered edge').toBeGreaterThan(0);
      expect(result.after, 'evaluating an edge again adds no entry').toEqual(result.before);
      expect(result.sameSheet, 'the realm holds ONE sheet object per edge').toBe(true);
      expect(result.rules, 'the fresh response is applied').toContain('rgb(4, 5, 6)');
      expect(result.rules, 'the delayed stale response never overwrites it').not.toContain(
        'rgb(1, 2, 3)',
      );
    } finally {
      await context.close();
    }
  });

  test(`[${name}] an unfetchable authored resource is reported, never inlined`, async () => {
    const handle = await rootDev();
    const browser = await browserFor(name, engine);
    const context = await browser.newContext();
    const page = await context.newPage();
    const errors: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'error') errors.push(message.text());
    });
    await page.route('**/.openElement/authored-css.*.css', (route) => route.abort());
    try {
      await page.goto(`${handle.base}/`, { waitUntil: 'load' });
      await page.waitForFunction(
        () => customElements.get('dev-css-card') !== undefined,
        undefined,
        {
          timeout: 30_000,
        },
      );
      await expect
        .poll(() => errors.join('\n'), { timeout: 30_000 })
        .toContain('a component style sheet could not be loaded');
      expect(
        await page.evaluate(
          () => document.querySelectorAll('style[data-open-element-compiled-style]').length,
        ),
        'the failure is reported, not papered over with an inline node',
      ).toEqual(0);
      expect(await page.evaluate(() => document.querySelector('dev-css-card') !== null)).toBe(true);
    } finally {
      await context.close();
    }
  });

  test(`[${name}] a JavaScript-disabled document is styled by the SSR links`, async () => {
    const handle = await rootDev();
    const browser = await browserFor(name, engine);
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    try {
      await page.goto(`${handle.base}/`, { waitUntil: 'load' });
      const state = await page.evaluate(() => {
        const root = document.querySelector('dev-css-card')?.shadowRoot ?? null;
        const article = root?.querySelector('.card') ?? null;
        const light = document.querySelector('dev-css-light-card');
        return {
          shadowColor: article ? getComputedStyle(article).color : 'no-article',
          hostDisplay: light ? getComputedStyle(light).display : 'no-host',
        };
      });
      expect(state.shadowColor, 'the DSD link styles the shadow component without JS').toBe(
        'rgb(11, 22, 33)',
      );
      expect(state.hostDisplay, 'the head link styles the light component without JS').toBe(
        'block',
      );
    } finally {
      await context.close();
    }
  });
}

test('light and shadow CSS edits update the same base deployment in every engine', async () => {
  await rootHandle?.close();
  rootHandle = undefined;
  const handle = await subpathDev();
  const sessions: Array<{
    name: string;
    page: Page;
    documentSheets: number;
    shadowSheets: number;
  }> = [];
  const contexts: BrowserContext[] = [];
  const cardCss = readFileSync(CARD_CSS_PATH, 'utf8');
  const lightCss = readFileSync(LIGHT_CARD_CSS_PATH, 'utf8');
  // A rounded performance.timeOrigin can drift within a single document.
  const sameDocument = () =>
    (window as Window & { __devCssDocument?: Document }).__devCssDocument === document;
  try {
    for (const [name, engine] of ENGINE_FACTORIES) {
      const browser = await browserFor(name, engine);
      const { context, page, served, failed } = await openPages(browser, handle.base);
      contexts.push(context);
      const before = await readPageState(page);
      const styles = await page.evaluate(() => {
        const card = document.querySelector('dev-css-card');
        const sheets = card?.shadowRoot?.adoptedStyleSheets;
        const authoredSheet = sheets?.find((sheet) =>
          [...sheet.cssRules].some((rule) => rule.cssText.includes('--card-tone')),
        );
        if (authoredSheet === undefined) throw new Error('missing adopted authored sheet');
        // Keep the object in its own realm so the post-edit check compares identity.
        Object.assign(window, { __devCssDocument: document, __devCssSheet: authoredSheet });
        return {
          shadowPadding: getComputedStyle(card!.shadowRoot!.querySelector('.card')!).paddingLeft,
          lightMargin: getComputedStyle(document.querySelector('.light-card')!).marginTop,
          pagePadding: getComputedStyle(document.getElementById('dev-css-page')!).paddingTop,
        };
      });
      sessions.push({
        name,
        page,
        documentSheets: before.documentSheets,
        shadowSheets: before.shadowSheets,
      });
      expect(before.shadowColor).toBe('rgb(11, 22, 33)');
      expect(before.lightColor).toBe('rgb(0, 0, 200)');
      expect(before.hostDisplay).toBe('block');
      expect(before.runtimeNodes).toBe(0);
      expect(before.shadowSheets).toBeGreaterThan(0);
      expect(before.documentSheets).toBeGreaterThan(0);
      expect(styles.shadowPadding, `${name}: Tailwind in shadow DOM`).toBe('16px');
      expect(styles.lightMargin, `${name}: Tailwind in light DOM`).toBe('8px');
      expect(styles.pagePadding, `${name}: Tailwind on the document`).toBe('24px');
      const asset = `${handle.base}/app/islands/card-sibling.png`;
      expect(before.relativeBackground, `${name}: the sheet resolves the base asset`).toContain(
        asset,
      );
      expect(served, `${name}: the browser fetched the stylesheet's relative asset`).toContain(
        asset,
      );
      expect(failed, `${name}: every requested module and resource is served`).toEqual([]);
      expect(served.size, `${name}: the client module graph requested resources`).toBeGreaterThan(
        10,
      );
    }

    handle.hotPayloads.length = 0;
    writeFileSync(
      LIGHT_CARD_CSS_PATH,
      lightCss.replace('rgb(0, 0, 200)', 'rgb(7, 70, 70)'),
      'utf8',
    );
    for (const { name, page, documentSheets } of sessions) {
      await page.waitForFunction(
        () => {
          const section = document.querySelector('.light-card');
          return section !== null && getComputedStyle(section).color === 'rgb(7, 70, 70)';
        },
        undefined,
        { timeout: 20_000 },
      );
      const afterLight = await readPageState(page);
      expect(afterLight.runtimeNodes, `${name}: the light edit creates no node`).toBe(0);
      expect(afterLight.documentSheets, `${name}: the light edit preserves the sheet count`).toBe(
        documentSheets,
      );
      expect(await page.evaluate(sameDocument), `${name}: light edit`).toBe(true);
    }

    writeFileSync(CARD_CSS_PATH, cardCss.replace('rgb(11, 22, 33)', 'rgb(77, 88, 99)'), 'utf8');
    for (const { name, page, shadowSheets } of sessions) {
      await page.waitForFunction(
        () => {
          const article = document
            .querySelector('dev-css-card')
            ?.shadowRoot?.querySelector('.card');
          return !!article && getComputedStyle(article).color === 'rgb(77, 88, 99)';
        },
        undefined,
        { timeout: 15_000 },
      );
      const after = await readPageState(page);
      // A stale SSR link stays in place. The later adopted sheet must win.
      const divergence = await page.evaluate(() => {
        const root = document.querySelector('dev-css-card')?.shadowRoot;
        const link = root?.querySelector('link[data-oe-static-styles]');
        const linked = link?.sheet;
        const linkedText =
          linked === null || linked === undefined
            ? 'no-link'
            : [...linked.cssRules].map((rule) => rule.cssText).join('\n');
        const original = (window as unknown as { __devCssSheet?: CSSStyleSheet }).__devCssSheet;
        const live = root?.adoptedStyleSheets.find((sheet) => sheet === original);
        return {
          linkedText,
          liveText:
            live === undefined ? '' : [...live.cssRules].map((rule) => rule.cssText).join('\n'),
          sameSheet: live !== undefined,
        };
      });
      expect(divergence.linkedText, 'the linked copy is a real parsed stylesheet').toContain(
        'rgb(11, 22, 33)',
      );
      expect(
        divergence.linkedText,
        'the linked copy is stale until the document renders again',
      ).not.toContain('rgb(77, 88, 99)');
      expect(divergence.liveText, 'the live copy carries the edit').toContain('rgb(77, 88, 99)');
      expect(
        await page.evaluate(sameDocument),
        `no page reload happened (payloads: ${JSON.stringify(
          handle.hotPayloads.map((payload) => payload.type),
        )})`,
      ).toBe(true);
      expect(after.runtimeNodes, name + ': ' + 'the update created no node').toEqual(0);
      expect(after.shadowSheets, `${name}: the shadow edit preserves the sheet count`).toBe(
        shadowSheets,
      );
      expect(divergence.sameSheet, `${name}: the update refilled the same sheet object`).toBe(true);
      expect(after.letterSpacing, 'the rest of the sheet is intact').toBe('3px');
    }
    const updatedDocument = await fetchDocument(handle);
    const href = await cardResourceUrl(handle, updatedDocument);
    const resource = await fetchResource(handle, href);
    expect(resource.body).toContain('rgb(77, 88, 99)');
    expect(handle.hotPayloads.filter((payload) => payload.type === 'full-reload')).toEqual([]);
    expect(handle.hotPayloads).toContainEqual({
      type: 'custom',
      event: expect.stringMatching(/^oe:sheet:[a-f0-9]{16}$/),
    });
  } finally {
    try {
      await Promise.all(contexts.map((context) => context.close()));
    } finally {
      writeFileSync(CARD_CSS_PATH, cardCss, 'utf8');
      writeFileSync(LIGHT_CARD_CSS_PATH, lightCss, 'utf8');
    }
  }
});

test('page text edits preserve islands, focus and input under a non-root base', async () => {
  const handle = await subpathDev();
  const { context, page } = await openPages(await browserFor('chromium', chromium), handle.base);
  const route = join(FIXTURE_DIR, 'app/routes/index.tsx');
  try {
    expect(await page.locator('fixture-layout #unrelated').count()).toBe(1);
    const input = await page.evaluateHandle(() => {
      const field = document.body.appendChild(document.createElement('input'));
      field.value = 'draft';
      field.focus();
      return { field, host: document.querySelector('dev-css-card') };
    });
    const edit = (text: string) =>
      writeFileSync(route, INDEX_ROUTE.replace('unrelated document text', text));
    for (const value of ['Edited once', 'Edited twice', 'Edited']) {
      edit('\n    ' + value + '\n  ');
      await page.getByText(value, { exact: true }).waitFor({ timeout: 5000 });
      expect(
        await input.evaluate(
          ({ field, host }) =>
            field === document.activeElement &&
            field.value === 'draft' &&
            host === document.querySelector('dev-css-card'),
        ),
      ).toBe(true);
      expect(await (await fetch(handle.base + '/')).text()).toContain(value);
    }
    let documents = 0;
    page.on('request', (request) => {
      if (request.resourceType() === 'document') documents++;
    });
    writeFileSync(route, INDEX_ROUTE + '\nconst broken = ;');
    await page.locator('vite-error-overlay').waitFor({ state: 'attached', timeout: 5000 });
    const saveWhileBroken = async (source?: string) => {
      handle.hotPayloads.length = 0;
      if (source === undefined) rmSync(ABOUT_ROUTE);
      else writeFileSync(ABOUT_ROUTE, source);
      await vi.waitFor(
        () => expect(handle.hotPayloads.some((p) => p.type === 'error')).toBe(true),
        { timeout: 10000 },
      );
      expect(documents).toBe(0);
      expect(await input.evaluate(({ field }) => field.value)).toBe('draft');
    };
    await saveWhileBroken(INDEX_ROUTE.replace('unrelated document text', 'About'));
    await saveWhileBroken(INDEX_ROUTE + '\nconst other = ;');
    await saveWhileBroken(INDEX_ROUTE);
    await saveWhileBroken(INDEX_ROUTE + '\nconst brokenAgain = ;');
    await saveWhileBroken();
    edit('Recovered');
    await page.getByText('Recovered', { exact: true }).waitFor({ timeout: 5000 });
    expect(await page.locator('vite-error-overlay').count()).toBe(0);
    expect(documents).toBe(1);
    await page.waitForLoadState('networkidle');
    writeFileSync(route, '');
    await page.locator('vite-error-overlay').waitFor({ state: 'attached', timeout: 10000 });
    expect(await page.locator('#unrelated').textContent()).toBe('Recovered');
    expect(documents).toBe(1);
    writeFileSync(route, INDEX_ROUTE);
    await page.getByText('unrelated document text', { exact: true }).waitFor({ timeout: 10000 });
    await page.waitForLoadState('networkidle');
    expect(documents).toBe(2);
    edit('<strong>Structural</strong>');
    await page.locator('#unrelated strong').waitFor({ timeout: 5000 });
    expect(documents).toBe(3);
  } finally {
    rmSync(ABOUT_ROUTE, { force: true });
    writeFileSync(route, INDEX_ROUTE);
    await context.close();
  }
});

test('a non-root Vite base serves the app, Vite modules and linked styles', async () => {
  const handle = await subpathDev();
  const document = await fetch(`${handle.base}/`);
  expect(document.status).toBe(200);
  expect(document.headers.get('content-type')).toContain('text/html');
  const html = await document.text();
  expect(html).toContain(`${SUBPATH}client/islands/client.js`);
  expect(html).toContain(`src="${SUBPATH}@vite/client"`);
  expect(html).not.toMatch(/<script\b(?![^>]*\bsrc=)/i);
  const viteClient = await fetch(`${handle.base}/@vite/client`);
  expect(viteClient.status).toBe(200);
  expect(viteClient.headers.get('content-type')).toMatch(/javascript/);
  expect(await viteClient.text()).toContain('createHotContext');
  const serverEntry = await handle.server.ssrLoadModule(VIRTUAL_ENTRY_ID);
  expect(serverEntry.default.fetch).toBeTypeOf('function');

  const doc = await (await fetch(`${handle.origin}/`)).text();
  const links = [...new Set(declaredStyleLinks(doc))];
  const urls = links.filter((href) => href.includes('/authored-css.'));
  expect(urls.length).toEqual(2);
  expect([...new Set(declaredStyleLinks(html))]).toEqual(links);
  for (const href of urls) {
    expect(href, 'the dev resource URL carries the configured base').toMatch(
      /^\/sub\/\.openElement\/authored-css\.[0-9a-f]{16}\.css$/,
    );
    const resource = await fetchResource(handle, href);
    expect(resource.status, `GET ${href}`).toBe(200);
    expect(resource.contentType).toContain('text/css');
  }
  const cardUrl = await cardResourceUrl(handle, doc);
  const resource = await fetchResource(handle, cardUrl);
  expect(resource.status, 'the resource answers at its base-prefixed URL').toEqual(200);
  expect(resource.contentType).toContain('text/css');
  expect(resource.body, 'asset references carry the base too').toMatch(
    /url\((['"]?)\/sub\/app\/islands\/card-sibling\.png\1\)/,
  );
  const tailwind = [...html.matchAll(/<link rel="stylesheet" href="([^"]*tailwind[^"]*)"/g)];
  expect(tailwind.length).toBeGreaterThan(0);
  for (const [, href] of tailwind) {
    const sheet = await fetchResource(handle, href!);
    expect(sheet.status, `GET ${href}`).toBe(200);
    expect(sheet.contentType, `GET ${href}`).toContain('text/css');
  }
});

test.each(['server.ts', 'islands/dev-css-card.tsx'])(
  'a new error page under the public base recovers after repairing %s',
  async (file) => {
    const handle = await subpathDev();
    const path = join(FIXTURE_DIR, 'app', file);
    const original = readFileSync(path, 'utf8');
    const page = await (await browserFor('chromium', chromium)).newPage();
    try {
      writeFileSync(path, original + "\nconst secret = 'private-value'; export const broken = ;");
      const url = handle.base + '/';
      await vi.waitFor(
        async () => {
          const response = await fetch(url, { headers: { accept: 'text/html' } });
          expect(response.status).toBe(500);
          expect(await response.text()).not.toContain('private-value');
        },
        { timeout: 10000 },
      );
      const response = await page.goto(url, { waitUntil: 'networkidle' });
      expect(response?.status()).toBe(500);
      expect(await page.locator('script:not([src])').count()).toBe(0);
      writeFileSync(path, original);
      await page.waitForFunction(() => !!customElements.get('dev-css-card'), undefined, {
        timeout: 10000,
      });
      expect(await page.locator('#unrelated').textContent()).toBe('unrelated document text');
    } finally {
      await page.close();
      if (readFileSync(path, 'utf8') !== original) writeFileSync(path, original);
    }
  },
);

afterAll(async () => {
  for (const browser of browsers.values()) await browser.close();
});
