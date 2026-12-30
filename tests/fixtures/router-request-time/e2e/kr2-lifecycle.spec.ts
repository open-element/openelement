/**
 * KR-2 diagnostic — resume and reconnect rows.
 *
 * the moved/resumed light-island rows (Q1-B, Q1-D) and the externally cleared activated-root row (Q1-B/B1).
 *
 * Split from `kr2-diagnostic.spec.ts` (1210 lines) by the Alpha18 size pass;
 * the test bodies and titles are verbatim and the file keeps the same engine
 * matrix (the e2e playwright config's chromium/firefox/webkit projects apply
 * to every spec in this directory). See `kr2-testlib.ts` for the shared
 * fixtures and probes.
 */
import { expect, test } from '@playwright/test';
import {
  GATE_TIMEOUT_MS,
  deliveryState,
  LIGHT_ISLAND_STYLED,
  lightIslandStyle,
  hrefSignature,
  defineEveryIsland,
} from './kr2-testlib.ts';

/**
 * Q1-B: a moved light island keeps its declared delivery and resumes bindings
 * and dynamic state.
 *
 * DELIVERY (F16 nested-light lift, measured): the light island has no template
 * of its own, so its sheet reaches the page's shadow tree through the PAGE's
 * DSD template — the page producer forwards the runtime `styleLinks` channel
 * and the template begins with the lifted marked link. The route's head link
 * for the SAME resource stays: it owns the document tree, which a shadow tree
 * cannot be styled from. So the resource has one declaration per owning tree,
 * one href, and one network fetch — the retired shape had NO page-template
 * link, and the island's computed style fell back to Times/16px/1px 2px.
 *
 * The row pins the delivered COMPUTED style on both sides of the same-turn move
 * plus the behaviour that must genuinely resume:
 *
 *   - before and after: one marked head link and one marked page-template link,
 *     the same href, both loaded; no runtime style node, no adopted sheet;
 *   - the fixture's authored rules apply across the shadow boundary
 *     (`LIGHT_ISLAND_STYLED`), before and after the move;
 *   - same element instance; the value typed before the move survives;
 *   - the resumed bindings still drive the machine (a second full keyboard
 *     round selects a fruit);
 *   - computed style is identical before/after (the resume neither replaces the
 *     DOM nor re-applies a sheet onto it).
 */
test('Q1-B: a moved light island keeps its delivery and resumes bindings and state', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));

  await page.goto('/combobox', { waitUntil: 'load' });
  await defineEveryIsland(page);

  // First round of real runtime change: open the list (a dynamic block range
  // moves into the DOM) and let the machine write its state.
  const input = page.locator('zag-combobox-light input[data-part="input"]');
  await input.click();
  await page.keyboard.press('ArrowDown');
  await expect(input).toHaveAttribute('aria-activedescendant', 'combobox:light-fruit:option:apple');
  await input.fill('typed-before-move');

  const before = await deliveryState(page);
  const styleBefore = await lightIslandStyle(page);
  expect(before.runtimeNodes, 'the island carries no runtime style node before the move').toEqual(
    0,
  );
  expect(before.adoptedSheets, 'no runtime sheet adoption before the move').toEqual({
    document: 0,
    page: 0,
    shadowA: 0,
  });
  expect(
    before.documentLinks.length,
    `the route declares one document resource before the move (${JSON.stringify(
      before.documentLinks,
    )})`,
  ).toBe(1);
  // The page template carries the SAME resource: the runtime lifted the nested
  // light child's sheet into it while expanding the child.
  expect(
    before.pageTemplateLinks.map((link) => link.href),
    `the page template declares the lifted light sheet before the move (${JSON.stringify(
      before.pageTemplateLinks,
    )})`,
  ).toEqual(before.headLinks.map((link) => link.href));
  expect(
    before.pageTemplateLinks.every((link) => link.loaded),
    'the page-template delivery is loaded before the move',
  ).toBe(true);
  // The real subject: the authored rules crossed the shadow boundary.
  expect(
    styleBefore,
    'the lifted link styles the nested light island inside the page shadow tree',
  ).toEqual(LIGHT_ISLAND_STYLED);

  const moved = await page.evaluate(() => {
    const frame = document.querySelector('combobox-page')?.shadowRoot;
    const host = frame?.querySelector('zag-combobox-light') as HTMLElement | null;
    if (!frame || !host) return null;
    const parent = host.parentNode as ParentNode;
    (globalThis as { __q1bIdentity?: unknown }).__q1bIdentity = host;
    host.remove();
    parent.appendChild(host);
    return { moved: true };
  });
  expect(moved, 'the fixture must expose the light island').not.toBeNull();

  const state = await page.evaluate(() => {
    const frame = document.querySelector('combobox-page')?.shadowRoot;
    const host = frame?.querySelector('zag-combobox-light') as HTMLElement | null;
    const liveInput = frame?.querySelector(
      'zag-combobox-light input[data-part="input"]',
    ) as HTMLInputElement | null;
    return {
      identity: (globalThis as { __q1bIdentity?: unknown }).__q1bIdentity === host,
      value: liveInput?.value ?? 'missing',
    };
  });
  const styleAfter = await lightIslandStyle(page);
  const after = await deliveryState(page);
  expect(state.identity, 'the reconnected island is the same element instance').toBe(true);
  expect(state.value, 'runtime state survives the move').toEqual('typed-before-move');
  expect(
    hrefSignature(after.documentLinks),
    'the declared delivery is unchanged by the move',
  ).toEqual(hrefSignature(before.documentLinks));
  expect(
    hrefSignature(after.pageTemplateLinks),
    "the move leaves the page-template delivery unchanged (it is the page template's, not the instance's)",
  ).toEqual(hrefSignature(before.pageTemplateLinks));
  expect(
    after.headLinks.every((link) => link.loaded),
    'the delivery is still loaded after the move',
  ).toBe(true);
  expect(after.runtimeNodes, 'the resumed island injects no style node').toEqual(0);
  expect(after.adoptedSheets, 'the resume adopts no constructable sheet').toEqual({
    document: 0,
    page: 0,
    shadowA: 0,
  });
  expect(
    after.pageTemplateLinks.every((link) => link.loaded),
    'the page-template delivery is still loaded after the move',
  ).toBe(true);
  expect(
    styleAfter,
    `the resume neither replaces nor re-styles the surviving DOM (before=${JSON.stringify(
      styleBefore,
    )})`,
  ).toEqual(styleBefore);
  expect(styleAfter, 'the moved island is still styled by the lifted sheet').toEqual(
    LIGHT_ISLAND_STYLED,
  );

  // Second round of real runtime change after the resume: the resumed bindings
  // must drive the DOM again.
  await page.keyboard.press('Escape');
  await input.click();
  await page.keyboard.press('ArrowDown');
  await expect(input).toHaveAttribute('aria-activedescendant', 'combobox:light-fruit:option:apple');
  await page.keyboard.press('Enter');
  await expect(input).toHaveValue('Apple');

  expect(
    pageErrors,
    `no error may surface across the resume (${pageErrors.join(' | ') || '(none)'})`,
  ).toEqual([]);
});

/**
 * Q1-D (P0-A, real-engine resume reconciliation): a signal written while the
 * island is disconnected reaches no subscription, so the resume must reconcile
 * the runtime's own DOM to the current value instead of re-verifying it as an
 * SSR artifact and instead of leaving the stale value in place.
 * `<decoupled-view>` renders a text Part bound to its `marker` property, so the
 * text node itself carries the proof.
 *
 * The binding is driven before the move (live update), a value is written
 * while the element is detached, and the reconnected instance must show the
 * current value — then be driven again, so "bindings restored" is not claimed
 * from a static snapshot alone.
 *
 * The row keeps an ABSOLUTE no-error contract (page errors and console errors
 * alike) on purpose. It was kept RED while a pre-existing claim defect on the
 * nested host carrying the dynamic `marker` attribute surfaced here
 * (`OEIR_LEAF_CLAIM_MISMATCH: static attribute seed count is 1, declared 0 at
 * /0/0`); that defect is fixed (`21a9c92ca`), so the clean surface is the
 * contract again and a reappearance must fail the row rather than be filtered.
 */
test('Q1-D: a resumed island reconciles a value written while disconnected', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });

  await page.goto('/decoupled?marker=first', { waitUntil: 'load' });
  await page.waitForFunction(
    () =>
      customElements.get('decoupled-view') !== undefined &&
      document.querySelector('decoupled-page')?.shadowRoot?.querySelector('decoupled-view') !==
        null,
    undefined,
    { timeout: GATE_TIMEOUT_MS },
  );
  // Under the direct-page contract `decoupled-page` is a static server
  // component with no client claim; the nested `decoupled-view` island above
  // is the activated host this row drives.

  // Driven BEFORE the transition: a live attribute write must reach the DOM
  // (this also proves the island activated before the move). The attribute is
  // the island's canonical input channel: the facade's compiled property is
  // attribute-backed and re-seeds from its attribute at connect.
  await page.evaluate(() => {
    const frame = document.querySelector('decoupled-page')?.shadowRoot;
    const view = frame?.querySelector('decoupled-view');
    if (view) view.setAttribute('marker', 'content element: driven');
  });
  await page.waitForFunction(
    () =>
      document
        .querySelector('decoupled-page')
        ?.shadowRoot?.querySelector('decoupled-view')
        ?.querySelector('#decoupled-content')?.textContent === 'content element: driven',
    undefined,
    { timeout: GATE_TIMEOUT_MS },
  );

  const moved = await page.evaluate(() => {
    const frame = document.querySelector('decoupled-page')?.shadowRoot;
    const view = frame?.querySelector('decoupled-view');
    if (!frame || !view) return null;
    (globalThis as { __q1dView?: unknown }).__q1dView = view;
    view.remove();
    // Detached: the write reaches the signal but no subscription, so the
    // runtime's own DOM keeps the disconnect-time render until the resume.
    view.setAttribute('marker', 'content element: while-away');
    return true;
  });
  expect(moved, 'the fixture must expose the decoupled island').toBe(true);

  const reconnected = await page.evaluate(() => {
    const frame = document.querySelector('decoupled-page')?.shadowRoot;
    const view = (globalThis as { __q1dView?: HTMLElement }).__q1dView;
    if (!frame || !view) return null;
    frame.appendChild(view);
    return true;
  });
  expect(reconnected).toBe(true);

  await page.waitForFunction(
    () =>
      document
        .querySelector('decoupled-page')
        ?.shadowRoot?.querySelector('decoupled-view')
        ?.querySelector('#decoupled-content')?.textContent === 'content element: while-away',
    undefined,
    { timeout: GATE_TIMEOUT_MS },
  );

  const state = await page.evaluate(() => {
    const frame = document.querySelector('decoupled-page')?.shadowRoot;
    const view = frame?.querySelector('decoupled-view') as HTMLElement | null;
    return {
      identity: (globalThis as { __q1dView?: unknown }).__q1dView === view,
      text: view?.querySelector('#decoupled-content')?.textContent ?? null,
    };
  });
  expect(state.identity, 'the reconnect resumes the same instance').toBe(true);
  expect(state.text).toBe('content element: while-away');

  // Driven AFTER the transition: the resumed binding must keep working.
  await page.evaluate(() => {
    const frame = document.querySelector('decoupled-page')?.shadowRoot;
    const view = frame?.querySelector('decoupled-view');
    if (view) view.setAttribute('marker', 'content element: after');
  });
  await page.waitForFunction(
    () =>
      document
        .querySelector('decoupled-page')
        ?.shadowRoot?.querySelector('decoupled-view')
        ?.querySelector('#decoupled-content')?.textContent === 'content element: after',
    undefined,
    { timeout: GATE_TIMEOUT_MS },
  );

  expect(errors, `no error may surface across the resume (${errors.join(' | ')})`).toEqual([]);
});

/**
 * Finding B1 (generated lane): an activated instance whose program-owned root
 * content was removed externally must not silently restart as a first CSR
 * activation. The reconnect resumes against the program's own DOM and fails
 * closed with the generated identity `OEIR_LEAF_CLAIM_MISMATCH: missing node`
 * (production client bundles strip the DOM path through the #1546
 * `OE_RUNTIME_MESSAGES=false` seam, so dev keeps `missing node at /0` while the
 * built fixture keeps the code and the non-recovery detail); the root must not
 * be rebuilt behind the caller's back, and the failed connect must not leave a
 * half-activated kernel or a style node.
 *
 * A CLEAN fail-closed surface is this row's subject: the whole page error
 * surface must be exactly the B1 diagnostic. The row was kept RED while GAP-2's
 * page-level `OE_RUNTIME_STATIC_RANGE_MISMATCH` (a generated page root could not
 * claim a nested hydrated LIGHT generated island) was raised on every /combobox
 * load; that defect is fixed (`21a9c92ca`), so the absolute comparison is the
 * contract again and must not be weakened back into tolerating it.
 */
test('Q1-B/B1: an externally cleared activated root fails closed instead of restarting fresh', async ({
  page,
}) => {
  const failClosedIdentity = 'OEIR_LEAF_CLAIM_MISMATCH: missing node';
  // The fail-closed diagnostic reaches the page as a page error or as the
  // framework's console channel depending on the engine; either proves it was
  // raised, and the assertions below keep checking it is that diagnostic.
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error' || message.type() === 'warning') errors.push(message.text());
  });

  await page.goto('/combobox', { waitUntil: 'load' });
  await defineEveryIsland(page);
  // Under the direct-page contract `combobox-page` is a static server
  // component with no client claim; `defineEveryIsland` already waited for
  // the nested combobox islands that this row mutates.

  const cleared = await page.evaluate(() => {
    const frame = document.querySelector('combobox-page')?.shadowRoot;
    const host = frame?.querySelector('zag-combobox-light') as HTMLElement | null;
    if (!host) return null;
    const parent = host.parentNode as ParentNode;
    host.remove();
    while (host.firstChild) host.removeChild(host.firstChild);
    parent.appendChild(host); // reconnect the emptied, already-activated root
    return { childrenAfterClear: host.childNodes.length };
  });
  expect(cleared, 'the fixture must expose the light island').not.toBeNull();

  // Bounded observation for the generated fail-closed identity: the connect
  // reaction runs at the end of the task the reconnect happened in.
  const deadline = Date.now() + 3_000;
  while (Date.now() < deadline && !errors.some((line) => line.includes(failClosedIdentity))) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }

  const state = await page.evaluate(() => {
    const frame = document.querySelector('combobox-page')?.shadowRoot;
    const host = frame?.querySelector('zag-combobox-light') as HTMLElement | null;
    return {
      children: host?.childNodes.length ?? -1,
      styleNodes: document.querySelectorAll('style[data-open-element-compiled-style]').length,
      // The program's own content: a fresh fallback rebuilds it; a fail-closed
      // resume leaves the cleared root alone.
      programContent: host?.querySelector('input[data-part], form, ul, [data-part]') !== null,
    };
  });

  const failClosed = errors.filter((line) => line.includes(failClosedIdentity));
  expect(
    failClosed.length,
    `a cleared activated root must fail closed with the generated identity ` +
      `(page errors: ${errors.join(' | ') || '(none)'})`,
  ).toBe(1);
  expect(
    state.programContent,
    `the cleared root must not be silently rebuilt as a fresh activation ` +
      `(children=${state.children}, program content present=${state.programContent})`,
  ).toBe(false);
  expect(state.children, 'the fail-closed resume leaves the cleared root empty').toBe(0);
  expect(state.styleNodes, 'a failed connect must not leave a style node behind').toEqual(0);

  // A clean fail-closed surface: the page surfaced the B1 diagnostic and
  // nothing else. This is the assertion GAP-2 used to block (see this row's
  // comment); with GAP-2 fixed it is the contract, not an aspiration.
  expect(
    errors,
    `the fail-closed reconnect must be the ONLY page diagnostic ` +
      `(page errors: ${errors.join(' | ') || '(none)'})`,
  ).toEqual(failClosed);
});
