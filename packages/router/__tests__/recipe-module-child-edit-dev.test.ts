/**
 * ADR-0185 dev limitation, closed for the A18-06 slice — editing a SHARED recipe
 * child must invalidate and re-render its consumer island on a real Vite dev
 * server, with no stale module graph.
 *
 * The fixture is the shipped composition topology: a generated shadow page root
 * (in `app/components`) renders the composing light island as a custom-element
 * host, and the island imports one shared recipe child from `app/components`.
 * The child owns per-projection state (`signal` + `computed`, A18-06 increment
 * B), so the same edit also exercises the dev recipe transform's own-state
 * admission on the hot path.
 *
 * What is pinned against REALITY (a real `createServer`, real watcher events,
 * real SSR documents, and a real Chromium client):
 *
 * 1. a CONTENT edit of the child updates the consumer island's rendered output —
 *    the served document shows the new child text (no stale SSR transform) and
 *    the client's claimed DOM shows it too, after exactly ONE full reload, with
 *    no claim mismatch (the ADR-0185 stale-graph symptom);
 * 2. a FACT-changing child edit (the referenced export disappears) fails CLOSED
 *    with the compiler's coded diagnostic instead of serving a stale success,
 *    and restoring the export recovers with no dev-server restart — A18-01's
 *    recipe-graph re-derivation, still green at this tip;
 * 3. the sibling #1827 descriptor-rescan recovery suite stays green (run it
 *    alongside this file; this fixture adds no second recovery mechanism).
 */

import { mkdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import process from 'node:process';
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { ViteDevServer } from 'vite';
import { openElement } from '../src/vite/app-vite.ts';

const FIXTURE_DIR = join(import.meta.dirname!, '../__test_fixtures__/recipe-module-child-edit-dev');

/** Generated shadow page root: nests the composing light island by tag. */
const PAGE_TSX = `/** @jsxImportSource @openelement/element */
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: 'home-page', root: 'shadow' });

export default function HomePage() {
  return (
    <main class="home">
      <probe-card label="from-child"></probe-card>
    </main>
  );
}
`;

const ROUTE_TSX = `import { definePage } from '@openelement/router';
import HomePage from '../components/page-home.tsx';

export default definePage(HomePage, {
  renderIntent: { mode: 'dynamic' },
  props() { return {}; },
});
`;

/** The composing LIGHT island: it imports the shared recipe child. */
const ISLAND_TSX = `/** @jsxImportSource @openelement/element */
import { defineIslandConfig } from '@openelement/router';
import { Local, PublicChild as Child } from '../components/barrel.tsx';

export const openElement = defineIslandConfig({
  tag: 'probe-card',
  root: 'light',
  hydrate: 'load',
  ssr: true,
  properties: { label: { default: '' } },
});

export default function ProbeCard(props: { label: string }) {
  return <article class="probe-card"><Child label={props.label} /><Local label={props.label} /></article>;
}
`;

/** The shared recipe child: own state + one editable static text run. */
const CHILD_TSX = `/** @jsxImportSource @openelement/element */
import { computed, signal } from '@openelement/element';

export function Child(props: { label: string }) {
  const count = signal(2);
  const doubled = computed(() => count.value * 2);
  return (
    <p id="child-text">
      {props.label}:{count.value}:{doubled.value}
      <span class="edit-marker">v1</span>
    </p>
  );
}
`;

const CHILD_PATH = join(FIXTURE_DIR, 'app/components/shared-child.tsx');
const BARREL_PATH = join(FIXTURE_DIR, 'app/components/barrel.tsx');
const BARREL = `/** @jsxImportSource @openelement/element */
import { Child as ImportedChild } from './shared-child.tsx';
export { ImportedChild as PublicChild };
export function Local(props: { label: string }) {
  return <div id="barrel-local">{props.label}<ImportedChild label="local" /></div>;
}
`;

const AMBIENT_PATH = join(FIXTURE_DIR, 'types/recipe-props.d.ts');
const AMBIENT_PROPS = 'type AmbientRecipeProps = { title: string };';

function writeAmbientRecipe(): void {
  writeFileSync(
    join(FIXTURE_DIR, 'tsconfig.json'),
    JSON.stringify({
      compilerOptions: { module: 'ESNext', moduleResolution: 'Bundler', strict: true },
      include: ['app', 'types'],
    }),
  );
  writeFileSync(AMBIENT_PATH, AMBIENT_PROPS);
  writeFileSync(
    join(FIXTURE_DIR, 'app/components/ambient-child.tsx'),
    'export function Child(props: AmbientRecipeProps) { return <span {...props}>ambient</span>; }',
  );
  writeFileSync(
    join(FIXTURE_DIR, 'app/islands/ambient-panel.tsx'),
    `import { defineIslandConfig } from '@openelement/router';
import { Child } from '../components/ambient-child.tsx';
export const openElement = defineIslandConfig({ tag: 'ambient-panel', root: 'shadow', hydrate: 'load' });
export default function Panel() { return <section><Child title="recipe-title" /></section>; }
`,
  );
  writeFileSync(
    join(FIXTURE_DIR, 'app/routes/ambient.tsx'),
    `import { definePage } from '@openelement/router';
import Panel from '../islands/ambient-panel.tsx';
export default definePage(Panel, { renderIntent: { mode: 'dynamic' } });
`,
  );
}

function writeFixture(): void {
  rmSync(FIXTURE_DIR, { recursive: true, force: true });
  for (const dir of [
    'app/routes',
    'app/components',
    'app/islands',
    'types',
    'node_modules/@openelement',
  ]) {
    mkdirSync(join(FIXTURE_DIR, dir), { recursive: true });
  }
  writeAmbientRecipe();
  writeFileSync(join(FIXTURE_DIR, 'index.html'), '<html><body></body></html>', 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/components/page-home.tsx'), PAGE_TSX, 'utf8');
  writeFileSync(CHILD_PATH, CHILD_TSX, 'utf8');
  writeFileSync(BARREL_PATH, BARREL, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/islands/probe-card.tsx'), ISLAND_TSX, 'utf8');
  writeFileSync(join(FIXTURE_DIR, 'app/routes/index.tsx'), ROUTE_TSX, 'utf8');
  writeFileSync(
    join(FIXTURE_DIR, 'package.json'),
    JSON.stringify({ name: 'recipe-module-child-edit-dev-fixture', private: true, type: 'module' }),
    'utf8',
  );
  // The fixture sits inside the router package, so the package-name imports need
  // their own resolution edges (every in-repo fixture carries the same symlinks).
  symlinkSync('../../../..', join(FIXTURE_DIR, 'node_modules/@openelement/router'), 'dir');
  symlinkSync(
    '../../../../../element',
    join(FIXTURE_DIR, 'node_modules/@openelement/element'),
    'dir',
  );
}

interface DevHandle {
  readonly base: string;
  readonly server: ViteDevServer;
  /** Every payload pushed to clients (full-reload is the bounded reload signal). */
  readonly hotPayloads: Array<{ type?: string }>;
  readonly close: () => Promise<void>;
}

async function bootDev(): Promise<DevHandle> {
  const { createServer } = await import('vite');
  // Vite derives `import.meta.env.DEV` from NODE_ENV at config resolution; pin
  // the dev branch explicitly (same guard every dev-server integration test uses).
  const ambientNodeEnv = process.env.NODE_ENV;
  process.env.NODE_ENV = 'development';
  let server: ViteDevServer;
  try {
    server = await createServer({
      root: FIXTURE_DIR,
      logLevel: 'silent',
      configFile: false,
      oxc: { jsx: { runtime: 'automatic', importSource: '@openelement/element' } },
      server: { host: '127.0.0.1', port: 0 },
      plugins: openElement({ routesDir: 'app/routes', islandsDir: 'app/islands', layout: false }),
    });
  } finally {
    if (ambientNodeEnv === undefined) delete process.env.NODE_ENV;
    else process.env.NODE_ENV = ambientNodeEnv;
  }
  await server.listen(0, '127.0.0.1');
  const localUrl = server.resolvedUrls?.local?.[0];
  if (localUrl === undefined) throw new Error('dev server did not publish a local URL');
  const hotPayloads: DevHandle['hotPayloads'] = [];
  // EVERY client payload — the descriptor/recipe rescan's `server.hot.send` and
  // the generated-shape hot-update path's raw send — lands on the server's one
  // websocket sender, so observing that single seam counts each reload exactly
  // once (observing `server.hot` AND `server.ws` double-counts one push).
  const ws = server.ws as unknown as { send: (payload: unknown) => unknown };
  const originalWsSend = ws.send.bind(ws);
  ws.send = (payload: unknown) => {
    hotPayloads.push(payload as DevHandle['hotPayloads'][number]);
    return originalWsSend(payload as never);
  };
  return { base: localUrl.replace(/\/$/, ''), server, hotPayloads, close: () => server.close() };
}

interface PageResponse {
  readonly status: number;
  readonly body: string;
}

/** The shared child's three SSR text slots, including their boundary markers. */
const CHILD_SSR_TEXT =
  /<!--oe:t:([0-9]+)-->from-child<!--oe:\/t:\1-->:<!--oe:t:([0-9]+)-->2<!--oe:\/t:\2-->:<!--oe:t:([0-9]+)-->4<!--oe:\/t:\3-->/;

async function getPage(handle: DevHandle, path = '/'): Promise<PageResponse> {
  const response = await fetch(`${handle.base}${path}`);
  return { status: response.status, body: await response.text() };
}

const RELOAD_COUNT = (handle: DevHandle, from: number): number =>
  handle.hotPayloads.slice(from).filter((payload) => payload.type === 'full-reload').length;

/** Poll the served document until it matches (or fail with the last body). */
async function waitForPage(
  handle: DevHandle,
  predicate: (response: PageResponse) => boolean,
  what: string,
  timeoutMs = 20_000,
  path = '/',
): Promise<PageResponse> {
  const deadline = Date.now() + timeoutMs;
  let last: PageResponse = { status: 0, body: '' };
  while (Date.now() < deadline) {
    last = await getPage(handle, path);
    if (predicate(last)) return last;
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 100));
  }
  throw new Error(
    `timed out waiting for ${what} ` +
      `(last: status=${last.status}, body=${last.body.slice(0, 400)})`,
  );
}

/**
 * Wait for the watcher's observable refresh signal: one `full-reload` after
 * `from`. The dev watcher sends it at the END of the pass that publishes the
 * re-derived recipe graph and invalidates the fact-consuming modules and the
 * virtual entries — a request issued after this signal is served by the
 * refreshed graph (FLAKE-01: the refresh is asynchronous, so a request issued
 * inside the window can legitimately be answered by the stale mixed graph).
 */
async function waitForFullReload(
  handle: DevHandle,
  from: number,
  timeoutMs = 30_000,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (RELOAD_COUNT(handle, from) > 0) return;
    await new Promise((resolveDelay) => setTimeout(resolveDelay, 25));
  }
  throw new Error(
    `timed out waiting for the recipe-refresh reload ` +
      `(${handle.hotPayloads.length - from} payload(s) seen since the edit)`,
  );
}

let handle: DevHandle;
let previousCwd: string;
let browser: import('playwright').Browser | undefined;

beforeAll(async () => {
  writeFixture();
  // The dev channels scan from process.cwd() at request time (#951), so the
  // fixture is the process cwd for this file's whole run.
  previousCwd = process.cwd();
  process.chdir(FIXTURE_DIR);
  handle = await bootDev();
  const { chromium } = await import('playwright');
  browser = await chromium.launch();
}, 180_000);

afterAll(async () => {
  await browser?.close();
  await handle?.close();
  process.chdir(previousCwd);
  rmSync(FIXTURE_DIR, { recursive: true, force: true });
});

test(
  'a shared child content edit updates the consumer island in dev (one reload, no stale graph)',
  { timeout: 120_000 },
  async () => {
    // 1. The composed page renders the child through the consumer island, and
    //    the child's own SSR initial state is live inside the shadow template.
    const initial = await waitForPage(
      handle,
      (response) => response.status === 200 && CHILD_SSR_TEXT.test(response.body),
      'the composed page to render the shared child',
    );
    expect(initial.body).toContain('class="probe-card"');
    expect(initial.body).toContain('v1');
    expect(initial.body).toMatch(/id="barrel-local">[^<]*<!--oe:t:[0-9]+-->from-child/);
    expect(initial.body).toMatch(/id="barrel-local">.*?id="child-text">.*?-->local/s);

    // 2. A real Chromium client claims the SSR bytes; record page errors (a
    //    stale module graph shows up as an uncaught OEIR_LEAF_CLAIM_MISMATCH on
    //    reload) and main-frame navigations (the bounded reload count).
    const page = await browser.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    page.on('console', (message) => {
      if (message.type() === 'error') pageErrors.push(`console: ${message.text()}`);
    });
    let navigations = 0;
    page.on('framenavigated', (frame) => {
      if (frame === page.mainFrame()) navigations += 1;
    });
    const shadowText = () =>
      page.evaluate(() => {
        const host = document.querySelector('home-page') as
          | (HTMLElement & { shadowRoot: ShadowRoot })
          | null;
        return host?.shadowRoot?.querySelector('#child-text')?.textContent ?? null;
      });
    const waitForClaim = (revision: string) =>
      page.waitForFunction(
        (expected) => {
          const host = document.querySelector('home-page');
          const island = host?.shadowRoot?.querySelector('probe-card');
          const defined = customElements.get('probe-card');
          return (
            customElements.get('home-page') !== undefined &&
            defined !== undefined &&
            island instanceof defined &&
            (island.querySelector('#child-text')?.textContent?.includes(expected) ?? false)
          );
        },
        revision,
        { timeout: 20_000 },
      );
    await page.goto(`${handle.base}/`);
    // Declarative shadow DOM has v1 text before either client element upgrades.
    await waitForClaim('v1');
    const island = page.locator('home-page').locator('probe-card');
    const child = island.locator('#child-text').first();
    const claimedChild = await child.elementHandle();
    const writeLabel = (label: string) =>
      island.evaluate((host, value) => {
        (host as HTMLElement & { label: string }).label = value;
      }, label);
    await writeLabel('claim-check');
    await expect.poll(shadowText).toContain('claim-check:2:4');
    expect(await child.evaluate((node, original) => node === original, claimedChild)).toBe(true);
    await writeLabel('from-child');
    await expect.poll(shadowText).toContain('from-child:2:4');
    expect(await shadowText()).toContain('v1');
    const navigationsBefore = navigations;
    const payloadsBefore = handle.hotPayloads.length;

    // 3. Edit the shared child module (content edit: graph facts unchanged).
    writeFileSync(
      CHILD_PATH,
      CHILD_TSX.replace(
        '<span class="edit-marker">v1</span>',
        '<span class="edit-marker">v2</span>',
      ),
      'utf8',
    );

    // 4. The SERVER document must re-render with the new child bytes — a stale
    //    SSR transform is exactly the ADR-0185 symptom this pins.
    const updated = await waitForPage(
      handle,
      (response) =>
        response.status === 200 && response.body.includes('<span class="edit-marker">v2</span>'),
      'the served document to pick up the child edit',
    );
    expect(updated.body).toMatch(CHILD_SSR_TEXT);

    // 5. The client must reload ONCE and show the new child text with no claim
    //    mismatch (the server and client module graphs agree).
    await waitForClaim('v2');
    const updatedText = await shadowText();
    expect(updatedText).toContain('from-child:2:4');
    expect(pageErrors).toEqual([]);
    // One edit, one bounded reload — never a reload storm, never zero reloads.
    expect(RELOAD_COUNT(handle, payloadsBefore)).toBe(1);
    expect(navigations - navigationsBefore).toBe(1);
    await page.close();
  },
);

test(
  'a fact-changing child edit fails closed with the coded diagnostic and recovers without restart',
  { timeout: 120_000 },
  async () => {
    const payloadsBefore = handle.hotPayloads.length;
    // The referenced export disappears while the island still composes it: the
    // recipe graph facts change, so A18-01's re-derivation must invalidate the
    // consumer island transform and the page must fail CLOSED (never a stale
    // import serving old bytes).
    writeFileSync(
      CHILD_PATH,
      CHILD_TSX.replace('export function Child(', 'export function RenamedChild(').replace(
        '<span class="edit-marker">v1</span>',
        '<span class="edit-marker">v2</span>',
      ),
      'utf8',
    );
    const failed = await waitForPage(
      handle,
      (response) => response.status === 500,
      'the composing island to fail closed after the export rename',
    );
    // Fail closed with a CODED compiler diagnostic: the child's own recipe
    // admission reports `RECIPE_EXPORT_MISSING` until the re-derive publishes the
    // new facts, then the consumer island reports the parent-side
    // `COMPONENT_MODULE_UNRESOLVED` — either way the author gets the coded,
    // source-located refusal instead of a stale success.
    expect(failed.body).toMatch(
      /OEIR_GENERATED_ELEMENT_(COMPONENT_MODULE_UNRESOLVED|COMPONENT_EXPORT_REFUSED|RECIPE_EXPORT_MISSING)/,
    );

    // Restoring the export recovers on the same dev server: no restart, no
    // stale graph left behind.
    writeFileSync(
      CHILD_PATH,
      CHILD_TSX.replace(
        '<span class="edit-marker">v1</span>',
        '<span class="edit-marker">v2</span>',
      ),
      'utf8',
    );
    const recovered = await waitForPage(
      handle,
      (response) => response.status === 200 && response.body.includes('v2'),
      'the composed page to recover after the export is restored',
    );
    expect(recovered.body).toMatch(CHILD_SSR_TEXT);
    // The recovery happened on the same server object (never a restart).
    expect(handle.server.httpServer?.listening).toBe(true);
    // Bounded, not a storm: the rename edit legitimately takes the hot-update
    // shape reload AND the fact-invalidation reload, and the restore edit takes
    // its own pair — at most two per edit, never a reload loop.
    expect(RELOAD_COUNT(handle, payloadsBefore)).toBeLessThanOrEqual(4);
  },
);

test('a rewritten barrel edit invalidates its consumers and preserves recovery', async () => {
  writeFileSync(BARREL_PATH, BARREL.replace('PublicChild', 'OtherName'), 'utf8');
  const rejected = await waitForPage(
    handle,
    (response) => response.status === 500 && response.body.includes('COMPONENT_EXPORT_REFUSED'),
    'the authored island import to be rejected after the barrel stops re-exporting it',
  );
  expect(rejected.body).toMatch(/app\/islands\/probe-card\.tsx:[0-9]+:[0-9]+/);
  writeFileSync(BARREL_PATH, BARREL, 'utf8');
  const recovered = await waitForPage(
    handle,
    (response) => response.status === 200 && response.body.includes('v2'),
    'the dev server to recover once the re-export is restored',
  );
  expect(recovered.body).toMatch(CHILD_SSR_TEXT);
}, 120_000);

test('a mixed recipe barrel forwards a default assignment in dev', async () => {
  writeFileSync(
    BARREL_PATH,
    BARREL.replace(
      'export { ImportedChild as PublicChild };',
      'export default ImportedChild;',
    ).replace('id="barrel-local"', 'id="barrel-default"'),
    'utf8',
  );
  const islandPath = join(FIXTURE_DIR, 'app/islands/probe-card.tsx');
  writeFileSync(
    islandPath,
    ISLAND_TSX.replace('import { Local, PublicChild as Child }', 'import Child, { Local }'),
    'utf8',
  );
  const document = await waitForPage(
    handle,
    (response) => response.status === 200 && response.body.includes('id="barrel-default"'),
    'the default-assignment barrel to compose in dev',
  );
  expect(document.body).toMatch(CHILD_SSR_TEXT);
  const page = await browser!.newPage();
  try {
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await page.goto(`${handle.base}/`);
    const island = page.locator('home-page').locator('probe-card');
    await page.waitForFunction(() => customElements.get('probe-card') !== undefined);
    await island.evaluate((host) => {
      (host as HTMLElement & { label: string }).label = 'default-claim';
    });
    await expect
      .poll(() => island.locator('#child-text').first().textContent())
      .toContain('default-claim:2:4');
    expect(errors).toEqual([]);
  } finally {
    await page.close();
  }
}, 120_000);

test('a nested star arm becoming a competing export invalidates the dev recipe graph', async () => {
  const other = join(FIXTURE_DIR, 'app/components/other.ts');
  writeFileSync(
    join(FIXTURE_DIR, 'app/components/other-barrel.ts'),
    "export * from './other.ts';",
    'utf8',
  );
  writeFileSync(other, 'export const unrelated = true;', 'utf8');
  writeFileSync(
    BARREL_PATH,
    BARREL.replace(
      'export { ImportedChild as PublicChild };',
      "export * from './shared-child.tsx';\nexport * from './other-barrel.ts';",
    ).replace('id="barrel-local"', 'id="barrel-stars"'),
    'utf8',
  );
  writeFileSync(
    join(FIXTURE_DIR, 'app/islands/probe-card.tsx'),
    ISLAND_TSX.replace('Local, PublicChild as Child', 'Local, Child'),
    'utf8',
  );
  const rendered = await waitForPage(
    handle,
    (response) => response.status === 200 && response.body.includes('id="barrel-stars"'),
    'the distinct stars to resolve to the shared child',
  );
  expect(rendered.body).toMatch(CHILD_SSR_TEXT);

  writeFileSync(other, 'export const Child = 1;', 'utf8');
  const rejected = await waitForPage(
    handle,
    (response) => response.status === 500 && response.body.includes('COMPONENT_EXPORT_REFUSED'),
    'the new competing export to make the island import ambiguous',
  );
  expect(rejected.body).toMatch(/app\/islands\/probe-card\.tsx:14:38/);
  writeFileSync(other, 'export const unrelated = true;', 'utf8');
  const recovered = await waitForPage(
    handle,
    (response) => response.status === 200 && response.body.includes('id="barrel-stars"'),
    'the graph to recover when the competing export is removed',
  );
  expect(recovered.body).toMatch(CHILD_SSR_TEXT);
}, 120_000);

// FLAKE-01 (audit registry): the ambient edit invalidates the compiler's typed
// modules SYNCHRONOUSLY from the watcher event, while the recipe-graph refresh
// (25 ms debounce + full re-derive) is ASYNCHRONOUS. A request issued inside
// that window can be answered by the stale mixed graph: the parent island
// compiles against the OLD recipe facts, the child against the NEW TypeScript
// facts, and the child-side OEC9042 500 (a body WITHOUT the parent-side coded
// diagnostic) is the CI failure signature. The refresh completion is observable
// — the watcher publishes the re-derived facts, invalidates the consumers and
// sends one `full-reload` — so this case waits for that signal before asserting
// the served 500 instead of polling across the window (deterministic wait, no
// retry). Cached SSR failures from a request that straddled the window are also
// re-proven at the next request by `internal/dev-ssr-error-recovery.ts`; the
// window itself is registered in docs/architecture/seams.md.
test('an ambient declaration edit refreshes the recipe graph and parent diagnostic', async () => {
  const authoredCode = 'OEIR_GENERATED_ELEMENT_COMPONENT_MODULE_UNRESOLVED';
  async function servingRecipe() {
    const response = await getPage(handle, '/ambient');
    expect(response.status).toBe(200);
    expect(response.body).toContain('<span title="recipe-title">ambient</span>');
  }
  await servingRecipe();

  const editPayloads = handle.hotPayloads.length;
  try {
    writeFileSync(AMBIENT_PATH, 'type AmbientRecipeProps = { title: string } | undefined;');
    await waitForFullReload(handle, editPayloads);
    const failed = await waitForPage(
      handle,
      (response) => response.status === 500 && response.body.includes(authoredCode),
      'the parent-side coded refusal after the recipe refresh',
      20_000,
      '/ambient',
    );
    expect(failed.body).toContain(authoredCode);
  } finally {
    const restorePayloads = handle.hotPayloads.length;
    writeFileSync(AMBIENT_PATH, AMBIENT_PROPS);
    await waitForFullReload(handle, restorePayloads);
  }
  const recovered = await waitForPage(
    handle,
    (response) => response.status === 200,
    'the composed page to recover after the ambient declaration is restored',
    20_000,
    '/ambient',
  );
  expect(recovered.body).toContain('<span title="recipe-title">ambient</span>');
  await servingRecipe();
});
