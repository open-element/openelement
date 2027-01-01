import { expect, test } from '@playwright/test';
import { readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { starterSmokeAppDir } from './paths.ts';

// The starter's home route owns its markup. Editing that module exercises
// the watcher and SSR re-evaluation on the next request (#952).
const PAGE_FILE = join(starterSmokeAppDir(), 'app/routes/index.tsx');
const H1_ORIGINAL = 'Rendered before JavaScript arrives';
const H1_EDITED = 'Edited in dev mode';

test('dev serves the island client entry (#951)', async ({ request }) => {
  const response = await request.get('/client/islands/client.js');
  expect(response.status()).toBe(200);
  expect(response.headers()['content-type']).toContain('javascript');
  const body = await response.text();
  expect(body).toContain('createIslandScheduler');
  expect(body).toContain('my-counter');
  expect(body).toContain('live-timer');
});

test('dev islands hydrate and handle clicks in Light DOM (#951)', async ({ page }) => {
  await page.goto('/');
  // The counter island loads on load; wait for the definition first.
  await page.waitForFunction(() => Boolean(globalThis.customElements.get('my-counter')));
  const counter = page.locator('my-counter');
  await expect(counter.locator('output')).toHaveText('0');
  expect(await counter.evaluate((el) => el.shadowRoot)).toBeNull();
  await counter.getByRole('button', { name: 'Increase count' }).click();
  await expect(counter.locator('output')).toHaveText('1');
});

test('dev delivers the compiled theme tokens (#1582)', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('live-timer .tabular-nums')).toHaveCSS(
    'font-variant-numeric',
    'tabular-nums',
  );
  await expect(page.locator('my-counter button').first()).toHaveCSS('width', '44px');
  const linkHref = await page.locator('head link[rel="stylesheet"]').first().getAttribute('href');
  expect(linkHref, 'the dev document head links the compiled theme sheet').toContain(
    '.openElement/tailwind.css',
  );

  // --color-brand is the palette entry the markup's utilities consume; it
  // resolves only when the authored @theme block passed through the Tailwind
  // compile.
  const brand = await page.evaluate(() =>
    getComputedStyle(document.documentElement).getPropertyValue('--color-brand').trim(),
  );
  expect(brand, '--color-brand must resolve to a compiled value').not.toBe('');

  // The island panel's border/radius read --color-line/--radius-l through its
  // utility classes: zero values are the "token layer missing" signature the
  // issue recorded.
  const panel = page.locator('main section:has(my-counter)').first();
  const panelStyle = await panel.evaluate((element) => {
    const style = getComputedStyle(element);
    return { borderWidth: style.borderTopWidth, borderRadius: style.borderTopLeftRadius };
  });
  expect(parseFloat(panelStyle.borderWidth), 'panel border is non-zero').toBeGreaterThan(0);
  expect(parseFloat(panelStyle.borderRadius), 'panel radius is non-zero').toBeGreaterThan(0);

  // body{margin:0} rides the same compiled sheet (it lands in the utilities
  // layer of the theme source), so a default 8px margin is the same failure.
  const bodyMargin = await page.evaluate(() => getComputedStyle(document.body).marginTop);
  expect(parseFloat(bodyMargin), 'body margin is reset by the theme sheet').toBe(0);
});

test('route edit invalidates dev SSR output (#952)', async ({ request }) => {
  const original = await readFile(PAGE_FILE, 'utf-8');
  if (!original.includes(H1_ORIGINAL)) {
    throw new Error(
      `fixture home route does not contain the expected H1 — was setup.ts changed? ` +
        `Looking for: ${H1_ORIGINAL}`,
    );
  }
  try {
    await writeFile(PAGE_FILE, original.replace(H1_ORIGINAL, H1_EDITED));
    // Vite's watcher + SSR module re-evaluation is asynchronous; poll until
    // the edited text renders (well beyond the 3s target from the issue).
    await expect
      .poll(
        async () => {
          const response = await request.get('/');
          return (await response.text()).includes(H1_EDITED);
        },
        { timeout: 15_000, intervals: [250, 500, 1000] },
      )
      .toBe(true);
  } finally {
    await writeFile(PAGE_FILE, original);
  }
});
