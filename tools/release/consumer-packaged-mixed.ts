/** Exercise both ownership directions using separate compiler and app installs. */
import { strict as assert } from 'node:assert';
import { readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, firefox, webkit, type Page } from '@playwright/test';
import { guardLitDefinitions } from './consumer-packaged-lit.ts';
import {
  exerciseServer,
  editConsumerSource,
  npmServerScript,
  pollDevPage,
} from './consumer-packaged-server.ts';
import { assertRouterPeersAbsent, runConsumerOrThrow } from './consumer-packaged-process.ts';

async function addOne(page: Page) {
  const heading = page.locator('h2');
  const before = Number((await heading.innerText()).split(' ')[1]);
  const events = await page.evaluate(() => document.body.dataset.updates ?? '');
  await page.getByRole('button', { name: 'Add one' }).click();
  await page.getByText('Total: ' + (before + 1) * 10, { exact: true }).waitFor();
  assert.equal(await heading.innerText(), 'Draft ' + (before + 1));
  assert.equal(await page.locator('order-quantity').getAttribute('quantity'), String(before + 1));
  assert.equal(
    await page.evaluate(() => document.body.dataset.updates),
    events + ',' + (before + 1),
  );
}

async function resetQuantity(page: Page) {
  const url = page.url();
  const events = await page.evaluate(() => document.body.dataset.updates);
  await page.getByRole('link', { name: 'Reset to one' }).click();
  await page.getByText('Total: 10', { exact: true }).waitFor();
  assert.equal(page.url(), url);
  assert.equal(await page.locator('h2').innerText(), 'Draft 1');
  assert.equal(await page.locator('order-quantity').getAttribute('quantity'), '1');
  assert.equal(await page.evaluate(() => document.body.dataset.updates), events);
  await addOne(page);
}

// Use fresh Node processes so a renderer loaded by a previous route cannot hide a dependency.
async function verifyFirstRequest(cwd: string) {
  for (const path of ['/native/2', '/lit/2', '/2']) {
    await runConsumerOrThrow(
      'node',
      [
        '--input-type=module',
        '-e',
        `
   import {registerHooks} from 'node:module';
   import assert from 'node:assert/strict';
   const loaded = new Set();
   registerHooks({load(url,ctx,next){loaded.add(url);return next(url,ctx)}});
   const {default:handler}=await import('./dist/server/index.js');
   const path=process.argv[1];
   const response=await handler({req:new Request('http://localhost'+path)});
   assert.equal(response.status,200);
   assert.match(await response.text(),/shadowrootmode/);
   const has=name=>[...loaded].some(url=>url.includes('/node_modules/'+name+'/'));
   assert.equal(has('@openelement/element'),path!=='/lit/2',path+' Element');
   assert.equal(has('@lit-labs/ssr'),path!=='/native/2',path+' Lit SSR');
   assert.equal(has('lit'),path!=='/native/2',path+' Lit');
 `,
        path,
      ],
      cwd,
    );
  }
}

async function verifyEdits(cwd: string, base: string, page: Page) {
  page.setDefaultTimeout(10000);
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  for (const [file, path, before, after] of [
    ['total.js', '/lit/2', 'Total:', 'Updated total:'],
    ['lines.js', '/2', 'Notebooks', 'Updated books'],
  ] as const) {
    // SSR text and Vite's websocket can both arrive before Lit
    // upgrades. Exercise each page before changing the template on disk again.
    const verifyInteractive = async (label: string, price = 10) => {
      const total = file === 'total.js' ? label : 'Total:';
      if (file === 'lines.js') await page.getByText(label, { exact: true }).waitFor();
      await page.getByText(total + ' ' + price * 2, { exact: true }).waitFor();
      await page
        .locator(file === 'total.js' ? 'quote-total:defined' : 'order-quantity:defined')
        .waitFor({ state: 'attached' });
      await page.getByText('Add one', { exact: true }).filter({ visible: true }).click();
      await page.getByText(total + ' ' + price * 3, { exact: true }).waitFor();
      assert.equal(page.url(), base + path);
    };
    await page.goto(base + path);
    await verifyInteractive(before);
    const pathOnDisk = join(cwd, file);
    const original = await readFile(pathOnDisk, 'utf8');
    assert(original.includes(before) && !original.includes(after));
    const save = async (source: string, target = pathOnDisk, listener = page) => {
      // Replace the complete module in one filesystem event, like an editor save.
      const scratch = target + '.tmp';
      await writeFile(scratch, source);
      await Promise.all([listener.waitForEvent('load'), rename(scratch, target)]);
    };
    await save(original.replace(before, after));
    await verifyInteractive(after);
    await pollDevPage(base, path, { present: [after] }, file + ' edit', 6000);
    await save(original);
    await verifyInteractive(before);
    await pollDevPage(base, path, { present: [before], absent: [after] }, file + ' restore', 6000);

    // Another connected tab receives Vite's reload while this entry is pending.
    // Without it Vite can buffer a reload that masks stale dynamic values.
    const other = await page.context().newPage();
    other.on('pageerror', (error) => errors.push(error.message));
    await other.goto(base + '/native/2');
    const priceFile = join(cwd, 'price.js');
    const priceSource = await readFile(priceFile, 'utf8');
    const repriced = original.replace(
      'this.quantity * unitPrice',
      'this.quantity * (unitPrice + 2)',
    );
    assert.notEqual(repriced, original);
    for (const [target, restore, label, price, edits] of [
      [pathOnDisk, original, after, 10, [[original.replace(before, after), after]]],
      [pathOnDisk, original, before, 12, [[repriced, '24<']]],
      [
        priceFile,
        priceSource,
        before,
        14,
        [
          [priceSource.replace('10', '12'), '24<'],
          [priceSource.replace('10', '14'), '28<'],
        ],
      ],
    ] as const) {
      await page.goto('about:blank');
      // Hold both imports again on the retry so the second save precedes the socket.
      let release: (() => void) | undefined;
      try {
        for (const [index, [source, marker]] of edits.entries()) {
          const gate = Promise.withResolvers<void>();
          const pending = (url: URL) =>
            url.pathname === '/' + file || url.pathname === '/@vite/client';
          await page.route(
            pending,
            async (route) => {
              await gate.promise;
              await route.continue();
            },
            { times: 2 },
          );
          const requested = page.waitForRequest(
            (request) => new URL(request.url()).pathname === '/' + file,
          );
          const resume = release;
          release = gate.resolve;
          if (resume) resume();
          else await page.goto(base + path, { waitUntil: 'commit' });
          await requested;
          await page.getByText(index === 0 ? 'Total: 20' : 'Total: 24', { exact: true }).waitFor();
          assert.equal(
            await page
              .locator('quote-total:defined,quote-lines:defined,order-quantity:defined')
              .count(),
            0,
          );
          // Only the other tab can acknowledge this save while both imports are held.
          await save(source, target, other);
          await pollDevPage(base, path, { present: [marker] }, file + ' pending edit', 6000);
        }
      } finally {
        release?.();
      }
      await verifyInteractive(label, price);
      assert.equal(await page.evaluate(() => history.state?.quoteRetry), undefined);
      await Promise.all([other.waitForEvent('load'), save(restore, target)]);
      await verifyInteractive(before);
      await pollDevPage(
        base,
        path,
        { present: [before], absent: [edits[0][1]] },
        file + ' pending restore',
        6000,
      );
    }
    await other.close();

    // A persistent mismatch must leave the original links usable after one retry.
    let documents = 0;
    await page.route(
      base + path,
      async (route) => {
        documents++;
        const response = await route.fetch();
        const body = (await response.text()).replace(
          'data-quote-template="',
          'data-quote-template="stale-',
        );
        await route.fulfill({ response, body });
      },
      { times: 3 },
    );
    await page.goto('about:blank');
    await page.goto(base + path, { waitUntil: 'commit' });
    await page.waitForFunction(
      () =>
        (performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming)?.type ===
          'reload' &&
        document.readyState === 'complete' &&
        history.state === null,
    );
    assert.equal(await page.locator('quote-total:defined,quote-lines:defined').count(), 0);
    await page.getByText('Add one', { exact: true }).filter({ visible: true }).click();
    await page.waitForURL(base + path.replace('/2', '/3'));
    assert.equal(documents, 2);
    await page.unroute(base + path);
  }
  assert.deepEqual(errors, []);
  await page.close();
}

async function verifyRoutes(base: string, dev: boolean) {
  let mixedEntry = '';
  const redirect = await fetch(base + '/new', { redirect: 'manual' });
  assert.equal(redirect.status, 303);
  assert.equal(redirect.headers.get('location'), '/1');
  const entries = new Set<string>();
  for (const path of ['/native/2', '/lit/2', '/2']) {
    const url = base + path;
    const response = await fetch(url);
    assert.equal(response.status, 200);
    const source = await response.text();
    assert.match(source, /shadowrootmode/);
    const scripts = [...source.matchAll(/<script type="module" src="([^"]+)"/g)];
    assert.equal(scripts.length, 1);
    entries.add(scripts[0]![1]!);
    assert.equal(source.includes('data-quote-template='), dev && path !== '/native/2');
    assert.equal(source.includes('src="/@vite/client"'), dev && path !== '/native/2');
    if (path === '/2') mixedEntry = new URL(scripts[0]![1]!, url).pathname;
    const head = await fetch(url, { method: 'HEAD' });
    assert.equal(head.status, 200);
    assert.equal(head.headers.get('content-type'), response.headers.get('content-type'));
    assert.equal(await head.text(), '');
    for (const method of ['POST', 'DELETE']) {
      const denied = await fetch(url, { method });
      assert.equal(denied.status, 405);
      assert.equal(denied.headers.get('allow'), 'GET, HEAD');
    }
    const failure = await fetch(url + '?unavailable');
    assert.equal(failure.status, 500);
    const message = await failure.text();
    assert.match(message, /Quote unavailable/);
    assert.doesNotMatch(message, /private price|<script/);
  }
  assert.equal(entries.size, 3);
  for (const path of ['/native/100', '/lit/0', '/not-a-number', '/missing/path']) {
    const missing = await fetch(base + path);
    assert.equal(missing.status, 404);
    assert.equal(await missing.text(), 'Quote not found');
  }
  assert(mixedEntry);
  return mixedEntry;
}

async function verifySingle(page: Page, base: string, kind: 'native' | 'lit') {
  page.setDefaultTimeout(6000);
  const scripts: Promise<string>[] = [];
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('response', (response) => {
    if (response.ok() && response.request().resourceType() === 'script')
      scripts.push(response.text());
  });
  const url = base + '/' + kind + '/2';
  await page.goto(url);
  const native = kind === 'native';
  await page
    .locator(native ? 'order-quantity:defined' : 'quote-total:defined')
    .waitFor({ state: 'attached' });
  const title = page.locator('h2');
  assert.equal(await title.innerText(), 'Total: 20');
  await page.getByText('Add one', { exact: true }).filter({ visible: true }).click();
  await page.getByText('Total: 30', { exact: true }).waitFor();
  await page.getByText('Add one', { exact: true }).filter({ visible: true }).click();
  await page.getByText('Total: 40', { exact: true }).waitFor();
  assert.equal(page.url(), url);
  assert.deepEqual(
    await page.evaluate(() =>
      ['order-editor', 'order-quantity', 'quote-total', 'quote-lines'].map(
        (tag) => !!customElements.get(tag),
      ),
    ),
    native ? [true, true, false, false] : [false, false, true, false],
  );
  const js = (await Promise.all(scripts)).join('\n');
  assert.equal(js.includes('litHtmlVersions'), !native);
  assert.equal(js.includes('order-quantity'), native);
  assert.deepEqual(errors, []);
  await page.close();
}

async function trackUpdates(page: Page) {
  await page.addInitScript(() => {
    document.addEventListener('quote-updated', (event) => {
      document.body.dataset.updates =
        (document.body.dataset.updates ?? '') + ',' + (event as CustomEvent).detail;
    });
  });
}

async function verifyComparison(page: Page, base: string) {
  page.setDefaultTimeout(6000);
  const errors: string[] = [];
  const documents: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('request', (request) => {
    if (request.resourceType() === 'document') documents.push(request.url());
  });
  await trackUpdates(page);
  await page.goto(base + '/2?live');
  await page.locator('#compare a[aria-current="page"]').waitFor();
  await page.locator('order-quantity:defined').waitFor({ state: 'attached' });
  const original = await page.locator('order-quantity button').elementHandle();
  assert(original);
  await addOne(page);
  // WebKit's locator auto-wait treats Navigation API traversal as a pending
  // document load. Use the live document and real pointer input throughout.
  const click = async (target: 'compare' | 'add' | 'lit') => {
    const point = await page.evaluate((which) => {
      const element =
        which === 'add'
          ? document
              .querySelector('quote-lines')!
              .shadowRoot!.querySelector('order-quantity')!
              .shadowRoot!.querySelector('button')!
          : document.querySelector(which === 'compare' ? 'a[href="/4?live"]' : 'a[href="/lit/4"]')!;
      const { x, y, width, height } = element.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2 };
    }, target);
    await page.mouse.click(point.x, point.y);
  };
  await click('compare');
  async function check(quantity: number) {
    await page.waitForFunction((url) => location.href === url, base + '/' + quantity + '?live');
    assert.deepEqual(documents, [base + '/2?live']);
    const state = await page.evaluate((button) => {
      const lines = document.querySelector('quote-lines')!.shadowRoot!;
      const control = lines.querySelector('order-quantity')!;
      return {
        same: control.shadowRoot!.querySelector('button') === button,
        heading: document.querySelector('order-editor')!.shadowRoot!.querySelector('h2')!
          .textContent,
        total: lines.querySelector('p')!.textContent,
        quantity: control.getAttribute('quantity'),
        lit: document.querySelector('[data-prefix="/lit/"]')!.getAttribute('href'),
        current: document.querySelector('#compare a[aria-current="page"]')!.textContent,
      };
    }, original);
    assert.deepEqual(state, {
      same: true,
      heading: 'Draft ' + quantity,
      total: 'Total: ' + quantity * 10,
      quantity: String(quantity),
      lit: '/lit/' + quantity,
      current: 'Compare ' + quantity,
    });
    await click('add');
    await page.waitForFunction(
      (n) =>
        document.querySelector('quote-lines')!.shadowRoot!.querySelector('p')!.textContent ===
        'Total: ' + (n + 1) * 10,
      quantity,
    );
  }
  await check(4);
  for (let i = 0; i < 2; i++) {
    await page.evaluate(() => history.back());
    await check(2);
    await page.evaluate(() => history.forward());
    await check(4);
  }
  assert.equal(await page.evaluate(() => document.body.dataset.updates), ',3,5,3,5,3,5');
  await click('lit');
  await page.waitForURL(base + '/lit/4');
  await page.locator('quote-total:defined').waitFor({ state: 'attached' });
  assert.deepEqual(documents, [base + '/2?live', base + '/lit/4']);
  // A browser without URLPattern must still be able to follow both links.
  await page.addInitScript(() => Object.defineProperty(window, 'URLPattern', { value: undefined }));
  await page.goto(base + '/2?live');
  await page.locator('order-quantity:defined').waitFor({ state: 'attached' });
  await page.getByRole('link', { name: 'Compare 4' }).click();
  await page.waitForURL(base + '/4?live');
  await page.getByText('Total: 40', { exact: true }).waitFor();
  assert.deepEqual(documents.slice(2), [base + '/2?live', base + '/4?live']);
  await addOne(page);
  assert.deepEqual(errors, []);
  await page.close();
}

async function verifyStreaming(page: Page, base: string) {
  const url = base + '/stream/2';
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await page.goto(url, { waitUntil: 'commit' });
  const first = page.locator('order-editor');
  const second = page.locator('quote-total');
  // WebKit's locator click can wait for navigation completion.
  const box = await first.locator('button').boundingBox();
  assert(box);
  await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await first.getByText('Total: 30').waitFor();
  assert.equal(await second.count(), 0, 'first quote should work before the second arrives');
  await page.waitForLoadState('load');
  await second.locator('a').click();
  await second.getByText('Total: 30').waitFor();
  assert.equal(await first.locator('h2').innerText(), 'Total: 30');
  assert.equal(page.url(), url);

  for (const [suffix, tag, control] of [
    ['?repeat', 'order-editor', 'button'],
    ['?repeat=lit', 'quote-total', 'a'],
  ] as const) {
    await page.goto(url + suffix, { waitUntil: 'commit' });
    const hosts = page.locator(tag);
    await page.waitForFunction((name) => !!customElements.get(name), tag, { polling: 25 });
    const firstControl = await hosts.first().locator(control).boundingBox();
    assert(firstControl);
    await page.mouse.click(
      firstControl.x + firstControl.width / 2,
      firstControl.y + firstControl.height / 2,
    );
    await hosts.first().getByText('Total: 30').waitFor();
    assert.equal(await hosts.count(), 1);
    await page.waitForLoadState('load');
    await hosts.nth(1).locator(control).click();
    await hosts.nth(1).getByText('Total: 30').waitFor();
    assert.equal(await hosts.first().locator('h2').innerText(), 'Total: 30');
    assert.equal(await page.locator('template,[defer-hydration]').count(), 0);
    assert.equal(page.url(), url + suffix);
  }
  assert.deepEqual(errors, []);
  await page.close();
}

async function verifyStreamLinks(page: Page, base: string) {
  const links = page.getByRole('link', { name: 'Add one' });
  for (const [suffix, first, last] of [
    ['', 'native', 'lit'],
    ['?repeat', 'native', 'native'],
    ['?repeat=lit', 'lit', 'lit'],
  ] as const) {
    const url = base + '/stream/2' + suffix;
    await page.goto(url, { waitUntil: 'commit' });
    const box = await links.first().boundingBox();
    assert(box);
    assert.equal(await links.count(), 1, 'the first link works before the tail');
    await page.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
    await page.waitForURL(base + '/' + first + '/3');
    await page.getByText('Total: 30', { exact: true }).waitFor();

    await page.goto(url);
    assert.equal(await links.count(), 2);
    await links.last().click();
    await page.waitForURL(base + '/' + last + '/3');
    await page.getByText('Total: 30', { exact: true }).waitFor();
  }
}

async function verify(base: string, devRoot?: string) {
  const mixedEntry = await verifyRoutes(base, !!devRoot);
  for (const engine of [chromium, firefox, webkit]) {
    await using browser = await engine.launch();
    await verifyComparison(await browser.newPage(), base);
    await verifyStreaming(await browser.newPage(), base);
    const offline = await browser.newPage({ javaScriptEnabled: false });
    offline.setDefaultTimeout(6000);
    await verifyStreamLinks(offline, base);
    for (const kind of ['native', 'lit'] as const) {
      await offline.goto(base + '/' + kind + '/2');
      await offline.getByRole('link', { name: 'Add one' }).click();
      await offline.getByText('Total: 30', { exact: true }).waitFor();
      assert.equal(offline.url(), base + '/' + kind + '/3');
      await verifySingle(await browser.newPage(), base, kind);
    }
    await offline.goto(base + '/');
    assert.equal(await offline.locator('h2').innerText(), 'Draft 2');
    await offline.getByRole('link', { name: 'Add one' }).click();
    await offline.getByText('Total: 30', { exact: true }).waitFor();
    await offline.getByRole('link', { name: 'Reset to one' }).click();
    await offline.getByText('Total: 10', { exact: true }).waitFor();
    assert.equal(offline.url(), base + '/1');
    await offline.getByRole('link', { name: 'Compare 4' }).click();
    await offline.getByText('Total: 40', { exact: true }).waitFor();
    assert.equal(offline.url(), base + '/4?live');
    for (const suffix of ['', '?native']) {
      const page = await browser.newPage();
      page.setDefaultTimeout(6000);
      const errors: string[] = [];
      page.on('pageerror', (e) => errors.push(e.message));
      await trackUpdates(page);
      const gate = Promise.withResolvers<void>();
      const entry = (url: URL) => url.pathname === mixedEntry;
      const requested = page.waitForRequest((request) => entry(new URL(request.url())));
      await page.route(entry, async (route) => {
        await gate.promise;
        await route.continue();
      });
      await page.goto(base + '/2' + suffix, { waitUntil: 'commit' });
      const title = await page.locator('h2').elementHandle();
      const item = await page.locator('h3').elementHandle();
      await requested;
      assert.equal(await page.getByRole('link', { name: 'Add one' }).getAttribute('href'), '/3');
      assert.equal(await page.getByRole('button', { name: 'Add one' }).count(), 0);
      gate.resolve();
      await page.locator('quote-lines:defined').waitFor({ state: 'attached' });
      await page.locator('order-editor:defined').waitFor({ state: 'attached' });
      // Document rules must not hide either renderer's shadow contents.
      await page.addStyleTag({ content: 'h2,h3,button {display:none !important}' });
      assert(await page.locator('h2').isVisible());
      assert(await page.locator('h3').isVisible());
      const button = await page.locator('order-quantity button').elementHandle();
      await addOne(page);
      await resetQuantity(page);
      await page.unroute(entry);
      for (let i = 0; i < 2; i++) {
        await page.locator('order-editor').evaluate((host) => {
          host.remove();
          document.body.prepend(host);
        });
        await addOne(page);
      }
      await resetQuantity(page);
      for (const node of [title, item, button]) {
        assert(node);
        assert(await node.evaluate((el) => el.isConnected));
      }
      assert(await page.locator('#lines').evaluate((el) => el.assignedSlot !== null));
      await page.getByRole('link', { name: 'Another quote' }).click();
      await page.waitForURL(base + '/4');
      await addOne(page);
      for (let i = 0; i < 2; i++) {
        await page.goBack();
        assert.equal(page.url(), base + '/2' + suffix);
        await addOne(page);
        await page.goForward();
        assert.equal(page.url(), base + '/4');
        await addOne(page);
      }
      await resetQuantity(page);
      await page.goto(base + '/98' + suffix);
      await page.locator('order-quantity:defined').waitFor({ state: 'attached' });
      await addOne(page);
      assert(await page.getByRole('button', { name: 'Add one' }).isHidden());
      await resetQuantity(page);
      assert.deepEqual(errors, []);
      await page.close();
    }
    await offline.close();
    if (devRoot) {
      const context = await browser.newContext();
      await verifyEdits(devRoot, base, await context.newPage());
      await context.close();
    }
  }
}

export async function packedMixedConsumer(cwd: string) {
  assertRouterPeersAbsent(cwd, ['@openelement/compiler']);
  await runConsumerOrThrow(
    'node',
    [
      '--input-type=module',
      '-e',
      `
      import assert from 'node:assert/strict';
      import {createRouteMiddleware} from '@openelement/router/http';
      const GET=()=>new Response();
      const row={id:'quote',path:'/lit/:quantity',handlers:{GET}};
      assert.throws(()=>createRouteMiddleware([row,row]),/Duplicate route identity: quote/);
      assert.throws(()=>createRouteMiddleware([{...row,handlers:{GET,get:GET}}]),/Duplicate GET handler for quote/);
    `,
    ],
    cwd,
  );
  // Fail only the scratch install's loader. No error switch ships in the example.
  editConsumerSource(
    cwd,
    'quotes.js',
    'load(_, { params }) {',
    `load(_, {params,searchParams}) {
      if(searchParams.has('unavailable'))throw new Error('private price');
    `,
  );
  const restoreServer = await guardLitDefinitions(cwd, 'lit-server.js', [
    'quote-lines',
    'quote-total',
  ]);
  for (const mode of ['dev', 'start'] as const) {
    if (mode === 'start') {
      await restoreServer();
      // Both server outputs share one Lit registry during a rolling upgrade.
      const price = join(cwd, 'price.js');
      const original = await readFile(price, 'utf8');
      await writeFile(price, original.replace('10', '17'));
      await runConsumerOrThrow('npm', ['run', 'build'], cwd);
      await rename(join(cwd, 'dist'), join(cwd, 'candidate'));
      await writeFile(price, original);
      await runConsumerOrThrow('npm', ['run', 'build'], cwd);
      await runConsumerOrThrow('node', ['check-revisions.js'], cwd);
      await verifyFirstRequest(cwd);
      await runConsumerOrThrow(
        'node',
        ['--expose-gc', '--test', 'check-stream.js', 'check-isr.js', 'check-storage.js'],
        cwd,
      );
    }
    await exerciseServer({
      label: 'Mixed quote ' + mode,
      cwd,
      probes: [['/2', 'shadowrootmode']],
      launch: npmServerScript(mode),
      afterReady: (base) => verify(base, mode === 'dev' ? cwd : undefined),
    });
  }
}
