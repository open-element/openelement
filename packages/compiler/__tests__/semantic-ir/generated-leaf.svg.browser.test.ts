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

test('mount-only SVG branches and nested list entries keep their namespace across updates', async () => {
  const fixture = compileFixture(
    `import { signal } from '@openelement/element';
function Chart() {
  const active = signal(true);
  const rows = signal([{ id: 1, points: [2] }]);
  return <div><svg>
    {active.value ? <path /> : <line />}
    {rows.value.map(row => <g key={row.id}>{row.points.map(r => <circle r={r} />)}</g>)}
  </svg><span /></div>;
}`,
    '/proj/chart.tsx',
  );
  expect(fixture.loaded.Chart__ssr).toBeUndefined();
  const page = await suite.newPage(fixture);
  try {
    const result = await page.evaluate(() => {
      const { __oeRuntime: runtime, __oeModule: recipes } = window as unknown as {
        __oeRuntime: RuntimePage;
        __oeModule: PageModule;
      };
      const host = document.createElement('main');
      const scope = new runtime.LifetimeScope();
      const active = runtime.signal(true);
      const rows = runtime.signal([{ id: 1, points: [2] }]);
      const recipe = recipes.createChartRecipe!(scope, { props: {}, bindings: { active, rows } });
      const projection = runtime.insertRecipe(scope, recipe, host);
      const snapshot = () =>
        [...host.querySelectorAll('svg *, span')].map((el) => [
          el.localName,
          el.namespaceURI,
          el.getAttribute('r'),
        ]);
      const before = snapshot();
      active.value = false;
      rows.value = [
        { id: 1, points: [3, 4] },
        { id: 2, points: [5] },
      ];
      const after = snapshot();
      projection.dispose(true);
      return {
        before,
        after,
        claimable: typeof (recipe as { claim?: unknown }).claim === 'function',
      };
    });
    const svg = 'http://www.w3.org/2000/svg';
    const span = ['span', 'http://www.w3.org/1999/xhtml', null];
    expect(result).toEqual({
      before: [['path', svg, null], ['g', svg, null], ['circle', svg, '2'], span],
      after: [
        ['line', svg, null],
        ['g', svg, null],
        ['circle', svg, '3'],
        ['circle', svg, '4'],
        ['g', svg, null],
        ['circle', svg, '5'],
        span,
      ],
      claimable: false,
    });
  } finally {
    await page.close();
  }
});
