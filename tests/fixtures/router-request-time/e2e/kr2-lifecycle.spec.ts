/**
 * Clean-slate island lifecycle: moved light/shadow islands keep their DOM node
 * identity and stylesheet delivery while re-running setup/onConnect and
 * rebinding the machine; attribute-driven prop updates flow through signals
 * and reconcile after disconnect/reconnect without duplicate handlers.
 */
import { expect, test } from '@playwright/test';
import {
  LIGHT_ISLAND_STYLED,
  deliveryState,
  hrefSignature,
  lightIslandStyle,
  readRecorder,
  installRecorder,
  defineEveryIsland,
} from './kr2-testlib.ts';

function selectCounts(page: import('@playwright/test').Page) {
  return page.evaluate(
    () => (globalThis as { __zagSelectCounts?: Record<string, number> }).__zagSelectCounts ?? {},
  );
}

test('Q1-B: a moved light island keeps its delivery and rebinds its machine', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await installRecorder(page);
  await page.goto('/combobox', { waitUntil: 'load' });
  await defineEveryIsland(page);

  const input = page.locator('zag-combobox-light input[data-part="input"]');
  await input.click();
  await page.keyboard.press('ArrowDown');
  await expect(input).toHaveAttribute('aria-activedescendant', 'combobox:light-fruit:option:apple');
  await page.keyboard.press('Enter');
  await expect(input).toHaveValue('Apple');
  expect((await selectCounts(page))['light-fruit']).toBe(1);
  await input.fill('typed-before-move');

  const before = await deliveryState(page);
  const styleBefore = await lightIslandStyle(page);
  expect(before.lightShadowRoot).toBe(false);
  expect(before.runtimeStyleNodes).toBe(0);
  expect(before.adoptedSheets).toEqual({ document: 0, shadowA: 0, shadowB: 0 });
  expect(before.headLinks.length).toBeGreaterThan(0);
  expect(styleBefore).toEqual(LIGHT_ISLAND_STYLED);

  const moved = await page.evaluate(() => {
    const host = document.querySelector('zag-combobox-light') as HTMLElement | null;
    if (!host) return null;
    (globalThis as { __movedHost?: unknown }).__movedHost = host;
    (globalThis as { __movedInput?: unknown }).__movedInput = host.querySelector(
      'input[data-part="input"]',
    );
    const target = document.querySelector('#move-target');
    if (!target) return null;
    host.remove();
    target.appendChild(host);
    return true;
  });
  expect(moved).toBe(true);

  // The moved host reconnects and the machine restarts against the surviving DOM.
  await expect(input).toHaveAttribute('role', 'combobox');
  const state = await page.evaluate(() => {
    const host = document.querySelector('zag-combobox-light');
    return {
      sameHost: host === (globalThis as { __movedHost?: unknown }).__movedHost,
      sameInput:
        host?.querySelector('input[data-part="input"]') ===
        (globalThis as { __movedInput?: unknown }).__movedInput,
      inputValue: (host?.querySelector('input[data-part="input"]') as HTMLInputElement | null)
        ?.value,
    };
  });
  expect(state).toEqual({ sameHost: true, sameInput: true, inputValue: 'typed-before-move' });

  const after = await deliveryState(page);
  expect(hrefSignature(after.headLinks)).toBe(hrefSignature(before.headLinks));
  expect(hrefSignature(after.shadowA)).toBe(hrefSignature(before.shadowA));
  expect(hrefSignature(after.shadowB)).toBe(hrefSignature(before.shadowB));
  expect(after.runtimeStyleNodes).toBe(0);
  expect(after.adoptedSheets).toEqual({ document: 0, shadowA: 0, shadowB: 0 });
  expect(await lightIslandStyle(page)).toEqual(styleBefore);

  // The rebinding works once, with no duplicated selection listener.
  await input.fill('');
  await input.pressSequentially('or');
  await page.keyboard.press('ArrowDown');
  await expect(input).toHaveAttribute(
    'aria-activedescendant',
    'combobox:light-fruit:option:orange',
  );
  await page.keyboard.press('Enter');
  await expect(input).toHaveValue('Orange');
  expect((await selectCounts(page))['light-fruit']).toBe(2);
  expect((await readRecorder(page)).rejects).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('Q1-D: a resumed island reconciles attribute props written while disconnected', async ({
  page,
}) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(message.text());
  });

  await page.goto('/decoupled?marker=first', { waitUntil: 'load' });
  await expect(page.locator('decoupled-view')).toHaveAttribute('data-connected', '1');
  await expect(page.locator('#decoupled-content')).toHaveText('content element: first');

  await page.evaluate(() => {
    const view = document.querySelector('decoupled-view');
    view?.setAttribute('marker', 'content element: driven');
  });
  await expect(page.locator('#decoupled-content')).toHaveText('content element: driven');

  const detached = await page.evaluate(() => {
    const view = document.querySelector('decoupled-view') as HTMLElement | null;
    if (!view) return null;
    (globalThis as { __q1dView?: unknown }).__q1dView = view;
    view.remove();
    const disconnected = view.getAttribute('data-disconnected');
    view.setAttribute('marker', 'content element: while-away');
    return { disconnected };
  });
  expect(detached).toEqual({ disconnected: '1' });

  await page.evaluate(() => {
    const view = (globalThis as { __q1dView?: HTMLElement }).__q1dView;
    const main = document.querySelector('#decoupled-page-render');
    if (view && main) main.appendChild(view);
  });
  await expect(page.locator('#decoupled-content')).toHaveText('content element: while-away');
  await expect(page.locator('decoupled-view')).toHaveAttribute('data-connected', '1');
  await expect(page.locator('decoupled-view')).not.toHaveAttribute('data-disconnected', /.*/);

  const state = await page.evaluate(() => {
    const view = document.querySelector('decoupled-view');
    return {
      sameInstance: view === (globalThis as { __q1dView?: unknown }).__q1dView,
      text: view?.querySelector('#decoupled-content')?.textContent ?? null,
    };
  });
  expect(state).toEqual({ sameInstance: true, text: 'content element: while-away' });

  await page.evaluate(() => {
    document.querySelector('decoupled-view')?.setAttribute('marker', 'content element: after');
  });
  await expect(page.locator('#decoupled-content')).toHaveText('content element: after');
  expect(errors).toEqual([]);
});

test('a moved shadow island retains its DOM and restarts with a single listener', async ({
  page,
}) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await installRecorder(page);
  await page.goto('/combobox', { waitUntil: 'load' });
  await defineEveryIsland(page);

  const hostSelector = 'zag-combobox[machine-id="shadow-a"]';
  const input = page.locator(`${hostSelector} input[data-part="input"]`);
  await expect(input).toHaveAttribute('role', 'combobox');
  await input.focus();
  await input.pressSequentially('appl');
  await page.keyboard.press('ArrowDown');
  await expect(input).toHaveAttribute('aria-activedescendant', 'combobox:shadow-a:option:apple');
  await page.keyboard.press('Enter');
  await expect(input).toHaveValue('Apple');
  expect((await selectCounts(page))['shadow-a']).toBe(1);

  const moved = await page.evaluate((selector) => {
    const host = document.querySelector(selector) as HTMLElement | null;
    const target = document.querySelector('#move-target');
    if (!host || !target) return null;
    (globalThis as { __shadowMovedHost?: unknown }).__shadowMovedHost = host;
    (globalThis as { __shadowMovedInput?: unknown }).__shadowMovedInput =
      host.shadowRoot?.querySelector('input[data-part="input"]');
    host.remove();
    target.appendChild(host);
    return true;
  }, hostSelector);
  expect(moved).toBe(true);

  await expect(input).toHaveAttribute('role', 'combobox');
  const state = await page.evaluate((selector) => {
    const host = document.querySelector(selector);
    return {
      sameHost: host === (globalThis as { __shadowMovedHost?: unknown }).__shadowMovedHost,
      sameInput:
        host?.shadowRoot?.querySelector('input[data-part="input"]') ===
        (globalThis as { __shadowMovedInput?: unknown }).__shadowMovedInput,
      linkCount: host?.shadowRoot?.querySelectorAll('link[data-oe-static-styles]').length ?? 0,
    };
  }, hostSelector);
  expect(state).toEqual({ sameHost: true, sameInput: true, linkCount: 1 });

  await input.focus();
  await input.fill('');
  await input.pressSequentially('ban');
  await page.keyboard.press('ArrowDown');
  await expect(input).toHaveAttribute('aria-activedescendant', 'combobox:shadow-a:option:banana');
  await page.keyboard.press('Enter');
  await expect(input).toHaveValue('Banana');
  expect((await selectCounts(page))['shadow-a']).toBe(2);
  expect((await readRecorder(page)).rejects).toEqual([]);
  expect(pageErrors).toEqual([]);
});

test('a reconnected live-counter rebinds without duplicated click handlers', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  await page.goto('/live?x=reconnect', { waitUntil: 'load' });
  const host = page.locator('live-counter');
  await expect(host).toHaveAttribute('data-counter-ready', '1', { timeout: 10_000 });

  const moved = await page.evaluate(() => {
    const counter = document.querySelector('live-counter');
    const main = document.querySelector('main');
    if (!counter || !main) return false;
    (globalThis as { __counter?: unknown }).__counter = counter;
    counter.remove();
    main.appendChild(counter);
    return (
      document.querySelector('live-counter') === (globalThis as { __counter?: unknown }).__counter
    );
  });
  expect(moved).toBe(true);
  await expect(host).toHaveAttribute('data-counter-ready', '1', { timeout: 10_000 });
  await host.locator('#increment').click();
  await expect(host.locator('#count')).toHaveText('1');
  expect(pageErrors).toEqual([]);
});
