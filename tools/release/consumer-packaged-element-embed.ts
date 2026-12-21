import { strict as assert } from 'node:assert';
import { createOrderService, proveOrderSaves } from './consumer-packaged-element-save.ts';
import type { Page } from '@playwright/test';
import type { buildOrderHosts } from './consumer-packaged-element-orders.ts';

type OrderWindow = Window & { calls: number[]; loadOrder(url: string): Promise<unknown> };

// Use another loopback port so module, chunk and theme requests cross origins.
// Only trusted fixture HTML from the installed SSR producers enters the fragment.
export async function proveOrderEmbed(
  page: Page,
  base: string,
  orders: Awaited<ReturnType<typeof buildOrderHosts>>,
  serve: typeof import('../../packages/router/src/internal/node-http.ts').serveFetch,
) {
  const stop = orders.fragment.indexOf('</button>');
  assert(stop > 0);
  const prefix = orders.fragment.slice(0, stop);
  const cancelled = Promise.withResolvers<void>();
  const service = createOrderService();
  const server = serve({
    hostname: '127.0.0.1',
    port: 0,
    handler: (request) => {
      const path = new URL(request.url).pathname;
      if (path === '/orders') return service.handle(request);
      if (path === '/shop/edit')
        return Promise.resolve(
          new Response(
            `<!doctype html><meta charset="utf-8">
<script type="module" src="${base}${orders.original.script}"></script>
<order-editor><order-form>Notebook · 25</order-form></order-editor>
<order-editor><order-form locale="zh">笔记本 · 25</order-form></order-editor>`,
            { headers: { 'content-type': 'text/html' } },
          ),
        );
      if (path === '/partial') {
        return Promise.resolve(
          new Response(
            new ReadableStream({
              start(controller) {
                controller.enqueue(new TextEncoder().encode(prefix));
              },
              cancel() {
                cancelled.resolve();
              },
            }),
            { headers: { 'content-type': 'text/html' } },
          ),
        );
      }
      if (path === '/shop/embed') {
        const entry =
          new URL(request.url).searchParams.get('release') === '1.1.0'
            ? orders.upgrade
            : orders.original;
        return Promise.resolve(
          new Response(
            `<!doctype html>
<link rel="stylesheet" href="${base}${entry.stylesheet}">
<script type="module" src="${base}${entry.script}"></script>
<order-editor><order-quantity quantity="2">Cart: 2</order-quantity></order-editor>
<order-editor><order-quantity quantity="5">Quote: 5</order-quantity></order-editor>`,
            { headers: { 'content-type': 'text/html' } },
          ),
        );
      }
      if (path === '/complete') return Promise.resolve(new Response(orders.fragment));
      return Promise.resolve(
        new Response(
          `<!doctype html><link rel="stylesheet" href="${base}${orders.original.stylesheet}">
 <script>window.loadOrder = url => import(url)</script>
 <style>button{display:none}main{--order-ink:rgb(15, 80, 130)}</style><main>${orders.fragment}</main>`,
          { headers: { 'content-type': 'text/html' } },
        ),
      );
    },
  });
  try {
    await new Promise<void>((resolve) => server.once('listening', resolve));
    const address = server.address();
    assert(address && typeof address === 'object');
    const origin = 'http://127.0.0.1:' + address.port;
    assert.notEqual(orders.original.script, orders.upgrade.script);
    for (const release of ['1.0.0', '1.1.0', '1.0.0']) {
      await page.goto(origin + '/shop/embed?release=' + release);
      const buttons = page.locator('button');
      const label = release === '1.1.0' ? 'Add one' : 'Add';
      assert.deepEqual(await buttons.allTextContents(), [label, label]);
      await page.evaluate(() => {
        const w = window as unknown as OrderWindow;
        w.calls = [];
        document.addEventListener('quantity-change', (e) =>
          w.calls.push((e as CustomEvent).detail),
        );
      });
      await buttons.first().click();
      assert.deepEqual(await page.locator('output').allTextContents(), ['3', '5']);
      await buttons.last().click();
      assert.deepEqual(await page.locator('output').allTextContents(), ['3', '6']);
      assert.deepEqual(await page.evaluate(() => (window as unknown as OrderWindow).calls), [3, 6]);
    }
    await proveOrderSaves(page, origin, service);
    await page.goto(origin + '/shop/orders/42');
    // The same valid module bytes must not execute without a CORS grant.
    const url = base + orders.original.script;
    const denied = url + '?deny-cors';
    const resource = await page.request.get(denied);
    assert.equal(resource.status(), 200);
    assert.equal(resource.headers()['access-control-allow-origin'], undefined);
    assert.deepEqual(await resource.body(), await (await page.request.get(url)).body());
    // Import from the page's own script. WebKit automation can otherwise
    // evaluate a dynamic import without sending the page's Origin.
    const missing = page.waitForResponse(base + 'missing.js');
    for (const src of [denied, base + 'missing.js']) {
      assert(
        await page.evaluate(async (src) => {
          try {
            await (window as unknown as OrderWindow).loadOrder(src);
            return false;
          } catch {
            return !customElements.get('order-quantity') && !customElements.get('order-editor');
          }
        }, src),
        src,
      );
      assert(await page.locator('order-quantity output').isVisible());
    }
    assert.equal((await missing).status(), 404);
    const button = page.locator('order-quantity button');
    assert.equal(await page.locator('output').textContent(), '2');
    const prior = await button.elementHandle();
    assert(prior);
    await page.evaluate(async (url) => {
      const w = window as unknown as OrderWindow;
      w.calls = [];
      document.addEventListener('quantity-change', (e) => w.calls.push((e as CustomEvent).detail));
      await w.loadOrder(url);
      await w.loadOrder(url);
    }, url);
    assert(
      await prior.evaluate(
        (el) =>
          el === document.querySelector('order-quantity')?.shadowRoot?.querySelector('button'),
      ),
    );
    await button.click();
    assert.equal(await page.locator('output').textContent(), '3');
    const image = await button.evaluate((el) => {
      const style = getComputedStyle(el);
      return [style.color, style.backgroundImage];
    });
    assert.equal(image[0], 'rgb(15, 80, 130)');
    assert(image[1]?.includes(base + 'assets/'), image[1]);
    assert(
      await page.evaluate(async (css) => {
        const icon = new Image();
        icon.src = css.slice(5, -2);
        await icon.decode();
        return icon.naturalWidth > 0;
      }, image[1]),
    );
    // A second evaluation or a different release must leave all existing
    // definitions intact. Check the original button again after both.
    for (const src of [url + '?duplicate', base + orders.upgrade.script]) {
      assert(
        await page.evaluate(async (src) => {
          const tags = ['order-quantity', 'order-editor', 'order-form'];
          const original = tags.map((tag) => customElements.get(tag));
          try {
            await (window as unknown as OrderWindow).loadOrder(src);
            return false;
          } catch (error) {
            return (
              error instanceof DOMException &&
              error.name === 'NotSupportedError' &&
              tags.every((tag, i) => !!original[i] && customElements.get(tag) === original[i])
            );
          }
        }, src),
        src,
      );
    }
    assert.equal(await button.textContent(), 'Add');
    const received = await page.evaluate(async (length) => {
      const abort = new AbortController();
      const response = await fetch('/partial', {
        signal: AbortSignal.any([abort.signal, AbortSignal.timeout(8000)]),
      });
      const reader = response.body!.getReader();
      let text = '';
      const decoder = new TextDecoder();
      while (text.length < length) {
        const chunk = await reader.read();
        if (chunk.done) throw new Error('Expected a stalled order fragment');
        text += decoder.decode(chunk.value, { stream: true });
      }
      abort.abort();
      return text;
    }, prefix.length);
    assert.equal(received, prefix);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(
        () => reject(new Error('Order fragment stream not cancelled')),
        8000,
      );
      void cancelled.promise.then(() => {
        clearTimeout(timer);
        resolve();
      });
    });
    await prior.click();
    assert.equal(await page.locator('output').textContent(), '4');
    assert(
      await page.evaluate(async () => {
        const fragment = await (await fetch('/complete')).text();
        const frame = document.createElement('div');
        frame.setHTMLUnsafe(fragment);
        const editor = frame.firstElementChild!;
        const quantity = editor.querySelector('order-quantity')!;
        const add = quantity.shadowRoot?.querySelector('button');
        const main = document.querySelector('main')!;
        main.replaceChildren(editor);
        editor.remove();
        add?.click();
        main.append(editor);
        return (
          !!add &&
          add === quantity.shadowRoot?.querySelector('button') &&
          editor.shadowRoot?.querySelectorAll('article').length === 1
        );
      }),
    );
    await button.click();
    assert.equal(await page.locator('output').textContent(), '3');
    assert.deepEqual(
      await page.evaluate(() => (window as unknown as OrderWindow).calls),
      [3, 4, 3],
    );
    console.log(
      'PASS',
      page.context().browser()?.browserType().name(),
      'cross-origin order controls, CORS denial, URL rollback, global collisions, abort and registered fragment retry',
    );
  } finally {
    server.closeAllConnections();
    await new Promise<void>((resolve, reject) =>
      server.close((error) => (error ? reject(error) : resolve())),
    );
  }
}

// The two class exports have the same internal tag and distinct visible labels.
// Keep both under application-specific hosts without taking over the global tag.
export async function proveOrderScopes(page: Page, origin: string) {
  const engine = page.context().browser()!.browserType().name();
  for (const occupied of [false, true]) {
    await page.goto(origin + '/scopes.html' + (occupied ? '?occupied' : ''));
    const result = await page.evaluate((occupied) => {
      const tag = 'order-quantity';
      const { controls, existingQuantity } = window as unknown as {
        controls: CustomElementConstructor[];
        existingQuantity?: CustomElementConstructor;
      };
      if (
        !controls ||
        controls[0] === controls[1] ||
        Boolean(existingQuantity) !== occupied ||
        customElements.get(tag) !== existingQuantity
      )
        throw Error('Importing two constructors must preserve the global registry');
      const hosts = Array.from(document.querySelectorAll('shop-cart,shop-quote'));
      if (!('customElementRegistry' in ShadowRoot.prototype))
        return hosts.map((host) => host.textContent);
      return hosts.map((host, index) => {
        const registry = new CustomElementRegistry();
        const local = controls[index]!;
        registry.define(tag, local);
        const root = host.attachShadow({ mode: 'open', customElementRegistry: registry });
        root.innerHTML =
          '<order-quantity quantity="' + (index === 0 ? 2 : 5) + '"></order-quantity>';
        const child = root.firstElementChild!;
        if (
          child.constructor !== local ||
          root.customElementRegistry !== registry ||
          customElements.get(tag) !== existingQuantity
        )
          throw Error('Wrong order quantity registry');
        return child.shadowRoot?.querySelector('button')?.textContent;
      });
    }, occupied);
    if (!(await page.evaluate(() => 'customElementRegistry' in ShadowRoot.prototype))) {
      assert(engine !== 'chromium' && !(engine === 'webkit' && process.platform === 'darwin'));
      assert.deepEqual(result, ['Cart quantity: 2', 'Quote quantity: 5']);
      assert.equal(await page.locator('order-quantity').count(), 0);
      console.log('PASS', engine, 'order controls fallback, global occupied:', occupied);
      continue;
    }
    assert.deepEqual(result, ['Add', 'Add one']);
    const outputs = page.locator('output');
    await page.locator('shop-cart button').click();
    assert.deepEqual(await outputs.allTextContents(), ['3', '5']);
    await page.locator('shop-quote button').click();
    assert.deepEqual(await outputs.allTextContents(), ['3', '6']);
    assert(
      await page.evaluate(() => {
        for (const host of document.querySelectorAll('shop-cart,shop-quote')) {
          const root = host.shadowRoot!;
          const child = root.firstElementChild!;
          const button = child.shadowRoot!.querySelector('button')!;
          const next = host.nextSibling;
          const parent = host.parentNode!;
          host.remove();
          button.click();
          parent.insertBefore(host, next);
          if (
            child !== root.firstElementChild ||
            child.shadowRoot?.querySelector('button') !== button ||
            child.constructor !== root.customElementRegistry?.get('order-quantity')
          )
            return false;
        }
        return true;
      }),
    );
    assert.deepEqual(await outputs.allTextContents(), ['3', '6']);
    await page.locator('shop-cart button').click();
    await page.locator('shop-quote button').click();
    assert.deepEqual(await outputs.allTextContents(), ['4', '7']);
    console.log(
      'PASS',
      engine,
      'scoped order controls 1.0.0 and 1.1.0, global occupied:',
      occupied,
    );
  }
}
