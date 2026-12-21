import assert from 'node:assert/strict';
import { chromium, firefox, webkit } from 'playwright';

const url = process.argv[2] ?? 'http://localhost:4200/';
for (const engine of [chromium, firefox, webkit]) {
  const browser = await engine.launch();
  try {
    for (const route of ['/', '/javascript']) {
      const routeUrl = new URL(route, url).href;
      const page = await browser.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      let release;
      const gate = new Promise((resolve) => {
        release = resolve;
      });
      // Hold all browser scripts, including content-hashed production entries.
      const script = page.waitForRequest((request) => request.resourceType() === 'script');
      await page.route('**/*', async (route) => {
        if (route.request().resourceType() !== 'script') return route.continue();
        await gate;
        await route.continue();
      });
      await page.goto(routeUrl, { waitUntil: 'commit' });
      await page.waitForSelector('order-jsx');
      await page.waitForSelector('order-tsx');
      await script;
      assert.equal(await page.locator('script:not([src]),style,[style]').count(), 0);
      assert.equal(
        await page.evaluate(() =>
          ['order-jsx', 'order-tsx', 'order-scope'].some((tag) => customElements.get(tag)),
        ),
        false,
      );
      const ssr = await page.evaluate(() => {
        window.originals = {};
        return ['order-jsx', 'order-tsx'].map((tag) => {
          const root = document.querySelector(tag).shadowRoot;
          window.originals[tag] = {
            input: root.querySelector('input[name=quantity]'),
            currency: [...root.querySelector('p').childNodes].find(
              (node) => node.nodeValue === 'CNY',
            ),
          };
          return root.textContent;
        });
      });
      for (const text of ssr) assert.match(text, /Total \(CNY\)/);
      release();
      await page.waitForFunction(
        () =>
          customElements.get('order-jsx') &&
          customElements.get('order-tsx') &&
          customElements.get('order-scope'),
      );
      for (const tag of ['order-jsx', 'order-tsx']) {
        const host = page.locator(tag);
        await page.waitForFunction(
          (tagName) => document.querySelector(tagName).shadowRoot.textContent.includes('CNY'),
          tag,
        );
        assert.equal(await host.locator('output').textContent(), '25');
        assert.equal(
          await host.evaluate(
            (el) => el.shadowRoot.querySelector('slot').assignedElements().length,
          ),
          1,
        );
        await host.locator('input[name=quantity]').fill('2');
        await page.waitForFunction(
          (tagName) =>
            document.querySelector(tagName).shadowRoot.querySelector('output').textContent === '50',
          tag,
        );
        await host.evaluate((el) => {
          const parent = el.parentNode;
          el.remove();
          parent.append(el);
        });
        assert.equal(await host.locator('output').textContent(), '50');
      }
      for (const tag of ['order-jsx', 'order-tsx']) {
        assert.equal(
          await page
            .locator(tag)
            .evaluate(
              (host, tagName) =>
                host.shadowRoot.querySelector('input[name=quantity]') ===
                window.originals[tagName].input,
              tag,
            ),
          true,
        );
      }
      await page.locator('order-jsx').evaluate((host) => {
        window.detachedOrder = host;
        host.remove();
      });
      await page.locator('order-scope').evaluate((host) => {
        host.currency = 'EUR';
      });
      await page.waitForTimeout(100);
      assert.match(await page.evaluate(() => window.detachedOrder.shadowRoot.textContent), /CNY/);
      await page.locator('order-scope').evaluate((host) => host.append(window.detachedOrder));
      for (const tag of ['order-jsx', 'order-tsx'])
        await page.waitForFunction(
          (tagName) => document.querySelector(tagName).shadowRoot.textContent.includes('EUR'),
          tag,
        );
      for (const tag of ['order-jsx', 'order-tsx']) {
        assert.equal(
          await page
            .locator(tag)
            .evaluate(
              (host, tagName) =>
                [...host.shadowRoot.querySelector('p').childNodes].find(
                  (node) => node.nodeValue === 'EUR',
                ) === window.originals[tagName].currency,
              tag,
            ),
          true,
        );
      }
      await Promise.all([
        page.waitForURL(/product=Notebook&quantity=2/),
        page.locator('order-jsx').getByRole('button', { name: 'Submit order' }).click(),
      ]);
      assert.deepEqual(errors, []);
      const noJs = await browser.newContext({ javaScriptEnabled: false });
      const staticPage = await noJs.newPage();
      await staticPage.goto(routeUrl);
      await staticPage.locator('order-jsx').locator('input[name=quantity]').fill('3');
      await Promise.all([
        staticPage.waitForURL(/product=Notebook&quantity=3/),
        staticPage.locator('order-jsx').getByRole('button', { name: 'Submit order' }).click(),
      ]);
      await noJs.close();
      console.log(
        `${engine.name()} ${route}: SSR, claim, context, update, slot, reconnect and native submit passed`,
      );
      await page.close();
    }
  } finally {
    await browser.close();
  }
}
