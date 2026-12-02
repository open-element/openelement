/**
 * A18-04 I5 — the STOCK-path lifecycle proof on Chromium + Firefox + WebKit.
 *
 * Scope: EVERYTHING here is the stock consumer contract. The app under test is
 * the fixture `app/` installed from PACKED tarballs into a temp directory and
 * built by the INSTALLED Router CLI; the pages are served as the static host
 * would serve them (`dist-public`), and the rows drive only browser-observable
 * platform state (DOM, computed styles, `customElements`, the emitted element
 * methods). No phase entry, no harness-owned host contract, no deep import: the
 * I2/I3/I4 rows already prove the boundary, this row set proves the lifecycle a
 * consumer actually gets.
 *
 * Rows, per engine (Chromium, Firefox, WebKit — a missing browser is UNRUN,
 * never a pass):
 *  1. SSR -> claim: the served SSR markup renders before activation (scripts
 *     blocked) and the upgraded light island adopts it in place, seeding the
 *     declared host property from the serialized attribute;
 *  2. update: the island's own signal and its host property independently
 *     update the same PACKAGED text slot in place. The second instance stays
 *     unchanged;
 *  3. disconnect/reconnect: a detached island keeps its retained region and
 *     instance; a host-property write while detached applies on reconnect to
 *     the SAME retained nodes (LC-0);
 *  4. dispose: explicit teardown removes the owned region and stops writes to
 *     the old text slot. A later connect mounts a fresh instance;
 *  5. claim-failure rollback: a document whose packaged-component SSR boundary
 *     markers disagree with the claim fails with the coded
 *     `OEIR_LEAF_CLAIM_MISMATCH`, the borrowed DOM stays byte-intact, the
 *     unclaimed tree takes no live writes, and a clean reload claims again;
 *  6. styles before/after activation: the light root's composited PACKAGE sheet
 *     and the COMPOSING island's OWN authored sheet (GH #1847 shape) both apply
 *     to the SSR markup before claim and stay applied after;
 *  7. client-only SHADOW root: mount -> update -> dispose -> remount with the
 *     package sheet and the island's own sheet adopted into the shadow root
 *     (two adopted sheets, package styles computed) and released on teardown;
 *  8. GH #1846: a light generated island hosted by a server page with the
 *     authored multi-word kebab-case boolean (`flag-on={true}`) renders TRUE in
 *     the SSR bytes and keeps it through the claim (no silent default).
 */

import { join } from 'node:path';
import {
  fail,
  freePort,
  must,
  preClaimPage,
  record,
  recordRow,
  recordUnrun,
  startStaticServer,
  type StaticServer,
  type StockApp,
} from './stock-consumer-support.ts';

/** The locally addressed published routes the fixture app emits. */
const LIVE_ROUTE = '/live';
const SHADOW_ROUTE = '/shadow';
const HOST_ATTRS_ROUTE = '/host-attrs';

/** The three engines the I5 acceptance names, in the order they run. */
const ENGINE_NAMES = ['chromium', 'firefox', 'webkit'] as const;
type EngineName = (typeof ENGINE_NAMES)[number];

/** The two packaged-sheet colors the styles rows assert (`#123456` → rgb). */
const PACKAGE_COLOR = 'rgb(18, 52, 86)';

/** Normalize an element's text the way every row compares it. */
function normalizeText(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/** One row identity for an engine (`I5-<engine>-<role>`). */
function rowId(engine: EngineName, role: string): string {
  return `I5-${engine}-${role}`;
}

/**
 * The light-root lifecycle rows: SSR -> claim -> update on one independent
 * instance, disconnect/reconnect retention, then dispose -> remount.
 */
async function runLightLifecycleRows(
  engine: EngineName,
  browser: import('playwright').Browser,
  clean: StaticServer,
): Promise<void> {
  // ── 1. SSR -> claim ──────────────────────────────────────────────────────
  const preClaim = await preClaimPage(browser, `${clean.url}${LIVE_ROUTE}`);
  const preState = await preClaim.evaluate(() => {
    const hosts = [...document.querySelectorAll('stock-live')];
    return {
      upgraded: customElements.get('stock-live') !== undefined,
      texts: hosts.map((host) => host.textContent ?? ''),
      leafCounts: hosts.map((host) => host.querySelectorAll('.leaf').length),
    };
  });
  await preClaim.close();
  must(!preState.upgraded, 'the pre-claim page upgraded the island while its scripts were blocked');
  must(
    preState.texts.map(normalizeText).join('|') === 'bump alpha-0|bump beta-0',
    `the SSR bytes miss the packaged component content: ${JSON.stringify(preState.texts)}`,
  );
  must(
    preState.leafCounts.join(',') === '1,1',
    `the SSR bytes do not carry one packaged component per island: ${preState.leafCounts.join(',')}`,
  );

  const claimed = await browser.newPage();
  const claimErrors: string[] = [];
  claimed.on('pageerror', (error) => claimErrors.push(String((error as Error).message ?? error)));
  await claimed.goto(`${clean.url}${LIVE_ROUTE}`, { waitUntil: 'load' });
  await claimed.waitForFunction(() => customElements.get('stock-live') !== undefined);
  await claimed.waitForTimeout(100);
  const claimedState = await claimed.evaluate(() => {
    const hosts = [...document.querySelectorAll('stock-live')];
    return {
      texts: hosts.map((host) => host.textContent ?? ''),
      labels: hosts.map((host) => (host as HTMLElement & { label: string }).label),
      leafCounts: hosts.map((host) => host.querySelectorAll('.leaf').length),
    };
  });
  must(
    claimErrors.length === 0,
    `the clean claim reported page errors: ${claimErrors.join(' | ')}`,
  );
  must(
    claimedState.texts.map(normalizeText).join('|') === 'bump alpha-0|bump beta-0',
    `the claimed content disagrees with the SSR bytes: ${JSON.stringify(claimedState.texts)}`,
  );
  must(
    claimedState.labels.join(',') === 'alpha,beta',
    `the claim did not seed the declared host property from its attribute: ${claimedState.labels.join(',')}`,
  );
  recordRow(
    rowId(engine, 'ssr-claim'),
    'SSR bytes render pre-claim, claim adopts them in place with seeded props',
    `pre-claim ${JSON.stringify(preState.texts.map(normalizeText))}; claimed props ` +
      `${claimedState.labels.join(',')}`,
    'PASS',
  );

  // ── 2. update: in-place write on one instance only ───────────────────────
  const update = await claimed.evaluate(async () => {
    const first = document.querySelector('stock-live#first') as HTMLElement & { label: string };
    const second = document.querySelector('stock-live#second')!;
    const leaf = first.querySelector('.leaf')!;
    const slot = [...leaf.childNodes].find((node) => node.nodeType === Node.TEXT_NODE);
    const mutations: MutationRecord[] = [];
    const observer = new MutationObserver((records) => mutations.push(...records));
    observer.observe(first, { subtree: true, childList: true, characterData: true });
    async function capture(write: () => void) {
      write();
      await new Promise((done) => setTimeout(done, 0));
      const changes = mutations.splice(0);
      return {
        first: leaf.textContent?.trim(),
        second: second.querySelector('.leaf')?.textContent?.trim(),
        mutations: changes.map((change) => change.type),
        sameSlot: changes[0]?.target === slot && first.querySelector('.leaf') === leaf,
      };
    }
    const signal = await capture(() => first.querySelector<HTMLButtonElement>('#bump')!.click());
    const hostProperty = await capture(() => {
      first.label = 'gamma';
    });
    observer.disconnect();
    return { signal, hostProperty };
  });
  must(
    update.signal.first === 'alpha-1' &&
      update.hostProperty.first === 'gamma-1' &&
      Object.values(update).every(
        (write) =>
          write.sameSlot && write.mutations.join() === 'characterData' && write.second === 'beta-0',
      ),
    `the signal and host property should each update the same packaged text slot once: ${JSON.stringify(update)}`,
  );
  recordRow(
    rowId(engine, 'update-in-place'),
    'one characterData write to the same slot per source, independent instance untouched',
    `signal → ${update.signal.first}, host property → ${update.hostProperty.first}; second ${update.signal.second}`,
    'PASS',
  );

  // ── 3. disconnect/reconnect retention ────────────────────────────────────
  const reconnect = await claimed.evaluate(async () => {
    const host = document.querySelector('stock-live#second') as HTMLElement & { label: string };
    const leaf = host.querySelector('.leaf');
    const button = host.querySelector<HTMLButtonElement>('#bump')!;
    // Advance the retained instance's own signal BEFORE detaching, so the row
    // proves the instance state (not only the DOM) survives the disconnect.
    button.click();
    await new Promise((done) => setTimeout(done, 120));
    const parent = host.parentNode!;
    parent.removeChild(host);
    host.label = 'delta';
    button.click();
    await new Promise((done) => setTimeout(done, 120));
    const whileDetached = host.textContent ?? '';
    parent.appendChild(host);
    await new Promise((done) => setTimeout(done, 250));
    const after = host.textContent ?? '';
    button.click();
    await new Promise((done) => setTimeout(done, 0));
    return {
      whileDetached: whileDetached.replace(/\s+/g, ' ').trim(),
      after: after.replace(/\s+/g, ' ').trim(),
      afterClick: host.querySelector('.leaf')?.textContent?.trim(),
      sameNode: host.querySelector('.leaf') === leaf,
      label: host.label,
    };
  });
  // A detached connection writes no DOM; the reconnect re-arms the retained
  // instance on the SAME nodes and applies the property written while detached.
  must(
    reconnect.whileDetached === 'bump beta-1',
    `a detached connection wrote the DOM: ${reconnect.whileDetached}`,
  );
  must(
    reconnect.after === 'bump delta-1',
    `the reconnect did not apply the detached property write to the retained region: ` +
      reconnect.after,
  );
  must(reconnect.sameNode, 'the reconnect did not retain the packaged component node');
  must(reconnect.label === 'delta', `the reconnected host lost its property: ${reconnect.label}`);
  must(reconnect.afterClick === 'delta-2', 'the reconnected signal control did not resume writes');
  recordRow(
    rowId(engine, 'disconnect-reconnect'),
    'retained region + instance; detached prop write applies on reconnect',
    `detached="${reconnect.whileDetached}", reconnected="${reconnect.after}", click → ${reconnect.afterClick}, same node`,
    'PASS',
  );

  // ── 4. dispose -> remount ────────────────────────────────────────────────
  const dispose = await claimed.evaluate(async () => {
    const host = document.querySelector('stock-live#second') as HTMLElement & {
      label: string;
      dispose: () => void;
    };
    const leaf = host.querySelector('.leaf')!;
    const button = host.querySelector<HTMLButtonElement>('#bump')!;
    host.dispose();
    host.label = 'epsilon';
    button.click();
    await new Promise((done) => setTimeout(done, 120));
    const afterDispose = {
      leaf: host.querySelectorAll('.leaf').length,
      children: host.childNodes.length,
      oldText: leaf.textContent?.trim(),
    };
    // A later connect must MOUNT, not adopt a teardown leftover.
    const parent = host.parentNode!;
    parent.removeChild(host);
    parent.appendChild(host);
    await new Promise((done) => setTimeout(done, 250));
    return {
      afterDispose,
      remountedLeaf: host.querySelectorAll('.leaf').length,
      remountedText: (host.textContent ?? '').replace(/\s+/g, ' ').trim(),
    };
  });
  must(
    dispose.afterDispose.leaf === 0 &&
      dispose.afterDispose.children === 0 &&
      dispose.afterDispose.oldText === 'delta-2',
    `dispose should remove the region and stop writes to the old text slot: ${JSON.stringify(dispose.afterDispose)}`,
  );
  must(
    dispose.remountedLeaf === 1 && dispose.remountedText === 'bump epsilon-0',
    `the post-dispose connect did not mount a fresh instance: ` +
      `${dispose.remountedLeaf} node(s), "${dispose.remountedText}"`,
  );
  recordRow(
    rowId(engine, 'dispose-remount'),
    'teardown stops writes and removes the owned region; a later connect mounts fresh',
    `${dispose.afterDispose.children} child(ren) after dispose, old text ${dispose.afterDispose.oldText}, remounted ` +
      `"${dispose.remountedText}"`,
    'PASS',
  );
  await claimed.close();
}

/** Row: a served document whose packaged-component SSR boundary markers
 * disagree with the authored template must roll the claim back, keep the
 * borrowed DOM intact, take no live writes, and claim again on a clean reload. */
async function runClaimRollbackRow(
  engine: EngineName,
  browser: import('playwright').Browser,
  clean: StaticServer,
  corrupt: StaticServer,
): Promise<void> {
  // ── 5. claim-failure rollback + recovery ─────────────────────────────────
  const corrupted = await browser.newPage();
  const corruptedErrors: string[] = [];
  corrupted.on('pageerror', (error) =>
    corruptedErrors.push(String((error as Error).message ?? error)),
  );
  await corrupted.goto(`${corrupt.url}${LIVE_ROUTE}`, { waitUntil: 'load' });
  await corrupted.waitForTimeout(400);
  const rollback = await corrupted.evaluate(async () => {
    const hosts = [...document.querySelectorAll('stock-live')];
    const before = hosts.map((host) => (host.textContent ?? '').replace(/\s+/g, ' ').trim());
    // The failed claim must not leave live writes behind: a click on the
    // unclaimed content changes nothing.
    for (const button of document.querySelectorAll('stock-live #bump')) {
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    }
    await new Promise((done) => setTimeout(done, 200));
    return {
      before,
      afterClick: hosts.map((host) => (host.textContent ?? '').replace(/\s+/g, ' ').trim()),
      leafCounts: hosts.map((host) => host.querySelectorAll('.leaf').length),
      childCounts: hosts.map((host) => host.childNodes.length),
    };
  });
  await corrupted.close();
  must(
    corruptedErrors.some((message) => message.includes('OEIR_LEAF_CLAIM_MISMATCH')),
    `the mismatched SSR bytes did not fail the claim with the coded identity; page errors: ` +
      JSON.stringify(corruptedErrors),
  );
  must(
    rollback.before.join('|') === 'bump alpha-0|bump beta-0',
    `the failed claim touched the borrowed DOM: ${JSON.stringify(rollback.before)}`,
  );
  must(
    rollback.afterClick.join('|') === rollback.before.join('|'),
    `the failed claim left live writes behind: ${JSON.stringify(rollback.afterClick)}`,
  );
  must(
    rollback.leafCounts.join(',') === '1,1' && rollback.childCounts.join(',') === '1,1',
    `the failed claim did not roll the borrowed DOM back intact: ` +
      `leafs ${rollback.leafCounts.join(',')}, children ${rollback.childCounts.join(',')}`,
  );
  const recovery = await browser.newPage();
  const recoveryErrors: string[] = [];
  recovery.on('pageerror', (error) =>
    recoveryErrors.push(String((error as Error).message ?? error)),
  );
  await recovery.goto(`${clean.url}${LIVE_ROUTE}`, { waitUntil: 'load' });
  await recovery.waitForFunction(() => customElements.get('stock-live') !== undefined);
  await recovery.waitForTimeout(150);
  const recovered = await recovery.evaluate(() =>
    [...document.querySelectorAll('stock-live')].map((host) =>
      (host.textContent ?? '').replace(/\s+/g, ' ').trim(),
    ),
  );
  await recovery.close();
  must(
    recoveryErrors.length === 0,
    `the recovery claim reported page errors: ${recoveryErrors.join(' | ')}`,
  );
  must(
    recovered.join('|') === 'bump alpha-0|bump beta-0',
    `the clean reload did not claim after the mismatch: ${JSON.stringify(recovered)}`,
  );
  recordRow(
    rowId(engine, 'claim-rollback'),
    'coded claim mismatch, borrowed DOM intact, clean reload claims',
    `OEIR_LEAF_CLAIM_MISMATCH, DOM intact, recovery ${JSON.stringify(recovered)}`,
    'PASS',
  );
}

/** Row: the composited package sheet and the COMPOSING island's own
 * authored sheet (GH #1847) apply before activation and stay applied after it. */
async function runStylesRows(
  engine: EngineName,
  browser: import('playwright').Browser,
  clean: StaticServer,
): Promise<void> {
  // ── 6. styles before and after activation (#1847 shape) ──────────────────
  const stylePre = await preClaimPage(browser, `${clean.url}${LIVE_ROUTE}`);
  const preStyles = await stylePre.evaluate(() => {
    const card = document.querySelector('.live-card')!;
    const leaf = document.querySelector('.leaf')!;
    return {
      composedSheet: getComputedStyle(card).letterSpacing,
      packageSheet: getComputedStyle(leaf).color,
    };
  });
  await stylePre.close();
  const stylePost = await browser.newPage();
  await stylePost.goto(`${clean.url}${LIVE_ROUTE}`, { waitUntil: 'load' });
  await stylePost.waitForFunction(() => customElements.get('stock-live') !== undefined);
  const postStyles = await stylePost.evaluate(() => {
    const card = document.querySelector('.live-card')!;
    const leaf = document.querySelector('.leaf')!;
    return {
      composedSheet: getComputedStyle(card).letterSpacing,
      packageSheet: getComputedStyle(leaf).color,
    };
  });
  await stylePost.close();
  for (const [phase, styles] of [
    ['pre-claim', preStyles],
    ['post-claim', postStyles],
  ] as const) {
    must(
      styles.composedSheet === '2px',
      `${phase}: the COMPOSING light island's own authored sheet is not applied ` +
        `(GH #1847 silent drop); letter-spacing was "${styles.composedSheet}"`,
    );
    must(
      styles.packageSheet === PACKAGE_COLOR,
      `${phase}: the composited package sheet is not applied; color was "${styles.packageSheet}"`,
    );
  }
  recordRow(
    rowId(engine, 'styles-before-after'),
    'composing authored sheet (#1847) + package sheet applied pre/post claim',
    `pre-claim letter-spacing ${preStyles.composedSheet} / ${preStyles.packageSheet}; ` +
      `post-claim letter-spacing ${postStyles.composedSheet} / ${postStyles.packageSheet}`,
    'PASS',
  );
}

/** Row: the client-only shadow root lifecycle — adoption, instance-local
 * update, teardown and remount — over the packaged `Badge`. */
async function runShadowRows(
  engine: EngineName,
  browser: import('playwright').Browser,
  clean: StaticServer,
): Promise<void> {
  // ── 7. client-only shadow root: mount -> update -> dispose -> remount ────
  const shadowPre = await preClaimPage(browser, `${clean.url}${SHADOW_ROUTE}`);
  const preShadowRoots = await shadowPre.evaluate(() =>
    [...document.querySelectorAll('stock-shadow')].map((host) => host.shadowRoot !== null),
  );
  await shadowPre.close();
  must(
    preShadowRoots.every((root) => root === false),
    `a client-only shadow island created its root before activation: ${JSON.stringify(preShadowRoots)}`,
  );
  const shadowPage = await browser.newPage();
  await shadowPage.goto(`${clean.url}${SHADOW_ROUTE}`, { waitUntil: 'load' });
  await shadowPage.waitForFunction(() => customElements.get('stock-shadow') !== undefined);
  await shadowPage.waitForFunction(() => {
    const sheets = document.querySelector('stock-shadow')?.shadowRoot?.adoptedStyleSheets;
    return sheets?.length === 3 && sheets.every((sheet) => sheet.cssRules.length > 0);
  });
  const shadowMount = await shadowPage.evaluate(() => {
    return [...document.querySelectorAll('stock-shadow')].map((host) => {
      const root = host.shadowRoot!;
      return {
        sheets: root.adoptedStyleSheets.length,
        badgeWeight: getComputedStyle(root.querySelector('.badge')!).fontWeight,
        authoredSpacing: getComputedStyle(root.querySelector('.shadow-card')!).letterSpacing,
        text: (root.textContent ?? '').replace(/\s+/g, ' ').trim(),
      };
    });
  });
  must(
    shadowMount.every(
      (state) =>
        state.sheets === 3 && state.badgeWeight === '600' && state.authoredSpacing === '3px',
    ),
    `the client-only shadow root did not apply the local and ordered package sheets: ` +
      JSON.stringify(shadowMount),
  );
  const shadowUpdate = await shadowPage.evaluate(async () => {
    const first = document.querySelector('stock-shadow#shadow-first') as HTMLElement;
    const second = document.querySelector('stock-shadow#shadow-second') as HTMLElement;
    first
      .shadowRoot!.querySelector('#badge-bump')!
      .dispatchEvent(new MouseEvent('click', { bubbles: true }));
    await new Promise((done) => setTimeout(done, 150));
    return {
      first: (first.shadowRoot!.textContent ?? '').replace(/\s+/g, ' ').trim(),
      second: (second.shadowRoot!.textContent ?? '').replace(/\s+/g, ' ').trim(),
    };
  });
  must(
    shadowUpdate.first === 'bump shadow-1' && shadowUpdate.second === 'bump shadow-0',
    `the shadow instance update leaked or failed: ${JSON.stringify(shadowUpdate)}`,
  );
  const shadowDispose = await shadowPage.evaluate(async () => {
    const host = document.querySelector('stock-shadow#shadow-first') as HTMLElement & {
      dispose: () => void;
    };
    host.dispose();
    await new Promise((done) => setTimeout(done, 120));
    const after = {
      sheets: host.shadowRoot!.adoptedStyleSheets.length,
      children: host.shadowRoot!.childNodes.length,
    };
    const parent = host.parentNode!;
    parent.removeChild(host);
    parent.appendChild(host);
    await new Promise((done) => setTimeout(done, 300));
    return {
      after,
      remountedSheets: host.shadowRoot!.adoptedStyleSheets.length,
      remountedText: (host.shadowRoot!.textContent ?? '').replace(/\s+/g, ' ').trim(),
      remountedWeight: getComputedStyle(host.shadowRoot!.querySelector('.badge')!).fontWeight,
    };
  });
  await shadowPage.close();
  must(
    shadowDispose.after.sheets === 0 && shadowDispose.after.children === 0,
    `the shadow dispose left its owned region/styles behind: ${JSON.stringify(shadowDispose.after)}`,
  );
  must(
    shadowDispose.remountedSheets === 3 &&
      shadowDispose.remountedText === 'bump shadow-0' &&
      shadowDispose.remountedWeight === '600',
    `the post-dispose shadow connect did not mount a styled fresh root: ` +
      JSON.stringify(shadowDispose),
  );
  recordRow(
    rowId(engine, 'shadow-lifecycle'),
    'local and ordered package sheets applied through mount, update, dispose and remount',
    `${shadowMount[0]!.sheets} adopted sheets (package 600 / authored ${shadowMount[0]!.authoredSpacing}); ` +
      `update ${JSON.stringify(shadowUpdate)}; dispose ${JSON.stringify(shadowDispose.after)}; ` +
      `remount ${shadowDispose.remountedSheets} sheets`,
    'PASS',
  );
}

/** Row: GH #1846 — the authored multi-word kebab-case boolean host
 * attribute renders TRUE in the SSR bytes and survives the claim. */
async function runHostAttrRow(
  engine: EngineName,
  browser: import('playwright').Browser,
  clean: StaticServer,
): Promise<void> {
  // ── 8. GH #1846: multi-word kebab boolean host attribute ─────────────────
  const flagPre = await preClaimPage(browser, `${clean.url}${HOST_ATTRS_ROUTE}`);
  const preFlag = await flagPre.evaluate(() => {
    const host = document.querySelector('stock-flag')!;
    return {
      upgraded: customElements.get('stock-flag') !== undefined,
      attribute: host.getAttribute('flag-on'),
      content: (host.textContent ?? '').replace(/\s+/g, ' ').trim(),
      marker: host.querySelector('.stock-flag')?.getAttribute('data-flag-on') ?? '',
    };
  });
  await flagPre.close();
  must(
    !preFlag.upgraded && preFlag.marker === 'true' && preFlag.content === 'true',
    `the #1846 SSR bytes did not seed the authored TRUE value: ${JSON.stringify(preFlag)}`,
  );
  const flagPage = await browser.newPage();
  await flagPage.goto(`${clean.url}${HOST_ATTRS_ROUTE}`, { waitUntil: 'load' });
  await flagPage.waitForFunction(() => customElements.get('stock-flag') !== undefined);
  await flagPage.waitForTimeout(120);
  const claimedFlag = await flagPage.evaluate(() => {
    const host = document.querySelector('stock-flag') as HTMLElement & { flagOn: boolean };
    return {
      property: host.flagOn,
      attribute: host.getAttribute('flag-on'),
      content: (host.textContent ?? '').replace(/\s+/g, ' ').trim(),
      marker: host.querySelector('.stock-flag')?.getAttribute('data-flag-on') ?? '',
    };
  });
  await flagPage.close();
  must(
    claimedFlag.property === true &&
      claimedFlag.marker === 'true' &&
      claimedFlag.content === 'true' &&
      claimedFlag.attribute !== null,
    `the #1846 claim did not keep the authored TRUE boolean: ${JSON.stringify(claimedFlag)}`,
  );
  recordRow(
    rowId(engine, '1846-host-attrs'),
    'authored flag-on={true} SSR-true and claim-true',
    `pre-claim marker "${preFlag.marker}"; claimed property ${claimedFlag.property}, ` +
      `marker "${claimedFlag.marker}", presence attribute kept`,
    'PASS',
  );
}

/**
 * One engine's whole matrix, in row order. A missing browser is the caller's
 * UNRUN decision; this function assumes a launched browser.
 */
async function runEngine(
  engine: EngineName,
  browser: import('playwright').Browser,
  clean: StaticServer,
  corrupt: StaticServer,
): Promise<void> {
  await runLightLifecycleRows(engine, browser, clean);
  await runClaimRollbackRow(engine, browser, clean, corrupt);
  await runStylesRows(engine, browser, clean);
  await runShadowRows(engine, browser, clean);
  await runHostAttrRow(engine, browser, clean);
}

export interface StockBrowserMatrixDependencies {
  readonly loadPlaywright?: () => Promise<typeof import('playwright')>;
  readonly serve?: typeof startStaticServer;
  readonly executeEngine?: typeof runEngine;
}

const I5_CHECK = 'I5 three-engine stock-path lifecycle';

/**
 * Run the I5 three-engine lifecycle matrix over the app the driver already
 * built (`assertGreenBuild`). No rebuild: the rows read the SAME `dist-public`
 * the I2/I3/I4 rows qualified. Every named engine is required: an UNRUN is
 * retained as diagnostic evidence, but can never produce a passing I5 gate.
 */
export async function runStockBrowserMatrix(
  app: StockApp,
  dependencies: StockBrowserMatrixDependencies = {},
): Promise<void> {
  const loadPlaywright = dependencies.loadPlaywright ?? (() => import('playwright'));
  const serve = dependencies.serve ?? startStaticServer;
  const executeEngine = dependencies.executeEngine ?? runEngine;
  const playwright = await loadPlaywright().catch((error: unknown) => {
    const detail = `playwright unavailable: ${String(error)}`;
    recordUnrun('I5-three-engine', detail);
    fail(I5_CHECK, `0 of ${ENGINE_NAMES.length} required engines ran; ${detail}`);
  });
  const port = await freePort();
  const clean = await serve(join(app.root, 'dist-public'), port);
  /** The engines that actually ran and their real versions (engine honesty). */
  const ran: string[] = [];
  const unrun: string[] = [];
  let corrupt: StaticServer | undefined;
  try {
    // The claim-rollback row serves one document with SSR boundary markers
    // that disagree with the authored template.
    const corruptPort = await freePort();
    corrupt = await serve(join(app.root, 'dist-public'), corruptPort, {
      transformHtml: (html, pathname) =>
        pathname === LIVE_ROUTE ? html.replaceAll('<!--oe:t:0-->', '<!--oe:t:1-->') : html,
    });
    for (const engine of ENGINE_NAMES) {
      let browser: import('playwright').Browser;
      try {
        browser = await playwright[engine].launch();
      } catch (error) {
        const detail = `${engine} unavailable: ${String(error)}`;
        recordUnrun(`I5-browser-${engine}`, detail);
        unrun.push(detail);
        continue;
      }
      try {
        await executeEngine(engine, browser, clean, corrupt);
        ran.push(`${engine}@${browser.version()}`);
      } finally {
        await browser.close();
      }
    }
  } finally {
    await Promise.all([clean.close(), corrupt?.close()]);
  }
  const summary =
    `${ran.length} of ${ENGINE_NAMES.length} engine(s) ran the ` +
    `SSR->claim->update->dispose matrix: ${ran.join(', ') || 'none'}`;
  if (ran.length !== ENGINE_NAMES.length) {
    fail(I5_CHECK, `${summary}; required engine(s) UNRUN: ${unrun.join(' | ')}`);
  }
  record(I5_CHECK, summary);
}
