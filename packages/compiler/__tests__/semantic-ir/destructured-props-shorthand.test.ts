import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import { expect, test } from 'vitest';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { generateLeafModule } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { instantiate } from './testlib/leaf-runtime.ts';

const FILE = '/proj/src/rows.tsx';

function compile(authoredSource: string) {
  const front = compileFunctionModule(authoredSource, FILE, {});
  expect(front.diagnostics).toEqual([]);
  const generated = generateLeafModule(front.module!, { authoredSource });
  expect(generated.diagnostics).toEqual([]);
  const code = generated.module!;
  const ssr = instantiate(code).Rows__ssr as (props: object, context: object) => string;
  return {
    code,
    map: generated.sourceMap!,
    render: (props: object) => ssr(props, { bindings: {} }),
  };
}

test.each([
  ['row', 'props'],
  ['props', 'props1'],
])('a %s mapper maps the key and live read to the shorthand', (mapper, receiver) => {
  const source = `function Rows({rows, prefix}) {
  return <ul>{rows.map(${mapper} => {
    const record = {prefix};
    return <li key={${mapper}.id}>{record.prefix}</li>;
  })}</ul>;
}`;
  const { render, code, map } = compile(source);
  expect(render({ rows: [{ id: 1 }], prefix: '<item>' })).toContain('&lt;item&gt;');
  const trace = new TraceMap(map as unknown as ConstructorParameters<typeof TraceMap>[0]);
  const lines = code.split('\n');
  const column = source.split('\n')[2]!.indexOf('prefix');
  let copies = 0;
  for (const [index, line] of lines.entries()) {
    if (!line.includes('const record =')) continue;
    for (const token of ['prefix', receiver + '.prefix']) {
      const offset = line.indexOf(token);
      expect(offset).toBeGreaterThanOrEqual(0);
      expect(originalPositionFor(trace, { line: index + 1, column: offset })).toMatchObject({
        line: 3,
        column,
      });
    }
    copies++;
  }
  expect(copies).toBe(3); // mount, claim and SSR
});

test('nested aliases, typed inner shadows and parameter defaults keep their own keys', () => {
  const { render } = compile(`function Rows({nested: {text: label}, fallback: value = 'default'}) {
    return <p>{({outer: {label} as const}).outer.label +
      ((label: string) => ({label}).label)('-inner-') + ({value}).value}</p>;
  }`);
  expect(render({ nested: { text: 'outer' } })).toContain('outer-inner-default');
});

test('a root alias, nested parameters and a shadowed undefined preserve defaults', () => {
  const { render } = compile(`function Rows({label: props = 'fallback'}) {
    return <p>{((props1, undefined) => ({props}).props)({label: 'inner'}, 1)}</p>;
  }`);
  expect(render({})).toContain('fallback');
  expect(render({ label: 'outer' })).toContain('outer');
});

test('an escaped inner parameter and a setup binding leave the live read intact', () => {
  const { render } = compile(String.raw`function Rows({prefix}) {
    const props = 'local';
    return <p>{((pr\u006fps1) => props + '-' + prefix)({prefix: 'inner'})}</p>;
  }`);
  expect(render({ prefix: 'outer' })).toContain('local-outer');
});

test('a __proto__ shorthand creates an own property', () => {
  const { render } = compile(`function Rows({__proto__}) {
    const record = {__proto__};
    return <p>{Object.hasOwn(record, '__proto__') ? record.__proto__ : 'missing'}</p>;
  }`);
  expect(render({ ['__proto__']: 'own-key' })).toContain('own-key');
});

test('the default of an assignment to a local reads and tracks the prop', () => {
  const { code, render } = compile(`function Rows({prefix}) {
    return <p>{(() => { let local; ({local = prefix} = {}); return local; })()}</p>;
  }`);
  expect(render({ prefix: 'fallback' })).toContain('fallback');
  expect(code).toContain('["prefix"]');
});

test.each([
  '(({value: local = prefix}) => local)({})',
  '(([local = prefix]) => local)([])',
  '((local = prefix) => { const prefix = 0; return local; })()',
  '(({local = () => prefix}) => { var prefix = 0; return local(); })({})',
  'Object.keys({ [prefix](prefix) {} })[0]',
  'Object.keys({ get [prefix as string]() { const prefix = 0; return prefix; } })[0]',
  'Object.keys({ set [((prefix) => prefix)(prefix)](prefix: string) {} })[0]',
  '(({value: local = prefix as string}: {value?: string}) => local)({})',
  '(() => { const {local = prefix} = {}; return local; })()',
  '(() => { const {local = prefix}: {local?: string} = {}; return local; })()',
])('a default or computed key subscribes to the outer prop in %s', (expression) => {
  const { code, render } = compile(`function Rows({title: prefix = 'fallback'}) {
    return <p>{${expression}}</p>;
  }`);
  expect(render({})).toContain('fallback');
  expect(render({ title: 'live' })).toContain('live');
  expect(code.match(/\["title"\]/g)).toHaveLength(2); // mount and claim
});

test.each([
  'const {a, b = a} = {a: "ok"};',
  'const [a, b = a] = ["ok"];',
  'const {field: a, b = a} = {field: "ok"};',
])('a default may read an earlier binding in the same pattern: %s', (statement) => {
  const { render } = compile(`function Rows() {
    return <p>{(() => { ${statement} return b; })()}</p>;
  }`);
  expect(render({})).toContain('ok');
});

test.each([
  'const {b = later} = props.data;',
  'let b; ({b = later} = props.data);',
  'let b; ({b: b = later} = props.data);',
  'let b; ([b = later] = [props.data.b]);',
  'let b; ([{b: b = later}] = [props.data]);',
])('a skipped default leaves a possible TDZ read to runtime: %s', (statement) => {
  const { render } = compile(`function Rows(props) {
      return <p>{(() => { ${statement} const later = 1; return b; })()}</p>;
    }`);
  expect(render({ data: { b: 'ok' } })).toContain('ok');
  expect(() => render({ data: {} })).toThrow(ReferenceError);
  expect(() => render({ data: { b: undefined } })).toThrow(
    "Cannot access 'later' before initialization",
  );
});

test('a binding default reads a preceding local shadow without subscribing to the prop', () => {
  const { code, render } = compile(`function Rows({prefix}) {
    return <p>{(({prefix, local = prefix}) => local)({prefix: 'inner'})}</p>;
  }`);
  expect(render({ prefix: 'outer' })).toContain('inner');
  expect(code).not.toContain('["prefix"]');
});

test('reads in spread, computed keys, conditions and defaults preserve member writes and local shadows', () => {
  const { render } = compile(`function Rows({key, obj, chars}) {
    return <p>{(() => {
      const copy = ({key});
      const values = [...chars];
      let local;
      ({[key]: local = {key}} = {});
      if (key) obj.value = local.key + copy.key + values[0];
      return obj.value + ((key: number) => ++key)(1);
    })()}</p>;
  }`);
  const obj = { value: '' };
  expect(render({ key: 'a', obj, chars: ['z'] })).toContain('aaz2');
  expect(obj.value).toBe('aaz');
});

test('deleting a temporary aggregate only reads its values', () => {
  const { render } = compile(`function Rows({prefix}) {
    return <p>{(() => { delete [prefix]; delete ({prefix} as const); return prefix; })()}</p>;
  }`);
  let reads = 0;
  const html = render({
    get prefix() {
      return ++reads;
    },
  });
  expect(html).toContain('>3<');
});

test.each([
  'prefix = 1',
  'prefix += 2',
  'const {local = ++prefix} = {}',
  '(({local = ++prefix}) => local)({})',
  'prefix &&= 1',
  'prefix++',
  '({[prefix++]() {}})',
  '--prefix',
  '(prefix as number)++',
  '++(prefix!)',
  '(prefix satisfies number) = 1',
  'delete prefix',
  'delete (prefix as string)',
  'delete (prefix<number>)',
  'delete (((prefix<number>)!) satisfies unknown)',
  '({x: prefix} = {})',
  '([prefix = 2] = [])',
  '([...prefix] = [])',
  '({...prefix} = {})',
  'for (prefix of []) {}',
  '({prefix} = {})',
  '({prefix = 0} = {})',
  '({nested: [{prefix}]} = {})',
  'for ({prefix} of []) {}',
  'for ([{prefix}] in {}) {}',
])('a binding write in %s is diagnosed at the prop', (statement) => {
  const source = `function Rows({prefix}) {
      return <p>{(() => { ${statement}; return prefix; })()}</p>;
    }`;
  const result = compileFunctionModule(source, FILE, {});
  const start = source.indexOf('prefix', source.indexOf(statement));
  expect(result.module).toBeNull();
  expect(result.diagnostics).toMatchObject([
    {
      code: 'OEC9043',
      start,
      end: start + 'prefix'.length,
      message: expect.stringContaining('Copy its value to a local variable'),
    },
  ]);
});
