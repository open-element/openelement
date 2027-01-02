import type { Page, Response } from '@playwright/test';

/**
 * Wait for the clean-slate enhancement client to install its delegated submit
 * listener on the current document. This is a clean readiness barrier: it
 * observes the module's actual `document.addEventListener('submit', ...)`
 * call instead of a retired custom readiness event.
 */
export async function waitForEnhanceReady(page: Page): Promise<void> {
  await page.locator('html[data-fixture-enhance-ready]').waitFor({ state: 'attached' });
}

/** Navigate directly to `path` and wait until form enhancement is installed. */
export async function gotoEnhanceReady(page: Page, path: string): Promise<Response | null> {
  await page.addInitScript(() => {
    const original = EventTarget.prototype.addEventListener;
    EventTarget.prototype.addEventListener = function (
      this: EventTarget,
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: boolean | AddEventListenerOptions,
    ): void {
      Reflect.apply(original, this, [type, listener, options]);
      if (this === document && type === 'submit') {
        document.documentElement.setAttribute('data-fixture-enhance-ready', location.href);
      }
    };
  });

  const response = await page.goto(path, { waitUntil: 'load' });
  const loadedUrl = page.url();
  if (response?.request().redirectedFrom() || new URL(path, loadedUrl).href !== loadedUrl) {
    throw new Error(`Expected direct navigation to ${path} for enhancement, loaded ${loadedUrl}`);
  }

  await waitForEnhanceReady(page);
  const announcedUrl = await page
    .locator('html[data-fixture-enhance-ready]')
    .getAttribute('data-fixture-enhance-ready');
  if (announcedUrl !== loadedUrl || page.url() !== loadedUrl) {
    throw new Error(
      `Enhancement readiness came from ${announcedUrl}, expected ${loadedUrl} (current URL ${page.url()})`,
    );
  }
  return response;
}
