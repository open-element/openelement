import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, beforeAll } from 'vitest';
import { type CompiledGeneratedElement } from '../../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { bundleSsrIsland } from './generated-claim-bundle.ts';

export interface SsrIslandWindow extends Window {
  __oeTestIsland: {
    Element: CustomElementConstructor;
    ssrHost(props: object): string;
  };
}

export function bundleTestIsland(compiled: CompiledGeneratedElement): Promise<string> {
  return bundleSsrIsland(compiled, '__oeTestIsland');
}

/** Reuse Chromium within the suite. Each driver gets a fresh page and registry. */
export function useGeneratedElementBrowser() {
  let browser: Browser;
  beforeAll(async () => {
    browser = await chromium.launch();
  });
  afterAll(() => browser?.close());

  return async function withIslandPage<Result>(
    code: string,
    run: (page: Page) => Promise<Result>,
  ): Promise<{ result: Result; pageErrors: string[] }> {
    const page = await browser.newPage();
    const pageErrors: string[] = [];
    page.on('pageerror', (error) => pageErrors.push(error.message));
    try {
      await page.addScriptTag({ content: code });
      const result = await run(page);
      return { result, pageErrors };
    } finally {
      await page.close();
    }
  };
}
