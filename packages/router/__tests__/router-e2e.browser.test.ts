import { expect, test } from 'vitest';
import { chromium } from 'playwright';
import { startStaticServer } from '../src/cli/static-serve.ts';
import { buildMiniApp, createTempRoot, removeTempRoot, writeMiniApp } from './test-app.ts';

test('built server serves hydrated islands, zero-JS static pages, enhanced/native forms, and CSRF-protected APIs', async () => {
  const root = await createTempRoot('oe-e2e-');
  const browser = await chromium.launch();
  let server: Awaited<ReturnType<typeof startStaticServer>> | null = null;
  try {
    await writeMiniApp(root, { includeForm: true, include404: true });
    await buildMiniApp(root);
    server = await startStaticServer({ root, port: 0 });
    const base = server.url;

    // Home: Light DOM island hydrates in place, ref focus works, and `only` timer ticks.
    const jsContext = await browser.newContext();
    const page = await jsContext.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(String(error)));
    await page.goto(`${base}/`, { waitUntil: 'load' });
    await page.waitForFunction(() => Boolean(customElements.get('my-counter')));
    await page.waitForFunction(() => Boolean(customElements.get('live-timer')));

    const initialCount = await page.evaluate(() => {
      const output = document.querySelector('my-counter output') as
        | (HTMLElement & { __marker?: string })
        | null;
      if (!output) throw new Error('missing output');
      output.__marker = 'kept';
      return output.textContent;
    });
    expect(initialCount).toBe('0');

    await page.getByRole('button', { name: 'Increase count' }).click();
    await page.waitForFunction(
      () => document.querySelector('my-counter output')?.textContent === '1',
    );
    expect(
      await page.evaluate(
        () =>
          (
            document.querySelector('my-counter output') as
              | (HTMLElement & { __marker?: string })
              | null
          )?.__marker,
      ),
    ).toBe('kept');

    await page.getByRole('button', { name: 'Increase count' }).click();
    await page.waitForFunction(
      () => document.querySelector('my-counter output')?.textContent === '2',
    );
    await page.getByRole('button', { name: 'Reset count' }).click();
    await page.waitForFunction(
      () => document.querySelector('my-counter output')?.textContent === '0',
    );
    await page.waitForFunction(
      () => document.activeElement?.getAttribute('aria-label') === 'Increase count',
    );

    const timerText = async (): Promise<string> =>
      (await page.locator('live-timer [role="timer"]').textContent()) ?? '';
    await page.waitForFunction(() =>
      document.querySelector('live-timer [role="timer"]')?.textContent?.includes('seconds'),
    );
    await page.waitForTimeout(250);
    const firstTimer = await timerText();
    await page.waitForTimeout(220);
    const secondTimer = await timerText();
    expect(secondTimer).not.toBe(firstTimer);

    await page.getByRole('button', { name: 'Pause' }).click();
    await page.waitForFunction(
      () => document.querySelector('live-timer button')?.textContent?.trim() === 'Resume',
    );
    const pausedTimer = await timerText();
    await page.waitForTimeout(250);
    expect(await timerText()).toBe(pausedTimer);
    await page.getByRole('button', { name: 'Resume' }).click();
    await page.waitForTimeout(220);
    expect(await timerText()).not.toBe(pausedTimer);
    expect(pageErrors).toEqual([]);
    await jsContext.close();

    // About: cold page loads zero JavaScript requests.
    const aboutContext = await browser.newContext();
    const aboutPage = await aboutContext.newPage();
    const aboutScripts: string[] = [];
    aboutPage.on('request', (request) => {
      if (request.resourceType() === 'script') aboutScripts.push(request.url());
    });
    await aboutPage.goto(`${base}/about`, { waitUntil: 'load' });
    expect(aboutScripts).toEqual([]);
    expect(await aboutPage.locator('h1').textContent()).toBe('About');
    expect(await (await fetch(`${base}/about`)).text()).not.toContain('<script');
    await aboutContext.close();

    // Enhanced form: aria-busy, 422 in-place update with focus/ignore preservation, then 303 PRG.
    const formContext = await browser.newContext();
    const formPage = await formContext.newPage();
    const formErrors: string[] = [];
    formPage.on('pageerror', (error) => formErrors.push(String(error)));
    await formPage.goto(`${base}/form`, { waitUntil: 'load' });
    await formPage.evaluate(() => {
      (window as unknown as { __noReload?: string }).__noReload = 'alive';
      const ignored = document.querySelector('[data-oe-morph-ignore="keep"]') as
        | (HTMLElement & { __marker?: string })
        | null;
      if (ignored) ignored.__marker = 'ignored-kept';
    });
    await formPage.focus('#name');
    const busy = formPage.waitForSelector('form[aria-busy="true"]', { timeout: 3000 });
    await formPage.press('#name', 'Enter');
    await busy;
    await formPage.waitForSelector('[role="alert"]', { timeout: 5000 });
    expect(await formPage.locator('[role="alert"]').textContent()).toBe('Name is required');
    expect(
      await formPage.evaluate(() => (window as unknown as { __noReload?: string }).__noReload),
    ).toBe('alive');
    expect(await formPage.evaluate(() => document.activeElement?.id)).toBe('name');
    expect(
      await formPage.evaluate(() => {
        const ignored = document.querySelector('[data-oe-morph-ignore="keep"]') as
          | (HTMLElement & { __marker?: string })
          | null;
        return ignored?.__marker;
      }),
    ).toBe('ignored-kept');
    expect(
      await formPage.evaluate(() => document.querySelector('form')?.getAttribute('aria-busy')),
    ).toBeNull();

    await formPage.fill('#name', 'Ada');
    await formPage.evaluate(() => window.scrollTo(0, 200));
    await formPage.press('#name', 'Enter');
    await formPage.waitForFunction(
      () => document.querySelector('h1')?.textContent === 'Done',
      undefined,
      { timeout: 5000 },
    );
    expect(new URL(formPage.url()).pathname).toBe('/done');
    expect(
      await formPage.evaluate(() => (window as unknown as { __noReload?: string }).__noReload),
    ).toBe('alive');
    expect(await formPage.evaluate(() => document.activeElement?.tagName)).toMatch(/^(MAIN|H1)$/);
    await formPage.waitForFunction(
      () => document.getElementById('oe-route-announcer')?.textContent?.includes('Done') ?? false,
      undefined,
      { timeout: 3000 },
    );
    expect(await formPage.evaluate(() => window.scrollY)).toBe(0);
    expect(formErrors).toEqual([]);
    await formContext.close();

    // Native no-JS form submission: 422 renders and 303 PRG navigates natively.
    const noJsContext = await browser.newContext({ javaScriptEnabled: false });
    const noJsPage = await noJsContext.newPage();
    await noJsPage.goto(`${base}/form`, { waitUntil: 'load' });
    await noJsPage.click('#submit-btn');
    await noJsPage.waitForSelector('[role="alert"]', { timeout: 5000 });
    expect(await noJsPage.locator('[role="alert"]').textContent()).toBe('Name is required');
    expect(new URL(noJsPage.url()).pathname).toBe('/form');
    await noJsPage.fill('#name', 'Grace');
    await noJsPage.click('#submit-btn');
    await noJsPage.locator('h1', { hasText: 'Done' }).waitFor({ timeout: 5000 });
    expect(new URL(noJsPage.url()).pathname).toBe('/done');
    expect(await noJsPage.locator('h1').textContent()).toBe('Done');
    await noJsContext.close();

    // API ping returns JSON; cross-origin POST is rejected by CSRF; same-origin POST succeeds.
    const ping = await fetch(`${base}/api/ping`);
    expect(ping.status).toBe(200);
    expect(await ping.json()).toEqual({ pong: true, framework: 'openElement' });

    const crossOrigin = await fetch(`${base}/api/ping`, {
      method: 'POST',
      headers: { origin: 'https://evil.example' },
    });
    expect(crossOrigin.status).toBe(403);
    expect(await crossOrigin.text()).toContain('Forbidden');

    const sameOrigin = await fetch(`${base}/api/ping`, {
      method: 'POST',
      headers: { origin: base },
    });
    expect(sameOrigin.status).toBe(200);
    expect(await sameOrigin.json()).toEqual({ pong: true, framework: 'openElement' });

    const missing = await fetch(`${base}/missing`);
    expect(missing.status).toBe(404);
    expect(await missing.text()).toContain('<h1>404</h1>');
  } finally {
    if (server) await server.close();
    await browser.close();
    await removeTempRoot(root);
  }
});
