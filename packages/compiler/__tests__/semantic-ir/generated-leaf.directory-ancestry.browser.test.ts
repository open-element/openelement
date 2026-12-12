import { afterAll, beforeAll, expect, test } from 'vitest';
import type { PageModule, RuntimePage } from './generated-leaf.claim-list-testlib.ts';
import {
  compileFixture,
  createClaimSuite,
  SETUPSUITE_TIMEOUT,
  ssr,
} from './testlib/m08-browser-harness.ts';

const suite = createClaimSuite('Static directory ancestry');
beforeAll(suite.setupSuite, SETUPSUITE_TIMEOUT);
afterAll(suite.teardownSuite);

const svg = 'http://www.w3.org/2000/svg';
const html = 'http://www.w3.org/1999/xhtml';
const shapes = '<circle></circle><path></path>';

test.each([
  {
    tree: '<svg><circle/><path/></svg>',
    expected: `<svg>${shapes}</svg>`,
    namespace: svg,
  },
  {
    tree: '<svg><g><><circle/><path/></></g></svg>',
    expected: `<svg><g>${shapes}</g></svg>`,
    namespace: svg,
  },
  {
    tree: '<svg class={props.tone}><g><circle/><path/></g></svg>',
    expected: `<svg class="gold"><g>${shapes}</g></svg>`,
    namespace: svg,
  },
  {
    tree: '<table><tbody><tr><td><p><i/><b/></p>{props.tone}</td></tr></tbody></table>',
    expected:
      '<table><tbody><tr><td><p><i></i><b></b></p><!--oe:t:0-->gold<!--oe:/t:0--></td></tr></tbody></table>',
    namespace: html,
  },
  {
    tree:
      '<table><tbody><tr><td>{props.tone ? <p><i/><b/></p> : null}' +
      '{props.items.map(item => <p key={item.id}><i/><b/></p>)}</td></tr></tbody></table>',
    expected:
      '<table><tbody><tr><td><!--oe:when--><p><i></i><b></b></p><!--oe:/when-->' +
      '<!--oe:each--><!--oe:k:s:61--><p><i></i><b></b></p><!--oe:/each--></td></tr></tbody></table>',
    namespace: html,
  },
  {
    tree: '<div><i/><b/></div>',
    expected: '<div><!--oe:r:0--><i></i><!--oe:/r:0--><!--oe:r:1--><b></b><!--oe:/r:1--></div>',
    namespace: html,
  },
])(
  'mount and claim agree on directory eligibility for $tree',
  async ({ tree, expected, namespace }) => {
    const fixture = compileFixture(
      `function View(props: { tone: string; items: { id: string }[] }) { return ${tree}; }`,
      '/proj/view.tsx',
    );
    const props = { tone: 'gold', items: [{ id: 'a' }] };
    const wire = ssr(fixture.loaded, 'View')(props);
    const page = await suite.newPage(fixture);
    try {
      const result = await page.evaluate(
        ({ wire, props, namespace }) => {
          const { __oeRuntime: runtime, __oeModule: recipes } = window as unknown as {
            __oeRuntime: RuntimePage;
            __oeModule: PageModule;
          };
          const scope = new runtime.LifetimeScope();
          const recipe = () =>
            recipes.createViewRecipe!(scope, { props, propsChanged: runtime.signal(0) });
          const mounted = document.createElement('main');
          const claimed = document.createElement('main');
          claimed.innerHTML = wire;
          const before = [...claimed.querySelectorAll('*')];
          try {
            runtime.insertRecipe(scope, recipe(), mounted);
            runtime.claimRecipe(scope, recipe(), claimed);
            const after = [...claimed.querySelectorAll('*')];
            return {
              mount: mounted.innerHTML,
              claim: claimed.innerHTML,
              namespaces: [...mounted.querySelectorAll('*'), ...after].every(
                (el) => el.namespaceURI === namespace,
              ),
              retained: before.length === after.length && before.every((el, i) => el === after[i]),
            };
          } finally {
            scope.dispose();
          }
        },
        { wire, props, namespace },
      );
      expect(wire).toBe(expected);
      expect(result).toEqual({
        mount: expected,
        claim: expected,
        namespaces: true,
        retained: true,
      });
    } finally {
      await page.close();
    }
  },
);
