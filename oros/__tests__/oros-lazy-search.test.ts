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
}, 60_000);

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

    test('default theme anchor offset clears the sticky outline at 900px', async () => {
      const browser = browsers.get(engineName)!;
      const { context, page } = await freshGuide(browser, 900);
      try {
        await page.evaluate(() => {
          document.body.style.paddingBlockEnd = '60rem';
          document
            .getElementById('create-a-page')
            ?.scrollIntoView({ block: 'start', behavior: 'instant' });
        });
        await page.waitForTimeout(150);
        const geometry = await page.evaluate(() => {
          const root = getComputedStyle(document.documentElement);
          const outline = document.querySelector<HTMLElement>('.oros-outline')!;
          const heading = document.getElementById('create-a-page')!;
          const neighbor = document.querySelector<HTMLElement>('.oros-neighbors a');
          neighbor?.focus({ preventScroll: true });
          return {
            position: getComputedStyle(outline).position,
            anchorOffset: root.getPropertyValue('--anchor-offset').trim(),
            outlineBottom: outline.getBoundingClientRect().bottom,
            headingTop: heading.getBoundingClientRect().top,
            focusMargin: neighbor ? getComputedStyle(neighbor).scrollMarginTop : null,
          };
        });
        expect(geometry.position).toBe('sticky');
        expect(geometry.anchorOffset).toBe('8rem');
        expect(geometry.focusMargin).toBe('128px');
        expect(geometry.headingTop).toBeGreaterThanOrEqual(geometry.outlineBottom - 1);
      } finally {
        await context.close();
      }
    }, 60_000);

    test('a failed lazy search load shows a retry state and a persistent alert', async () => {
      const browser = browsers.get(engineName)!;
      const { context, page } = await freshGuide(browser, 1280);
      try {
        await page.route('**/pagefind/pagefind-component-ui.js', (route) => route.abort());
        await page.locator('[data-search-lazy]').click();
        await page.waitForFunction(
          () => document.querySelector('[data-search-lazy]')?.hasAttribute('data-search-failed'),
          undefined,
          { timeout: 10_000 },
        );
        await page.waitForFunction(
          () => Boolean(document.querySelector('[data-search-alert]')?.textContent),
          undefined,
          { timeout: 5_000 },
        );
        // Basecoat buttons transition colors; wait for the error state to settle.
        await page.waitForTimeout(250);
        const failed = await page.evaluate(() => {
          const lazy = document.querySelector<HTMLElement>('[data-search-lazy]')!;
          const alert = document.querySelector('[data-search-alert]');
          return {
            failed: lazy.hasAttribute('data-search-failed'),
            borderColor: getComputedStyle(lazy).borderTopColor,
            color: getComputedStyle(lazy).color,
            alertRole: alert?.getAttribute('role'),
            alertText: alert?.textContent ?? '',
          };
        });
        expect(failed.failed).toBe(true);
        expect(failed.borderColor).toBe('rgb(198, 40, 40)');
        expect(failed.color).toBe('rgb(198, 40, 40)');
        expect(failed.alertRole).toBe('alert');
        expect(failed.alertText).toMatch(/Search failed to load|搜索加载失败/);

        await page.unroute('**/pagefind/pagefind-component-ui.js');
        const cleared = await page.evaluate(() => {
          const lazy = document.querySelector<HTMLElement>('[data-search-lazy]')!;
          lazy.click();
          return !lazy.hasAttribute('data-search-failed');
        });
        expect(cleared, 'clicking retry clears the failed marker').toBe(true);
      } finally {
        await context.close();
      }
    }, 60_000);

    test('cancelling a slow search load with Escape or an outside click does not steal focus', async () => {
      const browser = browsers.get(engineName)!;
      for (const mode of ['escape', 'outside'] as const) {
        const { context, page } = await freshGuide(browser, 1280);
        try {
          await page.route('**/pagefind/pagefind-component-ui.js', async (route) => {
            await new Promise((resolve) => setTimeout(resolve, 400));
            await route.continue();
          });
          await page.locator('[data-search-lazy]').click();
          await page.waitForTimeout(50);
          if (mode === 'escape') await page.keyboard.press('Escape');
          else await page.locator('header').click({ position: { x: 2, y: 2 } });
          await waitForSearchLoaded(page);
          await page.waitForTimeout(150);
          const state = await readState(page);
          expect(state.dialogOpen, mode).toBe(false);
          expect(state.activeInDialog, mode).toBe(false);
          expect(state.activeTag, mode).not.toBe('INPUT');
        } finally {
          await context.close();
        }
      }
    }, 60_000);

    test('IME Escape guard and translations re-render keep help and aria-controls in sync', async () => {
      const browser = browsers.get(engineName)!;
      const { context, page } = await freshGuide(browser, 1280);
      try {
        const copy = await page.evaluate(() => {
          const host = document.querySelector('oros-code-copy');
          if (!host) return null;
          const button = host.querySelector('button.oros-copy');
          const status = host.querySelector(':scope > [role=status]');
          return {
            button: Boolean(button),
            status: Boolean(status),
            statusInsideButton: Boolean(button?.querySelector('[role=status]')),
            statusParent: status?.parentElement?.tagName ?? null,
          };
        });
        expect(copy).toEqual({
          button: true,
          status: true,
          statusInsideButton: false,
          statusParent: 'OROS-CODE-COPY',
        });

        await page.locator('[data-search-lazy]').click();
        await waitForDialogOpen(page);
        await page.waitForFunction(
          () => document.querySelectorAll('pagefind-modal-body .search-help').length === 1,
          undefined,
          { timeout: 10_000 },
        );
        const before = await page.evaluate(() => {
          const lazy = document.querySelector('[data-search-lazy]');
          const dialog = document.querySelector('pagefind-modal dialog.pf-modal');
          return {
            controls: lazy?.getAttribute('aria-controls') ?? null,
            id: dialog?.id ?? null,
            help: document.querySelectorAll('pagefind-modal-body .search-help').length,
          };
        });
        expect(before.controls).toBeTruthy();
        expect(before.controls).toBe(before.id);
        expect(before.help).toBe(1);

        for (const variant of [
          { key: 'Escape', code: 'Escape', isComposing: true, legacy: false },
          { key: 'Process', code: 'Escape', isComposing: false, legacy: true },
        ]) {
          const result = await page.evaluate(
            (probe) => {
              const dialog = document.querySelector<HTMLDialogElement>(
                'pagefind-modal dialog.pf-modal',
              )!;
              const input = dialog.querySelector<HTMLInputElement>('input')!;
              let reachedDialog = false;
              const spy = () => {
                reachedDialog = true;
              };
              dialog.addEventListener('keydown', spy, true);
              const event = new KeyboardEvent('keydown', {
                key: probe.key,
                code: probe.code,
                bubbles: true,
                cancelable: true,
                isComposing: probe.isComposing,
              });
              if (probe.legacy) Object.defineProperty(event, 'keyCode', { value: 229 });
              input.dispatchEvent(event);
              let cancelPrevented: boolean | null = null;
              if (probe.engine !== 'webkit') {
                const cancel = new Event('cancel', { bubbles: true, cancelable: true });
                dialog.dispatchEvent(cancel);
                cancelPrevented = cancel.defaultPrevented;
              }
              dialog.removeEventListener('keydown', spy, true);
              return {
                prevented: event.defaultPrevented,
                cancelPrevented,
                reachedDialog,
                open: dialog.open,
              };
            },
            { ...variant, engine: engineName },
          );
          expect(result.reachedDialog).toBe(false);
          expect(result.prevented).toBe(false);
          if (engineName === 'webkit') {
            // WebKit dispatches its native cancel request after the keydown;
            // the armed shield must keep the dialog open.
            await page.waitForTimeout(120);
            expect(
              await page.evaluate(
                () =>
                  document.querySelector<HTMLDialogElement>('pagefind-modal dialog.pf-modal')!.open,
              ),
            ).toBe(true);
          } else {
            expect(result.cancelPrevented).toBe(true);
            expect(result.open).toBe(true);
            await page.waitForTimeout(80);
          }
        }
        await page.waitForTimeout(80);
        const expired = await page.evaluate(() => {
          const host = document.querySelector('pagefind-modal')!;
          const cancel = new Event('cancel', { bubbles: true, cancelable: true });
          host.dispatchEvent(cancel);
          return cancel.defaultPrevented;
        });
        expect(expired).toBe(false);

        await page.evaluate(() => {
          const api = (
            window as unknown as {
              PagefindComponents: {
                getInstanceManager: () => {
                  getInstance: (name: string) => {
                    setTranslations: (values: Record<string, string>) => void;
                  };
                };
              };
            }
          ).PagefindComponents;
          api.getInstanceManager().getInstance('default').setTranslations({
            keyboard_search: 'Find documentation',
          });
        });
        await page.waitForFunction(
          () => {
            const lazy = document.querySelector('[data-search-lazy]');
            const dialog = document.querySelector('pagefind-modal dialog.pf-modal');
            return Boolean(dialog && lazy?.getAttribute('aria-controls') === dialog.id);
          },
          undefined,
          { timeout: 10_000 },
        );
        const after = await page.evaluate(() => {
          const lazy = document.querySelector('[data-search-lazy]');
          const dialog = document.querySelector<HTMLDialogElement>(
            'pagefind-modal dialog.pf-modal',
          );
          return {
            controls: lazy?.getAttribute('aria-controls') ?? null,
            id: dialog?.id ?? null,
            help: document.querySelectorAll('pagefind-modal-body .search-help').length,
            alerts: document.querySelectorAll('pagefind-modal-body .search-failure[role=alert]')
              .length,
            open: dialog?.open ?? false,
            expanded: lazy?.getAttribute('aria-expanded') ?? null,
          };
        });
        expect(after.controls).toBe(after.id);
        expect(after.help).toBe(1);
        expect(after.alerts).toBe(1);
        expect(after.open).toBe(true);
        expect(after.expanded).toBe('true');

        await page.keyboard.press('Escape');
        await waitForDialogClosed(page);
        expect((await readState(page)).activeIsLazy).toBe(true);
      } finally {
        await context.close();
      }
    }, 60_000);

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
