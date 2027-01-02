/**
 * DX-02 browser automation — clean-slate morph + preserve contracts on the
 * native fixture.
 *
 * Gaps this file covers:
 *   1. TIMING — an enhanced PRG submit morphs into the created page without a
 *      full reload, observed through event waits (response registered before the
 *      click, URL/DOM awaited) instead of fixed sleeps;
 *   2. PRESERVE — the `data-oe-morph-ignore` subtree exemption, with a
 *      positive control proving the same morph DOES update its sibling;
 *   3. STATE — server-echoed control values and focus restoration survive the
 *      422 same-page morph, and aria-busy marks the in-flight submission;
 *   4. A11Y — PRG navigation updates the document title/canonical and announces
 *      the new page through the route announcer.
 */
import { type APIRequestContext, expect, type Page, test } from '@playwright/test';
import { gotoEnhanceReady } from './enhance-ready.ts';

/** Make the server's last-intent echo differ from the upcoming `create` submit. */
async function primeLastIntent(request: APIRequestContext): Promise<void> {
  const home = await request.get('/');
  expect(home.ok()).toBe(true);
  const origin = new URL(home.url()).origin;
  const response = await request.post('/notes/new', {
    headers: { Origin: origin },
    form: { intent: 'feature', title: 'DX02 prime note', body: 'prime' },
    maxRedirects: 0,
  });
  expect(response.status()).toBe(303);
}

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
});

test.afterEach(({ page }, info) => {
  if (info.status === info.expectedStatus) return;
  const log = readinessLog.get(page);
  if (log) console.error(`DX-02 enhancement at ${page.url()}\n${log.join('\n')}`);
});

/** The deep active element: focus lands inside open shadow roots. */
function deepActiveElementId(): string {
  let active: Element | null = document.activeElement;
  while (active && (active as HTMLElement).shadowRoot) {
    const deeper = (active as HTMLElement).shadowRoot?.activeElement;
    if (!deeper) break;
    active = deeper;
  }
  return active?.id ?? '';
}

test.describe('DX-02 morph timing: an enhanced PRG submit morphs in place', () => {
  test('a valid submit morphs into the created note without a full reload', async ({
    page,
  }, info) => {
    await gotoEnhanceReady(page, '/notes/new');

    const title = 'DX02 morph ' + info.project.name;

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
    expect(response.request().headers()['x-openelement-enhance']).toBe('1');
    expect(response.status()).toBe(303);
    expect(response.headers()['location']).toMatch(/^\/notes\/note-\d+\?created=1$/);
    await page.waitForURL(/\/notes\/note-\d+\?created=1$/);
    await expect(page.locator('#note-title')).toHaveText(title);
    await expect(page.locator('#flash-created')).toHaveText('created=1');
    await expect(page.locator('#last-intent')).toHaveText('intent=create');
    expect(documentRequests, 'the PRG morph issues no main-frame document request').toEqual([]);
    expect(documentLoads, 'the PRG morph does not load a new document').toEqual([]);
    await expect(page).toHaveTitle(`app-flow-native fixture — ${title}`);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      'href',
      /\/notes\/note-\d+$/,
    );
    await expect(page.locator('#oe-route-announcer')).toHaveText(
      `app-flow-native fixture — ${title}`,
    );
    const focused = await page.evaluate(() => document.activeElement?.tagName ?? '');
    expect(focused).toMatch(/^(MAIN|H1)$/);
  });
});

test.describe('DX-02 preserve: data-oe-morph-ignore exempts a subtree', () => {
  test('the exempted subtree is untouched while the same morph updates its sibling', async ({
    page,
    request,
  }) => {
    await primeLastIntent(request);
    await gotoEnhanceReady(page, '/notes/new');
    await expect(page.locator('#last-intent')).toHaveText('intent=feature');

    // #draft-widget is marked `data-oe-morph-ignore` in the server markup, so
    // the morph keeps the live node (with live-only state) while updating the
    // sibling #last-intent to the server's intent=create echo.
    const widget = page.locator('#draft-widget');
    const widgetBefore = await widget.elementHandle();
    await widget.evaluate((target) => {
      target.setAttribute('data-dx02-live', 'preserved');
      target.textContent = 'live-only';
    });

    const invalidPost = page.waitForResponse(
      (response) => response.request().method() === 'POST' && response.url().includes('/notes/new'),
    );
    await page.fill('#title', 'ab'); // < 3 chars: the action answers 422
    await page.click('#submit');
    const response = await invalidPost;
    expect(response.status()).toBe(422);

    await expect(page.locator('#error')).toHaveText('title must be at least 3 characters');

    // The exemption holds for both the subtree text and the live-only
    // attribute; the incoming document carries neither of them.
    await expect(widget).toHaveText('live-only');
    expect(await widget.getAttribute('data-dx02-live')).toBe('preserved');
    expect(await widget.getAttribute('data-oe-morph-ignore')).toBe('note-draft');
    expect(
      await widgetBefore!.evaluate(
        (node, current) => node === current,
        await widget.elementHandle(),
      ),
    ).toBe(true);
    // Positive control: the same morph updated the non-exempted sibling.
    await expect(page.locator('#last-intent')).toHaveText('intent=create');
  });

  test('positive control: the morph updates a non-exempted sibling', async ({ page, request }) => {
    await primeLastIntent(request);
    await gotoEnhanceReady(page, '/notes/new');
    await expect(page.locator('#last-intent')).toHaveText('intent=feature');

    const invalidPost = page.waitForResponse(
      (response) => response.request().method() === 'POST' && response.url().includes('/notes/new'),
    );
    await page.fill('#title', 'ab');
    await page.click('#submit');
    expect((await invalidPost).status()).toBe(422);
    await expect(page.locator('#error')).toHaveText('title must be at least 3 characters');
    await expect(page.locator('#last-intent')).toHaveText('intent=create');
  });
});

test.describe('DX-02 morph state: values, focus and aria-busy', () => {
  test('server-echoed control values and focus survive the 422 morph', async ({ page }) => {
    await gotoEnhanceReady(page, '/notes/new');

    await page.fill('#title', 'ab');
    await page.fill('#body', 'typed body text');
    await page.evaluate(() => {
      (window as unknown as { __morphDocument?: string }).__morphDocument = 'alive';
    });
    await page.focus('#title');

    // Enter in the single-line title input submits implicitly without moving
    // focus; the morph then runs under the focused control.
    const invalidPost = page.waitForResponse(
      (response) => response.request().method() === 'POST' && response.url().includes('/notes/new'),
    );
    await page.keyboard.press('Enter');
    expect((await invalidPost).status()).toBe(422);
    await expect(page.locator('#error')).toHaveText('title must be at least 3 characters');

    // The 422 document echoes the submitted title/body, so both values survive
    // the same-document morph and focus is restored to the active control.
    await expect(page.locator('#title')).toHaveValue('ab');
    await expect(page.locator('#body')).toHaveValue('typed body text');
    expect(await page.evaluate(deepActiveElementId)).toBe('title');
    expect(
      await page.evaluate(
        () => (window as unknown as { __morphDocument?: string }).__morphDocument,
      ),
    ).toBe('alive');
  });

  test('aria-busy marks the in-flight enhanced submission and clears after the morph', async ({
    page,
  }) => {
    await gotoEnhanceReady(page, '/notes/new');
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let received!: () => void;
    const started = new Promise<void>((resolve) => {
      received = resolve;
    });
    await page.route('**/notes/new', async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      received();
      await held;
      await route.continue();
    });
    try {
      await page.fill('#title', 'ab');
      await page.click('#submit');
      await started;
      await expect(page.locator('#note-form')).toHaveAttribute('aria-busy', 'true');
    } finally {
      release();
    }
    await expect(page.locator('#error')).toHaveText('title must be at least 3 characters');
    await expect(page.locator('#note-form')).not.toHaveAttribute('aria-busy', 'true');
  });
});
