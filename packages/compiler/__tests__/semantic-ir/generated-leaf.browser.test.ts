/**
 * M05 v2 — S1 generated-leaf evidence in a real engine (G1 draft; NOT the G1
 * record — the Lead compiles it and the owner signs).
 *
 * The generated artifact (M05 leaf-codegen v2 over the M03 model/registry) is
 * injected into a Playwright page together with a bundle of the real M04
 * runtime primitives (`packages/element/src/internal/compiled/runtime/*` plus
 * `lifetime-scope` and the signal framework). The artifact under test therefore
 * calls the real `createRecipe`/`insertRecipe`/`bindSignalWrites`/`displayValue`
 * surface, not stubs. Engine selection mirrors the repository matrix policy:
 * default chromium (the G1 draft engine); OE_BROWSER_MATRIX widens locally
 * (three-engine qualification is M13 and is NOT claimed here).
 */

import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type Browser, type Page } from 'playwright';
import {
  COUNTER_SOURCE,
  EMPTY_SOURCE,
  MULTI_SOURCE,
  THROWING_SOURCE,
  buildRuntimeBundle,
  engines,
  generatedModule,
  runScenario,
} from './generated-leaf.browser-testlib.ts';

for (const engine of engines()) {
  describe(`M05 leaf v2 — S1 generated code in ${engine.name} (G1 draft)`, () => {
    let browser: Browser;
    let page: Page;
    let engineVersion = '';

    beforeAll(async () => {
      const runtimeCode = await buildRuntimeBundle();
      browser = await engine.launch();
      engineVersion = browser.version();
      console.log(`[G1-draft] engine=${engine.name} version=${engineVersion}`);
      page = await browser.newPage();
      await page.setContent('<!doctype html><html><body><div id="host"></div></body></html>');
      await page.addScriptTag({ content: runtimeCode });
    }, 180_000);

    afterAll(async () => {
      await browser?.close();
    });

    test('single root: mount, signal+computed update, props refresh, default dispose keeps DOM', async () => {
      const result = await runScenario(page, generatedModule(COUNTER_SOURCE), 'counter');
      expect(result.mounted.tags).toEqual(['section', 'p']);
      expect(result.mounted.attributes['data-count']).toBe('0');
      expect(result.mounted.attributes['data-doubled']).toBe('0');
      expect(result.mounted.text).toBe('ready: 0 / 0');
      expect(result.updated?.attributes['data-count']).toBe('5');
      expect(result.updated?.attributes['data-doubled']).toBe('10');
      expect(result.updated?.text).toBe('next: 5 / 10');
      expect(result.afterDefaultDispose?.childCount).toBe(1);
      expect(engineVersion.length).toBeGreaterThan(0);
    });

    test('detach dispose removes the region from the host', async () => {
      const result = await runScenario(page, generatedModule(COUNTER_SOURCE), 'detach');
      expect(result.mounted.childCount).toBe(1);
      expect(result.afterDetachDispose?.childCount).toBe(0);
    });

    test('multi-root / fragment output mounts both roots in authored order', async () => {
      const result = await runScenario(page, generatedModule(MULTI_SOURCE), 'multi');
      expect(result.mounted.tags).toEqual(['h1', 'p']);
      expect(result.mounted.text).toBe('atext');
      expect(result.afterDetachDispose?.childCount).toBe(0);
    });

    test('empty output mounts no nodes and disposes cleanly', async () => {
      const result = await runScenario(page, generatedModule(EMPTY_SOURCE), 'empty');
      expect(result.emptyMountedChildCount).toBe(0);
    });

    test('a throwing cleanup does not block the remaining cleanup or region removal', async () => {
      const result = await runScenario(page, generatedModule(THROWING_SOURCE), 'throwing');
      expect(result.throwingCleanup?.threw).toBe(true);
      expect(result.throwingCleanup?.message).toContain('OEIR_TEST_THROWING_CLEANUP');
      expect(result.throwingCleanup?.normalUnsubscribed).toBe(true);
      expect(result.afterDetachDispose?.childCount).toBe(0);
    });
  });
}
