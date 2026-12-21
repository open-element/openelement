import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import { chromium, firefox, webkit } from 'playwright';

const base = process.argv[2] ?? 'http://127.0.0.1:4210';
const dev = process.argv.includes('--dev');
if (!dev) {
  const files = await readdir(new URL('./dist/client/', import.meta.url), { recursive: true });
  const scripts = files.filter((file) => file.endsWith('.js'));
  assert.ok(scripts.length, 'expected built client assets');
  for (const file of scripts) {
    const source = await readFile(new URL(`./dist/client/${file}`, import.meta.url), 'utf8');
    assert.doesNotMatch(source, /ships in five business days/);
  }
}
for (const engine of [chromium, firefox, webkit]) {
  const browser = await engine.launch();
  try {
    const page = await browser.newPage();
    const errors = [];
    const scripts = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('request', (request) => {
      if (request.resourceType() === 'script') scripts.push(request.url());
    });
    const read = await page.goto(`${base}/`);
    assert.equal(read.status(), 200);
    assert.match(await read.text(), /Notebook ships in five business days/);
    assert.equal(await page.locator('script:not([src]),style,[style]').count(), 0);
    if (!dev) assert.equal(scripts.length, 0);
    const invalid = await page.goto(`${base}/edit?quantity=0`);
    assert.equal(invalid.status(), 200);
    assert.match(await page.locator('main').textContent(), /Invalid quote/);
    assert.equal(await page.locator('quote-editor').count(), 0);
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
    const navigation = await page.goto(`${base}/edit`, { waitUntil: 'commit' });
    assert.equal(navigation.status(), 200);
    await page.waitForSelector('quote-editor');
    await script;
    assert.equal(await page.locator('script:not([src]),style,[style]').count(), 0);
    assert.equal(
      await page.evaluate(() => ['quote-editor'].some((tag) => customElements.get(tag))),
      false,
    );
    await page.locator('quote-editor').evaluate((host) => {
      window.beforeSelect = host.shadowRoot.querySelector('select');
      window.beforeOutput = host.shadowRoot.querySelector('output');
    });
    assert.match(
      await page.locator('main').textContent(),
      /Terms.*Notebook ships in five business days/s,
    );
    release();
    await page.waitForFunction(() => customElements.get('quote-editor'));
    const editor = page.locator('quote-editor');
    assert.equal(await editor.locator('span').textContent(), '25');
    assert.equal(await editor.locator('output').textContent(), '25');
    await editor.locator('select').selectOption('3');
    await page.waitForFunction(
      () =>
        document.querySelector('quote-editor').shadowRoot.querySelector('output').textContent ===
        '75',
    );
    assert.equal(await editor.locator('span').textContent(), '25');
    assert.equal(
      await editor.evaluate(
        (host) =>
          host.shadowRoot.querySelector('select') === window.beforeSelect &&
          host.shadowRoot.querySelector('output') === window.beforeOutput,
      ),
      true,
    );
    await editor.evaluate((host) => {
      const parent = host.parentNode;
      host.remove();
      parent.append(host);
    });
    assert.equal(await editor.locator('output').textContent(), '75');
    await Promise.all([
      page.waitForURL(/total=75/),
      editor.getByRole('button', { name: 'Calculate quote' }).click(),
    ]);
    assert.match(await page.locator('main').textContent(), /Server result: 75/);
    assert.deepEqual(errors, []);
    const noJs = await browser.newContext({ javaScriptEnabled: false });
    const staticPage = await noJs.newPage();
    await staticPage.goto(`${base}/edit`);
    await staticPage.locator('quote-editor').locator('select').selectOption('2');
    await Promise.all([
      staticPage.waitForURL(/total=50/),
      staticPage.locator('quote-editor').getByRole('button', { name: 'Calculate quote' }).click(),
    ]);
    assert.match(await staticPage.locator('main').textContent(), /Server result: 50/);
    await noJs.close();
    console.log(
      `${engine.name()}: ${dev ? 'dev' : 'static zero-script'}, SSR claim, snapshot, update, reconnect, POST and no-JS POST passed`,
    );
  } finally {
    await browser.close();
  }
}
