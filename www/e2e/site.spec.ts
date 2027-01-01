import { expect, test, type Locator } from '@playwright/test';

test('homepage: live DSD island, zero-JS X-Ray inspector, theme and two-lane sync', async ({
  page,
  context,
  browserName,
}) => {
  if (browserName === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  }
  const issues: string[] = [];
  page.on('console', (message) => {
    if (message.type() === 'error' || /hydration|mismatch/i.test(message.text())) {
      issues.push(message.text());
    }
  });
  page.on('pageerror', (error) => issues.push(String(error)));
  await page.goto('/');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('Build with');

  // Left lane of the hero: real compiled oe element, shadow DSD scaffolder.
  const hero = page.locator('oe-hero-island');
  const project = hero.locator('#hero-project');
  const command = hero.locator('output');
  await expect(project).toHaveValue('my-app');
  const tplShowcase = hero.locator('button[value="showcase"]');
  const tplHttp = hero.locator('button[value="http"]');
  const tplOros = hero.locator('button[value="oros"]');
  const pmNpm = hero.locator('button[value="npm"]');
  const pmPnpm = hero.locator('button[value="pnpm"]');
  const pmBun = hero.locator('button[value="bun"]');
  await expect(tplShowcase).toHaveText('Full-stack');
  await expect(tplHttp).toHaveText('HTTP API');
  await expect(tplOros).toHaveText('Oros Docs');
  await expect(tplShowcase).toHaveAttribute('aria-pressed', 'true');
  await expect(pmNpm).toHaveAttribute('aria-pressed', 'true');
  await expect(command).toHaveText('npm create @openelement my-app');

  // Template switching: Full-stack / HTTP API / Oros Docs.
  await tplHttp.click();
  await expect(tplHttp).toHaveAttribute('aria-pressed', 'true');
  await expect(tplShowcase).toHaveAttribute('aria-pressed', 'false');
  await expect(command).toHaveText('npm create @openelement@latest my-app -- --template http');
  await tplOros.click();
  await expect(tplOros).toHaveAttribute('aria-pressed', 'true');
  await expect(command).toHaveText('npm create @openelement@latest my-app -- --template oros');
  await tplShowcase.click();
  await expect(command).toHaveText('npm create @openelement my-app');

  // Package-manager switching: npm / pnpm / bun, including template flags.
  await pmPnpm.click();
  await expect(pmPnpm).toHaveAttribute('aria-pressed', 'true');
  await expect(pmNpm).toHaveAttribute('aria-pressed', 'false');
  await expect(command).toHaveText('pnpm create @openelement my-app');
  await pmBun.click();
  await expect(pmBun).toHaveAttribute('aria-pressed', 'true');
  await expect(command).toHaveText('bun create @openelement my-app');
  await tplHttp.click();
  await expect(command).toHaveText('bun create @openelement my-app --template http');
  await pmNpm.click();
  await expect(command).toHaveText('npm create @openelement@latest my-app -- --template http');

  // Validation: invalid name exposes an error description, aria-describedby and '—' output.
  await project.fill('Invalid Name!');
  await expect(project).toHaveAttribute('aria-invalid', 'true');
  await expect(project).toHaveAttribute('aria-describedby', 'hero-project-error');
  const alert = hero.locator('#hero-project-error');
  await expect(alert).toBeVisible();
  await expect(alert).toHaveAttribute('id', 'hero-project-error');
  await expect(alert).toContainText('1–40');
  await expect(command).toHaveText('—');
  await project.fill('docs-site');
  await expect(project).toHaveAttribute('aria-invalid', 'false');
  await expect(project).not.toHaveAttribute('aria-describedby', /.*/);
  await expect(alert).toHaveCount(0);
  await expect(command).toHaveText('npm create @openelement@latest docs-site -- --template http');

  // Inline copy button switches to Copied for the current command.
  const heroCopy = hero.locator('.bar button');
  await heroCopy.click();
  await expect(heroCopy).toHaveText('Copied');

  // Right: pure HTML/CSS Inspector (native radios + checkbox, 0 B JS); four views.
  await expect(page.getByRole('group', { name: 'Rendering layers' })).toBeVisible();
  await expect(page.getByRole('radio')).toHaveCount(4);
  await expect(page.locator('#xray-tab-source')).toBeChecked();
  await expect(page.locator('[data-xray-panel="source"]')).toBeVisible();
  await expect(page.locator('[data-xray-panel="source"]')).toContainText('oe-hero-island.tsx');
  await expect(page.locator('#hero-source-code .hc-k').first()).toBeVisible();
  await page.locator('label[for="xray-tab-ssr"]').click();
  await expect(page.locator('#xray-tab-ssr')).toBeChecked();
  await expect(page.locator('#xray-tab-source')).not.toBeChecked();
  await expect(page.locator('[data-xray-panel="ssr"]')).toBeVisible();
  await expect(page.locator('[data-xray-panel="source"]')).toBeHidden();
  await expect(page.locator('[data-xray-panel="ssr"]')).toContainText('<oe-hero-island');
  await expect(
    page.locator('[data-xray-panel="ssr"] .shiki.css-variables .hc-k').first(),
  ).toBeVisible();
  await page.locator('label[for="xray-tab-dsd"]').click();
  await expect(page.locator('#xray-tab-dsd')).toBeChecked();
  await expect(page.locator('[data-xray-panel="dsd"]')).toBeVisible();
  await expect(page.locator('[data-xray-panel="dsd"]')).toContainText('shadowrootmode="open"');
  await expect(
    page.locator('[data-xray-panel="dsd"] .shiki.css-variables .hc-k').first(),
  ).toBeVisible();
  await page.locator('label[for="xray-tab-js"]').click();
  await expect(page.locator('#xray-tab-js')).toBeChecked();
  await expect(page.locator('[data-xray-panel="js"] [data-island="oe-hero-island"]')).toBeVisible();
  await expect(page.locator('[data-xray-panel="js"]')).toContainText('gzip');
  // The active label carries the bold weight and underline indicator.
  const activeTabStyle = await page.locator('label[for="xray-tab-js"]').evaluate((element) => {
    const after = getComputedStyle(element, '::after');
    return {
      fontWeight: getComputedStyle(element).fontWeight,
      underlineHeight: after.borderBottomWidth,
    };
  });
  expect(activeTabStyle.fontWeight).toBe('600');
  expect(activeTabStyle.underlineHeight).toBe('2px');

  // Keyboard: ArrowLeft moves selection and focus natively; focus ring follows label.
  await page.locator('#xray-tab-js').focus();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('#xray-tab-dsd')).toBeChecked();
  await expect(page.locator('[data-xray-panel="dsd"]')).toBeVisible();
  const focusedLabelOutline = await page
    .locator('label[for="xray-tab-dsd"]')
    .evaluate((element) => getComputedStyle(element).outlineStyle);
  expect(focusedLabelOutline).toBe('solid');

  // No-JS Snapshot switch swaps the tabs for the static snapshot and back.
  const snapshotToggle = page.locator('label[for="xray-snapshot-toggle"]');
  await snapshotToggle.click();
  await expect(page.locator('#xray-snapshot-toggle')).toBeChecked();
  await expect(page.locator('[data-nojs-snapshot]')).toBeVisible();
  await expect(page.locator('[data-xray-panel="dsd"]')).toBeHidden();
  await expect(page.locator('.xray-fieldset')).toBeHidden();
  await snapshotToggle.click();
  await expect(page.locator('#xray-snapshot-toggle')).not.toBeChecked();
  await expect(page.locator('[data-xray-panel="dsd"]')).toBeVisible();
  await expect(page.locator('[data-nojs-snapshot]')).toBeHidden();

  // Below the fold: two lanes share one ancestor WCCG context signal and root tokens.
  await page.locator('#lanes').scrollIntoViewIfNeeded();
  await page.waitForFunction(() => {
    const lit = document.querySelector('oe-lit-quote');
    return (
      Boolean(customElements.get('oe-lit-quote')) &&
      lit !== null &&
      !lit.hasAttribute('defer-hydration')
    );
  });
  await expect(page.locator('oe-quote-scope')).toHaveCSS('display', 'contents');
  const leftTotal = page.locator('oe-quote-lane [data-quote-total]');
  const rightTotal = page.locator('oe-lit-quote [data-lit-total]');
  const leftRange = page.locator('oe-quote-lane [data-quote-range]');
  const rightRange = page.locator('oe-lit-quote [data-lit-range]');
  const leftQty = page.locator('oe-quote-lane .oe-quote-qty');
  const rightQty = page.locator('oe-lit-quote .lit-qty');
  expect(issues, 'hydration warnings').toEqual([]);
  await expect(leftTotal).toHaveText('$72');
  await expect(rightTotal).toHaveText('$72');
  await expect(leftRange).toHaveValue('3');
  await expect(rightRange).toHaveValue('3');

  await page.locator('oe-quote-lane [data-quote-step="1"]').click();
  await expect(leftTotal).toHaveText('$96');
  await expect(rightTotal).toHaveText('$96');
  await expect(leftRange).toHaveValue('4');
  await expect(rightRange).toHaveValue('4');
  await expect(leftQty).toContainText('× 4');
  await expect(rightQty).toContainText('× 4');

  await page.locator('oe-lit-quote [data-lit-step="1"]').click();
  await expect(rightTotal).toHaveText('$120');
  await expect(leftTotal).toHaveText('$120');
  await expect(leftRange).toHaveValue('5');
  await expect(rightRange).toHaveValue('5');
  await expect(leftQty).toContainText('× 5');
  await expect(rightQty).toContainText('× 5');

  const dragRange = async (locator: Locator, fraction: number): Promise<string> => {
    const box = await locator.boundingBox();
    expect(box).not.toBeNull();
    const y = box!.y + box!.height / 2;
    await page.mouse.move(box!.x + box!.width / 2, y);
    await page.mouse.down();
    await page.mouse.move(box!.x + box!.width * fraction, y, { steps: 6 });
    await page.mouse.up();
    return locator.inputValue();
  };

  // Dragging either lane's range slider updates both lanes through the shared event.
  const leftDragged = await dragRange(leftRange, 0.85);
  expect(Number(leftDragged)).toBeGreaterThan(5);
  await expect(rightRange).toHaveValue(leftDragged);
  await expect(leftQty).toContainText(`× ${leftDragged}`);
  await expect(rightQty).toContainText(`× ${leftDragged}`);
  await expect(leftTotal).toHaveText('$' + Number(leftDragged) * 24);
  await expect(rightTotal).toHaveText('$' + Number(leftDragged) * 24);

  const rightDragged = await dragRange(rightRange, 0.15);
  expect(Number(rightDragged)).toBeLessThan(Number(leftDragged));
  await expect(leftRange).toHaveValue(rightDragged);
  await expect(leftQty).toContainText(`× ${rightDragged}`);
  await expect(rightQty).toContainText(`× ${rightDragged}`);
  await expect(leftTotal).toHaveText('$' + Number(rightDragged) * 24);
  await expect(rightTotal).toHaveText('$' + Number(rightDragged) * 24);

  // Theme Sync: one header switch flips both shadow trees through :root tokens.
  const laneColors = () =>
    page.evaluate(() => {
      // Both shadow trees read the same :root foreground token: the compiled
      // island's host text colour and the Lit card's text colour must flip
      // together when the header switch changes the theme.
      const hero = document.querySelector('oe-hero-island')?.shadowRoot?.querySelector('.island');
      const lit = document.querySelector('oe-lit-quote')?.shadowRoot?.querySelector('.lit-card');
      return [hero ? getComputedStyle(hero).color : '', lit ? getComputedStyle(lit).color : ''];
    });
  const lightColors = await laneColors();
  await page.locator('[data-theme-toggle]').click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  const darkColors = await laneColors();
  expect(darkColors[0]).not.toBe(lightColors[0]);
  expect(darkColors[1]).not.toBe(lightColors[1]);
  expect(darkColors[0]).toBe(darkColors[1]);
  await page.reload();
  await expect(page.locator('html')).toHaveClass(/dark/);

  // Language switch keeps the page and flips the document language.
  await page.getByRole('link', { name: '中文' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh');
  await expect(page.getByRole('heading', { level: 1 })).toContainText('用浏览器原生能力');
  await page.getByRole('link', { name: '开始构建' }).click();
  await expect(page.getByRole('heading', { name: '环境要求' })).toBeVisible();
});

test('two independent oe-quote-scope instances stay isolated', async ({ page }) => {
  await page.goto('/');
  await page.locator('#lanes').scrollIntoViewIfNeeded();
  await page.waitForFunction(() =>
    ['oe-quote-scope', 'oe-quote-lane', 'oe-lit-quote'].every((tag) =>
      Boolean(customElements.get(tag)),
    ),
  );
  await page.evaluate(() => {
    const fixture = document.createElement('div');
    fixture.id = 'isolation-fixture';
    for (const id of ['scope-1', 'scope-2']) {
      const scope = document.createElement('oe-quote-scope');
      scope.id = id;
      scope.className = 'contents';
      const lane = document.createElement('oe-quote-lane');
      lane.setAttribute('price', '24');
      lane.setAttribute('lang', 'en');
      const lit = document.createElement('oe-lit-quote');
      lit.setAttribute('quantity', '3');
      lit.setAttribute('price', '24');
      lit.setAttribute('lang', 'en');
      scope.append(lane, lit);
      fixture.append(scope);
    }
    document.body.append(fixture);
  });

  const scopeOne = page.locator('#scope-1');
  const scopeTwo = page.locator('#scope-2');
  await expect(scopeOne.locator('[data-quote-total]')).toHaveText('$72');
  await expect(scopeOne.locator('[data-lit-total]')).toHaveText('$72');
  await expect(scopeTwo.locator('[data-quote-total]')).toHaveText('$72');
  await expect(scopeTwo.locator('[data-lit-total]')).toHaveText('$72');

  // Instance 1: Element lane write reaches its Lit lane but never instance 2.
  await scopeOne.locator('[data-quote-step="1"]').click();
  await expect(scopeOne.locator('[data-quote-total]')).toHaveText('$96');
  await expect(scopeOne.locator('[data-lit-total]')).toHaveText('$96');
  await expect(scopeTwo.locator('[data-quote-total]')).toHaveText('$72');
  await expect(scopeTwo.locator('[data-lit-total]')).toHaveText('$72');

  // Instance 2: Lit lane writes reach its Element lane; then a distinct value
  // in instance 2 must leave instance 1 untouched.
  await scopeTwo.locator('[data-lit-step="1"]').click();
  await expect(scopeTwo.locator('[data-quote-total]')).toHaveText('$96');
  await expect(scopeTwo.locator('[data-lit-total]')).toHaveText('$96');
  await scopeTwo.locator('[data-lit-step="1"]').click();
  await expect(scopeTwo.locator('[data-quote-total]')).toHaveText('$120');
  await expect(scopeTwo.locator('[data-lit-total]')).toHaveText('$120');
  await expect(scopeOne.locator('[data-quote-total]')).toHaveText('$96');
  await expect(scopeOne.locator('[data-lit-total]')).toHaveText('$96');

  // Instance 1 changes again and instance 2 remains at its own value.
  await scopeOne.locator('[data-quote-step="-1"]').click();
  await expect(scopeOne.locator('[data-quote-total]')).toHaveText('$72');
  await expect(scopeOne.locator('[data-lit-total]')).toHaveText('$72');
  await expect(scopeTwo.locator('[data-quote-total]')).toHaveText('$120');
  await expect(scopeTwo.locator('[data-lit-total]')).toHaveText('$120');
});

test('Lit runtime and island chunks are loaded on demand; docs never fetch Lit', async ({
  page,
}) => {
  const requests: string[] = [];
  page.on('request', (request) => requests.push(request.url()));
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  expect(
    requests.some((url) => /\/lit-[^/]+\.js|\/lit-hydrate-|island-oe-lit-quote/.test(url)),
  ).toBe(false);
  expect(requests.some((url) => /basecoat/i.test(url))).toBe(false);
  expect(requests.some((url) => /\/client\/islands\/island-[^/]+\.js$/.test(url))).toBe(true);

  await page.locator('#lanes').scrollIntoViewIfNeeded();
  await page.waitForFunction(() => Boolean(customElements.get('oe-lit-quote')));
  await expect
    .poll(() => requests.some((url) => /\/lit-[^/]+\.js/.test(url)), { timeout: 15_000 })
    .toBe(true);
  expect(requests.some((url) => /\/lit-hydrate-[^/]+\.js/.test(url))).toBe(true);

  requests.length = 0;
  await page.goto('/core/components');
  await page.waitForLoadState('networkidle');
  expect(
    requests.some((url) => /\/client\/islands\/(island-|lit-|lit-hydrate-|activate-)/.test(url)),
  ).toBe(false);
  expect(requests.some((url) => /\/client\/islands\//.test(url))).toBe(false);
  expect(requests.some((url) => /\/lit[^/]*\.js/.test(url))).toBe(false);
  expect(requests.some((url) => /basecoat/i.test(url))).toBe(false);
  const html = await page.content();
  expect(html).not.toContain('oe-hero-island');
  expect(html).not.toContain('oe-lit-quote');
  expect(html).not.toContain('oe-xray-tabs');
});

test('absence of JavaScript leaves the hero, docs and language switch readable', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  try {
    const page = await context.newPage();
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('Build with');
    // The DSD shadow tree paints the live island; the X-Ray Inspector is pure
    // HTML/CSS, so its radios and checkbox work even with JavaScript disabled.
    await expect(page.locator('oe-hero-island h2')).toContainText('Interactive project scaffolder');
    await expect(page.locator('oe-hero-island output')).toHaveText(
      'npm create @openelement my-app',
    );
    await expect(page.locator('oe-hero-island .seg').first()).toBeHidden();
    await expect(page.locator('oe-hero-island input')).toHaveValue('my-app');
    await expect(page.locator('oe-hero-island input')).toBeHidden();
    await expect(page.locator('.xray-tabs')).toBeVisible();
    await expect(page.locator('#xray-tab-source')).toBeChecked();
    await expect(page.locator('[data-xray-panel="source"]')).toBeVisible();
    await expect(page.locator('[data-nojs-snapshot]')).toBeHidden();
    await page.locator('#xray-tab-source').focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#xray-tab-ssr')).toBeChecked();
    await expect(page.locator('[data-xray-panel="ssr"]')).toBeVisible();
    await expect(page.locator('[data-xray-panel="source"]')).toBeHidden();
    await page.keyboard.press('ArrowRight');
    await expect(page.locator('#xray-tab-dsd')).toBeChecked();
    await expect(page.locator('[data-xray-panel="dsd"]')).toBeVisible();
    await page.locator('label[for="xray-tab-js"]').click();
    await expect(page.locator('#xray-tab-js')).toBeChecked();
    await expect(page.locator('[data-xray-panel="js"]')).toBeVisible();
    const snapshotToggle = page.locator('label[for="xray-snapshot-toggle"]');
    await snapshotToggle.click();
    await expect(page.locator('#xray-snapshot-toggle')).toBeChecked();
    await expect(page.locator('[data-nojs-snapshot]')).toBeVisible();
    await expect(page.locator('[data-xray-panel="js"]')).toBeHidden();
    await snapshotToggle.click();
    await expect(page.locator('#xray-snapshot-toggle')).not.toBeChecked();
    await expect(page.locator('[data-xray-panel="js"]')).toBeVisible();
    await expect(page.locator('[data-nojs-snapshot]')).toBeHidden();
    await expect(page.locator('oe-quote-lane')).toContainText('Live configuration quote');
    await expect(page.locator('oe-lit-quote').locator('h3')).toContainText('Lit mirror lane');
    await page.getByRole('link', { name: '中文' }).click();
    await expect(page.locator('html')).toHaveAttribute('lang', 'zh');
    await expect(page.getByRole('heading', { level: 1 })).toContainText('用浏览器原生能力');
    await expect(page.locator('oe-hero-island h2')).toContainText('交互式项目生成器');
    await expect(page.locator('oe-hero-island output')).toHaveText(
      'npm create @openelement my-app',
    );

    await page.goto('/core/components');
    await expect(page.getByRole('heading', { level: 1, name: 'Components' })).toBeVisible();
    await expect(
      page.getByRole('heading', { name: 'Declare an interactive component' }),
    ).toBeVisible();
    await page.getByRole('link', { name: '中文' }).click();
    await expect(page.getByRole('heading', { name: '声明交互组件' })).toBeVisible();
  } finally {
    await context.close();
  }
});

test('docs search and docs language switch work with JavaScript', async ({ page }) => {
  await page.goto('/core/components');
  await page.getByRole('button', { name: 'Search docs' }).click();
  await page.getByRole('searchbox').fill('routing');
  await expect(page.locator('dialog li').first()).toBeVisible({ timeout: 30_000 });
  await page.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('dialog')).not.toBeVisible();
  await page.getByRole('link', { name: '中文' }).click();
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh');
  await expect(page.getByRole('heading', { name: '声明交互组件' })).toBeVisible();
});

test('saved dark preference is applied before first paint', async ({ page }) => {
  await page.addInitScript(() => {
    try {
      localStorage.setItem('open-theme', 'dark');
    } catch {
      // Storage may be disabled in a test context.
    }
    const samples: { dark: boolean; background: string }[] = [];
    (globalThis as { __themeSamples?: typeof samples }).__themeSamples = samples;
    const record = () => {
      samples.push({
        dark: document.documentElement.classList.contains('dark'),
        background: getComputedStyle(document.body).backgroundColor,
      });
    };
    document.addEventListener('DOMContentLoaded', record);
    const tick = () => {
      record();
      if (samples.length < 5) requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  await page.goto('/');
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
  const samples = await page.evaluate(
    () =>
      (globalThis as { __themeSamples?: { dark: boolean; background: string }[] }).__themeSamples ??
      [],
  );
  expect(samples.length).toBeGreaterThan(0);
  expect(samples[0]!.dark).toBe(true);
  const background = samples[0]!.background;
  const oklch = /oklch\(([\d.]+)/.exec(background);
  const rgb = /rgba?\((\d+)[, ]+(\d+)[, ]+(\d+)/.exec(background);
  const dark = oklch
    ? Number(oklch[1]) < 0.35
    : rgb
      ? Number(rgb[1]) + Number(rgb[2]) + Number(rgb[3]) < 220
      : false;
  expect(dark, background).toBe(true);
  await expect(page.locator('[data-theme-toggle]')).toBeVisible();
});

test('search opens from the header and Cmd/Ctrl+K, closes on Escape and announces results', async ({
  page,
}) => {
  await page.goto('/core/components/');
  const trigger = page.getByRole('button', { name: /^Search docs/ });
  await trigger.focus();
  await page.keyboard.press('Enter');
  const dialog = page.locator('dialog.oe-search-dialog');
  await expect(dialog).toBeVisible();
  await expect(page.getByRole('searchbox')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(trigger).toBeFocused();

  // The shortcut opens from wherever the reader is; native modal focus return
  // restores the previously focused element rather than the header trigger.
  const railLink = page.locator('.oe-doc-rail a').nth(2);
  await railLink.focus();
  await page.keyboard.press('ControlOrMeta+k');
  await expect(dialog).toBeVisible();
  await expect(page.getByRole('searchbox')).toBeFocused();
  await page.getByRole('searchbox').fill('routing');
  await expect(page.locator('dialog li').first()).toBeVisible({ timeout: 30_000 });
  await expect(page.locator('.oe-search-status')).toContainText(/result/i);
  await page.keyboard.press('Escape');
  await expect(dialog).not.toBeVisible();
  await expect(railLink).toBeFocused();
});

test('without JavaScript the search fallback is a real link and copy controls stay hidden', async ({
  browser,
  baseURL,
}) => {
  const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
  try {
    const page = await context.newPage();
    await page.goto('/core/components/');
    const fallback = page.locator('[data-search-fallback]');
    await expect(fallback).toBeVisible();
    await expect(fallback).toHaveAttribute('href', '/reference/');
    await expect(page.locator('[data-copy-target]')).toHaveCount(0);
    await expect(page.locator('.oe-code-copy')).toHaveCount(0);
    await expect(page.locator('.oe-doc-rail')).toBeVisible();
    await expect(
      page.locator('.oe-doc-rail a[href="#declare-an-interactive-component"]'),
    ).toBeVisible();
  } finally {
    await context.close();
  }
});

test('install command and source copy buttons work and the source toggle expands', async ({
  page,
  context,
  browserName,
}) => {
  // Chromium exposes the clipboard permission; Firefox/WebKit exercise the
  // selection-based fallback path in `copyText` instead.
  if (browserName === 'chromium') {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  }
  await page.goto('/');
  const copy = page.locator('[data-copy-target="home-install-command"]');
  await expect(copy).toBeVisible();
  await copy.click();
  await expect(copy).toHaveText('Copied');
  if (browserName === 'chromium') {
    const clipboard = await page.evaluate(() => navigator.clipboard.readText());
    expect(clipboard).toBe('npm create @openelement my-app');
    const heroCopy = page.locator('oe-hero-island .bar button');
    await heroCopy.click();
    await expect(heroCopy).toHaveText('Copied');
    const heroClipboard = await page.evaluate(() => navigator.clipboard.readText());
    expect(heroClipboard).toBe('npm create @openelement my-app');
  }
  const toggle = page.locator('[data-source-toggle="hero-source-view"]');
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(page.locator('#hero-source-view')).toHaveClass(/is-expanded/);
  await expect(toggle).toHaveAttribute('aria-expanded', 'true');
});

test('docs rail highlights the current section and the mobile disclosures work', async ({
  page,
}) => {
  await page.goto('/core/components/');
  await page.evaluate(() =>
    document
      .getElementById('signals-lifecycle-and-dom-references')
      ?.scrollIntoView({ block: 'start' }),
  );
  await expect
    .poll(() => page.locator('.oe-doc-rail a[aria-current="location"]').textContent())
    .toContain('Signals, lifecycle and DOM references');
  await page.setViewportSize({ width: 390, height: 844 });
  const browse = page.locator('.oe-doc-sidebar');
  await expect(browse).toBeVisible();
  await expect(browse).toHaveAttribute('open', '');
  await expect(browse.locator('summary').first()).toBeVisible();
  await expect(browse.locator('a[href="/core/components/"]')).toBeVisible();
  await browse.locator('summary').first().click();
  await expect(browse).not.toHaveAttribute('open', '');
  await expect(browse.locator('a[href="/core/components/"]')).toBeHidden();
  await browse.locator('summary').first().click();
  await expect(browse.locator('a[href="/core/components/"]')).toBeVisible();
  const rail = page.locator('.oe-rail-mobile');
  await expect(rail).toBeVisible();
  await rail.locator('summary').click();
  await expect(rail.locator('a[href="#signals-lifecycle-and-dom-references"]')).toBeVisible();
});

test('reference filter narrows the symbol list and the mobile menu exposes the section nav', async ({
  page,
}) => {
  await page.goto('/reference/element/');
  const filter = page.locator('[data-ref-input]');
  await expect(filter).toBeVisible();
  await filter.fill('defineElement');
  await expect(page.locator('.oe-ref-item[data-symbol="defineelement"]')).toBeVisible();
  await expect(page.locator('.oe-ref-item[data-symbol="signal"]')).toBeHidden();
  await expect(page.locator('.oe-ref-status')).toContainText(/symbol/i);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.oe-menu-trigger').click();
  await expect(page.locator('.oe-menu-panel a[href="/docs/"]')).toBeVisible();
  await expect(page.locator('.oe-menu-panel a[href="/blog/"]')).toBeVisible();

  await page.goto('/reference/router/');
  for (const symbol of ['openelementoptions', 'errorboundaryprops', 'pagehead']) {
    await expect(page.locator(`.oe-ref-item[data-symbol="${symbol}"]`)).toHaveCount(1);
  }
});

test('the system theme button follows the OS preference and the toggle overrides it', async ({
  page,
}) => {
  await page.emulateMedia({ colorScheme: 'dark' });
  await page.goto('/');
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.locator('[data-theme-system]')).toHaveAttribute('aria-pressed', 'true');
  await page.locator('[data-theme-toggle]').click();
  await expect(page.locator('html')).not.toHaveClass(/dark/);
  await expect(page.locator('[data-theme-system]')).toHaveAttribute('aria-pressed', 'false');
  await page.locator('[data-theme-system]').click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await expect(page.locator('[data-theme-system]')).toHaveAttribute('aria-pressed', 'true');
});

test('the old header and footer are the only site chrome: Docs/Blog nav and two-column footer', async ({
  page,
}) => {
  await page.goto('/');
  const header = page.locator('header.oe-header');
  await expect(header.locator('.oe-header-nav a')).toHaveText(['Docs', 'Blog']);
  expect(
    await header
      .locator('.oe-header-nav a')
      .evaluateAll((links) => links.map((link) => link.getAttribute('href'))),
  ).toEqual(['/docs/', '/blog/']);
  // Right-side visual order from the old screenshots:
  // locale → search(⌘K) → theme controls → GitHub → mobile menu.
  const order = await header.evaluate((element) => {
    const selectors = [
      '.oe-lang',
      'doc-search',
      '[data-theme-toggle]',
      '[data-theme-system]',
      'a[aria-label^="GitHub repository"]',
      '.oe-site-menu',
    ];
    const all = [...element.querySelectorAll('*')];
    return selectors.map((selector) => {
      const node = element.querySelector(selector);
      return node ? all.indexOf(node) : -1;
    });
  });
  expect(order.every((index) => index >= 0)).toBe(true);
  expect([...order].sort((a, b) => a - b)).toEqual(order);

  await page.goto('/docs/');
  await expect(header.locator('.oe-header-nav a[aria-current="page"]')).toHaveText('Docs');
  await page.goto('/blog/');
  await expect(header.locator('.oe-header-nav a[aria-current="page"]')).toHaveText('Blog');
  await page.goto('/blog/why-build-a-new-web-components-framework/');
  await expect(header.locator('.oe-header-nav a[aria-current="page"]')).toHaveText('Blog');

  const footer = page.locator('footer.oe-footer');
  await expect(footer.locator('.oe-footer-label')).toHaveText(['Docs', 'Project']);
  await expect(footer.locator('nav').first().locator('a')).toHaveText([
    'Documentation',
    'Getting Started',
    'API Reference',
    'Error Codes',
  ]);
  await expect(footer.locator('nav').nth(1).locator('a')).toHaveText([
    'Blog',
    'Changelog',
    'Contributing',
    'Roadmap',
    'GitHub Discussions',
  ]);
  await expect(
    footer.locator('a[href="https://github.com/open-element/openelement/discussions"]'),
  ).toBeVisible();
});

test('the old IA pages render and the docs sidebar has Project but no Blog group', async ({
  page,
}) => {
  for (const route of [
    '/docs/',
    '/blog/',
    '/blog/why-build-a-new-web-components-framework/',
    '/changelog/',
    '/contributing/',
    '/roadmap/',
    '/reference/',
    '/errors/',
  ]) {
    const response = await page.goto(route);
    expect(response?.status(), route).toBe(200);
    await expect(page.locator('header.oe-header'), route).toBeVisible();
    await expect(page.locator('footer.oe-footer'), route).toBeVisible();
    await expect(page.locator('h1'), route).toBeVisible();
  }
  await page.goto('/docs/');
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Documentation');
  await expect(page.locator('.oe-doc-sidebar .oe-nav-group-label')).toHaveText([
    'Start',
    'Core',
    'Guides',
    'Reference',
    'Project',
  ]);
  await expect(page.locator('.oe-doc-sidebar .oe-nav-group-label')).not.toContainText(['Blog']);
  await expect(page.locator('.oe-doc-sidebar a[href="/roadmap/"]')).toBeVisible();
  await expect(
    page.locator('.oe-doc-sidebar a[href="/blog/why-build-a-new-web-components-framework/"]'),
  ).toHaveCount(0);
  await expect(page.locator('.oe-doc-sidebar .oe-nav-archive')).toHaveCount(0);
  await expect(page.locator('.oe-doc-sidebar a[href*="/guides/migration/"]')).toHaveCount(0);
  await expect(page.locator('.archive-notice')).toHaveCount(0);
  await expect(page.locator('.oe-doc-sidebar a[href="/roadmap/"]')).toHaveText('Roadmap');
  await page.goto('/zh/docs/');
  const zhSidebar = page.locator('.oe-doc-sidebar');
  await expect(zhSidebar.locator('a[href="/zh/docs/"]')).toHaveCount(0);
  await expect(zhSidebar.locator('.oe-nav-group').first().locator('a')).toHaveText([
    '快速开始',
    '教程',
  ]);
  const missingExamples = await page.goto('/examples/');
  expect(missingExamples?.status()).toBe(404);
});

test('404 shares the chrome, has no duplicate IDs, and Cmd/Ctrl+K opens exactly one dialog', async ({
  page,
  request,
}) => {
  const response = await page.goto('/404.html');
  expect(response?.status()).toBe(404);
  await expect(page.locator('header.oe-header')).toBeVisible();
  await expect(page.locator('footer.oe-footer')).toBeVisible();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found');
  await expect(page.locator('.oe-header-nav a')).toHaveText(['Docs', 'Blog']);
  await expect(page.locator('.oe-lang')).toHaveAttribute('href', '/zh/');
  // Both fallbacks are upgraded to triggers; the dialog modules (and their
  // search inputs) are created lazily on first open.
  await expect(page.locator('doc-search button.oe-search-trigger')).toHaveCount(2);
  await page.keyboard.press('ControlOrMeta+k');
  await expect(page.locator('dialog.oe-search-dialog[open]')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.oe-search-dialog[open]')).toHaveCount(0);
  // The body's own search trigger opens its own dialog (still one at a time).
  await page.locator('doc-search').nth(1).locator('button.oe-search-trigger').click();
  await expect(page.locator('dialog.oe-search-dialog[open]')).toHaveCount(1);
  // The two doc-search instances use distinct ids and each input points at its
  // own status/results nodes.
  const duplicateIds = await page.evaluate(() => {
    const ids = [...document.querySelectorAll('[id]')].map((element) => element.id);
    return [...new Set(ids.filter((id, index) => ids.indexOf(id) !== index))];
  });
  expect(duplicateIds).toEqual([]);
  const controls = await page.evaluate(() =>
    [...document.querySelectorAll('input[type="search"]')].map((input) => ({
      controls: input.getAttribute('aria-controls'),
      describedby: input.getAttribute('aria-describedby'),
    })),
  );
  expect(controls).toHaveLength(2);
  expect(new Set(controls.map((item) => item.controls)).size).toBe(2);
  expect(new Set(controls.map((item) => item.describedby)).size).toBe(2);
  for (const item of controls) {
    expect(await page.locator('#' + item.controls).count()).toBe(1);
    expect(await page.locator('#' + item.describedby).count()).toBe(1);
  }
  await page.keyboard.press('Escape');
  await expect(page.locator('dialog.oe-search-dialog[open]')).toHaveCount(0);
  // The 404 is noindex and never advertises a canonical or og:url.
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', 'noindex');
  await expect(page.locator('link[rel="canonical"]')).toHaveCount(0);
  await expect(page.locator('meta[property="og:url"]')).toHaveCount(0);
  const missing = await request.get('/a-page-that-does-not-exist');
  expect(missing.status()).toBe(404);
  expect(await missing.text()).toContain('class="oe-header');
});

test('320px pages do not overflow and the X-Ray window contains its own scrolling content', async ({
  page,
}) => {
  for (const route of [
    '/',
    '/zh/',
    '/docs/',
    '/zh/docs/',
    '/blog/',
    '/core/components/',
    '/404.html',
  ]) {
    await page.setViewportSize({ width: 320, height: 720 });
    await page.goto(route);
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      clientWidth: document.documentElement.clientWidth,
    }));
    expect(metrics.scrollWidth, route + ' document overflow').toBeLessThanOrEqual(
      metrics.clientWidth,
    );
    const headerOverflow = await page.evaluate(() => {
      const header = document.querySelector('.oe-header');
      return header ? header.scrollWidth - header.clientWidth : 0;
    });
    expect(headerOverflow, route + ' header overflow').toBeLessThanOrEqual(1);
  }
  await page.goto('/');
  await page.locator('label[for="xray-tab-dsd"]').click();
  await expect(page.locator('#xray-tab-dsd')).toBeChecked();
  const contained = await page.evaluate(() => {
    const window = document.querySelector('.oe-window');
    const root = document.querySelector('.xray-root');
    const panel = document.querySelector('[data-xray-panel="dsd"]');
    const pre = panel?.querySelector('pre');
    if (!window || !root || !panel || !pre) return null;
    const win = window.getBoundingClientRect();
    const rootRect = root.getBoundingClientRect();
    const panelRect = panel.getBoundingClientRect();
    return {
      winScroll: window.scrollWidth - window.clientWidth,
      rootScroll: root.scrollWidth - root.clientWidth,
      rootInside: rootRect.right <= win.right + 1 && rootRect.left >= win.left - 1,
      panelInside: panelRect.right <= win.right + 1 && panelRect.left >= win.left - 1,
      preScrolls: pre.scrollWidth > pre.clientWidth,
    };
  });
  expect(contained).not.toBeNull();
  expect(contained!.rootInside).toBe(true);
  expect(contained!.panelInside).toBe(true);
  expect(contained!.winScroll).toBeLessThanOrEqual(1);
  expect(contained!.rootScroll).toBeLessThanOrEqual(1);
  expect(contained!.preScrolls).toBe(true);
});

test('docs and error pages do not overflow at intermediate widths', async ({ page }) => {
  const routes = [
    '/core/components/',
    '/errors/',
    '/guides/compare/',
    '/guides/faq/',
    '/guides/forms/',
    '/guides/security/',
  ];
  for (const width of [390, 600, 768, 800, 1024, 1200, 1280, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    for (const route of routes) {
      await page.goto(route);
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(overflow, `${route} at ${width}px`).toBeLessThanOrEqual(0);
    }
  }
});

test('the homepage Theme Sync proof has a local toggle that flips the same preference', async ({
  page,
}) => {
  await page.goto('/');
  const demo = page.locator('[data-theme-demo]');
  await demo.scrollIntoViewIfNeeded();
  await expect(demo).toBeVisible();
  await page.locator('html').evaluate((element) => element.classList.remove('dark'));
  await page.evaluate(() => localStorage.removeItem('open-theme'));
  await demo.click();
  await expect(page.locator('html')).toHaveClass(/dark/);
  await demo.click();
  await expect(page.locator('html')).not.toHaveClass(/dark/);
});

test('search results reject javascript: URLs and never create clickable unsafe links', async ({
  page,
}) => {
  await page.route('**/pagefind/pagefind.js', (route) =>
    route.fulfill({
      status: 200,
      contentType: 'application/javascript; charset=utf-8',
      body: `export async function search() {
        return {
          results: [
            {
              data: async () => ({
                url: 'javascript:alert(1)',
                meta: { title: 'Unsafe result' },
                excerpt: '<mark>Unsafe</mark> result',
              }),
            },
          ],
        };
      }`,
    }),
  );
  await page.goto('/core/components/');
  await page.getByRole('button', { name: /^Search docs/ }).click();
  await page.getByRole('searchbox').fill('routing');
  const link = page.locator('dialog .oe-search-result a').first();
  await expect(link).toBeVisible({ timeout: 30_000 });
  await expect(link).toHaveAttribute('href', '#');
  expect(await link.getAttribute('href')).not.toMatch(/^javascript:/i);
});
