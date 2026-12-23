/**
 * The real Router recipe build also covers a generated page root composing
 * an imported child (BL-7, #1818) and imported props on a declared page.
 * Standalone refusal fixtures use the same authored forms.
 */
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import type { Browser, BrowserType } from 'playwright';
import { expect, test } from 'vitest';
import type { createFetchHandler } from '../src/vite/internal/static-serve.ts';

const PAGE_ROOT_TAG = 'page-probe';

async function write(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content, 'utf8');
}

const BADGE = `/** @jsxImportSource @openelement/element */
export function ProbeBadge(props: { label: string }) {
  return <span class="probe-badge" data-badge=""><b>{props.label}</b></span>;
}
`;

const SHADOW_PAGE_ROOT = `/** @jsxImportSource @openelement/element */
import { defineIslandConfig } from '@openelement/router';
import { onDispose, signal } from '@openelement/element';
import { ProbeBadge } from '../components/probe-badge.tsx';

export const openElement = defineIslandConfig({
  tag: '${PAGE_ROOT_TAG}',
  root: 'shadow',
  hydrate: 'load',
  ssr: true,
  dsd: true,
});

export default function PageProbe() {
  const count = signal(0);
  onDispose((env) => {
    env.host.setAttribute('data-probe-disposed', 'yes');
  });
  return (
    <section class="page-probe" data-proof="page-root">
      <h1 id="probe-heading">generated page root</h1>
      <ProbeBadge label={\`badge-\${count.value}\`} />
      <button
        type="button"
        id="probe-increment"
        onClick={async () => {
          await Promise.resolve();
          count.value += 1;
          globalThis.dispatchEvent(new CustomEvent('probe-change', {detail: count.value}));
        }}
      >
        increment
      </button>
    </section>
  );
}
`;

const ROUTE = `import { definePage } from '@openelement/router';
import PageProbe from '../islands/page-probe.tsx';

export default definePage(PageProbe, {
  renderIntent: { mode: 'dynamic' },
  props() {
    return {};
  },
});
`;

const LIGHT_PAGE_ROOT = SHADOW_PAGE_ROOT.replace("root: 'shadow'", "root: 'light'");

/**
 * The unsupported composition: a component reference inside a CONDITION is
 * mount-only (the claim chunk rule forbids composition inside a block), so the
 * shadow page root emits no compiler-emitted DSD host producer. The page root
 * must keep the coded fail-closed refusal instead of rendering an empty host.
 */
const CONDITIONAL_PAGE_ROOT = `/** @jsxImportSource @openelement/element */
import { defineIslandConfig } from '@openelement/router';
import { signal } from '@openelement/element';
import { ProbeBadge } from '../components/probe-badge.tsx';

export const openElement = defineIslandConfig({
  tag: '${PAGE_ROOT_TAG}',
  root: 'shadow',
  hydrate: 'load',
  ssr: true,
  dsd: true,
});

export default function PageProbe() {
  const show = signal(true);
  return (
    <section class="page-probe">
      {show.value ? <ProbeBadge label="conditional" /> : null}
    </section>
  );
}
`;

export const IMPORTED_PAGE_PROPS = {
  firstLine: "import type { Input } from './input';\n",
  properties: ', properties: { label: {} }',
  component:
    'export default function Page(props: Input) { return <button>{props.label}</button>; }',
};

export async function writeDeclaredPage(
  app: string,
  source: { firstLine: string; properties?: string; component: string },
  route = 'index',
): Promise<void> {
  await write(
    join(app, 'app/components/page.tsx'),
    "import { defineIslandConfig } from '@openelement/router';\n" +
      source.firstLine +
      `export const openElement = defineIslandConfig({ tag: 'diagnostic-page', root: 'shadow', hydrate: 'load'${source.properties ?? ''} });\n` +
      source.component,
  );
  await write(
    join(app, `app/routes/${route}.tsx`),
    "import { definePage } from '@openelement/router';\n" +
      "import Page from '../components/page.tsx';\n" +
      "export default definePage(Page, { renderIntent: { mode: 'dynamic' }, props() { return { label: 'ready' }; } });",
  );
}

const pageRootSources = {
  shadow: SHADOW_PAGE_ROOT,
  light: LIGHT_PAGE_ROOT,
  conditional: CONDITIONAL_PAGE_ROOT,
};

export async function writeComposingPage(
  app: string,
  shape: keyof typeof pageRootSources,
  route = 'index',
): Promise<void> {
  await write(join(app, 'app/components/probe-badge.tsx'), BADGE);
  await write(join(app, 'app/islands/page-probe.tsx'), pageRootSources[shape]);
  await write(join(app, `app/routes/${route}.tsx`), ROUTE);
}

export async function writeGeneratedPageRootRoutes(app: string): Promise<void> {
  await writeComposingPage(app, 'shadow', 'composed-page');
  await write(join(app, 'app/components/input.ts'), 'export interface Input { label: string }');
  await writeDeclaredPage(app, IMPORTED_PAGE_PROPS, 'imported-page-props');
}

export function registerGeneratedPageRootCases(
  fixture: () => {
    build: { code: number; output: string };
    dist: string;
    handler: ReturnType<typeof createFetchHandler>;
  },
  previewOrigin: () => Promise<string>,
  browserFor: (engine: BrowserType) => Promise<Browser>,
): void {
  test('the shadow-root composing page root builds and SSR emits the composed content', async () => {
    const { build, dist, handler } = fixture();
    expect(build.code, build.output).toBe(0);
    expect(existsSync(join(dist, 'server', 'index.js'))).toBe(true);
    const response = await handler(new Request('http://localhost/composed-page'));
    expect(response.status).toBe(200);
    const html = await response.text();
    // The generated page root is the DSD host: the compiler-emitted producer
    // (not the light class path) rendered the template.
    expect(html).toMatch(new RegExp(`<${PAGE_ROOT_TAG}\\b[^>]*\\bdata-oe-page-root=""`));
    expect(html).toContain('<template shadowrootmode="open">');
    // The imported child's content crossed the module boundary in SSR.
    expect(html).toContain('class="probe-badge"');
    expect(html).toContain('badge-0');
    // The page root's own interactive content is server-rendered too.
    expect(html).toContain('id="probe-heading"');
    expect(html).toContain('id="probe-increment"');
  });

  test('the shadow-root composing page root claims, updates and disposes in Chromium', async () => {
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
          node: Node | null;
        } = { seen: false, innerHTML: '', textContent: '', mutations: 0, node: null };
        (globalThis as unknown as { __oePageRootCapture: typeof capture }).__oePageRootCapture =
          capture;
        const originalDefine = customElements.define.bind(customElements);
        customElements.define = function (name, ctor, options) {
          if (name === tag && !capture.seen) {
            const host = document.querySelector(tag);
            const shadow = host?.shadowRoot ?? null;
            if (host !== null && shadow !== null) {
              capture.seen = true;
              capture.innerHTML = shadow.innerHTML;
              capture.textContent = shadow.textContent ?? '';
              capture.node = shadow.querySelector('.probe-badge b');
              const observer = new MutationObserver((records) => {
                capture.mutations += records.length;
              });
              observer.observe(shadow, {
                attributes: true,
                characterData: true,
                childList: true,
                subtree: true,
              });
            }
          }
          return originalDefine(name, ctor, options as ElementDefinitionOptions | undefined);
        };
      }, PAGE_ROOT_TAG);
      await page.goto(`${origin}/composed-page`, { waitUntil: 'networkidle' });
      await page.waitForFunction(
        (tag) => customElements.get(tag) !== undefined && document.querySelector(tag)?.shadowRoot,
        PAGE_ROOT_TAG,
      );
      await page.waitForTimeout(200);

      const claimed = await page.evaluate((tag: string) => {
        const capture = (
          globalThis as unknown as {
            __oePageRootCapture: {
              seen: boolean;
              innerHTML: string;
              textContent: string;
              mutations: number;
              node: Node | null;
            };
          }
        ).__oePageRootCapture;
        const host = document.querySelector(tag) as HTMLElement | null;
        const shadow = host?.shadowRoot ?? null;
        return {
          capture: { ...capture, node: undefined },
          sameNode:
            capture.node !== null &&
            shadow !== null &&
            capture.node === shadow.querySelector('.probe-badge b'),
          textAfter: shadow?.textContent ?? '',
          upgraded: host !== null && host.constructor !== HTMLElement,
        };
      }, PAGE_ROOT_TAG);
      expect(claimed.capture.seen).toBe(true);
      expect(claimed.upgraded).toBe(true);
      // Claim adopts the server-rendered tree in place: zero mutations.
      expect(claimed.capture.mutations).toBe(0);
      expect(claimed.sameNode).toBe(true);
      expect(claimed.textAfter).toContain('badge-0');

      // Update: the page root's own signal write refreshes the composed child's
      // dynamic prop slot through the shipped propDeps channel.
      await page.evaluate(() => {
        window.addEventListener('probe-change', (event) => {
          const data = document.body.dataset;
          data.changes = (data.changes ?? '') + String((event as CustomEvent).detail);
        });
      });
      await page.locator(`#probe-increment`).click();
      await page.waitForFunction(() => {
        const host = document.querySelector('page-probe');
        return host?.shadowRoot?.textContent?.includes('badge-1') ?? false;
      });

      expect(await page.locator('body').getAttribute('data-changes')).toBe('1');

      // Dispose: the generated element's teardown runs the authored onDispose,
      // which observes its own host through the compiler-passed env.
      await page.evaluate((tag: string) => {
        (document.querySelector(tag) as HTMLElement & { dispose?: () => void }).dispose?.();
      }, PAGE_ROOT_TAG);
      const disposed = await page.evaluate(
        (tag: string) => document.querySelector(tag)?.getAttribute('data-probe-disposed'),
        PAGE_ROOT_TAG,
      );
      expect(disposed).toBe('yes');
    } finally {
      await context.close();
    }
  }, 60_000);

  test('a declared shadow page uses imported props through production and request-time rendering', async () => {
    const response = await fixture().handler(new Request('http://localhost/imported-page-props'));
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toMatch(/<diagnostic-page\b[^>]*\bdata-oe-page-root=""/);
    const shadow = /<template shadowrootmode="open">([\s\S]*?)<\/template>/.exec(html)?.[1];
    expect(shadow).toMatch(/<button\b[^>]*>[\s\S]*?ready[\s\S]*?<\/button>/);
  });
}
