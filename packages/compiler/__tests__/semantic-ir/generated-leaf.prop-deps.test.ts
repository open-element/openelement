import { expect, test } from 'vitest';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import {
  generateLeafModule,
  type GeneratedLeafModule,
} from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { ELEMENT_CLASSIFIER as CLASSIFIER } from './testlib/element-classifier.ts';

const FILE = '/proj/src/leaf.tsx';

function generate(source: string): GeneratedLeafModule {
  const front = compileFunctionModule(source, FILE, { importClassifier: CLASSIFIER });
  expect(front.diagnostics, 'frontend admission').toEqual([]);
  return generateLeafModule(front.module!);
}

test('the root selects static fields and retains the legacy revision fallback', () => {
  const module = generate(`function C(props) { return <p>{props.text}</p>; }
`).module!;
  expect(module).toContain('propDeps: [__oe_propsChanged], propDepsFor: __oe_host.propDepsFor');
  expect(module.match(/^function __oe_bindPropWrites\(/gm)).toHaveLength(1);
  expect(module.match(/__oe_bindPropWrites\(__oe_host, __oe_scope, \["text"\],/g)).toHaveLength(2);
  expect(module).toContain('of host.propDeps) bindSignalWrites');
});

test('D-6: a child instance channel is the parent defining-scope signal of each passed prop', () => {
  const module = generate(`import { signal } from '@openelement/element';
function Row(props) { return <li>{props.text}</li>; }
function C(props) { const label = signal('a'); return <Row text={label.value} />; }
`).module!;
  expect(module).toContain(
    'const __oe_childHost0 = { bindings: __oe_host.bindings, propDeps: [label], propDepsFor: __oe_host.propDepsFor?.child([["text", [label], []]]), retained: __oe_host.retained };',
  );
});

test('D-6: a child whose prop reads a parent PROP forwards the parent props channel', () => {
  const module = generate(`function Row(props) { return <li>{props.text}</li>; }
function C(props) { return <Row text={props.title} />; }
`).module!;
  expect(module).toContain('propDeps: [...__oe_host.propDeps]');
  expect(module).toContain('.propDepsFor?.child([["text", [], ["title"]]])');
});

test('D-6: a child with no parent-scope prop reads inherits an EMPTY list, never a guess', () => {
  const module = generate(`function Row(props) { return <li>{props.text}</li>; }
function C(props) { return <Row text='static' />; }
`).module!;
  expect(module).toContain('propDeps: []');
});

test('computed keys and method receivers keep a whole-record dependency', () => {
  const result = generate(`function C(props) {
  return <div>{props[props.key]}{(props.read as () => string)()}{props.title + props['count']}</div>;
}`);
  expect(result.diagnostics).toEqual([]);
  expect(result.module!.match(/__oe_bindPropWrites\(__oe_host, __oe_scope, null,/g)).toHaveLength(
    4,
  );
  expect(
    result.module!.match(/__oe_bindPropWrites\(__oe_host, __oe_scope, \["title","count"\],/g),
  ).toHaveLength(2);
});

test('legacy mixed dependencies are registered in the original read order', () => {
  const module = generate(`import { signal } from '@openelement/element';
function C(props) {
  const first = signal('');
  const last = signal('');
  return <p>{first.value + props.text + last.value}</p>;
}`).module!;
  expect(module.match(/\[\[first, "first"\], null, \[last, "last"\]\]/g)).toHaveLength(2);
  expect(module).toContain('for (const source of orderedSources ?? [null])');
});
