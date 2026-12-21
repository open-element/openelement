/**
 * Generated-element form controls from SSR through claim, mount and editing.
 * The generated producer must express control properties in markup semantics
 * the parser consumes before a client claim can begin.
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
import ts from 'typescript';
import * as leafRuntime from '../../../element/src/internal/compiled/leaf-runtime.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import type { GeneratedElementSite } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';

const FILE = '/proj/app/islands/form-controls.tsx';
const SITE: GeneratedElementSite = { tag: 'oe-form-controls' };
const SOURCE = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  hydrate: 'idle',
  root: 'shadow',
  properties: {
    textareaValue: { default: '' },
    selectedValue: { default: '' },
    dynamicValue: { default: '' },
    optionTitle: { default: '' },
    multipleEnabled: { default: false },
    multipleValues: { attribute: false, default: [] },
    implicitValue: { default: '' },
  },
});
function FormControls(props: {
  textareaValue: string;
  selectedValue: string;
  dynamicValue: string;
  optionTitle: string;
  multipleEnabled: boolean;
  multipleValues: string[];
  implicitValue: string;
}) {
  return <main>
    <textarea id="message" value={props.textareaValue} />
    <select id="single" value={props.selectedValue}>
      <option value="first" title="use selected value here" data-value="stable" value-extra="preserved">First &amp; safe</option>
      <option value={props.dynamicValue} title={props.optionTitle} data-value="dynamic" value-extra="kept">Dynamic & escaped</option>
    </select>
    <select id="multiple" value={props.multipleValues} multiple={props.multipleEnabled}>
      <option value="alpha">Alpha</option>
      <option value="beta">Beta</option>
      <option value="gamma">Gamma</option>
    </select>
    <select id="implicit" value={props.implicitValue}>
      <option title="use selected value here">  Tea & milk  </option>
      <option value="other">Other</option>
    </select>
    <div id="unrelated" data-value="keep this value here" value-extra="keep this too">literal selected value here</div>
  </main>;
}
export default FormControls;
`;

function generatedSsr(): (props: Record<string, unknown>, host?: unknown) => string {
  const compiled = compileGeneratedElementIfAdmitted(SOURCE, FILE, { site: SITE });
  if (compiled === null) throw new Error('the generated-element lane declined the form fixture');
  const runtimeImport = compiled.code.match(
    /^import \{([^}]+)\} from ['"]@openelement\/element\/internal\/compiled\/leaf-runtime['"];?$/m,
  );
  if (runtimeImport === null) throw new Error('generated form module has no leaf-runtime import');
  const runtimeNames = runtimeImport[1]!
    .split(',')
    .map((name) => name.trim())
    .filter((name) => name !== '');
  const sourceFile = ts.createSourceFile(
    'form-controls.ts',
    compiled.code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const exported = sourceFile.statements.find(
    (statement): statement is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(statement) && statement.name?.text === 'FormControls__ssr',
  );
  if (exported === undefined || exported.name === undefined) {
    throw new Error('generated form module has no FormControls__ssr producer');
  }
  const functionSource = exported.getText(sourceFile).replace(/^export\s+/, '');
  const factory = new Function(
    ...runtimeNames,
    `${functionSource}\nreturn ${exported.name.text};`,
  ) as (...values: unknown[]) => (props: Record<string, unknown>, host?: unknown) => string;
  const bindings = runtimeNames.map((name) => {
    const value = (leafRuntime as unknown as Record<string, unknown>)[name];
    if (value === undefined) throw new Error(`leaf runtime does not export ${name}`);
    return value;
  });
  return factory(...bindings);
}

const suite = createClaimSuite('form value adoption');
beforeAll(suite.setupSuite, SETUPSUITE_TIMEOUT);
afterAll(suite.teardownSuite);

test('textarea text and single/multiple option selectedness survive Chromium parsing', async () => {
  const textareaValue = '\n<&"first\r\nsecond';
  const dynamicValue = 'quoted "<& value';
  const html = generatedSsr()(
    {
      textareaValue,
      selectedValue: dynamicValue,
      dynamicValue,
      optionTitle: 'selected value here with "quotes" & <tags>',
      multipleEnabled: true,
      multipleValues: ['beta', 'gamma'],
      implicitValue: 'Tea & milk',
    },
    { bindings: {} },
  );

  const page = await suite.newPage();
  try {
    await page.setContent(`<!doctype html><html><body>${html}</body></html>`);
    const parsed = await page.evaluate(() => {
      const textarea = document.querySelector('#message') as HTMLTextAreaElement;
      const single = document.querySelector('#single') as HTMLSelectElement;
      const dynamic = single.options[1]!;
      const multiple = document.querySelector('#multiple') as HTMLSelectElement;
      const implicit = document.querySelector('#implicit') as HTMLSelectElement;
      const unrelated = document.querySelector('#unrelated') as HTMLElement;
      return {
        textareaValue: textarea.value,
        textareaDefaultValue: textarea.defaultValue,
        textareaValueAttribute: textarea.getAttribute('value'),
        selectedValue: single.value,
        selectedFlags: [...single.options].map((option) => option.selected),
        dynamicValue: dynamic.value,
        dynamicTitle: dynamic.title,
        dynamicDataValue: dynamic.getAttribute('data-value'),
        dynamicValueExtra: dynamic.getAttribute('value-extra'),
        dynamicText: dynamic.textContent,
        multipleValues: [...multiple.selectedOptions].map((option) => option.value),
        implicitSelected: implicit.options[0]!.selected,
        implicitOptionValue: implicit.options[0]!.value,
        unrelatedDataValue: unrelated.getAttribute('data-value'),
        unrelatedValueExtra: unrelated.getAttribute('value-extra'),
        unrelatedText: unrelated.textContent,
      };
    });

    expect(parsed).toEqual({
      textareaValue: '\n<&"first\nsecond',
      textareaDefaultValue: '\n<&"first\nsecond',
      textareaValueAttribute: null,
      selectedValue: dynamicValue,
      selectedFlags: [false, true],
      dynamicValue,
      dynamicTitle: 'selected value here with "quotes" & <tags>',
      dynamicDataValue: 'dynamic',
      dynamicValueExtra: 'kept',
      dynamicText: 'Dynamic & escaped',
      multipleValues: ['beta', 'gamma'],
      implicitSelected: true,
      implicitOptionValue: 'Tea & milk',
      unrelatedDataValue: 'keep this value here',
      unrelatedValueExtra: 'keep this too',
      unrelatedText: 'literal selected value here',
    });
  } finally {
    await page.close();
  }
});

test.each([
  [
    'textarea',
    '<textarea name="field" value={props.value}/>',
    '\n<&\r\nx',
    '\n<&\nx',
    'draft',
    'next',
  ],
  ['empty textarea', '<textarea name="field" value={props.value}/>', '', '', 'draft', 'next'],
  [
    'select',
    '<select name="field" value={props.value}><optgroup label="group"><option selected value="a">A</option><option value="b">B</option><option value="c">C</option></optgroup></select>',
    'b',
    'b',
    'a',
    'c',
  ],
  [
    'multiple',
    '<select name="field" multiple value={props.value}><option value="a">A</option><option value="b">B</option><option value="c">C</option></select>',
    ['b', 'c'],
    'b,c',
    'a',
    ['a', 'c'],
  ],
] as const)(
  '%s preserves drafts through claim and unrelated writes',
  async (_, tree, value, initial, draft, next) => {
    const fixture = compileFixture(
      `function Field(props) { return <form>${tree}<output>{props.label}</output></form>; }`,
      '/proj/form.tsx',
    );
    const html = ssr(fixture.loaded, 'Field')({ value, label: 'before' });
    await using page = await suite.newPage(fixture);
    const result = await page.evaluate(
      ({ html, value, draft, next }) => {
        const { __oeRuntime: r, __oeModule: m } = window as unknown as {
          __oeRuntime: RuntimePage;
          __oeModule: PageModule;
        };
        const scope = new r.LifetimeScope();
        const propsChanged = r.signal(0);
        const props = { value, label: 'before' };
        const recipe = () => m.createFieldRecipe!(scope, { props, propsChanged });
        const mounted = document.createElement('main');
        r.insertRecipe(scope, recipe(), mounted);
        const read = (el: Element) =>
          new FormData(el.querySelector('form')!).getAll('field').join(',');
        const host = document.createElement('main');
        host.innerHTML = html;
        document.body.append(host);
        const field = host.querySelector<HTMLSelectElement | HTMLTextAreaElement>('[name=field]')!;
        const parsed = read(host);
        field.focus();
        field.value = draft;
        r.claimRecipe(scope, recipe(), host);
        const claimed = read(host);
        // A fresh array with the same selected options is an unrelated write.
        if (Array.isArray(props.value)) props.value = [...props.value];
        props.label = 'after';
        propsChanged.value++;
        const unrelated = read(host);
        const focused = document.activeElement === field;
        const fresh = read(mounted);
        // An in-place edit followed by a parent refresh must be observed.
        if (Array.isArray(props.value) && Array.isArray(next)) {
          props.value.splice(0, props.value.length, ...next);
        } else props.value = next;
        propsChanged.value++;
        const updated = [read(host), read(mounted)];
        host.querySelector('form')!.reset();
        mounted.querySelector('form')!.reset();
        scope.dispose();
        return {
          parsed,
          claimed,
          unrelated,
          focused,
          fresh,
          updated,
          reset: [read(host), read(mounted)],
        };
      },
      { html, value, draft, next },
    );
    expect(result).toEqual({
      parsed: initial,
      claimed: draft,
      unrelated: draft,
      focused: true,
      fresh: initial,
      updated: [String(next), String(next)],
      reset: [initial, initial],
    });
  },
);

test('static values use option defaults and textarea content on all paths', async () => {
  const fixture = compileFixture(
    `function Field(){return <form><select name="s" value="b"><option value="a">A</option><option value="b">B</option></select><textarea name="t" value="hello"/></form>}`,
    '/proj/static.tsx',
  );
  await using page = await suite.newPage(fixture);
  const result = await page.evaluate((html) => {
    const { __oeRuntime: r, __oeModule: m } = window as unknown as {
      __oeRuntime: RuntimePage;
      __oeModule: PageModule;
    };
    return ['claim', 'mount'].map((mode) => {
      const scope = new r.LifetimeScope();
      const host = document.createElement('main');
      const recipe = m.createFieldRecipe!(scope, { props: {} });
      if (mode === 'claim') {
        host.innerHTML = html;
        r.claimRecipe(scope, recipe, host);
      } else r.insertRecipe(scope, recipe, host);
      const data = Object.fromEntries(new FormData(host.querySelector('form')!));
      scope.dispose();
      return data;
    });
  }, ssr(fixture.loaded, 'Field')());
  expect(result).toEqual([
    { s: 'b', t: 'hello' },
    { s: 'b', t: 'hello' },
  ]);
});

test.each([false, true])(
  'keyed options preserve a draft across unrelated list edits (multiple=%s)',
  async (multiple) => {
    const fixture = compileFixture(
      `function Field(props) { return <form><select name="field" ${multiple ? 'multiple' : ''} value={props.value}>{props.items.map(item => <option key={item} value={item}>{item}</option>)}</select></form>; }`,
      '/proj/options.tsx',
    );
    const initial = { value: multiple ? ['b'] : 'b', items: ['a', 'b', 'c'] };
    const html = ssr(fixture.loaded, 'Field')(initial);
    await using page = await suite.newPage(fixture);
    const result = await page.evaluate(
      ({ html, initial }) => {
        const { __oeRuntime: r, __oeModule: m } = window as unknown as {
          __oeRuntime: RuntimePage;
          __oeModule: PageModule;
        };
        return ['claim', 'mount'].map((mode) => {
          const props = structuredClone(initial);
          const scope = new r.LifetimeScope();
          const propsChanged = r.signal(0);
          const recipe = m.createFieldRecipe!(scope, { props, propsChanged });
          const host = document.createElement('main');
          if (mode === 'claim') host.innerHTML = html;
          else r.insertRecipe(scope, recipe, host);
          const form = host.querySelector('form')!;
          const select = form.querySelector('select')!;
          const draft = select.options[0];
          select.value = 'a';
          if (mode === 'claim') r.claimRecipe(scope, recipe, host);
          const read = () => new FormData(form).getAll('field').join(',');
          const edit = (...items: string[]) => {
            props.items = items;
            propsChanged.value++;
            return read();
          };
          const claimed = read();
          const added = edit('a', 'b', 'c', 'd');
          const moved = edit('c', 'b', 'a', 'd');
          const retained = select.options[2] === draft;
          const removed = edit('b', 'a', 'd');
          props.value = Array.isArray(props.value) ? ['a', 'd'] : 'd';
          propsChanged.value++;
          const updated = read();
          form.reset();
          const reset = read();
          scope.dispose();
          return { claimed, added, moved, retained, removed, updated, reset };
        });
      },
      { html, initial },
    );
    expect(result).toEqual(
      Array(2).fill({
        claimed: 'a',
        updated: multiple ? 'a,d' : 'd',
        added: 'a',
        moved: 'a',
        retained: true,
        removed: 'a',
        reset: 'b',
      }),
    );
  },
);

test.each(['"b"', '{props.choice}'])(
  'select value=%s follows an independent options signal',
  async (value) => {
    const fixture = compileFixture(
      `import { signal } from '@openelement/element';
    function Field(props) {
      const items = signal(['a','b','c']);
      return <form><label for="city">Destination</label>
        <select name="city" id="city" value=${value}>{items.value.map(item => <option key={item} value={item}>{item}</option>)}</select>
      </form>;
    }`,
      '/proj/options-signal.tsx',
    );
    const initial = ['a', 'b', 'c'];
    const html = ssr(fixture.loaded, 'Field')(
      { choice: 'b' },
      { bindings: { items: { value: initial } } },
    );
    await using page = await suite.newPage(fixture);
    const rows = await page.evaluate(
      ({ html, initial }) => {
        const { __oeRuntime: r, __oeModule: m } = window as unknown as {
          __oeRuntime: RuntimePage;
          __oeModule: PageModule;
        };
        return ['claim', 'mount'].map((mode) => {
          const scope = new r.LifetimeScope();
          const items = r.signal(initial);
          const recipe = m.createFieldRecipe!(scope, {
            props: { choice: 'b' },
            propsChanged: r.signal(0),
            bindings: { items },
          });
          const host = document.createElement('main');
          document.body.append(host);
          if (mode === 'claim') host.innerHTML = html;
          else r.insertRecipe(scope, recipe, host);
          const select = host.querySelector('select')!;
          select.focus();
          select.value = 'a';
          if (mode === 'claim') r.claimRecipe(scope, recipe, host);
          const read = () => new FormData(select.form!).get('city');
          items.value = ['c', 'b', 'a', 'd'];
          const draft = read();
          items.value = ['c', 'a'];
          items.value = ['c', 'a', 'b'];
          const restored = read();
          const focused = document.activeElement === select;
          scope.dispose();
          host.remove();
          return { draft, restored, focused };
        });
      },
      { html, initial },
    );
    expect(rows).toEqual(Array(2).fill({ draft: 'a', restored: 'b', focused: true }));
  },
);
