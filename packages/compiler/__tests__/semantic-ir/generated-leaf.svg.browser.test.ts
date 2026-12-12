import { afterAll, beforeAll, expect, test } from 'vitest';
import type { PageModule, RuntimePage } from './generated-leaf.claim-list-testlib.ts';
import {
  compileFixture,
  createClaimSuite,
  SETUPSUITE_TIMEOUT,
  ssr,
} from './testlib/m08-browser-harness.ts';

const suite = createClaimSuite('SVG claim');
beforeAll(suite.setupSuite, SETUPSUITE_TIMEOUT);
afterAll(suite.teardownSuite);

test('mixed HTML and SVG claim preserves nodes and locates each mismatch at its authored element', async () => {
  const fixture = compileFixture(
    `function Icon() {
  return <div><svg viewBox="0 0 16 16"><circle r="3" /></svg></div>;
}`,
    '/proj/icon.tsx',
  );
  const page = await suite.newPage(fixture);
  try {
    const result = await page.evaluate((html) => {
      const { __oeRuntime: runtime, __oeModule: recipes } = window as unknown as {
        __oeRuntime: RuntimePage;
        __oeModule: PageModule;
      };
      function claim(change?: (circle: Element) => void) {
        const host = document.createElement('main');
        host.innerHTML = html;
        const circle = host.querySelector('circle')!;
        change?.(circle);
        const scope = new runtime.LifetimeScope();
        try {
          runtime.claimRecipe(scope, recipes.createIconRecipe!(scope, { props: {} }), host);
          return host.querySelector('circle') === circle;
        } catch (error) {
          return (error as Error).message;
        } finally {
          scope.dispose();
        }
      }
      return [
        claim(),
        claim((c) =>
          c.closest('div')!.replaceWith(document.createElementNS(c.namespaceURI, 'div')),
        ),
        claim((c) => c.parentElement!.replaceWith(document.createElement('svg'))),
        claim((c) => c.replaceWith(document.createElement('circle'))),
        claim((c) => c.replaceWith(document.createElementNS(c.namespaceURI, 'path'))),
        claim((c) => c.setAttribute('r', '4')),
        claim((c) => c.append('extra')),
        claim((c) => c.remove()),
      ];
    }, ssr(fixture.loaded, 'Icon')());
    expect(result).toEqual([
      true,
      expect.stringMatching(
        /OEIR_LEAF_CLAIM_MISMATCH: non-HTML namespace at \/0 .*authored \/proj\/icon\.tsx:2:10\)/,
      ),
      expect.stringMatching(
        /OEIR_LEAF_CLAIM_MISMATCH: wrong namespace at \/0\/0 .*authored \/proj\/icon\.tsx:2:15\)/,
      ),
      expect.stringMatching(
        /OEIR_LEAF_CLAIM_MISMATCH: wrong namespace at \/0\/0\/0 .*authored \/proj\/icon\.tsx:2:40\)/,
      ),
      "OEIR_LEAF_CLAIM_MISMATCH: expected element 'circle' at /0/0/0 (authored /proj/icon.tsx:2:40)",
      expect.stringMatching(
        /OEIR_LEAF_CLAIM_MISMATCH: static attribute r .*at \/0\/0\/0 .*authored \/proj\/icon\.tsx:2:40\)/,
      ),
      'OEIR_LEAF_CLAIM_MISMATCH: extra node at /0/0/0 (authored /proj/icon.tsx:2:40)',
      'OEIR_LEAF_CLAIM_MISMATCH: missing node at /0/0/0 (authored /proj/icon.tsx:2:40)',
    ]);
  } finally {
    await page.close();
  }
});
