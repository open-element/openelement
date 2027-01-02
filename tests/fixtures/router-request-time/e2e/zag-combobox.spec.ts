/**
 * Zag Vanilla + Open Props + OpenElement composition on the clean-slate
 * request-time pipeline: SSR readable markup, shadow/light scoping, keyboard,
 * typeahead, ARIA contract, delayed light upgrade, move/reconnect lifecycle,
 * controlled prop updates and native form POST.
 */
import { expect, test, type Page } from '@playwright/test';
import { islandEntry } from './fixture-helpers.ts';
import { islandFile } from './kr2-testlib.ts';

function shadowHost(machineId: string) {
  return `zag-combobox[machine-id="${machineId}"]`;
}

async function waitForIsland(page: Page, tagName: string): Promise<void> {
  await expect(page.locator(`${tagName}:defined`)).toHaveCount(tagName === 'zag-combobox' ? 2 : 1, {
    timeout: 15_000,
  });
}

function deepActivePart(page: Page) {
  return page.evaluate(() => {
    let active: Element | null = document.activeElement;
    while (active?.shadowRoot?.activeElement) {
      active = active.shadowRoot.activeElement;
    }
    return active?.getAttribute('data-part') ?? null;
  });
}

function selectCounts(page: Page) {
  return page.evaluate(
    () => (globalThis as { __zagSelectCounts?: Record<string, number> }).__zagSelectCounts ?? {},
  );
}

test.describe('zag combobox composition', () => {
  test('SSR imports Zag server-side and renders readable, form-meaningful markup before JS', async ({
    request,
  }) => {
    const response = await request.get('/combobox');
    expect(response.status()).toBe(200);
    expect(response.headers()['cache-control']).toBe('private, no-cache');
    const html = await response.text();

    expect(html).toContain(
      '<zag-combobox data-oe-ssr="" data-oe-activate="load" machine-id="shadow-a"',
    );
    expect(html).toContain(
      '<zag-combobox data-oe-ssr="" data-oe-activate="load" machine-id="shadow-b"',
    );
    expect(html.match(/<zag-combobox[^>]*>\s*<template shadowrootmode="open">/g)?.length).toBe(2);
    expect(
      html.match(/href="\/client\/assets\/oe-zag-combobox\.css" data-oe-static-styles/g)?.length,
    ).toBe(2);

    // Light island: no DSD template; its input lives in the document/form tree.
    expect(html).toMatch(/<zag-combobox-light[^>]*>/);
    expect(html).not.toMatch(/<zag-combobox-light[^>]*>\s*<template shadowrootmode/);
    expect(html).toContain('data-part="input" type="text" name="fruit"');
    expect(html).toContain('<form id="fruit-form" method="post">');
    expect(html).toContain(
      `<link rel="stylesheet" href="/client/${islandEntry('zag-combobox-light').css?.[0]}">`,
    );

    expect(html).toContain('data-part="label">Shadow fruit</label>');
    expect(html).toContain('data-part="label">Fruit</label>');
    for (const label of ['Apple', 'Banana', 'Cherry', 'Mango', 'Orange']) {
      expect(html).toMatch(new RegExp(`data-part="item"[^>]*>${label}\\s*</li>`));
    }
  });

  test('page works with JavaScript disabled (SSR content only)', async ({ browser }) => {
    const context = await browser.newContext({ javaScriptEnabled: false });
    const page = await context.newPage();
    try {
      await page.goto('/combobox');
      const lightInput = page.locator('zag-combobox-light input[data-part="input"]');
      await expect(lightInput).toBeVisible();
      await expect(lightInput).toHaveAttribute('name', 'fruit');
      await expect(page.locator('zag-combobox-light [data-part="item"]')).toHaveCount(5);
      await expect(page.locator(`${shadowHost('shadow-a')} [data-part="item"]`)).toHaveCount(5);
    } finally {
      await context.close();
    }
  });

  test('two shadow instances are scoped: interacting with one leaves the other untouched', async ({
    page,
  }) => {
    await page.goto('/combobox');
    await waitForIsland(page, 'zag-combobox');
    const aInput = page.locator(`${shadowHost('shadow-a')} input[data-part="input"]`);
    const bInput = page.locator(`${shadowHost('shadow-b')} input[data-part="input"]`);
    await expect(aInput).toBeVisible();
    await expect(bInput).toBeVisible();
    await expect(aInput).toHaveId('combobox:shadow-a:input');
    await expect(bInput).toHaveId('combobox:shadow-b:input');

    await aInput.focus();
    await aInput.pressSequentially('an');
    await expect(aInput).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('ArrowDown');
    await expect(aInput).toHaveAttribute(
      'aria-activedescendant',
      'combobox:shadow-a:option:banana',
    );
    await page.keyboard.press('Enter');
    await expect(aInput).toHaveValue('Banana');

    await expect(bInput).toHaveValue('');
    await expect(bInput).toHaveAttribute('aria-expanded', 'false');
    await expect(page.locator(`${shadowHost('shadow-b')} [data-part="content"]`)).toBeHidden();
  });

  test('keyboard, typeahead, escape, blur, disabled option and ARIA contract', async ({ page }) => {
    await page.goto('/combobox');
    await waitForIsland(page, 'zag-combobox');
    const host = shadowHost('shadow-a');
    const input = page.locator(`${host} input[data-part="input"]`);
    const content = page.locator(`${host} [data-part="content"]`);
    const item = (value: string) =>
      page.locator(`${host} [data-part="item"][data-value="${value}"]`);

    await expect(input).toHaveAttribute('role', 'combobox');
    await expect(input).toHaveAttribute('aria-autocomplete', /^(list|both)$/);
    await expect(input).toHaveAttribute('aria-expanded', 'false');
    await expect(input).toHaveAttribute('aria-controls', 'combobox:shadow-a:content');

    await input.focus();
    await input.pressSequentially('an');
    await expect(input).toHaveAttribute('aria-expanded', 'true');
    await expect(content).toHaveAttribute('role', 'listbox');
    await expect(item('banana')).toHaveAttribute('role', 'option');
    await expect(item('apple')).toBeHidden();
    await expect(item('banana')).toBeVisible();
    await expect(item('mango')).toBeVisible();

    await input.fill('');
    await input.pressSequentially('e');
    await expect(item('cherry')).toBeVisible();
    await expect(item('cherry')).toHaveAttribute('aria-disabled', 'true');
    await expect(item('cherry')).toHaveAttribute('data-disabled', /.*/);

    await input.fill('');
    await page.keyboard.press('ArrowDown');
    await expect(input).toHaveAttribute('aria-expanded', 'true');
    expect(await input.getAttribute('aria-activedescendant')).toBe(
      'combobox:shadow-a:option:apple',
    );
    await expect(item('apple')).toHaveAttribute('data-highlighted', /.*/);

    await page.keyboard.press('Enter');
    await expect(input).toHaveValue('Apple');
    await expect(input).toHaveAttribute('aria-expanded', 'false');
    await expect.poll(() => deepActivePart(page)).toBe('input');

    await page.keyboard.press('ArrowDown');
    await expect(input).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(input).toHaveAttribute('aria-expanded', 'false');

    await input.fill('');
    await input.pressSequentially('e');
    await expect(item('cherry')).toBeVisible();
    await item('cherry').dispatchEvent('click');
    await expect(input).not.toHaveValue('Cherry');
    expect((await selectCounts(page))['shadow-a'] ?? 0).toBe(1);

    await page.keyboard.press('ArrowDown');
    await expect(input).toHaveAttribute('aria-expanded', 'true');
    await page.locator('h1').click();
    await expect(input).toHaveAttribute('aria-expanded', 'false');
  });

  test('light-mode in-place activation composes with node identity, value and focus', async ({
    page,
  }) => {
    const mismatchWarnings: string[] = [];
    page.on('console', (message) => {
      if (message.type() === 'warning' && message.text().includes('SSR/hydration mismatch')) {
        mismatchWarnings.push(message.text());
      }
    });

    let chunkRequested = false;
    let releaseChunk!: () => void;
    const chunkGate = new Promise<void>((resolve) => {
      releaseChunk = resolve;
    });
    await page.route(`**/client/${islandFile('zag-combobox-light')}`, async (route) => {
      chunkRequested = true;
      await chunkGate;
      await route.continue();
    });

    try {
      await page.goto('/combobox', { waitUntil: 'domcontentloaded' });
      await expect.poll(() => chunkRequested).toBe(true);
      await waitForIsland(page, 'zag-combobox');

      const host = page.locator('zag-combobox-light');
      await expect(host).toBeAttached();
      const input = page.locator('zag-combobox-light input[data-part="input"]');
      await expect(input).toBeVisible();
      expect(
        await page.evaluate(() => customElements.get('zag-combobox-light') === undefined),
      ).toBe(true);
      await expect(
        page.locator(`${shadowHost('shadow-a')} input[data-part="input"]`),
      ).toHaveAttribute('role', 'combobox');

      await page.evaluate(() => {
        const hostEl = document.querySelector('zag-combobox-light')!;
        (window as unknown as { __pre: { host: Element; input: HTMLInputElement } }).__pre = {
          host: hostEl,
          input: hostEl.querySelector('input[data-part="input"]') as HTMLInputElement,
        };
      });
      await input.pressSequentially('typed-before-upgrade');
      await input.focus();

      releaseChunk();
      await waitForIsland(page, 'zag-combobox-light');

      const post = await page.evaluate(() => {
        const pre = (
          window as unknown as {
            __pre: { host: Element; input: HTMLInputElement };
          }
        ).__pre;
        const hostEl = document.querySelector('zag-combobox-light');
        let active: Element | null = document.activeElement;
        while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
        return {
          sameHost: pre.host === hostEl,
          sameInput: pre.input === hostEl?.querySelector('input[data-part="input"]'),
          noShadowRoot: hostEl?.shadowRoot === null,
          inputValue: pre.input.value,
          inputFocused: active === pre.input,
        };
      });
      expect(post).toEqual({
        sameHost: true,
        sameInput: true,
        noShadowRoot: true,
        inputValue: 'typed-before-upgrade',
        inputFocused: true,
      });

      await expect(input).toHaveAttribute('role', 'combobox');
      await input.fill('');
      await input.pressSequentially('ma');
      await page.keyboard.press('ArrowDown');
      await expect(input).toHaveAttribute(
        'aria-activedescendant',
        'combobox:light-fruit:option:mango',
      );
      await page.keyboard.press('Enter');
      await expect(input).toHaveValue('Mango');
      expect(mismatchWarnings).toEqual([]);
    } finally {
      releaseChunk();
    }
  });

  test('same-turn DOM move and disconnect/reconnect do not duplicate listeners', async ({
    page,
  }) => {
    await page.goto('/combobox');
    await waitForIsland(page, 'zag-combobox');
    const host = shadowHost('shadow-a');
    const input = page.locator(`${host} input[data-part="input"]`);
    await expect(input).toHaveAttribute('role', 'combobox');

    await input.focus();
    await input.pressSequentially('appl');
    await page.keyboard.press('ArrowDown');
    await expect(input).toHaveAttribute('aria-activedescendant', 'combobox:shadow-a:option:apple');
    await page.keyboard.press('Enter');
    await expect(input).toHaveValue('Apple');
    expect((await selectCounts(page))['shadow-a']).toBe(1);

    await page.evaluate(() => {
      const hostEl = document.querySelector('zag-combobox[machine-id="shadow-a"]')!;
      document.querySelector('#move-target')!.appendChild(hostEl);
    });
    await expect(input).toHaveAttribute('role', 'combobox');

    await input.focus();
    await input.fill('');
    await input.pressSequentially('ban');
    await page.keyboard.press('ArrowDown');
    await expect(input).toHaveAttribute('aria-activedescendant', 'combobox:shadow-a:option:banana');
    await page.keyboard.press('Enter');
    await expect(input).toHaveValue('Banana');
    expect((await selectCounts(page))['shadow-a']).toBe(2);

    await page.evaluate(() => {
      const hostEl = document.querySelector('zag-combobox[machine-id="shadow-a"]')!;
      (window as unknown as { __detached: Element }).__detached = hostEl;
      hostEl.remove();
    });
    await page.waitForTimeout(50);
    await page.evaluate(() => {
      const hostEl = (window as unknown as { __detached: Element }).__detached;
      document.querySelector('#move-target')!.appendChild(hostEl);
    });
    await expect(input).toHaveAttribute('role', 'combobox');

    await input.focus();
    await input.fill('');
    await input.pressSequentially('appl');
    await page.keyboard.press('ArrowDown');
    await expect(input).toHaveAttribute('aria-activedescendant', 'combobox:shadow-a:option:apple');
    await page.keyboard.press('Enter');
    await expect(input).toHaveValue('Apple');
    expect((await selectCounts(page))['shadow-a']).toBe(3);
  });

  test('controlled prop update flows through the machine and reflects in the DOM', async ({
    page,
  }) => {
    await page.goto('/combobox');
    await waitForIsland(page, 'zag-combobox');
    const bInput = page.locator(`${shadowHost('shadow-b')} input[data-part="input"]`);
    await expect(bInput).toHaveAttribute('role', 'combobox');

    const snapshot = await page.evaluate(() => {
      const hostEl = document.querySelector('zag-combobox[machine-id="shadow-b"]') as unknown as {
        controlledValue: string;
        machineSnapshot: string;
      };
      hostEl.controlledValue = 'mango';
      return JSON.parse(hostEl.machineSnapshot) as {
        value: string[];
        valueAsString: string;
        inputValue: string;
      };
    });
    expect(snapshot).toEqual({
      value: ['mango'],
      valueAsString: 'Mango',
      inputValue: 'Mango',
      open: false,
      highlightedValue: null,
      collectionValues: ['apple', 'banana', 'cherry', 'mango', 'orange'],
    });

    await bInput.focus();
    await page.keyboard.press('ArrowDown');
    await expect(bInput).toHaveAttribute('aria-expanded', 'true');
    await page.keyboard.press('Escape');
    await expect(bInput).toHaveValue('Mango');
  });

  test('form POST carries the selected value (native, unenhanced)', async ({ page }) => {
    await page.goto('/combobox');
    await waitForIsland(page, 'zag-combobox-light');
    const input = page.locator('zag-combobox-light input[data-part="input"]');
    await expect(input).toHaveAttribute('role', 'combobox');
    await expect(input).toHaveAttribute('name', 'fruit');

    await input.click();
    await input.pressSequentially('or');
    await page.keyboard.press('ArrowDown');
    await expect(input).toHaveAttribute(
      'aria-activedescendant',
      'combobox:light-fruit:option:orange',
    );
    await page.keyboard.press('Enter');
    await expect(input).toHaveValue('Orange');

    await page.locator('#submit-fruit').click();
    await page.waitForURL('**/combobox?selected=Orange');
    await expect(page.locator('#selected-echo')).toHaveText('selected=Orange');
  });

  test('a light island created at document scope works (getRootNode = Document)', async ({
    page,
  }) => {
    await page.goto('/combobox');
    await waitForIsland(page, 'zag-combobox-light');
    await page.evaluate(() => {
      const hostEl = document.createElement('zag-combobox-light');
      hostEl.setAttribute('machine-id', 'light-document');
      document.body.appendChild(hostEl);
    });
    const input = page.locator('body > zag-combobox-light input[data-part="input"]');
    await expect(input).toHaveAttribute('role', 'combobox');
    await input.click();
    await page.keyboard.press('ArrowDown');
    await expect(input).toHaveAttribute(
      'aria-activedescendant',
      'combobox:light-document:option:apple',
    );
    await page.keyboard.press('Enter');
    await expect(input).toHaveValue('Apple');
    expect((await selectCounts(page))['light-document']).toBe(1);
  });
});
