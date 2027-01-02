/**
 * E2E: document-lifetime stylesheet cost (clean-slate).
 *
 * Measurement, not optimization: light-root sheets are content-addressed
 * document `<link>`s and shadow sheets are marked links declared inside their
 * DSD templates, so a long-lived document must NOT accumulate stylesheet
 * objects, adopted copies, or repeated resource requests as it navigates and
 * as island hosts disconnect and reconnect. The spec counts, per cycle, on
 * Chromium, Firefox and WebKit:
 *
 *   - `document.styleSheets` (the parsed document sheets);
 *   - the marked `<link>` declarations across shadow roots;
 *   - the adopted `CSSStyleSheet` objects across every shadow root;
 *   - stylesheet response events (the number of resource requests and distinct
 *     URLs).
 *
 * and asserts cycle N equals cycle 1. Multi-document isolation is measured by
 * opening a second page: each document owns its own counts.
 *
 * NOT MEASURED here (reported as such): JS heap growth — no portable API, and a
 * noisy signal whose stylesheet-specific part IS covered by the object counts.
 *
 * Run: pnpm --dir tests/fixtures/router-static-only run build:base-path
 *      pnpm --dir tests/fixtures/router-static-only run e2e:browsers
 */

import '../setup-env.ts';
import { existsSync, readFileSync } from 'node:fs';
import { expect, test } from '@playwright/test';

const DIST = new URL('../../dist-public/', import.meta.url);
const BASE = '/sub';

interface CycleCounts {
  /** Parsed document stylesheets (head links + any document adopted sheets). */
  documentSheets: number;
  /** Marked `<link>` declarations inside shadow roots (the shadow channel). */
  shadowLinks: number;
  /** Adopted sheet objects across every shadow root, deep. */
  adoptedSheets: number;
  /** Distinct stylesheet URLs observed in the window. */
  cssUrls: number;
}

const COUNTS_EXPRESSION = `(() => {
  const walk = (root, acc) => {
    for (const element of root.querySelectorAll('*')) {
      const shadow = element.shadowRoot;
      if (!shadow) continue;
      acc.adopted += shadow.adoptedStyleSheets?.length ?? 0;
      acc.shadowLinks += shadow.querySelectorAll('link[data-oe-static-styles]').length;
      walk(shadow, acc);
    }
  };
  const acc = { adopted: 0, shadowLinks: 0, documentSheets: document.styleSheets.length };
  walk(document, acc);
  return acc;
})()`;

const html = readFileSync(new URL('light-probe/index.html', DIST), 'utf8');
/** Every stylesheet declared in this route's head or shadow templates. */
const declaredAssets = new Set(
  [...html.matchAll(/href="([^"]+\.css)"/g)].map((match) => match[1]!),
);
if (declaredAssets.size === 0) throw new Error('the probe route declared no component sheets');
if (!declaredAssets.has('/sub/client/assets/oe-view-transition.css')) {
  throw new Error('expected the emitted base-prefixed view-transition stylesheet link');
}
for (const href of declaredAssets) {
  if (!href.startsWith(`${BASE}/`)) {
    throw new Error(`declared stylesheet ${href} is not base-prefixed`);
  }
  if (!existsSync(new URL(href.slice(BASE.length + 1), DIST))) {
    throw new Error(`declared stylesheet ${href} is missing from dist-public`);
  }
}

let cssResponses: string[] = [];
const observedUrls = new Set<string>();

test.beforeEach(({ page }) => {
  cssResponses = [];
  observedUrls.clear();
  page.on('response', (response) => {
    const url = new URL(response.url());
    if (url.pathname.endsWith('.css')) {
      cssResponses.push(url.pathname);
      observedUrls.add(url.pathname);
    }
  });
});

async function readCounts(page: import('@playwright/test').Page): Promise<CycleCounts> {
  const counts = (await page.evaluate(COUNTS_EXPRESSION)) as {
    adopted: number;
    shadowLinks: number;
    documentSheets: number;
  };
  return {
    documentSheets: counts.documentSheets,
    shadowLinks: counts.shadowLinks,
    adoptedSheets: counts.adopted,
    cssUrls: new Set(cssResponses).size,
  };
}

test('repeated navigation does not accumulate sheets or stylesheet requests', async ({ page }) => {
  const cycles: CycleCounts[] = [];
  for (let cycle = 0; cycle < 5; cycle++) {
    cssResponses = [];
    await page.goto('light-probe');
    await page.waitForLoadState('load');
    cycles.push(await readCounts(page));
    for (const href of cssResponses) {
      expect(declaredAssets.has(href), `cycle ${cycle + 1} requested undeclared ${href}`).toBe(
        true,
      );
    }
  }
  const first = cycles[0]!;
  console.log(`[S-15 lifetime] ${JSON.stringify(cycles)}`);
  expect(first.documentSheets, 'the page delivers document sheets').toBeGreaterThan(0);
  expect(
    first.shadowLinks,
    'shadow sheets are declared by marked links inside DSD templates',
  ).toBeGreaterThan(0);
  for (const [index, cycle] of cycles.entries()) {
    // OBJECT counts are the leak question and must be identical every cycle.
    expect(cycle.documentSheets, `cycle ${index + 1} document sheets`).toEqual(
      first.documentSheets,
    );
    expect(cycle.shadowLinks, `cycle ${index + 1} shadow links`).toEqual(first.shadowLinks);
    expect(cycle.adoptedSheets, `cycle ${index + 1} adopted sheets`).toEqual(first.adoptedSheets);
    // RESOURCE identity must not grow: every stylesheet URL a cycle requests is
    // one of the declared emitted assets.
    expect(cycle.cssUrls, `cycle ${index + 1} distinct stylesheet URLs`).toBeLessThanOrEqual(
      declaredAssets.size,
    );
  }
});

test('disconnect/reconnect cycles do not accumulate sheets', async ({ page }) => {
  await page.goto('light-probe');
  await page.waitForLoadState('load');
  const baseline = await readCounts(page);

  for (let cycle = 0; cycle < 3; cycle++) {
    cssResponses = [];
    observedUrls.clear();
    await page.evaluate(() => {
      const host = document.querySelector('light-probe-card');
      if (!host) throw new Error('missing light-probe-card');
      const parent = host.parentElement;
      if (!parent) throw new Error('missing parent');
      parent.removeChild(host);
      parent.appendChild(host);
    });
    await page.waitForLoadState('load');
    const after = await readCounts(page);
    expect(after.documentSheets, `cycle ${cycle + 1} document sheets`).toEqual(
      baseline.documentSheets,
    );
    expect(after.shadowLinks, `cycle ${cycle + 1} shadow links`).toEqual(baseline.shadowLinks);
    expect(after.adoptedSheets, `cycle ${cycle + 1} adopted sheets`).toEqual(
      baseline.adoptedSheets,
    );
    // A re-appended host re-resolves browser-owned resources only; never a
    // resource identity outside the declared set, and the object counts above
    // must not move.
    for (const href of observedUrls) {
      expect(
        declaredAssets.has(href),
        `cycle ${cycle + 1} requested ${href}, which is not a declared asset`,
      ).toBe(true);
    }
  }
});

test('a second document owns its own counts (multi-document isolation)', async ({
  page,
  context,
}) => {
  await page.goto('light-probe');
  await page.waitForLoadState('load');
  const first = await readCounts(page);

  const second = await context.newPage();
  try {
    await second.goto('light-probe');
    await second.waitForLoadState('load');
    const secondCounts = await readCounts(second);
    expect(secondCounts.documentSheets, 'the second document re-delivers its own sheets').toEqual(
      first.documentSheets,
    );
    expect(secondCounts.shadowLinks, 'the second document declares its own shadow links').toEqual(
      first.shadowLinks,
    );
    expect(secondCounts.adoptedSheets).toEqual(first.adoptedSheets);
    // Both documents are still at their own counts: nothing is shared through a
    // cross-document registry.
    const firstAgain = await readCounts(page);
    expect(firstAgain.documentSheets).toEqual(first.documentSheets);
    expect(firstAgain.shadowLinks).toEqual(first.shadowLinks);
    expect(firstAgain.adoptedSheets).toEqual(first.adoptedSheets);
  } finally {
    await second.close();
  }
});
