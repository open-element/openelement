/** Positive cross-lane recipe cases staged into the Router recipe build. */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Browser, BrowserType } from 'playwright';
import { expect, test } from 'vitest';
import type { createFetchHandler } from '../src/vite/internal/static-serve.ts';
import {
  registerGeneratedPageRootCases,
  writeGeneratedPageRootRoutes,
} from './generated-page-root-cases.ts';

const ISLAND_TAG = 'probe-live';
const CROSSLANE_PATH = '/crosslane';
const TYPED_RECIPE_PATH = '/typed';
const TYPED_RECIPE_CHILD = 'app/components/crosslane-typed/child.tsx';
const TYPED_RECIPE_PROPS = 'app/components/crosslane-typed/input.ts';

async function write(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content, 'utf8');
}

/** The shared recipe child: own state + destructured props + JSX spread. */
const SHARED_CHILD = `/** @jsxImportSource @openelement/element */
import { signal } from '@openelement/element';

export function ProbeShared({ label }: { label: string }) {
  const count = signal(0);
  // #1820: the spread source is a component-setup object literal with static
  // property names — the one spread shape the frontend proves.
  const wrapperAttrs = { 'data-kind': 'shared', role: 'status' };
  return (
    <p class="probe-shared" {...wrapperAttrs}>
      <b class="shared-label">{label}</b>
      <span class="shared-count">{count.value}</span>
      <button
        type="button"
        class="shared-bump"
        onClick={() => {
          count.value += 1;
        }}
      >
        bump
      </button>
    </p>
  );
}
`;

const ISLAND = `/** @jsxImportSource @openelement/element */
import { defineIslandConfig } from '@openelement/router';
import { onDispose } from '@openelement/element';
import { ProbeShared } from '../components/probe-shared.tsx';

export const openElement = defineIslandConfig({
  tag: '${ISLAND_TAG}',
  root: 'light',
  hydrate: 'load',
  ssr: true,
  properties: { label: { default: '' } },
});

export default function ProbeLive(props: { label: string }) {
  onDispose((env) => {
    env.host.setAttribute('data-live-disposed', 'yes');
  });
  return (
    <section class="probe-live">
      <h1 class="live-heading">{props.label}</h1>
      <ProbeShared label={props.label} />
    </section>
  );
}
`;

/** A SERVER FUNCTION page hosting the island (its behaviour must not change). */
const ROUTE = `import { definePage } from '@openelement/router';

export function LivePage(props: { greeting: string }) {
  return (
    <main class="page">
      <h2 id="page-heading">{props.greeting}</h2>
      <${ISLAND_TAG} label="from-page"></${ISLAND_TAG}>
    </main>
  );
}

export default definePage(LivePage, {
  renderIntent: { mode: 'dynamic' },
  props() {
    return { greeting: 'page-heading-text' };
  },
});
`;

/** A shared recipe child with a shape the RECIPE lane refuses (a condition). */
const CONDITIONAL_CHILD = `/** @jsxImportSource @openelement/element */
export function ProbeShared(props: { label: string }) {
  return (
    <p class="probe-shared">
      {props.label ? <b class="shared-label">{props.label}</b> : null}
    </p>
  );
}
`;

export async function writeTypedRecipeRoute(
  recipeApp: string,
  includeDeclaration: boolean,
): Promise<void> {
  await write(
    join(recipeApp, TYPED_RECIPE_CHILD),
    `import type { ChildProps } from './input';
export function TypedRecipeChild(props: ChildProps) { return <span {...props}>child</span>; }
`,
  );
  if (includeDeclaration) {
    await write(
      join(recipeApp, TYPED_RECIPE_PROPS),
      'export interface ChildProps { title: string }',
    );
  }
  await write(
    join(recipeApp, 'app/islands/probe-recipe.tsx'),
    `import { defineIslandConfig } from '@openelement/router';
import { TypedRecipeChild } from '../components/crosslane-typed/child.tsx';
export const openElement = defineIslandConfig({tag: 'probe-recipe', root: 'shadow', hydrate: 'load'});
export default function Panel() {
  return <section><TypedRecipeChild title="recipe-title" /></section>;
}
`,
  );
  await write(
    join(recipeApp, `app/routes${TYPED_RECIPE_PATH}.tsx`),
    `import { definePage } from '@openelement/router';
import Panel from '../islands/probe-recipe.tsx';
export default definePage(Panel, { renderIntent: { mode: 'dynamic' }});
`,
  );
}

async function writeRecipeRoute(app: string, route: string, child: string): Promise<void> {
  await write(join(app, 'app/components/probe-shared.tsx'), child);
  await write(join(app, 'app/islands/probe-live.tsx'), ISLAND);
  await write(join(app, `app/routes/${route}.tsx`), ROUTE);
}

export function writeRefusedRecipeRoute(app: string): Promise<void> {
  return writeRecipeRoute(app, 'index', CONDITIONAL_CHILD);
}

export async function writeCrossLaneRecipeRoutes(app: string): Promise<void> {
  await writeRecipeRoute(app, CROSSLANE_PATH.slice(1), SHARED_CHILD);
  await write(
    join(app, 'app/routes/generic.tsx'),
    `import { definePage } from '@openelement/router';
type User = { name: string };
export function Table<T extends { name: string }>(props: { row: T }) {
  return <p>{props.row.name}</p>;
}
export function Page() { return <Table<User> row={{ name: 'Ada' }} />; }
export default definePage(Page, { renderIntent: { mode: 'static' } });
`,
  );
  await writeTypedRecipeRoute(app, true);
  await writeGeneratedPageRootRoutes(app);
}

export function registerCrossLaneRecipeCases(
  fixture: () => {
    build: { code: number; output: string };
    dist: string;
    handler: ReturnType<typeof createFetchHandler>;
  },
  previewOrigin: () => Promise<string>,
  browserFor: (engine: BrowserType) => Promise<Browser>,
): void {
  test('the shared recipe child builds through the recipe lane, not the server lane', () => {
    const { build } = fixture();
    expect(build.code, build.output).toBe(0);
    // The old coupling's exact codes must never appear again: the discovery must
    // not compile a recipe-graph module through the server-function grammar.
    expect(build.output).not.toContain('OEC9032');
    expect(build.output).not.toContain('OEC9011');
    expect(build.output).not.toContain('the props parameter must be a plain identifier');
    expect(build.output).not.toContain('spread attributes are not supported');
  });

  test('a bounded generic server route builds through style discovery and prerenders its row', async () => {
    const html = await readFile(join(fixture().dist, 'generic/index.html'), 'utf8');
    expect(html).toContain('<p>Ada</p>');
  });

  test('a cross-file typed recipe spread uses the project declaration', async () => {
    const { dist, handler } = fixture();
    const response = await handler(new Request(`http://localhost${TYPED_RECIPE_PATH}`));
    expect(response.status).toBe(200);
    expect(await response.text()).toContain('<span title="recipe-title">child</span>');
    const graph = await readFile(join(dist, 'client/.vite/oe-browser-entry-graph.json'), 'utf8');
    expect(graph).toContain(TYPED_RECIPE_CHILD);
    expect(graph).not.toContain(TYPED_RECIPE_PROPS);
  });

  test('SSR renders the server-function page and the composed recipe child', async () => {
    const response = await fixture().handler(new Request(`http://localhost${CROSSLANE_PATH}`));
    expect(response.status).toBe(200);
    const html = await response.text();
    // Server-function page behaviour is unchanged.
    expect(html).toContain('id="page-heading"');
    expect(html).toContain('page-heading-text');
    expect(html).not.toContain('<template shadowrootmode="open">');
    // The composed recipe child rendered server-side with its spread attributes.
    expect(html).toContain(`<${ISLAND_TAG}`);
    expect(html).toContain('class="probe-shared"');
    expect(html).toContain('data-kind="shared"');
    expect(html).toContain('role="status"');
    expect(html).toContain('class="shared-label"');
    expect(html).toContain('from-page');
    expect(html).toContain('class="shared-count"');
    // The text carries the claim markers (the child's own-state slot).
    expect(html).toMatch(/class="shared-count"><!--oe:t:\d+-->0<!--oe:\/t:\d+-->/);
  });

  test('the composed page claims, updates and disposes in Chromium', async () => {
    const { chromium } = await import('playwright');
    const origin = await previewOrigin();
    const browser = await browserFor(chromium);
    const context = await browser.newContext();
    try {
      const page = await context.newPage();
      page.setDefaultTimeout(10_000);
      await page.addInitScript((tag: string) => {
        const capture: {
          seen: boolean;
          innerHTML: string;
          textContent: string;
          mutations: number;
          labelNode: Node | null;
        } = { seen: false, innerHTML: '', textContent: '', mutations: 0, labelNode: null };
        (globalThis as unknown as { __oeCrossLaneCapture: typeof capture }).__oeCrossLaneCapture =
          capture;
        const originalDefine = customElements.define.bind(customElements);
        customElements.define = function (name, ctor, options) {
          if (name === tag && !capture.seen) {
            const host = document.querySelector(tag);
            if (host !== null) {
              capture.seen = true;
              capture.innerHTML = host.innerHTML;
              capture.textContent = host.textContent ?? '';
              capture.labelNode = host.querySelector('.shared-label');
              const observer = new MutationObserver((records) => {
                capture.mutations += records.length;
              });
              observer.observe(host, {
                attributes: true,
                characterData: true,
                childList: true,
                subtree: true,
              });
            }
          }
          return originalDefine(name, ctor, options as ElementDefinitionOptions | undefined);
        };
      }, ISLAND_TAG);
      await page.goto(`${origin}${CROSSLANE_PATH}`, { waitUntil: 'networkidle' });
      await page.waitForFunction(
        (tag: string) => customElements.get(tag) !== undefined,
        ISLAND_TAG,
      );
      await page.waitForTimeout(200);

      const claimed = await page.evaluate((tag: string) => {
        const capture = (
          globalThis as unknown as {
            __oeCrossLaneCapture: {
              seen: boolean;
              innerHTML: string;
              textContent: string;
              mutations: number;
              labelNode: Node | null;
            };
          }
        ).__oeCrossLaneCapture;
        const host = document.querySelector(tag);
        return {
          seen: capture.seen,
          mutations: capture.mutations,
          sameLabel:
            capture.labelNode !== null &&
            capture.labelNode === host?.querySelector('.shared-label'),
          textAfter: host?.textContent ?? '',
        };
      }, ISLAND_TAG);
      expect(claimed.seen).toBe(true);
      // Claim adopts the server-rendered tree in place: zero mutations.
      expect(claimed.mutations).toBe(0);
      expect(claimed.sameLabel).toBe(true);
      expect(claimed.textAfter).toContain('from-page');
      expect(claimed.textAfter).toContain('0');

      // Update: the recipe child's OWN state write renders only its own slot.
      await page.locator(`.shared-bump`).click();
      await page.waitForFunction(
        () => document.querySelector('.shared-count')?.textContent === '1',
      );
      // The spread attributes survive claim and update.
      const kind = await page.evaluate(() =>
        document.querySelector('.probe-shared')?.getAttribute('data-kind'),
      );
      expect(kind).toBe('shared');

      // Dispose: the island's teardown runs the authored onDispose and releases
      // the composed child's projection.
      await page.evaluate((tag: string) => {
        (document.querySelector(tag) as HTMLElement & { dispose?: () => void }).dispose?.();
      }, ISLAND_TAG);
      const disposed = await page.evaluate(
        (tag: string) => document.querySelector(tag)?.getAttribute('data-live-disposed'),
        ISLAND_TAG,
      );
      expect(disposed).toBe('yes');
    } finally {
      await context.close();
    }
  }, 60_000);

  registerGeneratedPageRootCases(fixture, previewOrigin, browserFor);
}
