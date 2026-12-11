import { chromium, type Browser, type BrowserType, type Page } from 'playwright';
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

/** Reuse the browser within the suite. Each driver gets a fresh page and registry. */
export function useGeneratedElementBrowser(engine: BrowserType = chromium) {
  let browser: Browser;
  beforeAll(async () => {
    browser = await engine.launch();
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

/** Launch on demand for this suite. Callers close each page and its owned context. */
export function useBrowserPages() {
  const launches = new Map<BrowserType, Promise<Browser>>();

  afterAll(async () => {
    const results = await Promise.allSettled(launches.values());
    await Promise.all(
      results.map((result) => (result.status === 'fulfilled' ? result.value.close() : undefined)),
    );
  });

  return async function newPage(engine: BrowserType): Promise<Page> {
    let browser = launches.get(engine);
    if (browser === undefined) {
      browser = engine.launch();
      launches.set(engine, browser);
    }
    return (await browser).newPage();
  };
}
