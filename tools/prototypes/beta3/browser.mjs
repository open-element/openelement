import { build } from 'vite';
import { chromium, firefox, webkit } from 'playwright';
import { createRequire } from 'node:module';
import { cp, mkdir, mkdtemp, readFile, realpath, symlink, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import assert from 'node:assert/strict';

const repo = process.cwd();
const routerRequire = createRequire(join(repo, 'packages/router/package.json'));
const compilerRequire = createRequire(join(repo, 'packages/compiler/package.json'));
const tailwind = (await import(pathToFileURL(routerRequire.resolve('@tailwindcss/vite')).href))
  .default;
const postcss = compilerRequire('postcss');
const dir = await realpath(await mkdtemp(join(tmpdir(), 'oe-beta3-browser-')));
await cp(new URL('./browser-fixture/', import.meta.url), dir, { recursive: true });
await mkdir(join(dir, 'node_modules'));
await symlink(
  await realpath(join(repo, 'packages/router/node_modules/tailwindcss')),
  join(dir, 'node_modules/tailwindcss'),
  'dir',
);
const htmlFile = join(dir, 'index.html');
const button =
  '<oe-button><template shadowrootmode="open"><link rel="stylesheet" href="https://placeholder.invalid/ds.css"><button class="px-4 py-2 bg-brand shadow-md">Button</button></template></oe-button>';
await writeFile(
  htmlFile,
  (await readFile(htmlFile, 'utf8')).replace('__BUTTONS__', button.repeat(50)),
);
await build({
  configFile: false,
  root: dir,
  base: '/docs/',
  plugins: [tailwind()],
  build: {
    manifest: true,
    minify: false,
    cssMinify: false,
    rollupOptions: { input: { index: htmlFile, ds: join(dir, 'ds.css') } },
  },
});
const dist = join(dir, 'dist');
const manifest = JSON.parse(await readFile(join(dist, '.vite/manifest.json'), 'utf8'));
const dsFile = manifest['ds.css']?.file ?? manifest['ds']?.file;
if (!dsFile?.endsWith('.css')) throw Error(`Missing CSS output: ${JSON.stringify(manifest)}`);
const css = postcss.parse(await readFile(join(dist, dsFile), 'utf8'));
const properties = [];
css.walkAtRules('property', (rule) => {
  properties.push(rule.toString());
  rule.remove();
});
assert.ok(properties.length, 'Tailwind output must contain @property rules');
await writeFile(join(dist, dsFile), css.toString());
await writeFile(
  join(dist, 'tokens-registry.css'),
  (await readFile(new URL('./browser-fixture/tokens.css', import.meta.url), 'utf8')) +
    '\n' +
    properties.join('\n'),
);
const builtHtml = (await readFile(join(dist, 'index.html'), 'utf8'))
  .replaceAll('https://placeholder.invalid/ds.css', `/docs/${dsFile}`)
  .replace(
    '</head>',
    `<link rel="stylesheet" href="/docs/tokens-registry.css"><link rel="preload" as="style" href="/docs/${dsFile}"><meta name="ds-sheet" content="/docs/${dsFile}"></head>`,
  );
await writeFile(join(dist, 'index.html'), builtHtml);
const mime = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
};
const server = createServer(async (req, res) => {
  const pathname = new URL(req.url, 'http://localhost').pathname;
  const relative = pathname === '/docs/' ? 'index.html' : pathname.slice('/docs/'.length);
  const file = resolve(dist, relative);
  if (!pathname.startsWith('/docs/') || !file.startsWith(dist + '/')) {
    res.writeHead(404).end();
    return;
  }
  try {
    const data = await readFile(file);
    res.writeHead(200, {
      'Content-Type': mime[extname(file)] ?? 'application/octet-stream',
      'Content-Security-Policy':
        "default-src 'self'; script-src 'self'; style-src 'self'; object-src 'none'",
    });
    res.end(data);
  } catch {
    res.writeHead(404).end();
  }
});
await new Promise((done) => server.listen(0, '127.0.0.1', done));
const url = `http://127.0.0.1:${server.address().port}/docs/`;
const results = [];
try {
  for (const [name, engine] of Object.entries({ chromium, firefox, webkit })) {
    let browser;
    try {
      browser = await engine.launch();
      const noJs = await browser.newContext({ javaScriptEnabled: false });
      const staticPage = await noJs.newPage();
      const sheets = new Set();
      staticPage.on('request', (request) => {
        if (request.url().endsWith('.css')) sheets.add(request.url());
      });
      await staticPage.goto(url);
      const staticFacts = await staticPage.evaluate(() => ({
        buttons: document.querySelectorAll('oe-button').length,
        color: getComputedStyle(
          document.querySelector('oe-button').shadowRoot.querySelector('button'),
        ).backgroundColor,
        shadow: getComputedStyle(
          document.querySelector('oe-button').shadowRoot.querySelector('button'),
        ).boxShadow,
        fields: [...new FormData(document.querySelector('form')).keys()],
        inlineStyles: document.querySelectorAll('style').length,
      }));
      assert.equal(staticFacts.buttons, 50);
      assert.equal(staticFacts.color, 'rgb(18, 52, 86)');
      assert.notEqual(staticFacts.shadow, 'none');
      assert.deepEqual(staticFacts.fields, ['native']);
      assert.equal(staticFacts.inlineStyles, 0);
      assert.equal([...sheets].filter((sheet) => sheet.endsWith(dsFile)).length, 1);
      const slowPage = await noJs.newPage();
      let releaseSheet;
      let released = false;
      const holdSheet = new Promise((done) => {
        releaseSheet = () => {
          released = true;
          done();
        };
      });
      await slowPage.route('**/ds-*.css', async (route) => {
        await holdSheet;
        await route.continue();
      });
      let beforeStyle = 'DOM unavailable before stylesheet';
      const releaseTimer = setTimeout(releaseSheet, 500);
      try {
        await slowPage.goto(url, { waitUntil: 'commit' });
        try {
          await slowPage
            .locator('oe-button')
            .first()
            .locator('button')
            .waitFor({ state: 'attached', timeout: 250 });
          const color = await slowPage.evaluate(
            () =>
              getComputedStyle(
                document.querySelector('oe-button').shadowRoot.querySelector('button'),
              ).backgroundColor,
          );
          if (!released) beforeStyle = color;
        } catch {
          /* Some engines defer the observable DOM while the stylesheet is pending. */
        }
      } finally {
        clearTimeout(releaseTimer);
        releaseSheet();
      }
      await slowPage.waitForLoadState('load');
      await slowPage.waitForFunction(
        () =>
          getComputedStyle(document.querySelector('oe-button').shadowRoot.querySelector('button'))
            .backgroundColor === 'rgb(18, 52, 86)',
      );
      await noJs.close();
      const context = await browser.newContext();
      const page = await context.newPage();
      await page.addInitScript(() => {
        window.probeCspViolations = [];
        document.addEventListener('securitypolicyviolation', (event) => {
          window.probeCspViolations.push(event.violatedDirective);
        });
      });
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      await page.route('**/*.css', async (route) => {
        await new Promise((done) => setTimeout(done, 100));
        await route.continue();
      });
      await page.goto(url);
      await page.waitForFunction(() => !!customElements.get('oe-input'));
      const input = page.locator('oe-input input');
      await input.fill('edited');
      assert.equal(
        await page.evaluate(() => new FormData(document.querySelector('form')).get('custom')),
        'edited',
      );
      await input.fill('');
      assert.equal(
        await page.evaluate(() => document.querySelector('form').checkValidity()),
        false,
      );
      await page.locator('button[type=reset]').click();
      assert.equal(await input.inputValue(), 'initial');
      await page.locator('oe-input').evaluate((el) => el.setAttribute('disabled', ''));
      assert.equal(
        await page.evaluate(() => new FormData(document.querySelector('form')).has('custom')),
        false,
      );
      const dynamicColor = await page.evaluate(async () => {
        const button = document.createElement('oe-button');
        document.querySelector('#dynamic').append(button);
        const link = button.shadowRoot.querySelector('link');
        if (!link.sheet)
          await new Promise((done, fail) => {
            link.onload = done;
            link.onerror = fail;
          });
        return getComputedStyle(button.shadowRoot.querySelector('button')).backgroundColor;
      });
      assert.equal(dynamicColor, 'rgb(18, 52, 86)');
      const registration = await page.evaluate(() => {
        const host = document.createElement('oe-button');
        document.body.append(host);
        host.style.setProperty('--tw-shadow-alpha', '23%');
        const button = host.shadowRoot.querySelector('button');
        const value = getComputedStyle(button).getPropertyValue('--tw-shadow-alpha').trim();
        host.focus();
        const delegated = host.shadowRoot.activeElement === button;
        host.remove();
        return { value, delegated };
      });
      assert.equal(registration.value, '100%');
      assert.equal(registration.delegated, true);
      for (const closed of [false, true])
        for (const tamper of [false, true]) {
          const result = await page.evaluate((options) => window.runClaimProbe(options), {
            closed,
            tamper,
          });
          assert.equal(result.recovered, tamper);
          assert.equal(result.sameNode, !tamper);
          assert.equal(result.value, 'unfinished');
          assert.equal(result.focused, true);
          assert.equal(result.updates, 1);
          assert.deepEqual(result.selection, [2, 5]);
          assert.equal(result.clicksAfterDispose, 1);
        }
      assert.deepEqual(errors, []);
      assert.deepEqual(await page.evaluate(() => window.probeCspViolations), []);
      await context.close();
      results.push({ name, status: 'pass', staticFacts, dynamicColor, registration, beforeStyle });
    } catch (error) {
      results.push({ name, status: 'fail', error: String(error) });
    } finally {
      await browser?.close();
    }
  }
} finally {
  await new Promise((done) => server.close(done));
}
console.log(JSON.stringify({ dir, propertyCount: properties.length, dsFile, results }, null, 2));
if (results.some((result) => result.status !== 'pass')) process.exitCode = 1;
