import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  chromium,
  firefox,
  webkit,
  type Browser,
  type BrowserContextOptions,
  type BrowserType,
  type Page,
} from 'playwright';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { serveStatic } from '../../tools/lib/static-server.ts';
import { buildOros } from '../scripts/build.js';

const orosRoot = join(import.meta.dirname, '..');
const siteRoot = join(orosRoot, '..', 'oros-site');

const engines: [string, BrowserType][] = [
  ['chromium', chromium],
  ['firefox', firefox],
  ['webkit', webkit],
];
const widths = [390, 1280] as const;

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

let output = '';
let origin = '';
let closeServer: (() => Promise<void>) | null = null;
const browsers = new Map<string, Browser>();

beforeAll(async () => {
  // Always rebuild: the site theme (including O8's close-button override in
  // `src/theme/shell.css`) is copied into `dist/theme`, so a stale dist would
  // let this committed browser regression pass against the wrong stylesheet.
  await buildOros(orosRoot);
  output = await mkdtemp(join(tmpdir(), 'oros-lazy-search-'));
  const previous = process.cwd();
  process.chdir(siteRoot);
  try {
    const config = (await import('../../oros-site/oros.config.js')).default;
    const { buildSite } = await import('../dist/generator.js');
    await buildSite({ ...config, output });
  } finally {
    process.chdir(previous);
  }
  const server = await serveStatic(output);
  origin = server.origin;
  closeServer = server.close;
  for (const [name, type] of engines) browsers.set(name, await type.launch());
}, 120_000);

afterAll(async () => {
  await Promise.all([...browsers.values()].map((browser) => browser.close()));
  await closeServer?.();
  if (output) await rm(output, { recursive: true, force: true });
});

interface SearchState {
  activeTag: string | null;
  activeIsLazy: boolean;
  activeInDialog: boolean;
  activeInTrigger: boolean;
  lazyVisible: boolean;
  lazyExpanded: string | null;
  lazyControls: string | null;
  lazyRect: Box | null;
  lazyIdentity: boolean;
  triggerDefined: boolean;
  triggerVisible: boolean;
  triggerDisplay: string | null;
  dialogId: string | null;
  dialogOpen: boolean;
  closeVisible: boolean;
  closeRect: Box | null;
  scrollWidth: number;
  innerWidth: number;
  shifts: number[];
}

function readState(page: Page): Promise<SearchState> {
  return page.evaluate(() => {
    const view = window as unknown as {
      __lazyOriginal?: Element | null;
      __shifts?: number[];
    };
    const active = document.activeElement;
    const lazy = document.querySelector<HTMLElement>('[data-search-lazy]');
    const trigger = document.querySelector<HTMLElement>('pagefind-modal-trigger');
    const dialog = document.querySelector<HTMLDialogElement>('pagefind-modal dialog.pf-modal');
    const close = document.querySelector<HTMLElement>('pagefind-modal .pf-modal-close');
    const box = (element: Element | null): Box | null => {
      if (!element) return null;
      const rect = element.getBoundingClientRect();
      return {
        x: Math.round(rect.x * 100) / 100,
        y: Math.round(rect.y * 100) / 100,
        width: Math.round(rect.width * 100) / 100,
        height: Math.round(rect.height * 100) / 100,
      };
    };
    return {
      activeTag: active?.tagName ?? null,
      activeIsLazy: active === lazy,
      activeInDialog: Boolean(dialog && active && dialog.contains(active)),
      activeInTrigger: Boolean(active?.closest('pagefind-modal-trigger')),
      lazyVisible: Boolean(lazy?.checkVisibility()),
      lazyExpanded: lazy?.getAttribute('aria-expanded') ?? null,
      lazyControls: lazy?.getAttribute('aria-controls') ?? null,
      lazyRect: box(lazy),
      lazyIdentity: view.__lazyOriginal === lazy,
      triggerDefined: Boolean(customElements.get('pagefind-modal-trigger')),
      triggerVisible: Boolean(trigger?.checkVisibility()),
      triggerDisplay: trigger ? getComputedStyle(trigger).display : null,
      dialogId: dialog?.id ?? null,
      dialogOpen: dialog?.open ?? false,
      closeVisible: Boolean(close?.checkVisibility()),
      closeRect: box(close),
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth,
      shifts: view.__shifts ?? [],
    };
  });
}

interface FreshPage {
  context: Awaited<ReturnType<Browser['newContext']>>;
  page: Page;
  uiRequests: string[];
}

async function freshGuide(
  browser: Browser,
  width: number,
  options: BrowserContextOptions = {},
): Promise<FreshPage> {
  const context = await browser.newContext({
    viewport: { width, height: 844 },
    ...options,
  });
  const page = await context.newPage();
  const uiRequests: string[] = [];
  page.on('request', (request) => {
    const pathname = new URL(request.url()).pathname;
    if (/^\/pagefind\/pagefind-component-ui\.(?:js|css)$/.test(pathname)) uiRequests.push(pathname);
  });
  await page.goto(origin + '/guide', { waitUntil: 'load' });
  await page.evaluate(() => {
    const view = window as unknown as {
      __lazyOriginal?: Element | null;
      __shifts?: number[];
    };
    view.__lazyOriginal = document.querySelector('[data-search-lazy]');
    view.__shifts = [];
    try {
      // Layout-shift entries are Chromium-only; geometry assertions cover the
      // other engines. Observing after load isolates shifts caused by search.
      new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          const shift = entry as unknown as { hadRecentInput?: boolean; value?: number };
          if (!shift.hadRecentInput && typeof shift.value === 'number') {
            view.__shifts!.push(shift.value);
          }
        }
      }).observe({ type: 'layout-shift' });
    } catch {
      // Unsupported entry type: no layout-shift data in this engine.
    }
  });
  return { context, page, uiRequests };
}

function waitForSearchLoaded(page: Page): Promise<unknown> {
  return page.waitForFunction(
    () =>
      Boolean(customElements.get('pagefind-modal-trigger')) &&
      Boolean(document.querySelector('pagefind-modal dialog.pf-modal')),
    undefined,
    { timeout: 15_000 },
  );
}

function waitForDialogOpen(page: Page): Promise<unknown> {
  return page.waitForFunction(
    () =>
      document.querySelector<HTMLDialogElement>('pagefind-modal dialog.pf-modal')?.open === true,
    undefined,
    { timeout: 15_000 },
  );
}

function waitForDialogClosed(page: Page): Promise<unknown> {
  return page.waitForFunction(
    () => {
      const dialog = document.querySelector<HTMLDialogElement>('pagefind-modal dialog.pf-modal');
      const lazy = document.querySelector('[data-search-lazy]');
      return dialog?.open === false && lazy?.getAttribute('aria-expanded') === 'false';
    },
    undefined,
    { timeout: 15_000 },
  );
}

/**
 * Reach the lazy button with the real Tab order when the platform includes
 * buttons in it (Chromium, Firefox, and WebKit with full keyboard access). macOS
 * WebKit's default tab order skips buttons, so fall back to programmatic focus
 * there; the focus-retention assertion below still covers the R5 path.
 */
async function focusLazy(page: Page, engineName: string): Promise<void> {
  for (let index = 0; index < 20; index += 1) {
    await page.keyboard.press('Tab');
    if (await page.evaluate(() => document.activeElement?.matches('[data-search-lazy]') === true)) {
      return;
    }
  }
  if (engineName !== 'webkit') throw new Error('Tab order did not reach the lazy search button');
  await page.locator('[data-search-lazy]').focus();
}

for (const [engineName] of engines) {
  describe(`${engineName} Oros lazy search`, () => {
    for (const width of widths) {
      test(`keeps the trigger focused and stable through Pagefind load at ${width}px, then opens and restores focus`, async () => {
        const browser = browsers.get(engineName)!;
        const { context, page, uiRequests } = await freshGuide(browser, width);
        try {
          const initial = await readState(page);
          expect(initial.lazyVisible).toBe(true);
          expect(initial.lazyExpanded).toBe('false');
          expect(initial.triggerVisible).toBe(false);
          expect(initial.triggerDefined).toBe(false);
          expect(initial.scrollWidth).toBeLessThanOrEqual(initial.innerWidth);
          expect(uiRequests, 'Pagefind UI stays off the critical path').toEqual([]);
          expect(await page.getByRole('button', { name: /^Search docs/ }).count()).toBe(1);

          await focusLazy(page, engineName);
          expect((await readState(page)).activeIsLazy).toBe(true);
          await waitForSearchLoaded(page);
          // Let the custom-element render and its frame callbacks settle.
          await page.waitForTimeout(100);

          const loaded = await readState(page);
          expect(loaded.activeIsLazy, 'focus stays on the lazy trigger while Pagefind loads').toBe(
            true,
          );
          expect(loaded.lazyVisible).toBe(true);
          expect(loaded.triggerDefined).toBe(true);
          expect(loaded.triggerVisible).toBe(false);
          expect(loaded.triggerDisplay).toBe('none');
          expect(loaded.lazyIdentity, 'the trigger element keeps its identity').toBe(true);
          expect(loaded.lazyExpanded).toBe('false');
          expect(loaded.lazyControls).toBeTruthy();
          expect(loaded.lazyControls).toBe(loaded.dialogId);
          expect(loaded.lazyRect).toEqual(initial.lazyRect);
          expect(loaded.scrollWidth).toBeLessThanOrEqual(loaded.innerWidth);
          expect(loaded.shifts.reduce((sum, value) => sum + value, 0)).toBe(0);
          expect(uiRequests).toContain('/pagefind/pagefind-component-ui.js');
          expect(uiRequests).toContain('/pagefind/pagefind-component-ui.css');
          expect(await page.getByRole('button', { name: /^Search docs/ }).count()).toBe(1);

          const hiddenFocus = await page.evaluate(() => {
            const trigger = document.querySelector('pagefind-modal-trigger');
            const button = trigger?.querySelector<HTMLElement>('.pf-trigger-btn');
            button?.focus();
            return {
              activeIsHiddenTrigger: Boolean(button && document.activeElement === button),
              activeIsLazy: document.activeElement?.matches('[data-search-lazy]') === true,
            };
          });
          expect(hiddenFocus.activeIsHiddenTrigger).toBe(false);
          expect(hiddenFocus.activeIsLazy).toBe(true);

          await page.keyboard.press('Enter');
          await waitForDialogOpen(page);
          const opened = await readState(page);
          expect(opened.dialogOpen).toBe(true);
          expect(opened.activeInDialog).toBe(true);
          expect(opened.activeTag).toBe('INPUT');
          expect(opened.lazyExpanded).toBe('true');
          expect(opened.closeVisible, 'visible close button at every viewport').toBe(true);
          expect(opened.closeRect?.width ?? 0).toBeGreaterThanOrEqual(24);
          expect(opened.closeRect?.height ?? 0).toBeGreaterThanOrEqual(24);
          expect(opened.shifts.reduce((sum, value) => sum + value, 0)).toBe(0);

          await page.keyboard.press('Escape');
          await waitForDialogClosed(page);
          const escaped = await readState(page);
          expect(escaped.dialogOpen).toBe(false);
          expect(escaped.activeIsLazy, 'Escape restores focus to the lazy trigger').toBe(true);
          expect(escaped.lazyExpanded).toBe('false');

          // Reopen from the persistent trigger, then close with the visible
          // close button (Pagefind hides it above 640px unless the theme wins).
          await page.keyboard.press('Enter');
          await waitForDialogOpen(page);
          await page.locator('pagefind-modal .pf-modal-close').click();
          await waitForDialogClosed(page);
          const closedByButton = await readState(page);
          expect(closedByButton.activeIsLazy, 'close button restores the lazy trigger').toBe(true);
          expect(closedByButton.lazyExpanded).toBe('false');

          if (width === 1280) {
            await page.locator('[data-search-lazy]').click();
            await waitForDialogOpen(page);
            await page.mouse.click(20, 400);
            await waitForDialogClosed(page);
            const closedByBackdrop = await readState(page);
            expect(closedByBackdrop.activeIsLazy, 'backdrop close restores the lazy trigger').toBe(
              true,
            );
          }

          // The hidden native trigger is not a second tab stop or button.
          await page.locator('[data-search-lazy]').focus();
          await page.keyboard.press('Tab');
          const afterTab = await readState(page);
          expect(afterTab.activeTag).not.toBeNull();
          expect(afterTab.activeInTrigger).toBe(false);
          expect(await page.getByRole('button', { name: /^Search docs/ }).count()).toBe(1);
        } finally {
          await context.close();
        }
      }, 60_000);

      test(`opens on the first pointer activation at ${width}px, including a press held across the load`, async () => {
        const browser = browsers.get(engineName)!;
        {
          const { context, page } = await freshGuide(browser, width);
          try {
            await page.locator('[data-search-lazy]').click();
            await waitForDialogOpen(page);
            const state = await readState(page);
            expect(state.dialogOpen).toBe(true);
            expect(state.activeInDialog).toBe(true);
            expect(state.activeTag).toBe('INPUT');
            expect(state.lazyVisible).toBe(true);
            expect(state.triggerVisible).toBe(false);
            await page.keyboard.press('Escape');
            await waitForDialogClosed(page);
            expect((await readState(page)).activeIsLazy).toBe(true);
          } finally {
            await context.close();
          }
        }
        {
          const { context, page } = await freshGuide(browser, width);
          try {
            await page.evaluate(() => {
              const view = window as unknown as {
                __lazyPointerLog?: { type: string; insideLazy: boolean }[];
              };
              view.__lazyPointerLog = [];
              for (const type of ['pointerdown', 'pointerup', 'click']) {
                document.addEventListener(
                  type,
                  (event) => {
                    const target = event.target;
                    view.__lazyPointerLog!.push({
                      type,
                      insideLazy:
                        target instanceof Element && Boolean(target.closest('[data-search-lazy]')),
                    });
                  },
                  true,
                );
              }
            });
            const box = await page.locator('[data-search-lazy]').boundingBox();
            expect(box).toBeTruthy();
            const x = box!.x + box!.width / 2;
            const y = box!.y + box!.height / 2;
            await page.mouse.move(x, y);
            await page.mouse.down();
            // Hold until Pagefind has defined its trigger and dialog while
            // the press is still down: the lazy button must remain the
            // pointer target, so press and release stay on one element.
            await waitForSearchLoaded(page);
            await page.waitForTimeout(100);
            const duringHold = await readState(page);
            // Safari does not focus buttons on pointer press; the press must
            // still land on the persistent lazy button, not a swapped trigger.
            if (engineName !== 'webkit') {
              expect(duringHold.activeIsLazy, 'focus stays on the pressed trigger').toBe(true);
            }
            expect(duringHold.lazyVisible).toBe(true);
            expect(duringHold.triggerVisible).toBe(false);
            expect(duringHold.lazyIdentity).toBe(true);
            await page.mouse.up();
            await waitForDialogOpen(page);
            const state = await readState(page);
            expect(state.dialogOpen).toBe(true);
            expect(state.activeInDialog).toBe(true);
            expect(state.activeTag).toBe('INPUT');
            expect(state.lazyVisible).toBe(true);
            expect(state.triggerVisible).toBe(false);
            const pointerLog = await page.evaluate(
              () =>
                (
                  window as unknown as {
                    __lazyPointerLog?: { type: string; insideLazy: boolean }[];
                  }
                ).__lazyPointerLog ?? [],
            );
            expect(pointerLog.map((entry) => entry.type)).toEqual([
              'pointerdown',
              'pointerup',
              'click',
            ]);
            expect(pointerLog.every((entry) => entry.insideLazy)).toBe(true);
            await page.keyboard.press('Escape');
            await waitForDialogClosed(page);
            expect((await readState(page)).activeIsLazy).toBe(true);
          } finally {
            await context.close();
          }
        }
      }, 60_000);

      test(`opens from the search shortcut before load and restores focus to the lazy trigger at ${width}px`, async () => {
        const browser = browsers.get(engineName)!;
        const { context, page } = await freshGuide(browser, width);
        try {
          await page.locator('.oe-brand').focus();
          expect((await readState(page)).activeIsLazy).toBe(false);
          await page.keyboard.press(process.platform === 'darwin' ? 'Meta+K' : 'Control+K');
          await waitForDialogOpen(page);
          const opened = await readState(page);
          expect(opened.dialogOpen).toBe(true);
          expect(opened.activeInDialog).toBe(true);
          expect(opened.activeTag).toBe('INPUT');
          expect(opened.lazyExpanded).toBe('true');
          expect(opened.triggerVisible).toBe(false);
          await page.keyboard.press('Escape');
          await waitForDialogClosed(page);
          const closed = await readState(page);
          expect(closed.activeIsLazy, 'shortcut close restores the visible search trigger').toBe(
            true,
          );
          expect(closed.lazyExpanded).toBe('false');
        } finally {
          await context.close();
        }
      }, 60_000);
    }

    test('opens on the first touch tap at 390px', async () => {
      const browser = browsers.get(engineName)!;
      const { context, page } = await freshGuide(browser, 390, { hasTouch: true });
      try {
        await page.locator('[data-search-lazy]').tap();
        await waitForDialogOpen(page);
        const state = await readState(page);
        expect(state.dialogOpen).toBe(true);
        expect(state.activeInDialog).toBe(true);
        expect(state.activeTag).toBe('INPUT');
        expect(state.lazyVisible).toBe(true);
        expect(state.triggerVisible).toBe(false);
        await page.locator('pagefind-modal .pf-modal-close').click();
        await waitForDialogClosed(page);
        expect((await readState(page)).activeIsLazy).toBe(true);
      } finally {
        await context.close();
      }
    }, 60_000);
  });
}
