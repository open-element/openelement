import { execFileSync } from 'node:child_process';
/** Build the official site with installed products and no framework source tree. */
import { repoRoot, runProcess } from './consumer-packaged-process.ts';
import assert from 'node:assert/strict';
import { cp, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { chromium, firefox, webkit } from '@playwright/test';
import { serveStatic } from '../lib/static-server.ts';
import { tmpdir } from 'node:os';
import { readPackedCandidate } from './publish-npm-candidate.ts';
import { stageOros } from './oros-dry-run.ts';
import { readPackage, tarballPath } from '../lib/package-graph.ts';
import { OROS_DIR } from '../lib/release-roster.ts';
import { findTags, inlineResource } from '../lib/built-html.ts';
import {
  installPacked,
  packedFileSpecs,
  resolvePackedAppTarballs,
} from './consumer-packaged-tarballs.ts';

const packages = await resolvePackedAppTarballs();
const root = await mkdtemp(join(tmpdir(), 'oe-installed-site-'));
const site = join(root, 'www');
const source = join(repoRoot, 'www');

async function run(cwd: string, command: string, ...args: string[]) {
  const result = await runProcess(command, args, cwd, { timeoutMs: 300_000 });
  if (!result.success) throw Error(result.output);
  return result.output.trim();
}

async function verifyDocumentation(output: string) {
  const server = await serveStatic(output);
  const fixture = await serveStatic(join(root, 'rtl'));
  try {
    for (const engine of [chromium, firefox, webkit]) {
      const browser = await engine.launch();
      try {
        for (const javaScriptEnabled of [true, false]) {
          const reader = await browser.newPage({ javaScriptEnabled, hasTouch: true });
          reader.setDefaultTimeout(8000);
          for (const [width, height] of [
            [320, 640],
            [640, 320],
          ] as const) {
            await reader.setViewportSize({ width, height });
            await reader.goto(fixture.origin + '/ar-EG.html');
            const trigger = reader.locator('.oros-languages summary');
            await trigger.tap();
            const links = reader.locator('.oros-languages a:visible');
            assert.equal(await links.count(), 2);
            assert.equal(await reader.evaluate(() => document.documentElement.scrollWidth), width);
            for (const link of await links.all()) {
              const box = await link.boundingBox();
              assert.ok(box && box.x >= 0 && box.x + box.width <= width && box.height >= 44);
            }
            if (javaScriptEnabled) {
              await reader.keyboard.press('Escape');
              assert.equal(await links.count(), 0);
              assert.ok(await trigger.evaluate((el) => el === document.activeElement));
            }
          }
          await reader.close();
        }
        const page = await browser.newPage({ viewport: { width: 320, height: 740 } });
        page.setDefaultTimeout(8000);
        await page.goto(server.origin + '/zh/guide.html');
        await page.locator('pagefind-modal-trigger button').waitFor();
        const header = page.locator('header');
        assert.equal((await header.boundingBox())?.height, 64);
        const targets = await header
          .locator('a:visible, button:visible')
          .evaluateAll((nodes) => nodes.map((el) => el.getBoundingClientRect().toJSON()));
        for (const { left, right, width, height } of targets) {
          assert.ok(left >= 0 && right <= 320 && width >= 44 && height >= 44);
        }
        const sidebar = await page.locator('.oros-pages').elementHandle();
        assert.ok(sidebar);
        const description = page.locator('meta[name="description"]');
        const guideDescription = await description.getAttribute('content');
        assert.ok(guideDescription);
        const sameDocument = async (slug: string) => {
          const path = '/zh/' + (slug || 'index') + '.html';
          await page.waitForFunction((path) => {
            const current = document.querySelector<HTMLAnchorElement>(
              '.oros-pages a[aria-current="page"]',
            );
            return current?.pathname === path;
          }, path);
          const summary = await description.getAttribute('content');
          assert.ok(summary);
          assert.equal(summary === guideDescription, slug === 'guide');
          assert.ok(
            await sidebar.evaluate((node) => node === document.querySelector('.oros-pages')),
          );
          assert.equal(
            await page.evaluate(() =>
              document.querySelector('link[rel="canonical"]')?.getAttribute('href'),
            ),
            'https://oros.openelement.org/zh/' + slug,
          );
        };
        await page.evaluate(() =>
          document.querySelector<HTMLAnchorElement>('header a.oe-brand')!.focus(),
        );
        await page.keyboard.press('Enter');
        await sameDocument('');
        assert.ok(
          await page.evaluate(() => !document.querySelector('.oros-pages')!.checkVisibility()),
        );
        await page.evaluate(() =>
          document.querySelector<HTMLAnchorElement>('main a[href="./start.html"]')!.focus(),
        );
        await page.keyboard.press('Enter');
        await sameDocument('start');
        await page.evaluate(() => history.go(-2));
        await sameDocument('guide');
        assert.match(
          await page.evaluate(
            () => document.querySelector('.oros-pages summary')!.textContent ?? '',
          ),
          /页面与导航/,
        );
        await page.locator('.oros-pages summary').click();
        await page.locator('.oros-pages a[href="/zh/manual.html"]').click({ noWaitAfter: true });
        await sameDocument('manual');
        await page.evaluate(() => history.back());
        await sameDocument('guide');
        await page.evaluate(() => history.forward());
        await sameDocument('manual');
        await page.evaluate(() => history.back());
        await sameDocument('guide');
        await page.locator('pagefind-modal-trigger button').click();
        const input = page.getByRole('searchbox');
        await input.press('Enter');
        assert.ok(await input.isVisible());
        await input.fill('npm pack');
        const result = (name: string) =>
          page.locator('pagefind-results a').filter({ hasText: name }).first();
        await page.locator('pagefind-results a').first().waitFor();
        await input.press('ArrowDown');
        assert.ok(await page.locator('pagefind-results a:focus').count());
        await result('验证归档文件').press('Enter', { noWaitAfter: true });
        await sameDocument('manual');
        assert.equal(await page.evaluate(() => decodeURIComponent(location.hash)), '#验证归档文件');
        // Locator auto-wait can wait for a document load after an intercepted
        // WebKit navigation. Observe the actual focus and drive the keyboard.
        const search = async (query: string) => {
          await page.keyboard.press('ControlOrMeta+k');
          await page.waitForFunction(() => document.activeElement?.matches('input[type=search]'));
          await page.keyboard.press('ControlOrMeta+a');
          await page.keyboard.insertText(query);
        };
        await search('missing');
        await page.waitForFunction(
          () =>
            document.querySelector('.search-empty')?.checkVisibility() &&
            document.querySelector('pagefind-summary')?.textContent?.includes('missing'),
        );
        await page.keyboard.press('Escape');
        await page.waitForFunction(() =>
          document.activeElement?.matches('pagefind-modal-trigger button'),
        );
        await search('安装');
        await page.waitForFunction(() => {
          const section = [
            ...document.querySelectorAll<HTMLAnchorElement>('pagefind-results a'),
          ].find((item) => item.textContent?.includes('在已有项目中安装 Oros'));
          section?.focus();
          return section && document.activeElement === section;
        });
        await page.keyboard.press('Enter');
        await sameDocument('start');
        assert.equal(
          await page.evaluate(() => decodeURIComponent(location.hash)),
          '#在已有项目中安装-oros',
        );
        await page.evaluate(() => {
          Object.defineProperty(navigator, 'clipboard', {
            value: {
              writeText: () => Promise.reject(new DOMException('Denied', 'NotAllowedError')),
            },
          });
        });
        await page.evaluate(() => document.querySelector<HTMLButtonElement>('.oros-copy')!.click());
        assert.equal(
          await page.evaluate(() => window.getSelection()?.toString()),
          'npm create @openelement@latest my-docs -- --template oros\ncd my-docs\nnpm run dev',
        );
        await page.goto(server.origin + '/zh/start.html#' + encodeURIComponent('修改首页'));
        await page.locator('header a[hreflang="en"][href$="#edit-the-home-page"]').waitFor();
        await page.goto(server.origin + '/zh/reference.html#buildsite');
        const toc = page.locator('.oros-outline');
        await toc.locator('summary').click();
        await toc.locator('a[href="#indexsite"]').click();
        await page.locator('header a[hreflang="en"][href$="#indexsite"]').click();
        await page.waitForURL('**/reference.html#indexsite');
        await page
          .locator('.oros-outline a[aria-current][href="#indexsite"]')
          .waitFor({ state: 'attached' });
        const bar = await toc.locator('summary').boundingBox();
        assert.ok(bar && bar.y >= 60 && bar.y + bar.height <= 128);
        await page.locator('pagefind-modal-trigger button').click();
        await input.fill('npx');
        await page.locator('pagefind-results a').first().waitFor();
        assert.doesNotMatch(await page.locator('pagefind-results').innerText(), /Terminalnpx/i);
        const desktop = await browser.newPage({ colorScheme: 'light' });
        desktop.setDefaultTimeout(8000);
        const rootSize = () =>
          desktop.evaluate(() => getComputedStyle(document.documentElement).fontSize);
        const defaultSize = await rootSize();
        await desktop.setViewportSize({ width: 1920, height: 1080 });
        await desktop.goto(server.origin + '/');
        assert.equal(await rootSize(), defaultSize);
        const home = await desktop.locator('.oros-home > ul').boundingBox();
        assert.ok(home && home.width > 1920 * 0.8);
        await desktop.goto(server.origin + '/reference.html');
        const article = await desktop.locator('main').boundingBox();
        assert.ok(article && article.width > 1920 * 0.5);
        const trigger = desktop.locator('pagefind-modal-trigger button');
        const background = (element: Element) => getComputedStyle(element).backgroundColor;
        const light = await trigger.evaluate(background);
        for (const width of [801, 800, 390, 320, 1280]) {
          await desktop.setViewportSize({ width, height: 740 });
          assert.equal(await trigger.locator('.pf-trigger-text').isVisible(), width > 800);
          assert.ok(await trigger.evaluate((button) => button.scrollWidth <= button.clientWidth));
          await desktop.locator('[data-theme-toggle]').click();
          await desktop.locator('[data-theme-toggle]').click();
        }
        await desktop.locator('[data-theme-toggle]').click();
        const dark = await desktop.locator('html').evaluate(background);
        assert.notEqual(light, dark);
        assert.equal(await trigger.evaluate(background), dark);
        await trigger.click();
        await desktop.getByRole('searchbox').fill('package');
        await desktop.locator('.search-grouping').waitFor();
        assert.equal(
          await desktop.locator('.pf-result-link').first().getAttribute('href'),
          '/manual.html',
        );
        await desktop.getByRole('searchbox').fill('Oros');
        await desktop.waitForFunction(() =>
          document.querySelector('.pf-summary')?.textContent?.includes('Oros'),
        );
        await desktop.locator('pagefind-results a[href="/reference.html"]').first().waitFor();
        assert.equal(
          await desktop
            .locator('pagefind-results a[href="/reference.html#oros-api-reference"]')
            .count(),
          0,
        );
        await desktop.getByRole('searchbox').fill('indexSite');
        await desktop
          .locator('pagefind-results a[href="/reference.html#indexsite"]')
          .first()
          .waitFor();
        assert.equal(await desktop.locator('dialog[open]').evaluate(background), dark);
        assert.equal(await desktop.locator('.pf-result-card').first().evaluate(background), dark);
        await desktop.keyboard.press('Escape');
        await desktop.locator('[data-theme-toggle]').click();
        assert.equal(await trigger.evaluate(background), light);
        await desktop.evaluate(() => scrollTo(0, 900));
        assert.ok(await desktop.evaluate(() => scrollY > 0));
        await desktop.locator('.oros-pages a[href="/guide.html"]').click({ noWaitAfter: true });
        await desktop.waitForFunction(
          () =>
            document.querySelector('.oros-pages a[aria-current="page"]')?.getAttribute('href') ===
              '/guide.html' && scrollY === 0,
        );
        for (const resource of ['**/pagefind-entry.json*', '**/*.pf_index']) {
          const offline = await browser.newPage({ viewport: { width: 390, height: 780 } });
          offline.setDefaultTimeout(8000);
          await offline.route(resource, (request) => request.abort());
          await offline.goto(server.origin + '/zh/index.html');
          await offline.locator('pagefind-modal-trigger button').click();
          await offline.getByRole('searchbox').fill('部署');
          const reload = offline.getByRole('button', { name: '刷新页面' });
          if (resource.endsWith('pf_index')) {
            await offline.locator('.search-empty summary').click();
          }
          await reload.waitFor();
          const help = offline.locator('.search-help');
          assert.match(
            await help.innerText(),
            resource.endsWith('pf_index') ? /索引可能没有加载完整/ : /搜索仍未完成/,
          );
          await offline.unrouteAll();
          await Promise.all([offline.waitForEvent('load'), reload.click()]);
          await offline.locator('pagefind-modal-trigger button').click();
          await offline.getByRole('searchbox').fill('部署');
          await offline.locator('pagefind-results a[href="/zh/deploy.html"]').first().waitFor();
          await offline.close();
        }
        const disconnected = await browser.newPage({ viewport: { width: 390, height: 780 } });
        disconnected.setDefaultTimeout(8000);
        await disconnected.goto(server.origin + '/zh/');
        await disconnected.context().setOffline(true);
        await disconnected.locator('.pf-trigger-btn').click();
        await disconnected.getByRole('searchbox').fill('npm 包');
        const retry = disconnected.getByRole('button', { name: '重新搜索' });
        await retry.waitFor();
        assert.doesNotMatch(
          await disconnected.locator('dialog').innerText(),
          /Pagefind Error|Bundle path|更短的关键词/,
        );
        await disconnected.context().setOffline(false);
        await Promise.all([disconnected.waitForEvent('load'), retry.click()]);
        await disconnected.locator('.pf-result-link[href="/zh/manual.html"]').waitFor();
        assert.equal(await disconnected.getByRole('searchbox').inputValue(), 'npm 包');
        assert.equal(
          await disconnected.locator('.pf-result-link').first().getAttribute('href'),
          '/zh/manual.html',
        );
        // Retry after Router has swapped the chapter. WebKit cannot fulfill 301 routes.
        await disconnected.goto(server.origin + '/zh/');
        await disconnected.evaluate(() =>
          document.querySelector<HTMLAnchorElement>('main a[href="./start.html"]')!.focus(),
        );
        await disconnected.keyboard.press('Enter');
        await disconnected.waitForFunction(
          () =>
            document.querySelector<HTMLAnchorElement>('.oros-pages a[aria-current]')?.pathname ===
            '/zh/start.html',
        );
        if (engine !== webkit) {
          await disconnected.route('**/zh/start.html', (route) =>
            route.fulfill({ status: 301, headers: { location: '/zh/start' } }),
          );
        }
        await disconnected.context().setOffline(true);
        await disconnected.evaluate(() =>
          document.querySelector<HTMLButtonElement>('.pf-trigger-btn')!.click(),
        );
        await disconnected.keyboard.insertText('npm 包');
        await disconnected.waitForFunction(() =>
          document.querySelector('.search-failure button')?.checkVisibility(),
        );
        await disconnected.context().setOffline(false);
        await Promise.all([
          disconnected.waitForEvent('load'),
          disconnected.evaluate(() =>
            document.querySelector<HTMLButtonElement>('.search-failure button')!.click(),
          ),
        ]);
        await disconnected.locator('.pf-result-link[href="/zh/manual.html"]').waitFor();
        assert.equal(await disconnected.getByRole('searchbox').inputValue(), 'npm 包');
        assert.equal(
          new URL(disconnected.url()).pathname,
          engine === webkit ? '/zh/start.html' : '/zh/start',
        );
        assert.deepEqual(
          await disconnected.evaluate(() =>
            Object.keys(sessionStorage).filter((key) => key.startsWith('oros:retry:')),
          ),
          [],
        );
        await disconnected.close();
        const plain = await browser.newPage({ javaScriptEnabled: false });
        await plain.goto(server.origin);
        assert.equal(await plain.locator('pagefind-modal-trigger button').isVisible(), false);
        assert.ok(await plain.locator('.oros-home').isVisible());
        assert.ok(await plain.locator('.oros-pages').isHidden());
        await plain.locator('main a[href="./start.html"]').click();
        await plain.waitForURL('**/start.html');
        await plain.locator('.oros-pages a[href="/guide.html"]').click();
        await plain.waitForURL('**/guide.html');
        assert.ok(await plain.locator('main pre').first().isVisible());
        console.log(engine.name(), 'Oros search, focus and no-script navigation passed');
      } finally {
        await browser.close();
      }
    }
  } finally {
    await fixture.close();
    await server.close();
  }
}

async function inventory(dir: string) {
  const pages = (await readdir(dir, { recursive: true }))
    .filter((name) => name.endsWith('.html'))
    .sort();
  assert.ok(pages.length);
  return Promise.all(
    pages.map(async (path) => {
      const tags = findTags(await readFile(join(dir, path), 'utf8'));
      const resource = inlineResource(tags);
      if (resource) throw Error(`${path} contains inline ${resource}`);
      return [
        path,
        tags.flatMap(({ name, attributes }) => {
          if (name === 'link' && ['canonical', 'alternate'].includes(attributes.get('rel') ?? ''))
            return [attributes.get('rel'), attributes.get('hreflang'), attributes.get('href')];
          return attributes.has('id') ? [attributes.get('id')] : [];
        }),
      ];
    }),
  );
}

try {
  const local = await readPackage(join(repoRoot, OROS_DIR));
  assert.ok(local && local.name === '@openelement/oros');
  const candidate = await stageOros(repoRoot, local);
  const registry = process.argv.includes('--registry-oros');
  const orosPackage = registry ? { ...local, dir: root } : local;
  if (registry) {
    const spec = orosPackage.name + '@' + orosPackage.version;
    await run(
      root,
      'npm',
      'pack',
      spec,
      '--prefer-online',
      '--ignore-scripts',
      '--registry=https://registry.npmjs.org/',
    );
    assert.equal((await readPackedCandidate(orosPackage)).integrity, candidate.integrity, spec);
    console.log('Verified npm archive for both sites', spec, candidate.integrity);
  }
  const oros = tarballPath(orosPackage);
  const candidates: Record<string, string> = {
    ...packedFileSpecs(packages),
    '@openelement/oros': 'file:' + oros,
  };
  const built = await runProcess(
    process.execPath,
    ['tools/release/consumer-packaged-oros-site.ts', join(root, 'rtl'), '--framework-candidate'],
    repoRoot,
    { env: { OROS_ARCHIVE: oros }, timeoutMs: 300_000 },
  );
  if (!built.success) throw Error(built.output);
  console.log(built.output);
  const docs = join(repoRoot, 'oros-site/dist');
  const docsPages = await inventory(docs);
  console.log('Checked external resources across', docsPages.length, 'Oros pages');
  await verifyDocumentation(docs);
  // Copy only tracked site files. Even ignored outputs in the source checkout must be absent.
  const files = execFileSync('git', ['ls-files', '-z', '--', '.'], {
    cwd: source,
    encoding: 'utf8',
  });
  for (const name of files.split('\0').filter(Boolean)) {
    await cp(join(source, name), join(site, name));
  }
  // Materialize the framework's documentation input independently of the workspace site.
  const { referenceModule } = await import('../repo/generate-reference.ts');
  await writeFile(join(site, 'app/data/_generated-reference.ts'), await referenceModule());
  const manifest = join(site, 'package.json');
  const pkg = JSON.parse(await readFile(manifest, 'utf8'));
  for (const deps of [pkg.dependencies, pkg.devDependencies]) {
    for (const name of Object.keys(deps)) {
      if (candidates[name]) deps[name] = candidates[name];
    }
  }
  pkg.overrides = { ...pkg.overrides, ...candidates };
  await writeFile(manifest, JSON.stringify(pkg));
  await installPacked(
    site,
    [...packages, { name: local.name, version: local.version, path: oros }],
    { timeoutMs: 300_000 },
  );
  await run(site, 'npm', 'run', 'build');
  console.log(await run(site, 'npm', 'exec', '--offline', '--', 'oe', 'publish', '--check'));
  const output = join(site, 'dist-public');
  const rules = JSON.parse(await readFile(join(output, 'speculation-rules.json'), 'utf8'));
  assert.ok(rules.prerender?.length || rules.prefetch?.length);
  assert.match(
    await readFile(join(output, '_headers'), 'utf8'),
    /^ +Speculation-Rules: "\/speculation-rules\.json"$/m,
  );
  const actual = await inventory(output);
  assert.deepEqual(actual, await inventory(join(source, 'dist-public')));
  console.log(
    'External-only installed site matches workspace routes, canonical links, alternates and IDs across',
    actual.length,
    'pages',
  );
} finally {
  await rm(root, { recursive: true, force: true });
}
