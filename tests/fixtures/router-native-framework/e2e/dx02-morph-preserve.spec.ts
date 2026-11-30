/**
 * DX-02 browser automation — morph + preserve contracts on the native fixture.
 *
 * Existing coverage this file deliberately does NOT repeat:
 *   - `router-request-time/e2e/live.spec.ts` pins the enhanced 422 re-render,
 *     the PRG target and the #603 preserve/control-state/focus contracts (the
 *     native-fixture copies of those rows were trimmed in the Alpha18
 *     fixtures reducibility S1; `app-flow.spec.ts` keeps this fixture's native
 *     app flow);
 *   - `enhance-guards.spec.ts` pins the interception guards (no-JS, target,
 *     cross-origin, GET, anchors) and, since FRM-07A, the `open:enhance-ready`
 *     readiness barrier before a click can observe an enhanced state;
 *   - `continuation-regression.spec.ts` pins the base-target fallback and the
 *     disposed-form late-response contracts on this native fixture.
 *
 * Gap this file adds (alpha15 DX-02, review "automation ≠ screen-reader"
 * scope item): TIMING — an enhanced PRG submit morphs into the created page
 * without a full reload, observed through event waits (response registered
 * before the click, URL/DOM awaited) instead of fixed sleeps. The preserve and
 * focus rows are owned by `live.spec.ts` (#17, #34-#40, #55-#57) and
 * `packages/router/__tests__/morph-align.test.ts`.
 *
 * Automation is NOT screen-reader testing: these are DOM/behaviour assertions.
 * Screen-reader verification is performed manually.
 */
import { expect, type Page, test } from '@playwright/test';
import { ENHANCE_READY_CONSOLE_PREFIX, gotoEnhanceReady } from './enhance-ready.ts';

const readinessLog = new WeakMap<Page, string[]>();

test.beforeEach(({ page }) => {
  const log: string[] = [];
  readinessLog.set(page, log);
  page.on('request', (request) => {
    if (request.resourceType() === 'script') log.push(`request ${request.url()}`);
  });
  page.on('response', (response) => {
    if (response.request().resourceType() === 'script') {
      log.push(`response ${response.status()} ${response.url()}`);
    }
  });
  page.on('requestfailed', (request) => {
    if (request.resourceType() === 'script') {
      log.push(`failed ${request.url()} ${request.failure()?.errorText ?? ''}`);
    }
  });
  page.on('pageerror', (error) => log.push(`page error ${error.message}`));
  page.on('console', (message) => {
    const text = message.text();
    if (text.startsWith(ENHANCE_READY_CONSOLE_PREFIX)) log.push(text);
  });
});

test.afterEach(({ page }, info) => {
  if (info.status === info.expectedStatus) return;
  const log = readinessLog.get(page);
  if (log) console.error(`DX-02 enhancement at ${page.url()}\n${log.join('\n')}`);
});

test.describe('DX-02 morph timing: an enhanced PRG submit morphs in place', () => {
  test('a valid submit morphs into the created note without a full reload', async ({
    page,
  }, info) => {
    await gotoEnhanceReady(page, '/notes/new');

    const title = 'DX02 morph ' + info.project.name;

    // Observe any document replacement from typing the title through the submit morph.
    const documentRequests: string[] = [];
    const documentLoads: string[] = [];
    page.on('request', (request) => {
      if (
        request.isNavigationRequest() &&
        request.resourceType() === 'document' &&
        request.frame() === page.mainFrame()
      ) {
        documentRequests.push(`${request.method()} ${request.url()}`);
      }
    });
    page.on('load', () => documentLoads.push(page.url()));
    await page.fill('#title', title);
    const [response] = await Promise.all([
      page.waitForResponse(
        (response) =>
          response.request().method() === 'POST' && response.url().includes('/notes/new'),
      ),
      page.click('#submit'),
    ]);

    // The fetch channel carries the PRG status in the response (the browser's
    // fetch follows it; the enhancer consumes the followed HTML and morphs it
    // in place instead of navigating). Playwright's waitForResponse surfaces
    // the POST's own response, i.e. the 303 and its Location.
    expect(response.request().headers()['x-openelement-action']).toBe('enhance');
    expect(response.status()).toBe(303);
    expect(response.headers()['location']).toMatch(/^\/notes\/note-\d+\?created=1$/);
    await page.waitForURL(/\/notes\/note-\d+\?created=1$/);
    await expect(page.locator('#note-title')).toHaveText(title);
    expect(documentRequests, 'the PRG morph issues no main-frame document request').toEqual([]);
    expect(documentLoads, 'the PRG morph does not load a new document').toEqual([]);
  });
});
