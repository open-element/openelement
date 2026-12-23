/**
 * A controlled <select> whose option values/labels are produced by a list
 * template must refresh when an outer signal read only inside that template
 * changes. The select setter's dependency list is built by optionDependencies;
 * it must walk list templates, not just direct option children.
 */
import { afterAll, beforeAll, expect, test } from 'vitest';
import {
  compileFixture,
  createClaimSuite,
  ssr,
  SETUPSUITE_TIMEOUT,
  type RuntimePage,
  type PageModule,
} from './testlib/m08-browser-harness.ts';

const suite = createClaimSuite('option list dependencies');
beforeAll(suite.setupSuite, SETUPSUITE_TIMEOUT);
afterAll(suite.teardownSuite);

for (const kind of ['value', 'label'] as const) {
  for (const multiple of [false, true] as const) {
    test(`${kind} option dependency in a list template refreshes a controlled ${multiple ? 'multiple ' : ''}select on claim and mount`, async () => {
      const option =
        kind === 'value'
          ? '<option key={item} value={item + suffix.value}>{item}</option>'
          : '<option key={item}>{item + suffix.value}</option>';
      const fixture = compileFixture(
        `import { signal } from '@openelement/element';
function Field(props) {
  const suffix = signal('-a');
  return <form><select name="field" ${multiple ? 'multiple' : ''} value={props.value}>
    {props.items.map(item => ${option})}
  </select></form>;
}`,
        `/proj/option-${kind}-${multiple}.tsx`,
      );
      const initial = { value: multiple ? ['y-b'] : 'y-b', items: ['x', 'y'] };
      const html = ssr(fixture.loaded, 'Field')(initial, {
        bindings: { suffix: { value: '-a' } },
      });
      await using page = await suite.newPage(fixture);
      const result = await page.evaluate(
        ({ html, initial }) => {
          const { __oeRuntime: r, __oeModule: m } = window as unknown as {
            __oeRuntime: RuntimePage;
            __oeModule: PageModule;
          };
          return ['claim', 'mount'].map((mode) => {
            const scope = new r.LifetimeScope();
            const suffix = r.signal('-a');
            const props = structuredClone(initial);
            const recipe = m.createFieldRecipe!(scope, {
              props,
              propsChanged: r.signal(0),
              bindings: { suffix },
            });
            const host = document.createElement('main');
            document.body.append(host);
            if (mode === 'claim') host.innerHTML = html;
            else r.insertRecipe(scope, recipe, host);
            const form = host.querySelector('form')!;
            const select = form.querySelector('select')!;
            if (mode === 'claim') r.claimRecipe(scope, recipe, host);
            const read = () => Array.from(new FormData(form).getAll('field')).join(',');
            const snapshot = () => ({
              selected: select.value,
              data: read(),
              options: [...select.options].map((option) => option.value),
              selectedOptions: [...select.selectedOptions].map((option) => option.value),
            });
            const before = snapshot();
            suffix.value = '-b';
            const after = snapshot();
            scope.dispose();
            host.remove();
            return { before, after };
          });
        },
        { html, initial },
      );
      const expected = {
        before: {
          selected: multiple ? '' : 'x-a',
          data: multiple ? '' : 'x-a',
          options: ['x-a', 'y-a'],
          selectedOptions: multiple ? [] : ['x-a'],
        },
        after: {
          selected: 'y-b',
          data: 'y-b',
          options: ['x-b', 'y-b'],
          selectedOptions: ['y-b'],
        },
      };
      expect(result).toEqual([expected, expected]);
    });
  }
}
