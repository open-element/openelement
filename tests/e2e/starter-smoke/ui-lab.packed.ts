import { expect, test } from '@playwright/test';

test.beforeEach(async ({ page }) => {
  await page.goto('/ui-lab');
  await page.evaluate(async () => {
    await Promise.all(
      ['open-button', 'open-input', 'open-dialog', 'open-dropdown'].map((tag) =>
        customElements.whenDefined(tag),
      ),
    );
  });
});

test('the widget stylesheet applies inside its shadow root without resetting the document', async ({
  page,
  request,
}) => {
  const widget = page.locator('utility-widget');
  const span = widget.locator('span').first();
  await expect(span).toHaveCSS('padding-top', '32px');
  await expect(span).toHaveCSS('font-weight', '600');
  await expect(span).not.toHaveCSS('background-color', /^(?:rgba?\(0, 0, 0, 0\)|transparent)$/);
  const href = await widget.locator('link[data-oe-static-styles]').first().getAttribute('href');
  expect(href).toBeTruthy();
  const sheet = await request.get(href!);
  expect(sheet.status()).toBe(200);
  expect(sheet.headers()['content-type']).toContain('text/css');
  // Compare the engine's rotate support with the delivered utility. Keep
  // document and shadow control geometry in the report for WebKit diagnosis.
  const geometry = await span.evaluate((target) => {
    const measure = (root: ShadowRoot | HTMLElement) => {
      return ['rotate:45deg', 'transform:rotate(45deg)', ''].map((rule) => {
        const box = document.createElement('div');
        box.style.cssText = 'width:100px;height:100px;' + rule;
        root.appendChild(box);
        return { width: box.getBoundingClientRect().width, rotate: getComputedStyle(box).rotate };
      });
    };
    const control = document.createElement('div');
    document.body.append(control);
    const root = control.attachShadow({ mode: 'open' });
    const shadow = measure(root);
    // WebKit reports rotate differently on inline spans and block boxes.
    const inline = document.createElement('span');
    inline.style.rotate = '45deg';
    root.append(inline);
    const delivered = ['rotate-45', ''].map((className) => {
      const box = document.createElement('div');
      box.className = className;
      box.style.cssText = 'width:100px;height:100px';
      target.getRootNode().appendChild(box);
      return box.getBoundingClientRect().width;
    });
    return {
      shadow,
      inlineRotate: getComputedStyle(inline).rotate,
      delivered,
      document: measure(document.body),
      rotate: getComputedStyle(target).rotate,
      transform: getComputedStyle(target).transform,
    };
  });
  console.log('rotate comparison', geometry);
  expect(geometry.delivered[0]).toBeCloseTo(geometry.shadow[0].width, 1);
  expect(geometry.delivered[1]).toBeCloseTo(geometry.shadow[2].width, 1);
  if (geometry.inlineRotate === '45deg' || geometry.inlineRotate.startsWith('matrix(')) {
    expect(geometry.rotate === '45deg' || geometry.transform.startsWith('matrix(')).toBe(true);
  }
  // Only the installed package requests utilities. No reset or component
  // classes should reach dynamically created light DOM.
  await page.evaluate(() => {
    const probe = document.createElement('section');
    probe.id = 'light-probe';
    probe.className = 'rotate-45 p-8';
    probe.append(
      document.createElement('h1'),
      document.createElement('input'),
      document.createElement('ul'),
    );
    document.body.append(probe);
  });
  const light = page.locator('#light-probe');
  await expect(light).toHaveCSS('transform', 'none');
  await expect(light).toHaveCSS('padding-top', '0px');
  await expect(light.locator('h1')).not.toHaveCSS('font-size', '16px');
  await expect(light.locator('h1')).not.toHaveCSS('font-weight', '400');
  await expect(light.locator('h1')).not.toHaveCSS('margin-top', '0px');
  await expect(light.locator('input')).not.toHaveCSS('border-top-width', '0px');
  await expect(light.locator('ul')).not.toHaveCSS('list-style-type', 'none');
  await page.goto('/');
  await expect(page.locator('my-counter div').first()).toHaveCSS('padding-top', '8px');
});

test('component utilities and consumer part selectors cross the intended boundaries', async ({
  page,
}) => {
  const button = page.locator('open-button button');
  await expect(button).toHaveCSS('display', 'inline-flex');
  await expect(button).toHaveCSS('font-family', /sans-serif/);
  const input = page.locator('open-input input');
  await expect(input).toHaveCSS('padding-top', '8px');
  await expect(input).not.toHaveCSS('width', /^(0px|auto)$/);
  const toggle = page.locator('open-theme-toggle button');
  await expect(toggle).toHaveCSS('width', '38px');
  expect(
    await toggle.evaluate((el) => parseFloat(getComputedStyle(el).borderRadius)),
  ).toBeGreaterThanOrEqual(19);
  const chip = page.locator('open-code-block .copy-btn');
  await expect(chip).toHaveCSS('position', 'absolute');
  await expect(chip).toHaveCSS('top', '8px');
  const header = page.locator('open-dialog .dialog-header');
  await expect(header).toHaveCSS('display', 'flex');
  await expect(header).toHaveCSS('margin-bottom', '16px');
  const content = page.locator('open-dropdown .content');
  await expect(content).toHaveCSS('min-width', '192px');
  await expect(content).toHaveCSS('padding-top', '8px');
  await page.locator('open-button').evaluate((host) => {
    const css = document.createElement('style');
    css.textContent =
      'open-button::part(control),open-theme-toggle::part(toggle),open-code-block::part(copy){outline:3px solid rgb(1,2,3)}';
    const root = host.getRootNode();
    (root === document ? document.head : root).appendChild(css);
  });
  for (const locator of [button, toggle, chip]) {
    await expect(locator).toHaveCSS('outline-style', 'solid');
    await expect(locator).toHaveCSS('outline-width', '3px');
  }
});

test('input label, value, events and disabled state reach the packed control', async ({ page }) => {
  const host = page.locator('open-input');
  const input = host.locator('input[part~=control]');
  expect(
    await host
      .locator('label[part~=label]')
      .evaluate(
        (label) =>
          (label as HTMLLabelElement).control ===
          (label.getRootNode() as ShadowRoot).querySelector('input'),
      ),
  ).toBe(true);
  await host.evaluate((el) =>
    el.addEventListener('open-input', () => el.setAttribute('data-announced', 'yes')),
  );
  await input.focus();
  await expect(input).toBeFocused();
  await input.fill('typed by the probe');
  await expect(host).toHaveJSProperty('value', 'typed by the probe');
  await expect(host).toHaveAttribute('data-announced', 'yes');
  await host.evaluate((el) => Object.assign(el, { disabled: true }));
  await expect(input).toBeDisabled();
});

test('Escape closes a modal and restores its opener', async ({ page }) => {
  const host = page.locator('open-dialog');
  for (const part of ['header', 'overlay'])
    await expect(host.locator('[part~=' + part + ']')).toHaveCount(1);
  await host.evaluate((el) => {
    const opener = document.createElement('button');
    opener.id = 'dialog-opener';
    document.body.append(opener);
    opener.focus();
    Object.assign(el, { open: true });
  });
  await expect(host.locator('dialog[open]:modal')).toHaveCount(1);
  await page.keyboard.press('Escape');
  await expect(host.locator('dialog')).toHaveJSProperty('open', false);
  await expect(host).toHaveJSProperty('open', false);
  await expect(page.locator('#dialog-opener')).toBeFocused();
});

test('slotted dropdown trigger supports Enter and Escape', async ({ page }) => {
  const trigger = page.locator('open-dropdown [slot=trigger]');
  const panel = page.locator('open-dropdown [part~=content]');
  await expect(panel).toHaveCount(1);
  await expect(trigger).toHaveJSProperty('tabIndex', 0);
  await trigger.focus();
  await expect(trigger).toBeFocused();
  const open = () => panel.evaluate((el) => el.matches(':popover-open'));
  await expect.poll(open).toBe(false);
  await page.keyboard.press('Enter');
  await expect.poll(open).toBe(true);
  await page.keyboard.press('Escape');
  await expect.poll(open).toBe(false);
  await expect(trigger).toBeFocused();
});

test('one button receives the slot and emits clicks for pointer and keyboard', async ({ page }) => {
  const host = page.locator('open-button');
  const button = host.locator('button[part~=control]');
  await expect(host.locator('[part~=control]')).toHaveCount(1);
  await expect(host.locator('a, [hidden]')).toHaveCount(0);
  const texts = await button.evaluate((el) => {
    const text = (node: Node): string => {
      if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? '';
      return Array.from(
        node instanceof HTMLSlotElement ? node.assignedNodes() : node.childNodes,
        text,
      ).join('');
    };
    return [text(el.querySelector('slot')!), text(el)];
  });
  expect(texts).toEqual(['packed button', 'packed button']);
  await host.evaluate((el) => {
    for (const name of ['open-click', 'click'])
      el.addEventListener(name, () =>
        el.setAttribute('data-' + name, String(Number(el.getAttribute('data-' + name)) + 1)),
      );
  });
  await button.click();
  await expect(host).toHaveAttribute('data-open-click', '1');
  await button.focus();
  await expect(button).toBeFocused();
  const before = Number(await host.getAttribute('data-click'));
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => Number(await host.getAttribute('data-click')))
    .toBeGreaterThan(before);
});
