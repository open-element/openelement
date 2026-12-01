/**
 * KR-2 diagnostic — stylesheet-failure rows.
 *
 * the Q2 rows: an http-500 or aborted stylesheet is never rewritten as ready and never blocks definition.
 *
 * Split from `kr2-diagnostic.spec.ts` (1210 lines) by the Alpha18 size pass;
 * the test bodies and titles are verbatim and the file keeps the same engine
 * matrix (the e2e playwright config's chromium/firefox/webkit projects apply
 * to every spec in this directory). See `kr2-testlib.ts` for the shared
 * fixtures and probes.
 */
import { expect, test } from '@playwright/test';
import {
  deliveryState,
  hrefSignature,
  defineEveryIsland,
  readRecorder,
  installRecorder,
} from './kr2-testlib.ts';

/**
 * Q2: a stylesheet that never loads stays a failure — the parser's delivery is
 * never rewritten into a "ready" state and island definition/activation do not
 * depend on the sheet.
 *
 * The class lane reported a failed adapter read as
 * `OE_STYLES_SHEET_LOAD_FAILED` and the row checked that no inline fallback
 * was read as ready. The generated lane has no adapter and no readiness read
 * at all: the delivery is a parser-declared `<link>`, so the only honest
 * signals are (a) the delivery markup is left exactly as the server wrote it,
 * (b) the runtime writes no substitute node and adopts no sheet, and (c) the
 * islands still define and still activate. Measured before re-authoring: with
 * every `.css` request failing, both island tags define, the light island's
 * machine selects a fruit, and zero STYLE/LINK nodes are added or removed.
 */
for (const mode of ['http-500', 'network-abort'] as const) {
  test(`Q2: a ${mode} stylesheet failure is never rewritten as ready`, async ({ page }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    await installRecorder(page);
    const failedResponses: number[] = [];
    page.on('response', (response) => {
      if (response.url().endsWith('.css')) failedResponses.push(response.status());
    });
    const failedRequests: string[] = [];
    page.on('requestfailed', (request) => {
      if (!request.url().endsWith('.css')) return;
      failedRequests.push(request.failure()?.errorText ?? 'failed');
    });
    await page.route('**/*.css', async (route) => {
      if (mode === 'http-500') await route.fulfill({ status: 500, body: '' });
      else await route.abort('failed');
    });

    await page.goto('/combobox', { waitUntil: 'load' });
    await defineEveryIsland(page);
    const atLoad = await deliveryState(page);

    // The perturbation must be real: the sheets failed, not merely slowed.
    if (mode === 'http-500') {
      expect(
        failedResponses.filter((status) => status === 500).length,
        `the route must actually fail the sheet requests (${JSON.stringify(failedResponses)})`,
      ).toBeGreaterThan(0);
    } else {
      expect(
        failedRequests.length,
        `the route must actually abort the sheet requests (${JSON.stringify(failedRequests)})`,
      ).toBeGreaterThan(0);
    }

    // Definition and activation are independent of the sheet: drive the light
    // island's machine with the failed delivery in place.
    const input = page.locator('zag-combobox-light input[data-part="input"]');
    await input.click();
    await page.keyboard.press('ArrowDown');
    await expect(input).toHaveAttribute(
      'aria-activedescendant',
      'combobox:light-fruit:option:apple',
    );
    await page.keyboard.press('Enter');
    await expect(input).toHaveValue('Apple');

    const settled = await deliveryState(page);
    const recorder = await readRecorder(page);
    expect(recorder.cssFetches, 'a failed link must not fall back to a fetch channel').toEqual([]);
    expect(recorder.rejects, 'a style failure must not surface as an unhandled rejection').toEqual(
      [],
    );
    expect(
      pageErrors,
      `no page error may surface across the failed-sheet load (${
        pageErrors.join(' | ') || '(none)'
      })`,
    ).toEqual([]);

    // The delivery markup is never rewritten and nothing replaces it.
    expect(
      hrefSignature(settled.documentLinks),
      'the document delivery survives a failed sheet',
    ).toEqual(hrefSignature(atLoad.documentLinks));
    expect(
      hrefSignature(settled.hostTemplateLinks.shadowA),
      'the shadow host template delivery survives a failed sheet',
    ).toEqual(hrefSignature(atLoad.hostTemplateLinks.shadowA));
    expect(
      hrefSignature(settled.hostTemplateLinks.shadowB),
      'the second shadow host template delivery survives a failed sheet',
    ).toEqual(hrefSignature(atLoad.hostTemplateLinks.shadowB));
    expect(
      settled.documentLinks.length,
      'the failed sheet stays exactly the declared document delivery',
    ).toBeGreaterThan(0);
    expect(settled.lightLeadingLink, 'the light host gains no inline substitute link').toEqual(
      atLoad.lightLeadingLink,
    );
    expect(
      settled.inlineFallbacks,
      'a failed sheet never becomes an inline style fallback',
    ).toEqual(0);
    expect(settled.runtimeNodes, 'a failed sheet never becomes a runtime style node').toEqual(0);
    expect(
      settled.adoptedSheets,
      'a failed sheet is never adopted as a constructable sheet',
    ).toEqual({ document: 0, page: 0, shadowA: 0 });

    // A machine that selected a fruit above ran on DOM whose sheet never
    // loaded: the delivery was never read as ready, and never blocked.
    await expect(input).toHaveAttribute('role', 'combobox');
  });
}
