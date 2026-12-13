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
    <desc>{active.value ? <span>hello</span> : <b>bye</b>}</desc>
    <title>{rows.value.map(row => <i key={row.id} />)}</title>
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
    const html = 'http://www.w3.org/1999/xhtml';
    const span = ['span', html, null];
    expect(result).toEqual({
      before: [
        ['path', svg, null],
        ['desc', svg, null],
        span,
        ['title', svg, null],
        ['i', html, null],
        ['g', svg, null],
        ['circle', svg, '2'],
        span,
      ],
      after: [
        ['line', svg, null],
        ['desc', svg, null],
        ['b', html, null],
        ['title', svg, null],
        ['i', html, null],
        ['i', html, null],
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

test('SVG integration points keep HTML descendants and can re-enter SVG during mount and claim', async () => {
  const fixture = compileFixture(
    `function Label() {
  return <svg><desc><span><i /></span><b /></desc><title><b /><svg><circle /></svg></title><foreignobject><i /><svg><lineargradient /><clippath /><fegaussianblur /></svg></foreignobject><path /></svg>;
}`,
    '/proj/label.tsx',
  );
  const wire = ssr(fixture.loaded, 'Label')();
  expect(wire).not.toContain('<!--oe:r:');
  const page = await suite.newPage(fixture);
  try {
    const result = await page.evaluate((html) => {
      const { __oeRuntime: runtime, __oeModule: recipes } = window as unknown as {
        __oeRuntime: RuntimePage;
        __oeModule: PageModule;
      };
      const scope = new runtime.LifetimeScope();
      const recipe = () => recipes.createLabelRecipe!(scope, { props: {} });
      const mounted = document.createElement('main');
      const host = document.createElement('main');
      host.innerHTML = html;
      const elements = (root: Element) => [...root.querySelectorAll('*')];
      const before = elements(host);
      try {
        runtime.insertRecipe(scope, recipe(), mounted);
        runtime.claimRecipe(scope, recipe(), host);
        const after = elements(host);
        const wrong = document.createElement('main');
        wrong.innerHTML = html;
        wrong
          .querySelector('span')!
          .replaceWith(document.createElementNS(before[0]!.namespaceURI, 'span'));
        let error = '';
        try {
          runtime.claimRecipe(scope, recipe(), wrong);
        } catch (failure) {
          error = (failure as Error).message;
        }
        return {
          names: elements(mounted).map((el) => el.localName),
          parsedNames: before.map((el) => el.localName),
          mounted: elements(mounted).map((el) => el.namespaceURI),
          parsed: before.map((el) => el.namespaceURI),
          retained: before.length === after.length && before.every((el, i) => el === after[i]),
          error,
        };
      } finally {
        scope.dispose();
      }
    }, wire);
    const svg = 'http://www.w3.org/2000/svg';
    const html = 'http://www.w3.org/1999/xhtml';
    const namespaces = [
      svg,
      ...[svg, html, html, html], // desc
      ...[svg, html, svg, svg], // title
      ...[svg, html, svg, svg, svg, svg], // foreignObject
      svg,
    ];
    expect(result.names).toEqual(result.parsedNames);
    expect(result.names.slice(-7)).toEqual([
      'foreignObject',
      'i',
      'svg',
      'linearGradient',
      'clipPath',
      'feGaussianBlur',
      'path',
    ]);
    expect(result.parsed).toEqual(namespaces);
    expect(result.mounted).toEqual(namespaces);
    expect(result.retained).toBe(true);
    expect(result.error).toContain('wrong namespace at /0/0/0');
  } finally {
    await page.close();
  }
});

test('a hostless component inherits the namespace at each call, through nested references', async () => {
  const fixture = compileFixture(
    `function Dot(props) { return <circle r={props.radius} />; }
function Panel(props) { return <foreignobject><Dot radius={props.radius} /></foreignobject>; }
function Group(props) {
  return <g><Dot radius={props.radius} /><g><path /><line /></g></g>;
}
function Icon(props) {
  const dot = <Dot radius={props.radius} />;
  return <div><svg>
    <Group radius={props.radius} />{dot}
    <desc><Dot radius={props.radius} /></desc>
    <title><Dot radius={props.radius} /></title>
    <Panel radius={props.radius} />
  </svg><Dot radius={props.radius} />{dot}<Panel radius={props.radius} /></div>;
}`,
    '/proj/icon.tsx',
  );
  const html = ssr(fixture.loaded, 'Icon')({ radius: 1 });
  const page = await suite.newPage(fixture);
  try {
    const result = await page.evaluate((wire) => {
      const { __oeRuntime: runtime, __oeModule: recipes } = window as unknown as {
        __oeRuntime: RuntimePage;
        __oeModule: PageModule;
      };
      return ['mount', 'claim', 'corrupt', 'wrong-case'].map((mode) => {
        const host = document.createElement('main');
        if (mode !== 'mount') host.innerHTML = wire;
        const all = () => [...host.querySelectorAll('*')];
        const before = all();
        if (mode === 'corrupt')
          host.querySelector('circle')!.replaceWith(document.createElement('circle'));
        if (mode === 'wrong-case') {
          const panel = host.querySelector('svg')!.lastElementChild!;
          const wrong = document.createElementNS(panel.namespaceURI, 'foreignobject');
          wrong.append(...panel.childNodes);
          panel.replaceWith(wrong);
        }
        const scope = new runtime.LifetimeScope();
        const props = { radius: 1 };
        const propsChanged = runtime.signal(0);
        try {
          const recipe = recipes.createIconRecipe!(scope, { props, propsChanged });
          if (mode === 'mount') runtime.insertRecipe(scope, recipe, host);
          else runtime.claimRecipe(scope, recipe, host);
          props.radius = 4;
          propsChanged.value++;
          const nodes = all();
          return {
            retained: before.every((node, index) => node === nodes[index]),
            svg: nodes.filter((node) => node instanceof SVGElement).map((node) => node.localName),
            panel: host.firstElementChild!.lastElementChild!.localName,
            radii: [...host.querySelectorAll('circle')].map((dot) => dot.getAttribute('r')),
          };
        } catch (error) {
          return (error as Error).message;
        } finally {
          scope.dispose();
        }
      });
    }, html);
    const expected = {
      retained: true,
      svg: ['svg', 'g', 'circle', 'g', 'path', 'line', 'circle', 'desc', 'title', 'foreignObject'],
      panel: 'foreignobject',
      radii: Array(8).fill('4'),
    };
    expect(result).toEqual([
      expected,
      expected,
      expect.stringContaining('wrong namespace'),
      expect.stringContaining('expected element'),
    ]);
  } finally {
    await page.close();
  }
});
