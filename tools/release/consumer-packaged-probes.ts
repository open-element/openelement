/**
 * consumer-packaged-probes.ts — the generated Playwright probe scripts of the
 * packed-artifact consumer harness (tools/release/consumer-packaged-shared.ts).
 *
 * The continuation probe proves an island activates in place without a full
 * reload in chromium+firefox+webkit; the dev-warmup probe proves a dev session
 * survives while the island stays active. Both run as plain node children that
 * resolve @playwright/test through the consumer's own devDependency.
 */

// ─── Browser continuation probe (Playwright child process) ──────────────────
//
// The probe runs as a plain node child resolving @playwright/test through the
// consumer's own devDependency (node_modules resolution walks up from the
// probe file inside the temp consumer — the same contract the packed-starter
// browser matrix documents). The script is generated into the temp consumer
// and removed with it. Args: <baseUrl> <native> <chromium|firefox|webkit>.
// One browser per invocation so every browser is an individually identifiable
// PASS/FAIL unit in the gate output.

export const PACKED_BROWSERS = ['chromium', 'firefox', 'webkit'] as const;

export const PW_PROBE_SCRIPT = `import { chromium, firefox, webkit } from '@playwright/test';

const [baseUrl, renderer, browserName] = process.argv.slice(2);
if (!baseUrl || renderer !== 'native') {
  throw new Error('usage: pw-continuation-probe.ts <baseUrl> <native> <browser>');
}
const browserType = browserName === 'chromium'
  ? chromium
  : browserName === 'firefox'
  ? firefox
  : browserName === 'webkit'
  ? webkit
  : null;
if (!browserType) {
  throw new Error('usage: pw-continuation-probe.ts <baseUrl> <native> <browser>');
}

const browser = await browserType.launch({ headless: true });
const scripts = Promise.withResolvers<void>();
try {
  const page = await browser.newPage();
  // Hold script responses while the parser creates the actual SSR nodes.
  // Waiting for document load here would also wait for these scripts.
  await page.route('**/*', async (route) => {
    if (route.request().resourceType() === 'script') await scripts.promise;
    await route.continue();
  });
  await page.goto(baseUrl + '/notes', { waitUntil: 'commit' });
  const mainFrame = page.mainFrame();
  let documentRequests = 0;
  let documentLoads = 0;
  // Observe main-frame document navigation after the first commit. Same-document
  // navigation issues no new document request or load, and subframes do not count.
  page.on('request', (request) => {
    if (
      request.isNavigationRequest() &&
      request.resourceType() === 'document' &&
      request.frame() === mainFrame
    ) {
      documentRequests++;
    }
  });
  const assertNoReload = (): void => {
    if (documentRequests !== 0 || documentLoads !== 0) {
      throw new Error(
        'continuation triggered a main-frame document navigation; observed ' +
        documentRequests + ' request(s) and ' + documentLoads + ' load(s)'
      );
    }
  };

  // The compiled kernel CLAIMS the island DSD: the SSR node identity must
  // survive activation and interaction (no re-render, no reload).
  const islandCountText = (expected: string): string =>
    '(function(){var p=document.querySelector("notes-index");' +
    'var i=p&&p.shadowRoot&&p.shadowRoot.querySelector("note-counter");' +
    'var c=i&&i.shadowRoot&&i.shadowRoot.querySelector("#count");' +
    'return !!(c&&c.textContent==="' + expected + '");})()';
  await page.waitForFunction(islandCountText('0'), undefined, { timeout: 60000 });
  assertNoReload();
  const count = page.locator('note-counter #count');
  const ssrCount = await count.elementHandle();
  if (!ssrCount || await page.evaluate(() => customElements.get('note-counter') !== undefined)) {
    throw new Error('expected the counter node before its custom element was registered');
  }
  scripts.resolve();
  await page.waitForLoadState('load');
  page.on('load', () => { documentLoads++; });

  // The server also rendered the button and count. Only click the live
  // custom element once activation has upgraded that host.
  await page.waitForFunction(() =>
    document.querySelector('notes-index')?.shadowRoot?.querySelector('note-counter')?.matches(':defined'),
    undefined,
    { timeout: 60000 },
  );
  assertNoReload();
  const button = page.locator('note-counter #increment');
  await button.click();
  assertNoReload();
  await page.waitForFunction(islandCountText('1'), undefined, { timeout: 60000 });
  assertNoReload();
  await button.click();
  assertNoReload();
  await page.waitForFunction(islandCountText('2'), undefined, { timeout: 60000 });
  assertNoReload();
  const activeCount = await count.elementHandle();
  if (!await ssrCount.evaluate((node, candidate) => node === candidate, activeCount)) {
    throw new Error('native kernel re-rendered instead of claiming the SSR node');
  }
  assertNoReload();
  console.log('BROWSER-CONTINUATION-OK ' + renderer + ' ' + browserName + ' ' + browser.version());
} finally {
  scripts.resolve();
  await browser.close();
}
`;

export const PW_DEV_WARMUP_SCRIPT = `import { chromium } from '@playwright/test';

// Dev-mode warm-up (packed consumer dev cell): the first browser visit makes
// vite discover and optimize the island client graph's bare dependencies and
// forces exactly one full page reload ("optimized dependencies changed.
// reloading"). That one-time cold-cache behavior must settle BEFORE the
// continuation probe asserts zero reloads, or the probe would attribute a
// vite cold-start reload to the island lifecycle. This script waits until the
// island is active AND no reload has occurred for a stability window; the
// subsequent probe then runs against steady-state dev serving.
// Args: <baseUrl> <native>.

const [baseUrl, renderer] = process.argv.slice(2);
if (!baseUrl || renderer !== 'native') {
  throw new Error('usage: pw-dev-warmup-probe.ts <baseUrl> <native>');
}

const islandActive = '(function(){var p=document.querySelector("notes-index");' +
  'var i=p&&p.shadowRoot&&p.shadowRoot.querySelector("note-counter");' +
  'var c=i&&i.shadowRoot&&i.shadowRoot.querySelector("#count");' +
  'return !!(c&&c.textContent==="0");})()';

const STABILITY_MS = 3000;
const deadline = Date.now() + 120000;
const browser = await chromium.launch({ headless: true });
try {
  const page = await browser.newPage();
  await page.goto(baseUrl + '/notes', { waitUntil: 'load' });
  // A forced reload re-runs this loop: the marker set after activation only
  // survives when no further reload arrives within the stability window.
  // Playwright re-installs waitForFunction predicates across navigations.
  //
  // The reload can also land in the handoff between the predicate above and
  // the evaluate below (no context to install it into): the page navigates,
  // the execution context is destroyed, and the evaluate throws. The loop
  // exists to absorb exactly that reload, so a destroyed context re-enters
  // the loop instead of aborting the warm-up. Only that class is absorbed —
  // every other error propagates — and the iteration stays bounded by the
  // same deadline, so an app that never settles still fails here.
  const contextDestroyed = (error: unknown): boolean =>
    /Execution context was destroyed/.test(String(error));
  for (;;) {
    if (Date.now() > deadline) throw new Error('dev warm-up timed out');
    await page.waitForFunction(islandActive, undefined, { timeout: 120000, polling: 500 });
    let markerSet = false;
    try {
      await page.evaluate(() => {
        (globalThis as { __devWarmup?: string }).__devWarmup = 'stable';
      });
      markerSet = true;
    } catch (error) {
      if (!contextDestroyed(error)) throw error;
    }
    if (!markerSet) continue;
    await page.waitForTimeout(STABILITY_MS);
    let survived = false;
    try {
      survived = await page.evaluate(() =>
        (globalThis as { __devWarmup?: string }).__devWarmup === 'stable'
      );
    } catch (error) {
      if (!contextDestroyed(error)) throw error;
      continue;
    }
    let stillActive = false;
    try {
      stillActive = await page.evaluate(islandActive);
    } catch (error) {
      if (!contextDestroyed(error)) throw error;
      continue;
    }
    if (survived && stillActive) break;
  }
  console.log('DEV-WARMUP-OK ' + renderer);
} finally {
  await browser.close();
}
`;
