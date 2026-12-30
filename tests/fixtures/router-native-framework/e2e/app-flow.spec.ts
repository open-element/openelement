/**
 * App-flow-native E2E (Beta.2.2 #1339): the complete Native Framework Mode
 * application flow acceptance matrix, run in Chromium, Firefox and WebKit
 * against the built fixture (one shared server per run).
 *
 * The store is shared mutable server state and the three browser projects run
 * sequentially against it, so every stateful assertion is RELATIVE: counts are
 * captured before the action and compared after. On a fresh server the numbers
 * are exactly the seed values (2 notes, action count 0); later projects observe
 * higher baselines — the deltas are the contract.
 *
 * notFound channel note: a loader-thrown notFound() answers 404 with the
 * author's message on the framework status page (#922, pinned by the
 * request-time parity suite); the custom styled 404 page is the unmatched-path
 * channel (#923) and is proven separately against /no-such-page.
 */
import { type APIRequestContext, expect, test } from '@playwright/test';
import { gotoEnhanceReady } from './enhance-ready.ts';

/** Current store action-invocation counter, read off a dynamic page's header. */
async function actionCount(request: APIRequestContext): Promise<number> {
  const response = await request.get('/notes');
  expect(response.ok()).toBe(true);
  const value = response.headers()['x-action-count'];
  expect(value).toBeTruthy();
  return Number(value);
}

/** Number of note rows in a fresh SSR render of /notes (no browser state). */
async function noteRowCount(request: APIRequestContext): Promise<number> {
  const response = await request.get('/notes');
  expect(response.ok()).toBe(true);
  const html = await response.text();
  return (html.match(/<li><a href="\/notes\/[^"]+">/g) ?? []).length;
}

test(
  'the server renders home and the current notes',
  { tag: '@packed' },
  async ({ request, browserName }) => {
    const home = await request.get('/');
    expect(home.status()).toBe(200);
    const html = await home.text();
    for (const marker of [
      '<index-page',
      'shadowrootmode="open"',
      'id="home-marker"',
      'app-flow-native home',
    ])
      expect(html).toContain(marker);
    const list = await request.get('/notes');
    expect(list.status()).toBe(200);
    const body = await list.text();
    expect(body).toContain('app-flow-native notes');
    for (const title of ['Seed note one', 'Seed note two']) expect(body).toContain(title);
    if (process.env.OE_PACKED_SERVER_PORT && browserName === 'chromium') {
      expect(html).toContain('build-count=2');
      expect(body).toContain('note-count=2');
    }
  },
);

test.describe('SSR and native claim', () => {
  test('JS disabled: /notes is a full-document SSR render of both seed notes', async ({
    browser,
    request,
  }) => {
    // The wire format: the page host carries a DSD template with both rows and
    // the island's own DSD subtree — no client JS is needed to render. The host
    // tag may also carry compiler-owned host attributes (the JSON prop seed,
    // `data-oe-prop-seed`), which the claim consumes and removes; they are
    // transport, not authored surface, so the RCDATA/DSD bytes are asserted
    // with the attribute tail allowed.
    const html = await (await request.get('/notes')).text();
    expect(html).toMatch(/<notes-index[^>]*><template shadowrootmode="open">/);
    expect(html).toContain('Seed note one');
    expect(html).toContain('Seed note two');
    expect(html).toContain('<note-counter><template shadowrootmode="open">');

    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto('/notes');
    await expect(page.getByText('Seed note one', { exact: true })).toBeVisible();
    await expect(page.getByText('Seed note two', { exact: true })).toBeVisible();
    // The island's SSR render is visible without JS too (native DSD).
    await expect(page.locator('note-counter #count')).toHaveText('0');
    await context.close();
  });

  test(
    'JS on: each note renders exactly once and the island activates in place',
    { tag: '@packed' },
    async ({ page, browserName }) => {
      // Vite's first dependency optimization may reload the page. Stabilize the
      // dev server before measuring document requests on a cold client.
      if (process.env.OE_PACKED_VARIANT === 'dev' && browserName === 'chromium') {
        test.setTimeout(180_000);
        await page.goto('/notes');
        await expect(async () => {
          const handle = await page.locator('note-counter #count').elementHandle({ timeout: 5000 });
          await page.waitForTimeout(3000);
          expect(
            await handle!.evaluate((node) => node.isConnected && node.textContent === '0'),
          ).toBe(true);
        }).toPass({ timeout: 120_000 });
      }
      let release!: () => void;
      const held = new Promise<void>((resolve) => {
        release = resolve;
      });
      await page.route('**/*', async (route) => {
        if (route.request().resourceType() === 'script') await held;
        await route.continue();
      });
      const count = page.locator('note-counter #count');
      let navigations = 0;
      let loads = 0;
      const original = await (async () => {
        try {
          await page.goto('/notes', { waitUntil: 'commit' });
          page.on('request', (request) => {
            if (
              request.isNavigationRequest() &&
              request.resourceType() === 'document' &&
              request.frame() === page.mainFrame()
            )
              navigations++;
          });
          await expect(count).toHaveText('0');
          const ssr = await count.elementHandle();
          expect(await page.evaluate(() => customElements.get('note-counter') === undefined)).toBe(
            true,
          );
          return ssr!;
        } finally {
          release();
        }
      })();
      await page.waitForLoadState('load');
      page.on('load', () => {
        loads++;
      });
      await page.evaluate(() => customElements.whenDefined('note-counter').then(() => undefined));
      for (const name of ['Seed note one', 'Seed note two'])
        await expect(page.getByText(name, { exact: true })).toHaveCount(1);
      const button = page.locator('note-counter #increment');
      for (const value of ['1', '2']) {
        await button.click();
        await expect(count).toHaveText(value);
      }
      expect(
        await original.evaluate((node, current) => node === current, await count.elementHandle()),
      ).toBe(true);
      expect({ navigations, loads }).toEqual({ navigations: 0, loads: 0 });
    },
  );
});

for (const status of [422, 303] as const) {
  test(
    'POST /notes/new returns ' + status + ' and dispatches once',
    { tag: '@packed' },
    async ({ request }) => {
      const before = await actionCount(request);
      const title = 'Created over HTTP';
      const response = await request.post('/notes/new', {
        form: {
          intent: 'create',
          body: 'from the request client',
          ...(status === 303 ? { title } : {}),
        },
        maxRedirects: 0,
      });
      expect(response.status()).toBe(status);
      expect(response.headers()['x-action-count']).toBe(String(before + 1));
      if (status === 422) {
        expect(await response.text()).toContain('title must be at least 3 characters');
        return;
      }
      const location = response.headers().location!;
      expect(location).toMatch(/^\/notes\/note-\d+\?created=1$/);
      const detail = await request.get(location);
      expect(detail.status()).toBe(200);
      expect(await detail.text()).toContain(title);
    },
  );
}

test.describe('create flow (JS on)', () => {
  test('title typed into the static server shadow form survives enhancement without component activation', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      document.addEventListener(
        'open:enhance-ready',
        () => document.documentElement.setAttribute('data-dx-enhance-ready', ''),
        { once: true },
      );
    });
    let releaseClient!: () => void;
    const clientHeld = new Promise<void>((resolve) => (releaseClient = resolve));
    const entry = '**/client/islands/client-*.js';
    const requested = page.waitForRequest(entry);
    await page.route(entry, async (route) => {
      await clientHeld;
      await route.continue();
    });

    await page.goto('/notes/new', { waitUntil: 'commit' });
    const host = page.locator('notes-new');
    const title = page.locator('notes-new #title');
    const ssrTitle = await title.evaluateHandle((field) => field);
    try {
      await requested;
      expect(await page.evaluate(() => customElements.get('notes-new') === undefined)).toBe(true);
      await expect(host).toHaveAttribute('data-oe-prop-seed');
      await expect(title).toHaveJSProperty('defaultValue', '');
      await title.fill('ab');
      await expect(title).toHaveValue('ab');
    } finally {
      releaseClient();
    }

    // Direct server-function pages compose generated components as static
    // server components unless they declare client behavior. Enhancement must
    // reach the form inside the DSD shadow root without defining `notes-new`,
    // and typed input must survive that upgrade without a claim pass.
    await page.locator('html[data-dx-enhance-ready]').waitFor({ state: 'attached' });
    expect(await page.evaluate(() => customElements.get('notes-new') === undefined)).toBe(true);
    await expect(host).toHaveAttribute('data-oe-prop-seed');
    expect(await title.evaluate((field, beforeClaim) => field === beforeClaim, ssrTitle)).toBe(
      true,
    );
    await expect(title).toHaveValue('ab');
    await expect(title).toHaveJSProperty('defaultValue', '');
    const post = page.waitForResponse(
      (response) => response.request().method() === 'POST' && response.url().endsWith('/notes/new'),
    );
    await page.click('#submit');
    const failure = await post;
    expect(failure.request().headers()['x-openelement-action']).toBe('enhance');
    expect(failure.status()).toBe(422);
    await expect(page.locator('#error')).toHaveText('title must be at least 3 characters');
  });
});

test.describe('native validation ordering (JS on)', () => {
  test('an empty required title blocks the submit before any request fires', async ({
    page,
    request,
  }) => {
    const countBefore = await actionCount(request);
    const posts: string[] = [];
    await gotoEnhanceReady(page, '/notes/new');
    page.on('request', (r) => {
      if (r.method() === 'POST') posts.push(r.url());
    });

    const title = page.locator('#title');
    await title.fill('to be cleared');
    await title.fill('');
    await page.click('#submit');
    // Native constraint validation focuses the invalid control in its shadow root.
    await expect(title).toBeFocused();
    await expect(title).toHaveCount(1);
    await expect(title).toHaveJSProperty('validity.valueMissing', true);

    expect(posts).toEqual([]);
    expect(await actionCount(request)).toBe(countBefore);
    await expect(page).toHaveURL(/\/notes\/new$/);
  });
});

test.describe('back/forward after an enhanced submit', () => {
  test('Back reloads /notes/new, Forward reloads the detail page', async ({ page }, info) => {
    const title = `History note ${info.project.name}`;
    // Track document identity across the morph and both history traversals.
    // Restoring either earlier window from the back-forward cache is not a reload.
    await page.addInitScript(() => {
      Object.defineProperty(window, '__historyDocument', { value: crypto.randomUUID() });
    });
    const documentId = () => page.evaluate(() => Reflect.get(window, '__historyDocument'));
    await gotoEnhanceReady(page, '/notes/new');
    const original = await documentId();
    expect(original).toBeTruthy();
    await page.fill('#title', title);
    await page.fill('#body', 'Created for the history walk.');
    const [post] = await Promise.all([
      page.waitForRequest((r) => r.method() === 'POST' && r.url().endsWith('/notes/new')),
      page.click('#submit'),
    ]);
    expect(post.headers()['x-openelement-action']).toBe('enhance');
    await page.waitForURL(/\/notes\/note-\d+\?created=1$/);
    await expect(page.locator('#note-title')).toHaveText(title);
    expect(await documentId()).toBe(original);

    // The address changes before popstate triggers a reload (ADR-0121 §10).
    // Subscribe before traversing: polling the outgoing window can stall in WebKit.
    await Promise.all([page.waitForEvent('load'), page.goBack()]);
    await expect(page).toHaveURL(/\/notes\/new$/);
    const back = await documentId();
    expect(back).toBeTruthy();
    expect(back).not.toBe(original);
    await expect(page.locator('h1')).toHaveText('new note');
    await expect(page.locator('#error')).toHaveCount(0);

    await Promise.all([page.waitForEvent('load'), page.goForward()]);
    await expect(page).toHaveURL(/\/notes\/note-\d+\?created=1$/);
    const forward = await documentId();
    expect(forward).toBeTruthy();
    expect([original, back]).not.toContain(forward);
    await expect(page.locator('#note-title')).toHaveText(title);
    await expect(page.locator('#flash-created')).toHaveText('created=1');
  });
});

test.describe('SSG/request-time separation', () => {
  test('the static home page keeps the build-time count after runtime mutations', async ({
    page,
    request,
  }) => {
    // The store has been mutated by earlier tests in this project run; the
    // prerendered artifact still carries the seed count captured at build time.
    const html = await (await request.get('/')).text();
    expect(html).toContain('build-count=2');
    expect(html).toContain('<title>app-flow-native fixture — home</title>');

    const rowsNow = await noteRowCount(request);
    await page.goto('/');
    await expect(page.locator('#build-count')).toHaveText('build-count=2');
    await expect(page).toHaveTitle('app-flow-native fixture — home');

    // The dynamic list reflects the current runtime store instead.
    await page.goto('/notes');
    await expect(page.locator('#note-count')).toHaveText(`note-count=${rowsNow}`);
    await expect(page.locator('ul > li')).toHaveCount(rowsNow);
  });
});

test.describe('error and not-found channels', () => {
  test('an unknown note id is a loader-notFound 404 carrying the message', async ({
    browser,
    request,
  }) => {
    const response = await request.get('/notes/does-not-exist');
    expect(response.status()).toBe(404);
    expect(await response.text()).toContain('note not found: does-not-exist');

    // Same channel in a real browser (JS off: pure SSR status page).
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    const pageResponse = await page.goto('/notes/does-not-exist');
    expect(pageResponse!.status()).toBe(404);
    await expect(page.getByText('note not found: does-not-exist')).toBeVisible();
    await context.close();
  });

  test('the detail page carries the x-note-count channel header', async ({ request }) => {
    const rowsNow = await noteRowCount(request);
    const response = await request.get('/notes/seed-1');
    expect(response.ok()).toBe(true);
    expect(Number(response.headers()['x-note-count'])).toBe(rowsNow);
    expect(response.headers()['x-action-count']).toBeTruthy();
  });
});

test.describe('submitter name/value', () => {
  test('the named submitter reaches the action on the JS-disabled path', async ({
    browser,
  }, info) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    await page.goto('/notes/new');
    await page.fill('#title', `Native submitter note ${info.project.name}`);
    await page.click('#submit');
    await page.waitForURL(/\/notes\/note-\d+\?created=1$/);
    await expect(page.locator('#last-intent')).toHaveText('intent=create');
    await context.close();
  });
});

// ─── Resolved Document (#1326) ─────────────────────────────────────────────
// One resolution policy drives page meaning before serialization: the detail
// route's head resolver reads loader data/params; the static home carries a
// build-time canonical; neither 404 channel emits a canonical.

test.describe('resolved document (#1326)', () => {
  test(
    'detail head resolves from loader data: title, canonical, hreflang alternates',
    { tag: '@packed' },
    async ({ request }) => {
      const response = await request.get('/notes/seed-1');
      expect(response.ok()).toBe(true);
      const html = await response.text();
      expect(html).toContain('<title>app-flow-native fixture — Seed note one</title>');
      expect(html).toContain(
        '<link rel="canonical" href="https://fixture.example.test/notes/seed-1">',
      );
      expect(html).toContain(
        '<link rel="alternate" href="https://fixture.example.test/notes/seed-1" hreflang="en">',
      );
      expect(html).toContain(
        '<link rel="alternate" href="https://fixture.example.test/zh/notes/seed-1" hreflang="zh">',
      );
    },
  );

  test('the static home page carries its build-time canonical', async ({ request }) => {
    const response = await request.get('/');
    expect(response.ok()).toBe(true);
    const html = await response.text();
    expect(html).toContain('<link rel="canonical" href="https://fixture.example.test/">');
  });

  test('neither 404 channel emits a canonical link', { tag: '@packed' }, async ({ request }) => {
    const loaderMiss = await request.get('/notes/does-not-exist');
    expect(loaderMiss.status()).toBe(404);
    expect(await loaderMiss.text()).toContain('note not found');
    expect(await loaderMiss.text()).not.toContain('rel="canonical"');
    const unmatched = await request.get('/definitely-not-a-route');
    expect(unmatched.status()).toBe(404);
    expect(await unmatched.text()).toContain('app-flow-native styled not found');
    expect(await unmatched.text()).not.toContain('rel="canonical"');
  });

  test('the resolved head is deterministic across identical requests', async ({ request }) => {
    const headOf = (html: string) => html.slice(html.indexOf('<head>'), html.indexOf('</head>'));
    const first = headOf(await (await request.get('/notes/seed-1')).text());
    const second = headOf(await (await request.get('/notes/seed-1')).text());
    expect(second).toBe(first);
  });
});
