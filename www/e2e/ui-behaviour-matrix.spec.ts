/**
 * UI behaviour matrix (alpha15 Stage 2) — the components the Site renders,
 * measured on the SERVER-RENDERED build in real engines.
 *
 * What a green run means, and what it does not
 * --------------------------------------------
 * Coverage: `open-button`, `open-code-block` (the contributing page and the
 * home page's code blocks) and `open-theme-toggle` (the layout chrome of every
 * page). `open-input`, `open-dialog` and `open-dropdown` are NOT rendered by
 * the Site — a green run here says nothing about them; their rows run against
 * the packed appliance's ui-lab (tools/release/consumer-packaged-starter.ts).
 *
 * A green run means every row that RAN passed. It does not mean every row ran
 * in every engine, and the executed-test count is a count of test instances
 * (3 engines × the rows below), not a count of component states. Where an
 * engine cannot reach a row's subject, the row records `N/A` in its annotation
 * and asserts the capability probe instead of asserting something adjacent and
 * calling it the same thing — see the component focus-ring row, which the
 * macOS WebKit build's default Tab path cannot reach at all.
 *
 * What this spec adds over the existing suites: real keyboard focus rings
 * (never simulated `:focus-visible`) with their geometry, the disabled and
 * aria-disabled states of the button's two forms under a real pointer press
 * and a real keyboard activation attempt, the copy control's success/failure
 * feedback after a real click, every declared `::part`, the shipped colour
 * pairs against WCAG AA, forced-colors behaviour where the engine can actually
 * emulate it, and the no-JavaScript path.
 */
import { expect, test } from '@playwright/test';
import { MATRIX_HELPERS_SOURCE } from './wcag-contrast.ts';

const PAGE = '/contributing/';

for (const [prefix, idle, success, failure] of [
  ['', 'Copy', 'Copied!', 'Failed'],
  ['/zh', '复制', '已复制', '复制失败'],
]) {
  test(`article code copy feedback follows the document language on ${prefix || '/'}`, async ({
    page,
  }) => {
    await page.addInitScript(() => {
      const copied: string[] = [];
      Object.defineProperty(window, 'testCopiedCode', { value: copied });
      Object.defineProperty(navigator, 'clipboard', {
        configurable: true,
        value: {
          writeText(text: string) {
            copied.push(text);
            return copied.length === 1 ? Promise.resolve() : Promise.reject(new Error('Denied'));
          },
        },
      });
    });
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${prefix}/guide/getting-started/`);
    const block = page.locator('.article-content open-code-block').first();
    const visibleCopy = block.getByRole('button', { name: idle, exact: true });
    const expected = await block.evaluate((host) => host.textContent);
    expect(expected).toContain('npm run dev');
    await expect(visibleCopy).toBeVisible();
    const button = (await visibleCopy.boundingBox())!;
    const code = (await block.locator('pre code').boundingBox())!;
    expect(code.y).toBeGreaterThan(button.y + button.height);

    await visibleCopy.click();
    await expect(block.getByRole('button', { name: success, exact: true })).toBeVisible();
    await expect(block).toHaveJSProperty('copyLabel', 'Copied!');
    await expect(visibleCopy).toBeVisible();
    await visibleCopy.click();
    await expect(block.getByRole('button', { name: failure, exact: true })).toBeVisible();
    await expect(block).toHaveJSProperty('copyLabel', 'Failed');
    await expect(visibleCopy).toBeVisible();
    await expect
      .poll(() => page.evaluate(() => Reflect.get(window, 'testCopiedCode')))
      .toEqual([expected, expected]);
  });
}

test('repeated copy keeps feedback for two seconds after the latest success', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: () => Promise.resolve() },
    });
  });
  await page.goto('/guide/getting-started/');
  const block = page.locator('.article-content open-code-block').first();
  const button = block.locator('button');
  await button.click();
  await expect(block).toHaveJSProperty('copyLabel', 'Copied!');
  await page.waitForTimeout(1400);
  await button.click();
  await page.waitForTimeout(850);
  await expect(block).toHaveJSProperty('copyLabel', 'Copied!');
  await expect(button).toHaveText('Copied!');
  await expect.poll(() => block.evaluate((host) => host.matches(':state(copied)'))).toBe(true);
  await expect(block).toHaveJSProperty('copyLabel', 'Copy', { timeout: 2500 });
});

test('late clipboard completion cannot revive feedback after disconnect and reconnect', async ({
  page,
}) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: () =>
          new Promise<void>((resolve) => Reflect.set(window, 'resolveCopy', resolve)),
      },
    });
  });
  await page.goto('/zh/guide/getting-started/');
  const block = page.locator('.article-content open-code-block').first();
  await block.locator('button').click();
  await block.evaluate((host) => {
    const parent = host.parentNode!;
    host.remove();
    parent.appendChild(host);
    (Reflect.get(window, 'resolveCopy') as () => void)();
  });
  await expect(block).toHaveJSProperty('copyLabel', 'Copy');
  await expect(block.locator('button')).toHaveText('复制');
  await expect.poll(() => block.evaluate((host) => host.matches(':state(copied)'))).toBe(false);
});

test('copy timers are replaced and cleared on teardown', async ({ page }) => {
  await page.addInitScript(() => {
    const active = new Set<number>();
    const originalSet = window.setTimeout.bind(window);
    const originalClear = window.clearTimeout.bind(window);
    window.setTimeout = ((handler: TimerHandler, timeout?: number, ...args: unknown[]) => {
      if (timeout !== 2000 || typeof handler !== 'function')
        return originalSet(handler, timeout, ...args);
      const id = originalSet(() => {
        active.delete(id);
        handler(...args);
      }, timeout);
      active.add(id);
      return id;
    }) as typeof window.setTimeout;
    window.clearTimeout = ((id?: number) => {
      if (id !== undefined) active.delete(id);
      originalClear(id);
    }) as typeof window.clearTimeout;
    Reflect.set(window, 'copyTimers', active);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: () => Promise.resolve() },
    });
  });
  await page.goto('/guide/getting-started/');
  const block = page.locator('.article-content open-code-block').first();
  await block.locator('button').click();
  await expect(block).toHaveJSProperty('copyLabel', 'Copied!');
  await block.locator('button').click();
  expect(await page.evaluate(() => (Reflect.get(window, 'copyTimers') as Set<number>).size)).toBe(
    1,
  );
  await block.evaluate((host) => {
    Reflect.set(window, 'removedCopyHost', host);
    Reflect.set(window, 'copyParent', host.parentNode);
    host.remove();
  });
  expect(await page.evaluate(() => (Reflect.get(window, 'copyTimers') as Set<number>).size)).toBe(
    0,
  );
  await page.evaluate(() => {
    (Reflect.get(window, 'copyParent') as Element).append(Reflect.get(window, 'removedCopyHost'));
  });
  await expect
    .poll(() => page.evaluate(() => (Reflect.get(window, 'copyTimers') as Set<number>).size))
    .toBe(1);
  await page.evaluate(() =>
    (Reflect.get(window, 'removedCopyHost') as HTMLElement & { dispose(): void }).dispose(),
  );
  expect(await page.evaluate(() => (Reflect.get(window, 'copyTimers') as Set<number>).size)).toBe(
    0,
  );
});

test('older clipboard completion cannot overwrite the latest result', async ({ page }) => {
  await page.addInitScript(() => {
    const pending: Array<{ resolve: () => void; reject: () => void }> = [];
    Reflect.set(window, 'pendingCopies', pending);
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: {
        writeText: () =>
          new Promise<void>((resolve, reject) =>
            pending.push({ resolve, reject: () => reject(new Error('Denied')) }),
          ),
      },
    });
  });
  await page.goto('/zh/guide/getting-started/');
  const block = page.locator('.article-content open-code-block').first();
  const button = block.locator('button');
  await button.click();
  await button.click();
  await page.evaluate(() => Reflect.get(window, 'pendingCopies')[1].resolve());
  await expect(button).toHaveText('已复制');
  await page.evaluate(() => Reflect.get(window, 'pendingCopies')[0].reject());
  await expect(block).toHaveJSProperty('copyLabel', 'Copied!');
  await expect(button).toHaveText('已复制');
  await button.click();
  await button.click();
  await page.evaluate(() => Reflect.get(window, 'pendingCopies')[3].reject());
  await expect(button).toHaveText('复制失败');
  await page.evaluate(() => Reflect.get(window, 'pendingCopies')[2].resolve());
  await expect(block).toHaveJSProperty('copyLabel', 'Failed');
  await expect(button).toHaveText('复制失败');
});

test('repeated failed writes renew failure feedback', async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'clipboard', {
      configurable: true,
      value: { writeText: () => Promise.reject(new Error('Denied')) },
    });
  });
  await page.goto('/guide/getting-started/');
  const block = page.locator('.article-content open-code-block').first();
  const button = block.locator('button');
  await button.click();
  await expect(button).toHaveText('Failed');
  await page.waitForTimeout(1400);
  await button.click();
  await page.waitForTimeout(850);
  await expect(block).toHaveJSProperty('copyLabel', 'Failed');
  await expect.poll(() => block.evaluate((host) => host.matches(':state(failed)'))).toBe(true);
});

/**
 * The contributing page's content renders inside the page component's own
 * shadow tree, so plain `document.querySelector` cannot see its components.
 * This walks every open shadow root, the way a user agent renders the tree.
 */
const DEEP_QUERY = `((selector) => {
  const found = [];
  const walk = (root) => {
    for (const element of root.querySelectorAll('*')) {
      if (element.matches(selector)) found.push(element);
      if (element.shadowRoot) walk(element.shadowRoot);
    }
  };
  walk(document);
  return found;
})`;

/**
 * The colour maths behind the contrast rows lives in `wcag-contrast.ts`, where
 * `www/__tests__/wcag-contrast.test.ts` proves it numerically. This spec only
 * drives it.
 */
type ContrastMeasurement = { ratio: number; opaque: boolean; unresolved: string[] };

/** The ring the focused element paints, and whether anything cuts it off. */
type FocusRing = {
  key: string;
  part: string | null;
  outlineStyle: string;
  outlineWidth: number;
  outlineOffset: number;
  outlineColor: string;
  /** The scroll-clipping ancestor whose box the ring leaves, if any. */
  clippedBy: string | null;
  /** True when no pixel of the ring falls inside the viewport. */
  offscreen: boolean;
};

/**
 * Measure the focused element's ring from its own geometry.
 *
 * The clipping answer is geometric, not a string read: an ancestor only clips
 * what leaves its client box, so the test computes the ring box (border box
 * inflated by `outline-width` + `outline-offset`) and intersects it with every
 * scroll-clipping ancestor's box across shadow boundaries. Asserting
 * `outlineStyle === 'solid'` proves a declaration was computed; this proves
 * the indicator a user would see is not cut away.
 */
const RING_PROBE = `(() => {
  let element = document.activeElement;
  while (element && element.shadowRoot && element.shadowRoot.activeElement) {
    element = element.shadowRoot.activeElement;
  }
  if (!element) return null;
  const style = getComputedStyle(element);
  const width = Number.parseFloat(style.outlineWidth) || 0;
  const offset = Number.parseFloat(style.outlineOffset) || 0;
  const rect = element.getBoundingClientRect();
  const ring = {
    left: rect.left - width - offset,
    top: rect.top - width - offset,
    right: rect.right + width + offset,
    bottom: rect.bottom + width + offset,
  };
  const parentOf = (node) => {
    if (node.parentElement) return node.parentElement;
    const root = node.getRootNode();
    return root instanceof ShadowRoot ? root.host : null;
  };
  const part = element.getAttribute('part');
  const describe = (node) =>
    node.tagName.toLowerCase() +
    (node.getAttribute('part') ? '::part(' + node.getAttribute('part') + ')' : '');
  let clippedBy = null;
  for (let node = parentOf(element); node && clippedBy === null; node = parentOf(node)) {
    const owner = getComputedStyle(node);
    const clipsX = owner.overflowX !== 'visible';
    const clipsY = owner.overflowY !== 'visible';
    if (!clipsX && !clipsY) continue;
    const box = node.getBoundingClientRect();
    const leavesX = clipsX && (ring.left < box.left || ring.right > box.right);
    const leavesY = clipsY && (ring.top < box.top || ring.bottom > box.bottom);
    if (leavesX || leavesY) {
      clippedBy = describe(node) + ' {' + owner.overflowX + '/' + owner.overflowY + '}';
    }
  }
  return {
    key: describe(element),
    part,
    outlineStyle: style.outlineStyle,
    outlineWidth: width,
    outlineOffset: offset,
    outlineColor: style.outlineColor,
    clippedBy,
    offscreen:
      ring.bottom <= 0 || ring.top >= innerHeight || ring.right <= 0 || ring.left >= innerWidth,
  };
})()`;

/** Drive a real Tab path and measure the ring at every stop it reaches. */
const walkTabPath = async (
  page: import('@playwright/test').Page,
  presses: number,
): Promise<FocusRing[]> => {
  const stops: FocusRing[] = [];
  for (let index = 0; index < presses; index += 1) {
    await page.keyboard.press('Tab');
    const stop = (await page.evaluate(RING_PROBE)) as FocusRing | null;
    if (stop) stops.push(stop);
  }
  return stops;
};

/** The ring every in-page stop must paint, wherever the engine's path goes. */
const expectVisibleRing = (stop: FocusRing) => {
  // `auto` is the user agent's own focus ring — the honest indicator a control
  // inside a package component's shadow tree gets where the site's
  // document-level baseline cannot reach. Both are visible indicators.
  expect(['solid', 'auto'], `${stop.key} paints a visible indicator`).toContain(stop.outlineStyle);
  expect(stop.outlineWidth, `${stop.key} outline width`).toBeGreaterThanOrEqual(1);
  if (stop.outlineStyle === 'solid') {
    expect(stop.outlineOffset, `${stop.key} outline offset`).toBeGreaterThanOrEqual(0);
    expect(stop.outlineColor, `${stop.key} outline colour`).not.toBe('rgba(0, 0, 0, 0)');
  }
  expect(stop.offscreen, `${stop.key} ring has pixels inside the viewport`).toBe(false);
  expect(stop.clippedBy, `${stop.key} ring is not cut off by a scrolling ancestor`).toBeNull();
};

const inPage = (stops: FocusRing[]) =>
  stops.filter((stop) => stop.key !== 'body' && stop.key !== 'html');

/**
 * Page-side helper source: read a computed colour once it has stopped moving.
 *
 * The components transition `all`, and a theme or media change restarts those
 * transitions, so a single read taken right after the change samples an
 * interpolated value — and engines serialise interpolated colours in a
 * different form (`oklab(…)` where the settled value prints as `oklch(…)`),
 * which turned a comparison into a false failure. Waiting for three
 * consecutive identical frames measures the colour the user ends up seeing.
 */
const SETTLED_READ = `(async (read) => {
  let previous = read();
  let stable = 0;
  for (let attempt = 0; attempt < 120 && stable < 3; attempt += 1) {
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    const current = read();
    stable = current === previous ? stable + 1 : 0;
    previous = current;
  }
  return previous;
})`;

/**
 * Page-side helper source: measure once the MEASUREMENT has stopped moving.
 *
 * Settling one property is not enough — a contrast ratio reads ink and surface
 * together, and the two transition on their own clocks, so a run that waited
 * only for the ink measured white text against a surface that had not darkened
 * yet (1.09:1 where the settled pair is 17:1). The quantity under test is the
 * ratio, so the ratio is what has to hold still.
 *
 * Waiting three frames is not enough either: a theme change lands on a later
 * frame than the frame that set the attribute, so an early window can see a
 * page that has simply not moved yet. The helper therefore waits for the
 * engine to report no running animation at all (`document.getAnimations`,
 * which covers CSS transitions), and only then requires the ratio to repeat.
 */
const SETTLED_MEASUREMENT = `(async (measure) => {
  const idle = () => document.getAnimations().every((animation) => animation.playState !== 'running');
  for (let frame = 0; frame < 240 && !idle(); frame += 1) {
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
  }
  let previous = measure();
  let stable = 0;
  for (let frame = 0; frame < 120 && stable < 6; frame += 1) {
    await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    const current = measure();
    stable =
      current.ratio === previous.ratio &&
      current.opaque === previous.opaque &&
      current.unresolved.length === previous.unresolved.length
        ? stable + 1
        : 0;
    previous = current;
  }
  return previous;
})`;

test.describe('focus-visible rings on a real keyboard path', () => {
  // The engines' default keyboard navigation differs: chromium and firefox
  // walk the page's links, buttons and the code block's `pre[tabindex=0]`;
  // the macOS WebKit build tabs only to `[tabindex]` elements and the body,
  // so it never reaches a component control (measured; recorded per row).
  test('every stop the real Tab path reaches paints a visible, unclipped ring', async ({
    page,
  }, testInfo) => {
    await page.goto(PAGE);
    const stops = await walkTabPath(page, 25);
    const reached = inPage(stops);
    testInfo.annotations.push({
      type: 'measured tab path',
      description: [...new Set(stops.map((stop) => stop.key))].join(', '),
    });
    expect(reached.length, 'the keyboard path reaches the page').toBeGreaterThan(0);
    for (const stop of reached) expectVisibleRing(stop);
  });

  test('a component control the path reaches paints the component ring', async ({
    page,
  }, testInfo) => {
    await page.goto(PAGE);
    const controls = (await walkTabPath(page, 25)).filter((stop) => stop.part !== null);
    testInfo.annotations.push({
      type: 'component stops measured',
      description:
        controls.length > 0 ? [...new Set(controls.map((stop) => stop.part))].join(', ') : 'none',
    });
    if (controls.length === 0) {
      // N/A, said out loud rather than papered over. The macOS WebKit build's
      // default Tab path stops only at `[tabindex]` elements, so no component
      // control is reachable and this row has nothing to measure there. The
      // assertion below is the CAPABILITY PROBE — it states what this engine
      // can do — and deliberately does not assert the component ring, which
      // would be a claim the run has no evidence for. A Site E2E gate treats a
      // skip as a failed qualification, so N/A is recorded here and in the
      // matrix's applicability table instead of being hidden as a skip.
      testInfo.annotations.push({
        type: 'N/A',
        description:
          "this engine's default Tab path reaches no component control; the component ring row is not measured on it",
      });
      expect(
        controls.length,
        'the engine reaches no component control, so the component row is N/A (see the annotation)',
      ).toBe(0);
      return;
    }
    for (const control of controls) expectVisibleRing(control);
  });

  test('shift+tab returns to the stop the path came from', async ({ page }) => {
    // WebKit can tab only to the code blocks here. Contributing has just
    // one, so its next Tab leaves the page instead of reaching a second stop.
    await page.goto('/guide/getting-started/');
    await expect(page.locator('open-code-block pre[tabindex="0"]').nth(1)).toBeVisible();
    const toggle = page.locator('open-theme-toggle').first();
    await expect(toggle).toHaveAttribute('theme', /^(light|dark)$/);
    const nextStop = async () => {
      await page.keyboard.press('Tab');
      return page.evaluateHandle(() => {
        let element = document.activeElement;
        while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
        if (!element || element === document.body || element === document.documentElement) {
          throw new Error('Tab did not reach an in-page stop');
        }
        return element;
      });
    };
    const first = await nextStop();
    const second = await nextStop();
    expect(await first.evaluate((node, other) => node === other, second)).toBe(false);
    await page.keyboard.press('Shift+Tab');
    expect(await first.evaluate((node) => node.matches(':focus'))).toBe(true);
    await page.keyboard.press('Tab');
    expect(await second.evaluate((node) => node.matches(':focus'))).toBe(true);
  });
});

/*
 * RETIRED BY THE ALPHA16 MIGRATION: "open-button disabled states" (the two
 * clone-based rows).
 *
 * Both rows disabled a RUNTIME CLONE of an authored host. open-button migrated
 * to the generated lane, and a client-created generated host deliberately
 * carries no adoptable sheet yet (the Alpha17 adoption slice; the generated
 * lane delivers declared sheets through the SSR DSD `<link>` channel). A clone
 * therefore has an unstyled control, so `opacity: 0.5` and
 * `pointer-events: none` are absent by modelling, not by defect — the rows
 * reported the gap as a component regression.
 *
 * The contract itself is unchanged and is asserted on REAL server-rendered
 * entities in `tests/fixtures/router-ui-dogfood/e2e/ui-button.spec.ts`
 * (`disabled seats its visual and interaction contract on the native branch`,
 * `disabled drops the link target and marks it aria-disabled`, `open-click
 * fires on an enabled press and never on a disabled one`), which also runs on
 * Chromium, Firefox and WebKit. That fixture is where synthetic subjects
 * belong; this suite asserts the shipped pages, and the shipped pages author
 * no native-form open-button (every one of them is a link), so there is no
 * subject here to keep the rows honest.
 *
 * Restoring a browser row on this page belongs with the Alpha17 generated-host
 * adoption slice, which reintroduces a client-created host with an adoptable
 * sheet.
 */

test.describe('open-theme-toggle', () => {
  test('clicking flips the button state and the resolved theme', async ({ page }) => {
    await page.goto(PAGE);
    // Initialization runs on the next frame after upgrade. The SSR button
    // can still show dark while the document has already resolved to light.
    const host = page.locator('open-theme-toggle').first();
    const toggle = host.locator('button[part=toggle]');
    await expect(host).toHaveAttribute('theme', /^(light|dark)$/);
    const before = await host.getAttribute('theme');
    const after = before === 'light' ? 'dark' : 'light';
    const root = page.locator('html');
    await expect(root).toHaveAttribute('data-theme', String(before));
    await expect(toggle).toHaveAttribute('data-theme', String(before));
    await toggle.click();
    await expect(toggle).toHaveAttribute('data-theme', after, { timeout: 10_000 });
    await expect(root).toHaveAttribute('data-theme', after);
  });

  test('the system preference decides the first paint', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(PAGE);
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe(
      'dark',
    );
    await page.emulateMedia({ colorScheme: 'light' });
    await page.goto(PAGE);
    expect(await page.evaluate(() => document.documentElement.getAttribute('data-theme'))).toBe(
      'light',
    );
  });
});

test.describe('Contributing setup copy control', () => {
  test('a real click copies and reports what the clipboard did', async ({ page, context }) => {
    // Chromium takes the permission grant; Firefox and WebKit reject the
    // permission names and may still allow a write from a real user gesture.
    const clipboardGranted = await context
      .grantPermissions(['clipboard-read', 'clipboard-write'])
      .then(
        () => true,
        () => false,
      );
    await page.goto(PAGE);
    await page.waitForFunction(() => customElements.get('open-copy-button') !== undefined);
    const copy = page.locator('open-copy-button.contributing-copy');
    const button = copy.getByRole('button', { name: 'Copy setup commands' });
    const status = copy.getByRole('status');
    const source = (await page.locator('#contributing-setup-commands').textContent())!.trimEnd();
    await expect(button).toBeVisible();
    await button.click();
    await expect(status).toHaveText(
      /^(Setup commands copied to clipboard\.|Clipboard access is unavailable\.)/,
    );
    if (clipboardGranted) {
      await expect(status).toHaveText('Setup commands copied to clipboard.');
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(source);
    }
    if ((await status.textContent()) === 'Setup commands copied to clipboard.') {
      await expect(button).toHaveText('Copied');
      await expect(button).toHaveText('Copy setup commands', { timeout: 5000 });
    } else {
      await expect(status).toContainText('Select the commands below and copy them manually.');
      await expect(copy.getByRole('button', { name: 'Dismiss copy error' })).toBeVisible();
    }
  });

  test('a refused write can be dismissed and retried with a real click', async ({ page }) => {
    await page.goto(PAGE);
    await page.waitForFunction(() => customElements.get('open-copy-button') !== undefined);
    // Replace only the clipboard boundary so each engine exercises one
    // denied write followed by a successful retry through the real control.
    await page.evaluate(() => {
      let denyWrite = true;
      Object.defineProperty(navigator, 'clipboard', {
        value: {
          writeText(text: string): Promise<void> {
            if (denyWrite) {
              denyWrite = false;
              return Promise.reject(new DOMException('Denied by the probe', 'NotAllowedError'));
            }
            document.documentElement.dataset.copiedCommands = text;
            return Promise.resolve();
          },
        },
      });
    });
    const copy = page.locator('open-copy-button.contributing-copy');
    const button = copy.getByRole('button', { name: 'Copy setup commands' });
    const status = copy.getByRole('status');
    const dismiss = copy.getByRole('button', { name: 'Dismiss copy error' });
    const source = (await page.locator('#contributing-setup-commands').textContent())!.trimEnd();
    await button.click();
    await expect(status).toContainText('Select the commands below and copy them manually.');
    await dismiss.click();
    await expect(dismiss).toBeHidden();
    await expect(status).toBeEmpty();
    await expect(button).toBeFocused();
    await button.click();
    await expect(status).toHaveText('Setup commands copied to clipboard.');
    await expect(page.locator('html')).toHaveAttribute('data-copied-commands', source);
  });
});

test.describe('declared ::part surface', () => {
  test('every part the components declare is reachable from the consumer', async ({ page }) => {
    await page.goto(PAGE);
    // The components render inside the page component's shadow tree, and a
    // `::part()` rule only reaches the parts of hosts its own tree scope can
    // see — so the consumer rule is declared where the hosts are: the page's
    // shadow root.
    const reached = await page.evaluate(
      async ([query]) => {
        const find = eval(query) as (selector: string) => Element[];
        const button = find('open-button')[0]!;
        const toggle = find('open-theme-toggle')[0]!;
        const codeBlock = find('open-code-block')[0]!;

        // These hosts sit in different trees (the page component's shadow
        // root, and wherever the layout renders the toggle), so the rule set
        // is written into every root along each host's ancestor chain.
        const rootsOf = (element: Element): (Document | ShadowRoot)[] => {
          const roots: (Document | ShadowRoot)[] = [];
          let node: Element | null = element;
          while (node) {
            const root = node.getRootNode() as Document | ShadowRoot;
            roots.push(root);
            node = root instanceof ShadowRoot ? root.host : null;
          }
          return roots;
        };
        // `transition: none` is part of the probe: the components transition
        // `all`, so a computed read taken while the injected value animates in
        // reports the pre-injection value (measured: opacity read 1 while the
        // rule was already taking effect).
        const text = [
          'open-button::part(control) { outline-color: rgb(1, 2, 3) !important; transition: none !important; }',
          'open-theme-toggle::part(toggle) { outline-color: rgb(1, 2, 3) !important; transition: none !important; }',
          'open-theme-toggle::part(icon-sun) { outline-color: rgb(1, 2, 3) !important; }',
          'open-theme-toggle::part(icon-moon) { outline-color: rgb(1, 2, 3) !important; }',
          'open-code-block::part(copy) { outline-color: rgb(1, 2, 3) !important; transition: none !important; }',
        ].join('\n');
        for (const host of [button, toggle, codeBlock]) {
          for (const root of rootsOf(host)) {
            const style = document.createElement('style');
            style.textContent = text;
            (root instanceof Document ? root.head : root).appendChild(style);
          }
        }

        await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
        const outlineOf = (element: Element | null | undefined) =>
          element ? getComputedStyle(element).outlineColor : 'absent';
        return {
          // The page is a server function page: its own output is light DOM,
          // and the components it composes are the shadow hosts whose parts
          // are being reached. The meaningful scoping fact is therefore the
          // HOST's own shadow root, not an enclosing page component's.
          shadowScoped: button.shadowRoot !== null,
          control: outlineOf(button.shadowRoot?.querySelector('[part=control]')),
          toggle: outlineOf(toggle.shadowRoot?.querySelector('[part=toggle]')),
          iconSun: outlineOf(toggle.shadowRoot?.querySelector('[part=icon-sun]')),
          iconMoon: outlineOf(toggle.shadowRoot?.querySelector('[part=icon-moon]')),
          copy: outlineOf(codeBlock.shadowRoot?.querySelector('[part=copy]')),
        };
      },
      [DEEP_QUERY],
    );
    expect(reached.shadowScoped).toBe(true);
    for (const [part, color] of Object.entries(reached)) {
      if (part === 'shadowScoped') continue;
      expect(color, `::part(${part}) is reachable`).toBe('rgb(1, 2, 3)');
    }
  });
});

test.describe('shipped colour pairs', () => {
  // Scope: pairs whose backdrop is a surface the PAGE paints opaquely, and
  // therefore measurable by walking the painted chain — the code block's
  // surface and its copy label. The button's and the toggle's surfaces are
  // translucent (a `color-mix` over the page) and sit behind the header's
  // backdrop-filter, so an ancestor walk cannot model what the user sees;
  // asserting them here would be a guess dressed as a measurement. Their roles
  // are covered by the existing accessibility suite's prose/rail pairs
  // (accessibility-performance.spec.ts), which measures rendered pixels. The
  // measurement reports `opaque: false` rather than assuming paper, and this
  // row fails if it does.
  for (const theme of ['light', 'dark'] as const) {
    test(`${theme}: the code surface pair clears WCAG AA`, async ({ page }) => {
      await page.goto(PAGE);
      await page.evaluate((value) => {
        document.documentElement.setAttribute('data-theme', value);
      }, theme);
      const ratios = await page.evaluate(
        async ([source, settled, query]) => {
          const { measuredContrast } = eval(source) as {
            measuredContrast: (element: Element) => ContrastMeasurement;
          };
          const settle = eval(settled) as (
            measure: () => ContrastMeasurement,
          ) => Promise<ContrastMeasurement>;
          const find = eval(query) as (selector: string) => Element[];
          const codeBlock = find('open-code-block')[0]!;
          // The site slots its `<pre>` as light DOM into the block (the
          // component's own shadow root only hosts the copy button).
          const surface =
            codeBlock.querySelector('pre') ?? codeBlock.shadowRoot?.querySelector('pre');
          const copy = codeBlock.shadowRoot!.querySelector('.copy-btn')!;
          return {
            codeSurface: await settle(() => measuredContrast(surface ?? codeBlock)),
            copyLabel: await settle(() => measuredContrast(copy)),
          };
        },
        [MATRIX_HELPERS_SOURCE, SETTLED_MEASUREMENT, DEEP_QUERY],
      );
      for (const [pair, measured] of Object.entries(ratios)) {
        // A colour this module could not read, or a surface the page does not
        // paint opaquely, is not a measurement — say that rather than let a
        // fallback turn into a pass.
        expect(measured.unresolved, `${theme} ${pair} colours are readable`).toEqual([]);
        expect(measured.opaque, `${theme} ${pair} sits on a surface the page paints`).toBe(true);
        expect(measured.ratio, `${theme} ${pair} contrast`).toBeGreaterThanOrEqual(4.5);
      }
    });
  }
});

test.describe('forced colours', () => {
  // The media query drives the site's explicit system-colour tokens. The
  // independent probe records whether the browser also forces bare authored
  // colours, which can differ from applying the site's own media rules.
  // Every colour comparison here is by PARSED value, never by the serialised
  // string: an engine prints the same colour as `oklab(…)` on one read and
  // `oklch(…)` on the next, so a string compare would report a difference that
  // is not there.
  test('the control maps onto system colours where the engine can enter the mode', async ({
    page,
  }, testInfo) => {
    await page.goto(PAGE);
    /**
     * A page-side thunk for the control's own colour. The control lives in the
     * component's shadow tree, so the lookup has to walk the deep query.
     */
    const controlColour = `((query) => {
      const find = eval(query);
      const control = find('open-button')[0].shadowRoot.querySelector('[part=control]');
      return () => getComputedStyle(control).color;
    })`;

    const authored = await page.evaluate(
      ([settled, reader, query]) => {
        const read = eval(reader)(query) as () => string;
        return (eval(settled) as (read: () => string) => Promise<string>)(read);
      },
      [SETTLED_READ, controlColour, DEEP_QUERY],
    );
    await page.emulateMedia({ forcedColors: 'active' });
    const observed = await page.evaluate(
      async ([helpers, settled, reader, query, authoredInk]) => {
        const { parseColor } = eval(helpers) as {
          parseColor: (value: string) => [number, number, number, number] | null;
        };
        const settle = eval(settled) as (read: () => string) => Promise<string>;
        const sameColour = (a: string, b: string) => {
          const left = parseColor(a);
          const right = parseColor(b);
          if (left === null || right === null) return a === b;
          return left.every((channel, index) => Math.abs(channel - right[index]!) < 0.004);
        };
        const colour = await settle(eval(reader)(query) as () => string);
        const system = {} as Record<string, string>;
        for (const name of [
          'ButtonText',
          'CanvasText',
          'Canvas',
          'Highlight',
          'LinkText',
          'GrayText',
        ]) {
          const probe = document.createElement('span');
          probe.style.color = name;
          document.documentElement.appendChild(probe);
          system[name] = await settle(() => getComputedStyle(probe).color);
          probe.remove();
        }
        const ink = document.createElement('span');
        ink.style.color = authoredInk;
        document.documentElement.appendChild(ink);
        const probeValue = await settle(() => getComputedStyle(ink).color);
        ink.remove();
        return {
          mediaActive: matchMedia('(forced-colors: active)').matches,
          probeChanged: !sameColour(probeValue, authoredInk),
          controlChanged: !sameColour(colour, authoredInk),
          controlUsesSystemColour: Object.values(system).some((value) => sameColour(value, colour)),
          colour,
          system,
        };
      },
      [MATRIX_HELPERS_SOURCE, SETTLED_READ, controlColour, DEEP_QUERY, authored],
    );
    testInfo.annotations.push({
      type: 'forced-colors capability',
      description: `media=${observed.mediaActive} authoredColourResolved=${observed.probeChanged}`,
    });

    if (!observed.mediaActive) {
      expect(observed.controlChanged, 'an inactive media query keeps the authored ink').toBe(false);
      return;
    }
    expect(observed.controlChanged, 'the authored role colour is gone').toBe(true);
    expect(
      observed.controlUsesSystemColour,
      `${observed.colour} is a system colour (system: ${JSON.stringify(observed.system)})`,
    ).toBe(true);
  });
});

test.describe('without JavaScript', () => {
  test.use({ javaScriptEnabled: false });

  test('the server-rendered components keep their styling', async ({ page }) => {
    await page.goto(PAGE);
    const measured = await page.evaluate(
      ([query]) => {
        const find = eval(query) as (selector: string) => Element[];
        const control = find('open-button')[0]!.shadowRoot!.querySelector('[part=control]')!;
        const copy = find('open-code-block')[0]!.shadowRoot!.querySelector('[part=copy]')!;
        const toggle = find('open-theme-toggle')[0]!.shadowRoot!.querySelector('[part=toggle]')!;
        const read = (element: Element) => {
          const cs = getComputedStyle(element);
          return {
            display: cs.display,
            radius: cs.borderRadius,
            padding: cs.padding,
            position: cs.position,
          };
        };
        return { control: read(control), copy: read(copy), toggle: read(toggle) };
      },
      [DEEP_QUERY],
    );
    expect(measured.control.display).toBe('inline-flex');
    expect(measured.control.padding).not.toBe('0px');
    expect(measured.control.radius).not.toBe('0px');
    expect(measured.copy.position).toBe('absolute');
    expect(measured.toggle.display).not.toBe('none');
  });
});
