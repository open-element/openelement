import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { type Browser } from 'playwright';
import { buildGeneratedChunk } from './generated-claim-bundle.ts';
import { REPO_ROOT } from './element-classifier.ts';

export const LIFETIME_SCOPE_ENTRY = join(
  REPO_ROOT,
  'packages/element/src/internal/compiled/lifetime-scope.ts',
);
export const SIGNAL_ENTRY = join(
  REPO_ROOT,
  'packages/element/src/internal/signal/preact-engine.ts',
);

export interface RecipeBrowserApi {
  readonly insertRecipe: (
    scope: unknown,
    recipe: unknown,
    parent: Node,
  ) => { readonly nodes: readonly Node[]; dispose(detach?: boolean): void };
  readonly claimRecipe: (
    scope: unknown,
    recipe: unknown,
    parent: Node,
  ) => { readonly nodes: readonly Node[]; dispose(detach?: boolean): void };
  readonly LifetimeScope: new () => { child(): unknown; dispose(detach?: boolean): void };
  readonly signal: <T>(value: T) => { value: T };
}

export type SsrProducer = (props: Record<string, unknown>, host: unknown) => string;

/** Keep the leaf half so the browser tests can supply their own scopes. */
export function parentLeaf(code: string): string {
  return code.split('\n// ---- generated native element (M09-1) ----')[0]!;
}

/** Build both consumers from the same emitted modules and runtime aliases. */
export async function buildRecipeArtifacts<Exports>(dir: string, browserName: string) {
  const browserChunk = await buildGeneratedChunk(dir, join(dir, 'browser.ts'), browserName);
  const nodeChunk = await buildGeneratedChunk(dir, join(dir, 'node.ts'));
  const nodePath = join(dir, 'node.mjs');
  writeFileSync(nodePath, nodeChunk.code);
  const nodeModule = (await import(pathToFileURL(nodePath).href)) as Exports;
  return { nodeModule, browserBundle: browserChunk.code };
}

/** The page-side helper record `PAGE_HELPERS` publishes (see below). */
export interface PageTestHelpers {
  flush(): Promise<void>;
  observe(target: Node): { take(): string[]; disconnect(): void };
}

/** MutationObservation + flush, published once per page from the emitted bundle. */
const PAGE_HELPERS = `
globalThis.__oeTest = {
  flush: async function () { for (let index = 0; index < 4; index += 1) await Promise.resolve(); },
  observe: function (target) {
    const delivered = [];
    const observer = new MutationObserver(function (records) {
      for (const record of records) delivered.push(record.type);
    });
    observer.observe(target, { subtree: true, childList: true, characterData: true, attributes: true });
    observer.takeRecords();
    return {
      take: function () {
        const records = delivered.splice(0);
        for (const record of observer.takeRecords()) records.push(record.type);
        return records;
      },
      disconnect: function () { observer.disconnect(); },
    };
  },
};
`;

export async function openRecipePage(browser: Browser, bundle: string) {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><html><body></body></html>');
  await page.addScriptTag({ content: bundle });
  await page.addScriptTag({ content: PAGE_HELPERS });
  return page;
}
