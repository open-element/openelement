import type { Page } from 'playwright';

/** Check browser APIs independently of the framework and the fixture markup.
 * Playwright's WebKit port can expose different features on Linux and macOS. */
export async function nativeScopedDsd(page: Page): Promise<boolean> {
  const native = await page.evaluate(
    () =>
      'shadowRootCustomElementRegistry' in HTMLTemplateElement.prototype &&
      'customElementRegistry' in ShadowRoot.prototype &&
      typeof customElements.initialize === 'function',
  );
  const engine = page.context().browser()!.browserType().name();
  if (!native && (engine === 'chromium' || (engine === 'webkit' && process.platform === 'darwin')))
    throw Error(`${engine} lost native scoped DSD on ${process.platform}`);
  return native;
}
