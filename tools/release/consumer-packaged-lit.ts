/** The documented Lit app must work with just the packed Router and Protocol. */
import { NITRO_VERSION, NITRO_COMPATIBILITY_DATE } from './nitro-compatibility.ts';
import { strict as assert } from 'node:assert';
import { readdir, readFile, rename, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, firefox, webkit } from '@playwright/test';
import {
  editConsumerSource,
  exerciseServer,
  npmServerScript,
  pollDevPage,
} from './consumer-packaged-server.ts';
import { assertRouterPeersAbsent, runConsumerOrThrow } from './consumer-packaged-process.ts';

// Exercise the actual HTTP hosts, including the relocated Nitro server. The
// probe only exists in the temporary copy and never ships in the example.
function addStreamProbe(cwd: string) {
  editConsumerSource(
    cwd,
    'quotes.js',
    'const routes = createRouteMiddleware([',
    `
const events = [];
async function stream(request, { params }) {
  const id = params.id;
  if (request.method === 'POST') {
    await request.text();
    events.push(id + ' uploaded');
    await new Promise(resolve => request.signal.addEventListener('abort', resolve, {once: true}));
  }
  const headers = new Headers();
  headers.append('Set-Cookie', 'quote=abc; Expires=Wed, 21 Oct 2037 07:28:00 GMT; Path=/');
  headers.append('Set-Cookie', 'qty=3; Path=/');
  return new Response(new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('first')); },
    cancel() { events.push(id + ' cancelled'); },
  }), { headers });
}
const routes = createRouteMiddleware([
  { path: '/events', handlers: { GET: () => Response.json(events) } },
  { path: '/stream/:id', handlers: { GET: stream, POST: stream } },
`,
  );
}

async function verifyStreams(base: string) {
  const url = base + '/stream/';
  const signal = AbortSignal.timeout(10000);
  const head = await fetch(url + 'head', { method: 'HEAD', signal });
  assert.equal(head.status, 200);
  assert.equal(head.body, null);
  assert.deepEqual(head.headers.getSetCookie(), [
    'quote=abc; Expires=Wed, 21 Oct 2037 07:28:00 GMT; Path=/',
    'qty=3; Path=/',
  ]);

  const active = new AbortController();
  const live = await fetch(url + 'live', { signal: AbortSignal.any([signal, active.signal]) });
  const first = await live.body!.getReader().read();
  assert.equal(new TextDecoder().decode(first.value), 'first');
  active.abort();

  const late = new AbortController();
  const pending = assert.rejects(
    fetch(url + 'late', {
      method: 'POST',
      body: 'qty=3',
      signal: AbortSignal.any([signal, late.signal]),
    }),
    { name: 'AbortError' },
  );
  await Promise.all([
    pending,
    pollDevPage(base, '/events', { present: ['late uploaded'] }, 'POST upload', 5000).finally(() =>
      late.abort(),
    ),
  ]);
  const expected = ['head cancelled', 'live cancelled', 'late uploaded', 'late cancelled'];
  await pollDevPage(base, '/events', { present: expected }, 'stream cleanup', 5000);
  const events: string[] = await (await fetch(base + '/events', { signal })).json();
  assert.deepEqual(events.sort(), expected.sort());
}

async function verify(base: string, devRoot?: string, builtList?: string) {
  const list = await fetch(base + '/');
  assert.equal(list.status, 200);
  const html = await list.text();
  assert.match(html, /<title>Notebook prices<\/title>/);
  assert.doesNotMatch(html, /<script\b|client\.js/i);
  if (devRoot) assert.equal(list.headers.get('cache-control'), 'public');
  else {
    assert.equal(html, builtList);
    assert.notEqual(list.headers.get('cache-control'), 'public');
  }
  const url = base + '/edit';
  const detail = await fetch(url);
  const editorHtml = await detail.text();
  const entries = [...editorHtml.matchAll(/<script\b[^>]*?\bsrc="([^"]+)"/gi)];
  assert.equal(entries.length, 1);
  const editorUrl = entries[0]![1]!;
  if (devRoot) assert.equal(editorUrl, '/client.js');
  else assert.match(editorUrl, /^\/client\/assets\/[\w-]+-[\w-]{8,}\.js$/);
  assert.equal(detail.status, 200);
  assert.equal(detail.headers.get('cache-control'), 'private, no-store');
  const print = await fetch(base + '/print/2');
  assert.equal(print.status, 200);
  const printEntries = [...(await print.text()).matchAll(/<script\b[^>]*?\bsrc="([^"]+)"/gi)];
  assert.equal(printEntries.length, 1);
  const printUrl = printEntries[0]![1]!;
  assert.notEqual(printUrl, editorUrl);
  assert.equal((await fetch(base + '/print/4')).status, 404);
  const post = (quantity: string) =>
    fetch(url, { method: 'POST', body: new URLSearchParams({ quantity }), redirect: 'manual' });
  const invalid = await post('4');
  assert.equal(invalid.status, 422);
  assert.equal(invalid.headers.get('cache-control'), 'no-store');
  assert.match(await invalid.text(), /Check quantity/);
  const redirect = await post('2');
  assert.equal(redirect.status, 303);
  assert.equal(redirect.headers.get('location'), '/edit?quantity=2');
  const wrong = await fetch(url, { method: 'PUT' });
  assert.equal(wrong.status, 405);
  assert.equal(wrong.headers.get('allow'), 'GET, HEAD, POST');
  assert.equal((await fetch(base + '/missing')).status, 404);
  await verifyStreams(base);
  assert.equal((await fetch(base + '/server/index.js')).status, 404);
  for (const engine of [chromium, firefox, webkit]) {
    await using browser = await engine.launch();
    const offline = await browser.newPage({ javaScriptEnabled: false });
    offline.setDefaultTimeout(6000);
    const icon = offline.waitForResponse(
      (r) => r.url().includes('/notebook') && r.url().includes('.svg'),
    );
    await offline.goto(base + '/');
    assert.equal(await offline.locator('main article li').count(), 3);
    await offline.getByRole('link', { name: 'New quote' }).click();
    assert.equal((await icon).status(), 200);
    assert.match((await icon).headers()['content-type'] ?? '', /image\/svg/);
    assert.equal(
      await offline.locator('article').evaluate((el) => getComputedStyle(el).borderTopWidth),
      '4px',
    );
    assert.equal(await offline.title(), 'Notebook quote');
    assert.equal(await offline.locator('output').textContent(), '25');
    await offline.locator('input').fill('Desk & shelf');
    await offline.locator('select').evaluate((el: HTMLSelectElement) => {
      el.options[0]!.value = '4';
    });
    await offline.locator('button').click();
    await offline.getByText('Choose a quantity from 1 to 3.').waitFor();
    assert.equal(await offline.locator('input').inputValue(), 'Desk & shelf');
    await offline.locator('select').selectOption('3');
    await offline.locator('button').click();
    await offline.getByText('Server result: 75').waitFor();
    assert.equal(await offline.locator('select').inputValue(), '3');

    await offline.getByRole('link', { name: 'Printable quote' }).click();
    await offline.getByText('Desk & shelf').waitFor();
    await offline.getByText('Notebooks: 3 × 25 = 75').waitFor();
    assert.equal(await offline.locator('[data-print]').isVisible(), false);

    const context = await browser.newContext();
    const page = await context.newPage();
    page.setDefaultTimeout(6000);
    const scripts: string[] = [];
    page.on('request', (req) => {
      if (req.resourceType() === 'script') scripts.push(req.url());
    });
    await page.goto(base + '/');
    assert.equal(scripts.length, 0);
    await page.addInitScript(() => {
      window.print = () => {
        document.title += ' printed';
      };
    });
    await page.goto(base + '/print/2');
    await page.getByRole('button', { name: 'Print' }).click();
    assert.equal(await page.title(), 'Printable quote printed');
    assert(scripts.includes(base + printUrl));
    assert(!scripts.includes(base + editorUrl));
    assert.equal(await page.evaluate(() => !!customElements.get('quote-editor')), false);
    scripts.length = 0;
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    let allow!: () => void;
    const blocked = new Promise<void>((resolve) => {
      allow = resolve;
    });
    await page.route(base + editorUrl, async (route) => {
      await blocked;
      await route.continue();
    });
    await page.goto(url, { waitUntil: 'commit' });
    const select = await page.locator('select').elementHandle();
    assert(select);
    assert.equal(await page.evaluate(() => !!customElements.get('quote-editor')), false);
    await select.selectOption('2');
    const input = await page.locator('input').elementHandle();
    assert(input);
    await input.fill('A draft');
    await input.evaluate((el: HTMLInputElement) => el.setSelectionRange(2, 5));
    allow();
    await page.waitForFunction(() => !!customElements.get('quote-editor'));
    assert(await select.evaluate((el) => el.isConnected));
    assert.equal(await select.inputValue(), '2');
    await page.locator('output').filter({ hasText: '50' }).waitFor();
    assert.equal(scripts.filter((src) => src === base + editorUrl).length, 1);
    assert(!scripts.includes(base + printUrl));
    assert.deepEqual(
      await input.evaluate((el: HTMLInputElement) => [
        el.isConnected,
        el.matches(':focus'),
        el.value,
        el.selectionStart,
        el.selectionEnd,
      ]),
      [true, true, 'A draft', 2, 5],
    );
    await select.selectOption('3');
    await page.locator('output').filter({ hasText: '75' }).waitFor();
    await page.evaluate(() => {
      const editor = document.querySelector('quote-editor')!;
      const parent = editor.parentElement!;
      editor.remove();
      parent.append(editor);
    });
    await select.selectOption('2');
    await page.locator('output').filter({ hasText: '50' }).waitFor();
    if (devRoot) {
      await page.waitForLoadState('load');
      const css = editConsumerSource(devRoot, 'styles/quote.css', '4px solid', '9px solid');
      const border = (width: string) =>
        page.waitForFunction(
          (value) => getComputedStyle(document.querySelector('article')!).borderTopWidth === value,
          width,
        );
      try {
        await border('9px');
        assert(await select.evaluate((el) => el.isConnected));
        assert.equal(await select.inputValue(), '2');
      } finally {
        await writeFile(join(devRoot, 'styles/quote.css'), css);
      }
      await border('4px');
      const path = join(devRoot, 'editor.js');
      const original = await readFile(path, 'utf8');
      const edit = async (source: string) => {
        await Promise.all([page.waitForEvent('load'), writeFile(path, source)]);
      };
      const checkReload = async () => {
        await page.locator('output').filter({ hasText: '50' }).waitFor();
        assert.equal(await page.locator('input').inputValue(), 'A draft');
        assert.equal(await page.locator('select').inputValue(), '2');
        assert.equal(page.url(), url);
        assert.deepEqual(await page.evaluate(() => history.state), { unrelated: 42 });
      };
      await page.evaluate(() => history.replaceState({ unrelated: 42 }, ''));
      // The connected page receives the reload while a second tab still
      // has an unregistered form from the previous server render.
      for (const focus of ['input', 'button', 'select']) {
        const pending = await context.newPage();
        pending.setDefaultTimeout(6000);
        let visits = 0;
        pending.on('request', (request) => {
          if (request.isNavigationRequest()) visits++;
        });
        pending.on('pageerror', (error) => errors.push(error.message));
        const gate = Promise.withResolvers<void>();
        await pending.route(
          (url) => url.pathname === '/client.js' || url.pathname === '/@vite/client',
          async (route) => {
            await gate.promise;
            await route.continue();
          },
        );
        try {
          await pending.goto(url, { waitUntil: 'commit' });
          await pending.locator('select').selectOption('2');
          const draft = pending.locator('input');
          await draft.fill('A draft');
          for (const tab of [page, pending]) {
            const field = tab.locator('input');
            if (tab === page) await field.focus();
            await field.evaluate((el: HTMLInputElement) => el.setSelectionRange(2, 5, 'backward'));
            if (focus !== 'input') await tab.locator(focus).focus();
          }
          const checkDraft = async (phase: string, tab = pending) => {
            const state = await tab
              .locator('input')
              .evaluate((el: HTMLInputElement) => [
                (el.getRootNode() as ShadowRoot).activeElement?.localName,
                el.value,
                el.selectionStart,
                el.selectionEnd,
                el.selectionDirection,
              ]);
            if (tab === pending) assert.equal(visits, 1, `${phase}: unexpected navigation`);
            assert.deepEqual(state, [focus, 'A draft', 2, 5, 'backward'], phase);
          };
          await checkDraft('Before editing the template');
          await checkDraft('Before reloading the connected editor', page);
          assert.equal(await pending.locator('quote-editor:defined').count(), 0);
          await edit(original.replace('Calculate on server', 'Recalculate now'));
          await page.getByText('Recalculate now').waitFor();
          await checkReload();
          await checkDraft('After reloading the connected editor', page);
          await checkDraft('Before loading the new editor');
          gate.resolve();
          await pending.getByText('Recalculate now').waitFor();
          await pending.locator('output').filter({ hasText: '50' }).waitFor();
          await checkDraft('After upgrading the editor');
          await pending.locator('select').selectOption('3');
          await pending.locator('output').filter({ hasText: '75' }).waitFor();
          assert.equal(visits, 1);
          await pending.locator('button').click();
          await pending.getByText('Server result: 75').waitFor();
          assert.equal(await draft.inputValue(), 'A draft');
        } finally {
          gate.resolve();
          await pending.close();
          await edit(original);
        }
      }
      try {
        await edit(original.replace('Calculate on server', 'Check total'));
        await page.getByText('Check total').waitFor();
        await edit(original + '\nconst invalid = ;');
        assert.equal(await page.title(), 'Internal Server Error');
        assert(!(await page.content()).includes('const invalid'));
        await edit(original);
        await page.getByText('Calculate on server').waitFor();
        await checkReload();
        await page.waitForFunction(() => !!customElements.get('quote-editor'));
        await page.locator('select').selectOption('3');
        await page.locator('output').filter({ hasText: '75' }).waitFor();
      } finally {
        if ((await readFile(path, 'utf8')) !== original) await writeFile(path, original);
      }
    }
    assert.deepEqual(errors, []);
    console.log('PASS', engine.name(), 'Lit quote with and without JavaScript');
  }
}
// Check registry identity across Vite SSR evaluations in the scratch app only.
export async function guardLitDefinitions(cwd: string, file: string, tags: string[]) {
  const path = join(cwd, file);
  const original = await readFile(path, 'utf8');
  await writeFile(
    path,
    original +
      `
    const registered = ${JSON.stringify(tags)}.map(name => customElements.get(name));
    const initial = globalThis.firstQuoteDefinitions ??= registered;
    if (registered.some((ctor, i) => !ctor || ctor !== initial[i])) {
      throw new Error('A dev edit replaced a registered quote constructor');
    }
  `,
  );
  return () => writeFile(path, original);
}

export async function packedLitConsumer(cwd: string, deployed: string) {
  addStreamProbe(cwd);
  assertRouterPeersAbsent(cwd, ['@openelement/element', '@openelement/compiler']);
  const restoreServer = await guardLitDefinitions(cwd, 'quotes.js', ['quote-editor']);
  let builtList: string | undefined;
  for (const mode of ['dev', 'start'] as const) {
    if (mode === 'start') {
      await restoreServer();
      // A fresh process per build would hide duplicate registrations in Lit SSR.
      await runConsumerOrThrow(
        'node',
        [
          '--input-type=module',
          '-e',
          `
          import {build} from 'vite';
          import {readFileSync,writeFileSync} from 'node:fs';
          import assert from 'node:assert/strict';
          const original=readFileSync('quotes.js','utf8');
          try {
            for (const value of [25,27]) {
              writeFileSync('quotes.js',original.replace('const price = 25','const price = '+value));
              await build();
              const list=readFileSync('dist-public/index.html','utf8');
              assert(list.replace(/<[^>]+>/g,'').includes('3 × '+value+' = '+value*3));
            }
            await assert.rejects(build({configFile:false, plugins:[
              (await import('@openelement/router/vite/http')).httpApp({server:'quotes.js',client:['client.js','print.js'],prerender:['/edit']})
            ]}),/Cannot prerender .*edit/);
          } finally { writeFileSync('quotes.js',original); }
        `,
        ],
        cwd,
      );
      await runConsumerOrThrow('npm', ['run', 'build'], cwd);
      const published = join(cwd, 'dist-public');
      builtList = await readFile(join(published, 'index.html'), 'utf8');
      for (const file of await readdir(published, { recursive: true })) {
        if (!/\.(?:js|map|html)$/.test(file)) continue;
        const text = await readFile(join(published, file), 'utf8');
        assert.doesNotMatch(
          text,
          /quote=abc|__EDITOR_REVISION__|replaceStaleEditor|restoreCursor|readDraft|quoteDraft|beforeFullReload|useQuote|@lit-labs\/ssr['"]|@vite\/client|OPEN_ELEMENT_SSG_CONTEXT/,
        );
      }
      await assert.rejects(readFile(join(cwd, 'dist-public/edit/index.html')), {
        code: 'ENOENT',
      });
    }
    await exerciseServer({
      label: 'Packed Lit ' + mode,
      cwd,
      probes: [['/edit', 'shadowrootmode']],
      launch: npmServerScript(mode),
      async afterReady(base) {
        await verify(base, mode === 'dev' ? cwd : undefined, builtList);
        if (mode !== 'dev') return;
        const original = editConsumerSource(cwd, 'quotes.js', 'Notebook quote', 'Edited quote');
        await pollDevPage(base, '/edit', { present: ['Edited quote'] }, 'Lit server edit', 10000);
        await writeFile(join(cwd, 'quotes.js'), original + '\nconst invalid = ;');
        await pollDevPage(
          base,
          '/edit',
          { status: 500, absent: ['Edited quote', 'const invalid'] },
          'Lit server syntax error',
          10000,
        );
        await writeFile(join(cwd, 'quotes.js'), original);
        await pollDevPage(
          base,
          '/edit',
          { present: ['Notebook quote'], absent: ['Edited quote'] },
          'Lit server recovery',
          10000,
        );
      },
    });
  }
  assert((await readFile(join(cwd, 'nitro.config.ts'), 'utf8')).includes(NITRO_COMPATIBILITY_DATE));
  await runConsumerOrThrow(
    'npx',
    ['--yes', 'nitro@' + NITRO_VERSION, 'build', '--dir', cwd, '--preset', 'node-server'],
    cwd,
  );
  // Boot from a sibling without the author's node_modules or source files.
  await rename(join(cwd, '.output'), join(deployed, '.output'));
  await exerciseServer({
    label: 'Packed Lit Nitro Node',
    cwd: deployed,
    probes: [['/edit', 'shadowrootmode']],
    launch: (port) => ({
      command: process.execPath,
      args: [
        '--input-type=module',
        '-e',
        `process.env.PORT='${port}';await import('./.output/server/index.mjs')`,
      ],
    }),
    env: { HOST: '127.0.0.1' },
    afterReady: (base) => verify(base, undefined, builtList),
  });
}
