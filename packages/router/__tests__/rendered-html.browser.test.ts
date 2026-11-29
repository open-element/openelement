/**
 * Browser truth for the rendered-HTML walk (#1825): foreign-content raw text,
 * CDATA and script-data.
 *
 * The walk decides the zero-JS boundary — `complete === false` is what keeps
 * the client bootstrap — and its Node tests pin the scan's own model. Only a
 * real parser can prove where that model disagrees with the browser, which is
 * the fail-open this suite pins: every payload below makes Chromium build a
 * real same-origin frame whose authored `srcdoc` script reaches this document,
 * while the walk must refuse to claim the document is complete and the
 * decision must keep the bootstrap.
 *
 * This is #1825 acceptance clause 3 ("a browser-oracle test pins the three
 * families"). LOCAL Chromium only: the walk models engine-shared tokenizer
 * states and the repo's fast browser layer is Chromium, so Firefox/WebKit are
 * deferred (the three-engine matrices are the separate browser gates), as is
 * the #1826 `data:` navigation vector (a static policy claim, not tokenizer
 * truth). The suite skips cleanly when the Playwright Chromium build is not
 * installed; CI installs browsers before the router project runs.
 */
import { existsSync } from 'node:fs';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import { chromium, type Browser } from '@playwright/test';
import { createGeneratedApp } from '../src/vite/internal/server-runtime/app.ts';
import { visitRenderedTags, type RenderedTag } from '../src/vite/internal/ssg/rendered-html.ts';

/** A same-origin frame: its authored script reaches this document. */
const SRCDOC_FRAME = '<iframe srcdoc="<script>parent.__frameRan=true</script>"></iframe>';

const chromiumInstalled = (() => {
  try {
    return existsSync(chromium.executablePath());
  } catch {
    return false;
  }
})();

function visit(html: string) {
  const tags: RenderedTag[] = [];
  const complete = visitRenderedTags(html, (tag) => {
    tags.push(tag);
  });
  return { tags, complete };
}

function makeApp() {
  return createGeneratedApp({
    islands: { 'my-counter': '/counter.tsx' },
    clientIslandTags: ['my-counter'],
    layoutPlan: { default: false, layouts: {} },
    locales: [],
    navSections: [],
    headerNav: [],
    defaultLocale: 'en',
    devClientScriptSrc: '/client/islands/client.js',
    pageHandlerPaths: [],
  });
}

interface BrowserFacts {
  frames: number;
  scriptRan: boolean;
}

describe.skipIf(!chromiumInstalled)('rendered-HTML walker vs Chromium parser (#1825)', () => {
  let browser: Browser;

  beforeAll(async () => {
    browser = await chromium.launch({ headless: true });
  });

  afterAll(async () => {
    await browser?.close();
  });

  beforeEach(() => {
    const definitions = new Map<string, unknown>();
    vi.stubGlobal('customElements', {
      define: (name: string, constructor: unknown) => definitions.set(name, constructor),
      get: (name: string) => definitions.get(name),
    });
  });

  afterEach(() => vi.unstubAllGlobals());

  /**
   * Parse the payload as a real document in a fresh page. `expectScript` waits
   * for the frame's srcdoc script; without it the page is only asserted not to
   * have run one.
   */
  async function parseMarkup(markup: string, expectScript: boolean): Promise<BrowserFacts> {
    const page = await browser.newPage();
    try {
      await page.setContent(`<!doctype html><html><body>${markup}</body></html>`);
      if (expectScript) {
        await page.waitForFunction(
          () => (window as unknown as { __frameRan?: boolean }).__frameRan === true,
          undefined,
          { timeout: 10_000 },
        );
      }
      return await page.evaluate(() => {
        const frames = document.querySelectorAll('iframe');
        return {
          frames: frames.length,
          scriptRan: (window as unknown as { __frameRan?: boolean }).__frameRan === true,
        };
      });
    } finally {
      await page.close();
    }
  }

  test('foreign-content raw-text spellings cannot hide a frame the browser parses', async () => {
    const app = makeApp();
    // In SVG/MathML these spellings are ordinary foreign elements (or HTML
    // integration points) whose children the browser parses as markup, so the
    // walk may not skip the region as raw text.
    for (const html of [
      `<svg><style><p>${SRCDOC_FRAME}</p></style></svg>`,
      `<svg><title><p>${SRCDOC_FRAME}</p></title></svg>`,
      `<svg><title>${SRCDOC_FRAME}</title></svg>`,
      `<math><style><p>${SRCDOC_FRAME}</p></style></math>`,
      `<math></svg><style><p>${SRCDOC_FRAME}</p></style></math>`,
      `<svg></math><style><p>${SRCDOC_FRAME}</p></style></svg>`,
    ]) {
      const parsed = await parseMarkup(html, true);
      expect(parsed.frames, html).toBe(1);
      expect(parsed.scriptRan, html).toBe(true);
      expect(visit(html).complete, html).toBe(false);
      expect(app.clientScriptDescriptors(html), html).toHaveLength(1);
    }
  });

  test('CDATA sections cannot hide a frame the browser parses', async () => {
    const app = makeApp();
    for (const html of [
      // Issue exact payload and the open variant where the section body spells
      // a raw-text tag.
      `<svg><![CDATA[ a > <!-- b ]]></svg>${SRCDOC_FRAME}`,
      `<svg><![CDATA[ a > <style> ]]></svg>${SRCDOC_FRAME}`,
      // In HTML content the same bytes are a bogus comment ending at the first
      // `>`, so the frame after it is real; the scan cannot prove which reading
      // applies without tracking the adjusted current node.
      `<svg><p><![CDATA[ a > ${SRCDOC_FRAME} ]]></svg>`,
      `<![CDATA[ a > ${SRCDOC_FRAME} ]]>`,
    ]) {
      const parsed = await parseMarkup(html, true);
      expect(parsed.frames, html).toBe(1);
      expect(parsed.scriptRan, html).toBe(true);
      expect(visit(html).complete, html).toBe(false);
      expect(app.clientScriptDescriptors(html), html).toHaveLength(1);
    }
  });

  test('script-data escaped states cannot hide a frame the browser parses', async () => {
    const app = makeApp();
    for (const html of [
      // Issue exact payload: `<!--` enters the script-data escaped states, so
      // the first `</script>` is not the browser's close.
      `<script type="application/json"><!--<script></script><!-- x </script>${SRCDOC_FRAME}`,
      `<script type="application/json"><!--<script></script><style>--></script>${SRCDOC_FRAME}`,
    ]) {
      const parsed = await parseMarkup(html, true);
      expect(parsed.frames, html).toBe(1);
      expect(parsed.scriptRan, html).toBe(true);
      expect(visit(html).complete, html).toBe(false);
      expect(app.clientScriptDescriptors(html), html).toHaveLength(1);
    }
  });

  test('a quoted > in a raw-text end tag is not treated as the close', async () => {
    const app = makeApp();
    // An end tag carries attributes, so the `>` inside `a=">"` does not end it.
    // Cutting there would resume inside the tag, treat `b="<style>"` as a new
    // raw-text start, and let a later `</style>` hide the frame; the browser
    // ends the style element where the walk does, so the walk may stay
    // complete and keep scanning.
    const html = `<style>x</style a=">" b="<style>">${SRCDOC_FRAME}</style><p>Copy</p>`;
    const parsed = await parseMarkup(html, true);
    expect(parsed.frames).toBe(1);
    expect(parsed.scriptRan).toBe(true);
    const { complete, tags } = visit(html);
    expect(complete).toBe(true);
    expect(tags.map((tag) => tag.name)).toEqual(['style', 'iframe', 'p']);
    expect(app.clientScriptDescriptors(html)).toHaveLength(1);
  });

  test('corpus-shaped inline SVG stays confidently complete and zero-JS', async () => {
    const app = makeApp();
    for (const html of [
      '<svg class="h-8 w-8" viewBox="0 0 32 32"><path d="M0 0"/></svg><p>Copy</p>',
      '<svg><title>Logo</title><path d="M0 0"/></svg><p>Copy</p>',
      '<svg><style>.logo{fill:red}</style><path d="M0 0"/></svg><p>Copy</p>',
    ]) {
      const parsed = await parseMarkup(html, false);
      expect(parsed.frames, html).toBe(0);
      expect(parsed.scriptRan, html).toBe(false);
      expect(visit(html).complete, html).toBe(true);
      expect(app.clientScriptDescriptors(html), html).toEqual([]);
    }
    // An unclosed foreign root leaves the namespace of later markup
    // unprovable; the browser builds no frame, so this is the walk's
    // over-conservative direction (bootstrap kept, no zero-JS claim).
    const unclosed = '<svg><path d="M0 0"/>';
    const parsed = await parseMarkup(unclosed, false);
    expect(parsed.frames).toBe(0);
    expect(visit(unclosed).complete).toBe(false);
    expect(app.clientScriptDescriptors(unclosed)).toHaveLength(1);
  });
});
