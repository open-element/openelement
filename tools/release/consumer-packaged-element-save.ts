import { strict as assert } from 'node:assert';
import type { Page } from '@playwright/test';

// Both failures happen after accepting the order. The host must retry the
// same operation, even when the original response is lost during detach.
export function createOrderService() {
  const receipts = new Map<string, { id: string; quantity: number; total: number }>();
  const requests: string[] = [];
  const release = Promise.withResolvers<void>();
  const disconnected = Promise.withResolvers<void>();
  const accepted = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  async function handle(request: Request) {
    const key = request.headers.get('Idempotency-Key');
    if (request.method !== 'POST' || !key) return new Response(null, { status: 400 });
    const { quantity } = await request.json();
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > 5)
      return new Response(null, { status: 422 });
    requests.push(key);
    const saved = receipts.get(key);
    if (saved)
      return saved.quantity === quantity
        ? Response.json(saved)
        : new Response(null, { status: 409 });
    receipts.set(key, { id: 'order-' + (receipts.size + 1), quantity, total: quantity * 25 });
    // Additional orders exercise switching after the server has replied.
    if (receipts.size > 2) return Response.json(receipts.get(key));
    accepted[receipts.size - 1]?.resolve();
    if (receipts.size === 1) {
      await release.promise;
      return new Response(null, { status: 503 });
    }
    if (!request.signal.aborted)
      await new Promise<void>((resolve) =>
        request.signal.addEventListener('abort', () => resolve(), { once: true }),
      );
    disconnected.resolve();
    return new Response(null, { status: 204 });
  }
  return { handle, receipts, requests, release, disconnected, accepted };
}

async function waitFor(promise: Promise<void>, reason: string) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error(reason)), 8000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

type SaveWindow = Window & { saved: unknown[] };
export async function proveOrderSaves(
  page: Page,
  origin: string,
  service: ReturnType<typeof createOrderService>,
) {
  await page.goto(origin + '/shop/edit');
  await page.evaluate(() => {
    const w = window as unknown as SaveWindow;
    w.saved = [];
    document.addEventListener('order-saved', (event) =>
      w.saved.push([
        (event.target as HTMLElement).localName,
        event.bubbles,
        event.composed,
        (event as CustomEvent).detail,
      ]),
    );
  });
  const forms = page.locator('order-form');
  const first = forms.first(),
    second = forms.last();
  const input = first.locator('input');
  await input.fill('6');
  assert.equal(await first.locator('p').textContent(), 'Enter 1 to 5');
  assert(await first.locator('button').isDisabled());
  await input.press('Enter');
  assert.equal(service.requests.length, 0);
  await input.fill('3');
  assert.deepEqual(await page.locator('output').allTextContents(), ['75', '25']);
  await input.press('Enter');
  try {
    await waitFor(service.accepted[0]!.promise, 'first order never arrived');
    assert.equal(await first.locator('p').textContent(), 'Saving');
    assert(await first.locator('button').isDisabled());
    await first.locator('form').evaluate((form) => (form as HTMLFormElement).requestSubmit());
  } finally {
    service.release.resolve();
  }
  await first.getByText('Please retry').waitFor({ timeout: 5000 });
  assert.deepEqual(await page.evaluate(() => (window as unknown as SaveWindow).saved), []);
  await first.getByRole('button', { name: 'Retry' }).click();
  await first.getByText('Saved', { exact: true }).waitFor({ timeout: 5000 });
  assert.equal(service.requests.length, 2);
  assert.equal(service.requests[0], service.requests[1]);
  assert.equal(service.receipts.size, 1);
  await second.locator('input').fill('4');
  await second.getByRole('button', { name: '保存' }).click();
  await waitFor(service.accepted[1]!.promise, 'second order never arrived');
  assert.equal(await second.locator('p').textContent(), '保存中');
  await second.evaluate((el) => {
    const parent = el.parentElement!;
    el.remove();
    parent.append(el);
  });
  await waitFor(service.disconnected.promise, 'disconnect did not cancel save');
  assert.equal(await second.locator('p').textContent(), '请重试');
  assert.equal(await second.locator('input').inputValue(), '4');
  assert.equal(await second.locator('output').textContent(), '100');
  await second.getByRole('button', { name: '重试' }).click();
  await second.getByText('已保存').waitFor({ timeout: 5000 });
  assert.equal(service.requests.length, 4);
  assert.notEqual(service.requests[0], service.requests[2]);
  assert.equal(service.requests[2], service.requests[3]);
  assert.equal(service.receipts.size, 2);
  assert.deepEqual(await page.evaluate(() => (window as unknown as SaveWindow).saved), [
    ['order-form', true, true, { version: 1, id: 'order-1', quantity: 3, total: 75 }],
    ['order-form', true, true, { version: 1, id: 'order-2', quantity: 4, total: 100 }],
  ]);
  await proveLateReceipt(page);
  await proveOrderSwitch(page, origin, service);
  assert.equal(page.url(), origin + '/shop/edit');
  console.log(
    'PASS',
    page.context().browser()?.browserType().name(),
    'four orders, validation, 503, duplicate, disconnect, retry, late receipt and host history',
  );
}

// Unlike a real network abort above, a response already being decoded can
// finish after the next connection has successfully retried the same order.
async function proveLateReceipt(page: Page) {
  const result = await page.evaluate(async () => {
    const element = document.createElement('order-form');
    document.body.append(element);
    const submit = () => element.shadowRoot!.querySelector('form')!.requestSubmit();
    const receipts: string[] = [];
    element.addEventListener('order-saved', (event) =>
      receipts.push((event as CustomEvent).detail.id),
    );
    const original = window.fetch;
    const requests: Request[] = [];
    const deadline = Promise.withResolvers<never>();
    const timer = setTimeout(
      () => deadline.reject(new Error('Timed out waiting for order receipt')),
      5000,
    );
    const decoding = Promise.withResolvers<void>();
    const finish = Promise.withResolvers<void>();
    window.fetch = (input, init) => {
      requests.push(new Request(input, init));
      const first = requests.length === 1;
      const response = Response.json({ id: first ? 'late' : 'current', quantity: 1, total: 25 });
      if (first) {
        const read = response.json.bind(response);
        response.json = async () => {
          const body = await read();
          decoding.resolve();
          await finish.promise;
          return body;
        };
      }
      return Promise.resolve(response);
    };
    try {
      submit();
      await Promise.race([decoding.promise, deadline.promise]);
      element.remove();
      document.body.append(element);
      const saved = new Promise<void>((resolve) =>
        element.addEventListener('order-saved', () => resolve(), { once: true }),
      );
      submit();
      await Promise.race([saved, deadline.promise]);
      finish.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
      return {
        receipts,
        aborted: requests.map((req) => req.signal.aborted),
        keys: requests.map((req) => req.headers.get('Idempotency-Key')),
        state: element.shadowRoot!.querySelector('p')!.textContent,
      };
    } finally {
      finish.resolve();
      clearTimeout(timer);
      window.fetch = original;
      element.remove();
    }
  });
  assert.deepEqual(result.aborted, [true, false]);
  assert(result.keys[0]);
  assert.equal(result.keys[0], result.keys[1]);
  assert.deepEqual(result.receipts, ['current']);
  assert.equal(result.state, 'Saved');
}

// The host maps each order to its own form. History changes select an instance,
// while the component owns the draft, save key and connection lifetime.
async function proveOrderSwitch(
  page: Page,
  origin: string,
  service: ReturnType<typeof createOrderService>,
) {
  const result = await page.evaluate(async () => {
    const host = document.createElement('order-editor');
    const forms = [document.createElement('order-form'), document.createElement('order-form')];
    const events: string[] = [];
    const published: string[] = [];
    host.addEventListener('order-saved', (event) =>
      published.push((event as CustomEvent).detail.id),
    );
    for (const form of forms) {
      form.addEventListener('order-saved', (event) =>
        events.push((event as CustomEvent).detail.id),
      );
    }
    document.body.append(host);
    function show() {
      const index = history.state?.order ?? 0;
      host.replaceChildren(forms[index]!);
      host
        .firstElementChild!.shadowRoot!.querySelector<HTMLElement>('input:enabled,button:enabled')
        ?.focus();
    }
    const original = window.fetch;
    const decoding = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const timeout = Promise.withResolvers<never>();
    const timer = setTimeout(() => timeout.reject(Error('Order switch timed out')), 6000);
    window.fetch = async (url, options) => {
      window.fetch = original;
      const response = await original(url, options);
      const read = response.json.bind(response);
      response.json = async () => {
        const body = await read();
        decoding.resolve();
        await release.promise;
        return body;
      };
      return response;
    };
    const submit = (index: number, quantity?: string) => {
      const root = forms[index]!.shadowRoot!;
      const input = root.querySelector('input')!;
      if (quantity) {
        input.value = quantity;
        input.dispatchEvent(new Event('input'));
      }
      root.querySelector('form')!.requestSubmit();
    };
    const saved = (index: number) =>
      new Promise<void>((resolve) =>
        forms[index]!.addEventListener('order-saved', () => resolve(), { once: true }),
      );
    const move = async (delta: number) => {
      const changed = new Promise<void>((resolve) =>
        window.addEventListener(
          'popstate',
          () => {
            show();
            resolve();
          },
          { once: true },
        ),
      );
      history.go(delta);
      await Promise.race([changed, timeout.promise]);
    };
    const snapshot = () => {
      const root = host.firstElementChild!.shadowRoot!;
      return [
        location.search,
        root.querySelector('input')!.value,
        root.querySelector('output')!.textContent,
        root.querySelector('p')!.textContent,
      ];
    };
    try {
      show();
      submit(0, '2');
      await Promise.race([decoding.promise, timeout.promise]);
      history.pushState({ order: 1 }, '', '?order=next');
      show();
      const focused = forms[1]!.shadowRoot!.activeElement?.localName;
      const initial = snapshot();
      const next = saved(1);
      submit(1, '5');
      await Promise.race([next, timeout.promise]);
      release.resolve();
      await new Promise((resolve) => setTimeout(resolve, 0));
      // The old form is detached. Its event cannot bubble to the host, so
      // check the form itself before a stale success can disable the retry.
      if (events.length !== 1 || events[0] !== 'order-4')
        throw Error('Unexpected receipt while showing the next order: ' + events.join(','));
      const current = snapshot();
      await move(-1);
      const restored = snapshot();
      const retryFocus = forms[0]!.shadowRoot!.activeElement?.localName;
      const retry = saved(0);
      submit(0);
      await Promise.race([retry, timeout.promise]);
      await move(1);
      const forward = snapshot();
      await move(-1);
      return {
        focused,
        retryFocus,
        initial,
        current,
        restored,
        forward,
        events,
        published,
        final: snapshot(),
      };
    } finally {
      release.resolve();
      window.fetch = original;
      clearTimeout(timer);
      host.remove();
    }
  });
  assert.equal(page.url(), origin + '/shop/edit');
  assert.deepEqual(result, {
    focused: 'input',
    retryFocus: 'button',
    initial: ['?order=next', '1', '25', ''],
    current: ['?order=next', '5', '125', 'Saved'],
    restored: ['', '2', '50', 'Please retry'],
    forward: ['?order=next', '5', '125', 'Saved'],
    events: ['order-4', 'order-3'],
    published: ['order-4', 'order-3'],
    final: ['', '2', '50', 'Saved'],
  });
  assert.equal(service.receipts.size, 4);
  assert.equal(service.requests.length, 7);
  assert.notEqual(service.requests[4], service.requests[5]);
  assert.equal(service.requests[4], service.requests[6]);
}
