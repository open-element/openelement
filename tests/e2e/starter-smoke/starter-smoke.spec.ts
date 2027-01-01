import { expect, test } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { starterSmokeAppDir } from './paths.ts';

test('the scaffolded starter uses Beta 4 authoring with no sidecar, globalThis or querySelector', async () => {
  const appDir = starterSmokeAppDir();
  const paths = [
    'app/components/my-counter.tsx',
    'app/components/live-timer.tsx',
    'app/components/site-shell.tsx',
    'app/routes/index.tsx',
    'app/routes/about.tsx',
    'app/routes/404.tsx',
  ];
  const sources = new Map(
    await Promise.all(
      paths.map(async (path) => [path, await readFile(join(appDir, path), 'utf8')] as const),
    ),
  );
  for (const [path, source] of sources) {
    expect(source, path).not.toContain('export const openElement');
    expect(source, path).not.toContain('globalThis.');
    expect(source, path).not.toContain('querySelector');
  }
  const counter = sources.get('app/components/my-counter.tsx')!;
  expect(counter).toContain('import { ref, signal } from "@openelement/element";');
  expect(counter).toContain('import "./my-counter.css";');
  expect(counter).toContain('const incBtn = ref<HTMLButtonElement>()');
  expect(counter).toContain('ref={incBtn}');
  expect(counter).toContain('disabled={count.value === 0}');
  expect(counter).toContain('incBtn.current?.focus()');
  expect(counter).toContain('aria-label="Decrease count"');
  expect(counter).toContain('aria-label="Increase count"');
  expect(counter).toContain('−');

  const timer = sources.get('app/components/live-timer.tsx')!;
  expect(timer).toContain('effect(() => {');
  expect(timer).toContain('const id = setInterval(() => {');
  expect(timer).toContain('performance.now()');
  expect(timer).toContain('return () => clearInterval(id);');
  expect(timer).toContain('prefers-reduced-motion: reduce');
  expect(timer).toContain('document.hidden');
  expect(timer).toContain('visibilitychange');
  expect(timer).toContain('aria-label="Time elapsed on this page"');
  expect(timer).toContain('aria-live="off"');
  expect(timer).toContain('paused.value ? "Resume" : "Pause"');

  const home = sources.get('app/routes/index.tsx')!;
  expect(home).toContain('import MyCounter from "../components/my-counter";');
  expect(home).toContain('import LiveTimer from "../components/live-timer";');
  expect(home).toContain('<MyCounter />');
  expect(home).toContain('<LiveTimer hydrate="only" />');
  expect(home).toContain('<noscript>Enable JavaScript to start the timer.</noscript>');
  expect(home).toContain('id="counter-label"');
  expect(home).toContain('aria-labelledby="counter-label"');
  expect(home).toContain('role="group"');
  expect(home).not.toMatch(/<(?:my-counter|live-timer)[\s>]/);

  const shell = sources.get('app/components/site-shell.tsx')!;
  expect(shell).toContain('tabindex="-1"');
  expect(shell).toContain('focus:fixed');
  expect(shell).toContain('focus:bg-brand');
  expect(shell).toContain('focus:text-brand-ink');
});

test('production server serves the showcase and ping route', async ({ request }) => {
  for (const [path, marker] of [
    ['/', 'Rendered before JavaScript arrives'],
    ['/about', 'Static first, interactive where it counts'],
    ['/api/ping', '"pong":true'],
  ] as const) {
    const response = await request.get(path);
    expect(response.status()).toBe(200);
    expect(await response.text()).toContain(marker);
  }
});

test('home links the my-counter stylesheet and about does not', async ({ request }) => {
  const stylesheetHrefs = (html: string): string[] => {
    const head = html.slice(0, html.indexOf('</head>'));
    return [...head.matchAll(/<link\b[^>]*>/g)]
      .map(([tag]) => tag)
      .filter((tag) => /\brel="stylesheet"/.test(tag))
      .map((tag) => tag.match(/\bhref="([^"]+)"/)?.[1])
      .filter((href): href is string => typeof href === 'string');
  };
  const home = await request.get('/');
  expect(home.status()).toBe(200);
  const homeStylesheets = stylesheetHrefs(await home.text());
  let myCounterHref: string | undefined;
  for (const href of homeStylesheets) {
    if (!/^\/client\/assets\/(?!client-)[^/]+\.css$/.test(href)) continue;
    const sheet = await request.get(new URL(href, home.url()).toString());
    if (sheet.ok() && (await sheet.text()).includes('my-counter')) {
      myCounterHref = href;
      break;
    }
  }
  expect(myCounterHref, `home stylesheets: ${homeStylesheets.join(', ')}`).toBeTruthy();

  const about = await request.get('/about');
  expect(about.status()).toBe(200);
  expect(stylesheetHrefs(await about.text())).not.toContain(myCounterHref);
});

const PAPER = 'rgb(247, 247, 247)';

test('document utilities style the body, navigation and example panel', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('body')).toHaveCSS('background-color', PAPER);
  const links = page.locator('header.site-head nav a');
  await expect(links).toHaveCount(3);
  await expect(page.locator('nav [aria-current="page"]')).toHaveText('Home');
  await expect(links.last()).toHaveCSS('height', '44px');
  const [home, about] = await links.evaluateAll((els) =>
    els.map((el) => {
      const r = el.getBoundingClientRect();
      return { left: r.left, right: r.right };
    }),
  );
  expect(about.left - home.right).toBeGreaterThan(4);
  const panel = page.locator('main section:has(my-counter)').first();
  const style = await panel.evaluate((el) => {
    const cs = getComputedStyle(el);
    return { padding: cs.paddingLeft, radius: cs.borderTopLeftRadius };
  });
  expect(parseFloat(style.padding), 'the panel carries its padding utility').toBeGreaterThan(0);
  expect(parseFloat(style.radius), 'the panel carries its radius utility').toBeGreaterThan(0);
  expect(await page.locator('my-counter').evaluate((el) => el.shadowRoot)).toBeNull();
});

test('counter controls support clicks and keyboard activation', async ({ page }) => {
  await page.goto('/');
  const counter = page.locator('my-counter');
  await expect(counter).toBeVisible();
  await expect(page.getByRole('group', { name: 'Count' })).toBeVisible();
  await page.evaluate(() => customElements.whenDefined('my-counter'));
  expect(await counter.evaluate((el) => el.shadowRoot)).toBeNull();
  const plus = counter.getByRole('button', { name: 'Increase count' });
  const minus = counter.getByRole('button', { name: 'Decrease count' });
  const reset = counter.getByRole('button', { name: 'Reset count' });
  await expect(reset).toHaveCSS('height', '44px');
  await expect(reset).toBeDisabled();
  await expect(reset).toHaveJSProperty('disabled', true);
  await expect(plus).toHaveAccessibleName('Increase count');
  await expect(minus).toHaveAccessibleName('Decrease count');
  await expect(minus).toHaveText('−');
  await expect(plus).toHaveCSS('width', '44px');
  await expect(plus).toHaveCSS('height', '44px');
  const count = counter.locator('output');
  await expect(count).toHaveText('0');
  const original = await count.elementHandle();
  await plus.click();
  await expect(count).toHaveText('1');
  // A document reload invalidates the handle, and a re-render replaces the node.
  expect(
    await original!.evaluate((node, current) => node === current, await count.elementHandle()),
  ).toBe(true);

  await expect(reset).toBeEnabled();
  await expect(reset).toHaveJSProperty('disabled', false);
  await plus.click();
  await expect(counter.locator('output')).toHaveText('2');
  await minus.click();
  await expect(counter.locator('output')).toHaveText('1');
  await plus.press('Enter');
  await expect(counter.locator('output')).toHaveText('2');
  await expect(plus).toHaveCSS('outline-width', '3px');
  await reset.press('Enter');
  await expect(counter.locator('output')).toHaveText('0');
  await expect(reset).toBeDisabled();
  await expect(reset).toHaveJSProperty('disabled', true);
  await expect(plus).toBeFocused();
  await minus.click();
  await expect(counter.locator('output')).toHaveText('-1');
  await reset.click();
  await expect(counter.locator('output')).toHaveText('0');
  await expect(plus).toBeFocused();
});

test('skip link moves keyboard focus to the main content', async ({ page }) => {
  await page.goto('/');
  const skip = page.getByRole('link', { name: 'Skip to content' });
  await skip.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('main#content')).toBeFocused();
});

test.describe('mobile without JavaScript', () => {
  test.use({ javaScriptEnabled: false, viewport: { width: 320, height: 800 } });
  test('the no-JS HTML stays readable with an inert counter and timer fallback', async ({
    page,
  }) => {
    await page.goto('/');
    await expect(page.locator('h1')).toHaveText('Rendered before JavaScript arrives');
    await expect(page.locator('my-counter output')).toHaveText('0');
    await expect(page.locator('my-counter button').first()).toBeHidden();
    await expect(page.locator('live-timer [role="timer"]')).toHaveCount(0);
    const notice = page.locator('live-timer + noscript');
    await expect(notice).toBeVisible();
    await expect(page.locator('.timer-note')).toBeHidden();
    expect(await notice.innerText()).toBe('Enable JavaScript to start the timer.');
    await expect(page.getByRole('link', { name: /Build your first route/ })).toHaveAttribute(
      'href',
      'https://openelement.org/start/getting-started/',
    );
    expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0);
  });
});

test('blocked scripts leave a static count, inert controls and one timer notice', async ({
  page,
}) => {
  await page.route('**/*', (route) =>
    route.request().resourceType() === 'script' ? route.abort() : route.continue(),
  );
  await page.goto('/');
  const counter = page.locator('my-counter');
  await expect(counter.locator('output')).toHaveText('0');
  const buttons = counter.locator('button');
  await expect(buttons).toHaveCount(3);
  await expect(counter.getByRole('button')).toHaveCount(3);
  await expect(counter.getByRole('button', { name: 'Increase count' })).toBeVisible();
  await expect(counter.getByRole('button', { name: 'Decrease count' })).toBeVisible();
  await counter.getByRole('button', { name: 'Increase count' }).click();
  await expect(counter.locator('output')).toHaveText('0');
  await expect(counter.getByRole('button', { name: 'Reset count' })).toBeDisabled();
  await expect(page.locator('live-timer [role="timer"]')).toHaveCount(0);
  await expect(page.locator('live-timer + noscript')).toBeHidden();
  await expect(page.locator('.timer-note')).toBeVisible();
  const guide = page.getByRole('link', { name: /Build your first route/ });
  await expect(guide).toBeVisible();
});

test('cold About loads no JavaScript and plain navigation reaches both Home islands', async ({
  page,
}) => {
  const requestedScripts: string[] = [];
  page.on('request', (request) => {
    if (request.resourceType() === 'script' || /\.[cm]?js$/.test(new URL(request.url()).pathname)) {
      requestedScripts.push(request.url());
    }
  });
  const response = await page.goto('/about');
  expect(response?.status()).toBe(200);
  const aboutHtml = await response!.text();
  expect(aboutHtml).not.toMatch(
    /<script\b|rel=["']modulepreload["']|data-open-island-prefetch|\.js["']/i,
  );
  await expect(page.locator('h1')).toHaveCount(1);
  await expect(page.locator('nav [aria-current="page"]')).toHaveText('About');
  await expect(page.locator('body')).toHaveCSS('background-color', PAPER);
  expect(requestedScripts).toEqual([]);

  const [homeResponse] = await Promise.all([
    page.waitForResponse((response) => response.request().isNavigationRequest()),
    page.getByRole('link', { name: 'home page', exact: true }).click(),
  ]);
  expect(await homeResponse.text()).toContain('<my-counter');
  const counter = page.locator('my-counter');
  await expect(counter.locator('output')).toHaveText('0');
  await page.evaluate(() => customElements.whenDefined('my-counter'));
  expect(await counter.evaluate((el) => el.shadowRoot)).toBeNull();
  await counter.getByRole('button', { name: 'Increase count' }).click();
  await expect(counter.locator('output')).toHaveText('1');
  await counter.getByRole('button', { name: 'Decrease count' }).click();
  await expect(counter.locator('output')).toHaveText('0');
  const timer = page.locator('live-timer [role="timer"]');
  await expect(page.locator('live-timer [role="timer"]')).toHaveAttribute(
    'aria-label',
    'Time elapsed on this page',
  );
  await expect(page.locator('live-timer [role="timer"]')).toHaveAttribute('aria-live', 'off');
  const first = await timer.innerText();
  await expect(timer).not.toHaveText(first, { timeout: 5_000 });
  expect(await page.locator('live-timer').evaluate((el) => el.shadowRoot)).toBeNull();
});

test('unknown route is a 404 status, not a 200 fallback (#922)', async ({ page }) => {
  const response = await page.goto('/definitely-not-a-page');
  expect(response?.status()).toBe(404);
  await expect(page.locator('h1')).toContainText('404');
  await expect(page.locator('nav [aria-current]')).toHaveCount(0);
});
