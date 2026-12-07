/**
 * M05 v2 — generated leaf module unit contract (compiler-private).
 *
 * These tests pin the emitted module shape and the fail-closed boundary without
 * a browser; the real-engine S1 evidence lives in `generated-leaf.browser.test.ts`.
 * The generator consumes the M03 `FunctionModelModule` + registry — no M03
 * semantics are re-derived here, and no Part Program/wire form is emitted.
 */

import { describe, expect, test } from 'vitest';
import ts from 'typescript';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { COUNTER, codes, generate } from './generated-leaf-testlib.ts';

describe('M05 leaf v2 — emitted module contract', () => {
  test('emits one module-level mount + delegating createRecipe factory per component', () => {
    const result = generate(COUNTER);
    expect(result.module).not.toBeNull();
    const module = result.module!;
    expect(module).toContain(`from ${JSON.stringify(GENERATED_LEAF_RUNTIME_SPECIFIER)}`);
    // The body lives in the module-level mount (M06b1a-1) ...
    expect(module).toContain('function Counter__mount(__oe_scope, __oe_props, __oe_host) {');
    expect(module).toContain('const props = __oe_props;');
    // ... and the pinned factory keeps its name/signature and delegates.
    expect(module).toContain('export function createCounterRecipe(');
    expect(module).toContain('createRecipe({');
    expect(module).toContain('mount(__oe_scope) {');
    expect(module).toContain('return Counter__mount(__oe_scope, __oe_host.props, __oe_mountHost);');
    expect(module).toContain('bindSignalWrites(__oe_scope, count, "count"');
    expect(module).toContain('bindSignalWrites(__oe_scope, doubled, "doubled"');
    expect(module).toContain('displayValue(');
    expect(module).toContain('attributeValueOf(');
    expect(module).toContain('document.createElement("section")');
    // Host contract: props plus the signal/computed bindings.
    expect(result.requiredProps).toEqual(['props']);
    expect(result.requiredBindings).toEqual(['count', 'doubled']);
    expect(result.requiresPropsChanged).toBe(true);
    // Root props refresh: propDeps = [host.propsChanged]; the missing-host throw
    // stays at factory creation (OEIR_LEAF_MISSING_VALUE contract preserved).
    expect(module).toContain(
      'const __oe_propsChanged = __oe_host.propsChanged; if (__oe_propsChanged === undefined) throw new Error("OEIR_LEAF_MISSING_VALUE: propsChanged");',
    );
    expect(module).toContain(
      'const __oe_mountHost = { bindings: __oe_host.bindings, propDeps: [__oe_propsChanged], propDepsFor: __oe_host.propDepsFor };',
    );
    expect(module).toMatch(/__oe_bindPropWrites\(__oe_host, __oe_scope, \[[^\]]+\], __oe_refresh/);
  });

  test('emits detached nodes only: the mount never appends to a host element', () => {
    const module = generate(COUNTER).module!;
    expect(module).not.toMatch(/document\.body/);
    expect(module).not.toMatch(/\.appendChild\([^)]*host/i);
    expect(module).toContain('return __oe_nodes;');
  });

  test('is deterministic for the same model and registry', () => {
    expect(generate(COUNTER).module).toBe(generate(COUNTER).module);
  });

  test('fragments/multi-root flatten into the returned node list; empty output is admissible', () => {
    const multi = generate(
      `function Multi(props) { return <><p>{props.label}</p><span>extra</span></>; }\n`,
    );
    expect(multi.module).not.toBeNull();
    expect(multi.module!.match(/__oe_nodes\.push\(/g)?.length ?? 0).toBeGreaterThanOrEqual(2);
    const empty = generate('function Empty(props) { return <></>; }\n');
    expect(empty.module).not.toBeNull();
    expect(empty.module).toContain('const __oe_nodes = [];');
    expect(empty.module).toContain('return __oe_nodes;');
    expect(empty.module).not.toContain('createElement');
  });

  test('the artifact holds no Part Program/wire form and no generic node walker', () => {
    const module = generate(COUNTER).module!;
    expect(module).not.toContain('__partProgram');
    expect(module).not.toContain('PartProgram');
    expect(module).not.toMatch(/JSON\.(parse|stringify)/);
    expect(module).not.toMatch(/switch\s*\(\s*__oe_/);
    // Authored expressions are emitted through the M03 lowered text, never
    // re-parsed: the module contains no TypeScript syntax or JSX. The M08 SSR
    // producer legitimately carries static element bytes as string literals,
    // so strip quoted strings before asserting there is no raw JSX/TS syntax.
    const withoutStrings = module.replace(/"(?:[^"\\]|\\.)*"/g, '""');
    expect(withoutStrings).not.toContain('<section');
    expect(withoutStrings).not.toMatch(/\bas\s+[A-Z]/);
  });

  test('M07a emits a structural claim for a static leaf; M08-2 adds the condition shape', () => {
    const leaf = generate(COUNTER);
    expect(leaf.module).not.toBeNull();
    const module = leaf.module!;
    expect(module).toContain(
      'function Counter__claim(__oe_scope, __oe_props, __oe_host, __oe_parent)',
    );
    expect(module).toContain('leafClaimMismatch(');
    expect(module).toContain(
      'return Counter__claim(__oe_scope, __oe_host.props, __oe_mountHost, __oe_parent);',
    );
    expect(module).toContain('claim(__oe_scope, __oe_props, __oe_parent)');
    // A static leaf does not take the M07-1 shared sibling cursor.
    expect(module).not.toContain('__oe_claimCursor');
    expect(module).not.toContain('claimRecipe(');
    // Mount stays the fresh-DOM path.
    expect(module).toContain('document.createElement("section")');
    expect(module).toContain('return Counter__mount(__oe_scope, __oe_host.props, __oe_mountHost);');

    const conditional = generate(
      'function C(props) { return <section>{props.ok ? <p>on</p> : <em>off</em>}</section>; }\n',
    );
    expect(conditional.module).not.toBeNull();
    // M08-2: the condition is claimable, so its anchor/end pair is consumed by
    // the generated claim; the branch swap is still owned by mount/claim
    // disposal, not by a second claim mechanism.
    expect(conditional.module).toContain('function C__claim');
    expect(conditional.module).toContain('emitComment(MARKERS.whenEnd)');
    expect(conditional.module).toContain('claim(__oe_scope');

    const listed = generate(
      `import { signal } from '@openelement/element';
function List(props) {
  const items = signal([{ id: 'a', label: 'A' }]);
  return <ul>{items.value.map((item) => <li key={item.id}>{item.label}</li>)}</ul>;
}
`,
    );
    expect(listed.module).not.toBeNull();
    // M08 list: a keyed list is claimable and its mount carries the wire.
    expect(listed.module).toContain('function List__claim');
    expect(listed.module).toContain('emitComment(MARKERS.eachEnd)');
    expect(listed.module).toContain('entryKeyMarker(');
    const listedDirectory = generate(
      `import { signal } from '@openelement/element';
function List(props) {
  const items = signal([{ id: 'a' }]);
  return <ul>{items.value.map((item) => <li key={item.id}><b>x</b><i>y</i></li>)}</ul>;
}
`,
    );
    expect(listedDirectory.module).toContain('function List__claim');
    // A claimable entry's static element children form a directory in both
    // mount and claim, so the range markers are expected now.
    expect(listedDirectory.module).toContain('rangeMarker(');
    expect(listedDirectory.module).toContain('document.createElement("b")');
    expect(listedDirectory.module).toContain('document.createElement("i")');

    // A property-channel field is CLAIMABLE now (F16): SSR renders the value as an
    // attribute and claim writes the DOM property after the walk verified the
    // shape, which is the ordering that protects pre-claim input. The mount
    // emitter stays as it was.
    const property = generate('function Field(props) { return <input value={props.text} />; }\n');
    expect(property.module).not.toBeNull();
    expect(property.module).toContain('document.createElement("input")');
    expect(property.module).toContain('function Field__claim');
  });

  test('nested intrinsic children are modelled and emitted (M03 follow-up)', () => {
    const nested = generate(
      'function C(props) { return <section><p class="x"><b>bold</b></p><i>it</i></section>; }\n',
    );
    expect(nested.module).not.toBeNull();
    expect(nested.module!.match(/document\.createElement\(/g)?.length ?? 0).toBeGreaterThanOrEqual(
      4,
    );
    expect(nested.module).toContain('appendChild');
  });

  test('M06 conditions emit an anchor + branch builders with disposal mapping', () => {
    const result = generate(
      'function C(props) { return <section>{props.ok ? <p>on</p> : <em>off</em>}</section>; }\n',
    );
    expect(result.module).not.toBeNull();
    const module = result.module!;
    expect(module).toContain('emitComment(MARKERS.when)');
    expect(module).toContain('emitComment(MARKERS.whenEnd)');
    expect(module).toContain('function __oe_whenThen');
    expect(module).toContain('function __oe_whenElse');
    expect(module).toContain('dispose(true)');
    expect(module).toContain('removeNodes(');
    expect(module).toContain('insertBefore');
    // Props reads refresh through the host propsChanged channel.
    expect(result.requiresPropsChanged).toBe(true);
  });

  test('M06 lists emit per-entry owners, a key thunk, reuse and in-place update', () => {
    const result = generate(`import { signal } from '@openelement/element';
function C(props) {
  const items = signal([]);
  return <ul>{items.value.map((item) => <li key={item.id}>{item.label}</li>)}</ul>;
}
`);
    expect(result.module).not.toBeNull();
    const module = result.module!;
    expect(module).toContain('emitComment(MARKERS.each)');
    expect(module).toContain('function __oe_eachEntry');
    expect(module).toContain('function __oe_eachKey');
    expect(module).toContain('update(next)');
    expect(module).toContain('.child()');
    expect(module).toContain('dispose(true)');
    expect(module).toContain('insertBefore');
    // The mapper parameter is entry-local, never a host binding.
    expect(result.requiredBindings).toEqual(['items']);
    expect(module).not.toContain('requireBinding("item")');
  });

  test('generated code is valid JavaScript (parse check)', () => {
    const module = generate(COUNTER).module!;
    const source = ts.createSourceFile(
      'leaf.js',
      module,
      ts.ScriptTarget.ES2022,
      true,
      ts.ScriptKind.JS,
    );
    const parseDiagnostics =
      (source as unknown as { parseDiagnostics?: readonly unknown[] }).parseDiagnostics ?? [];
    expect(parseDiagnostics).toHaveLength(0);
  });
});

describe('M06b1a-1 — module-level mounts and module-local component references', () => {
  const NESTED = `function Row(props) { return <li>{props.text}</li>; }
function C(props) { return <ul><Row text="x" /><Row text={props.label} /></ul>; }
`;

  test('one body per component: <Child>__mount defined once, called from the parent', () => {
    const result = generate(NESTED);
    expect(result.module).not.toBeNull();
    const module = result.module!;
    // One module-level mount per component, however often it is referenced.
    expect(module.match(/^function Row__mount\(/gm)?.length).toBe(1);
    expect(module.match(/^function C__mount\(/gm)?.length).toBe(1);
    // One exported root factory per component; the pinned `create<Name>Recipe`
    // name pattern is exactly what the browser harness extracts.
    expect(module.match(/^export function create\w+Recipe\(/gm)?.length).toBe(2);
    expect(module).toContain('export function createRowRecipe(__oe_owner, __oe_host) {');
    expect(module).toContain('export function createCRecipe(__oe_owner, __oe_host) {');
    // The parent calls the child mount directly ...
    expect(module.match(/Row__mount\(__oe_childScope/g)?.length).toBe(2);
    // ... on a fresh child scope of the defining (parent) mount scope.
    expect(module).toContain('const __oe_childScope1 = __oe_scope.child();');
    expect(module).toContain('const __oe_childScope2 = __oe_scope.child();');
  });

  test('child props are a per-read getter record over the parent scope', () => {
    const module = generate(NESTED).module!;
    expect(module).toContain('const __oe_childProps1 = {');
    // Static prop: literal data property (no scope read, no dependency).
    expect(module).toContain('text: "x",');
    // Dynamic prop: a getter over the DEFINING scope, never a cached value.
    expect(module).toContain('get text() { return (props . label); },');
    expect(module).not.toMatch(/const\s+text\s*=/);
    // A passed parent prop resolves to the parent's own props channel.
    expect(module).toContain(
      'const __oe_childHost2 = { bindings: __oe_host.bindings, propDeps: [...__oe_host.propDeps], propDepsFor: __oe_host.propDepsFor?.child([["text", [], ["label"]]]) };',
    );
  });

  test('the child refresh channel is the defining-scope read of each passed prop', () => {
    const module = generate(`import { signal } from '@openelement/element';
function Row(props) { return <li>{props.text}</li>; }
function C(props) { const label = signal('a'); return <Row text={label.value} />; }
`).module!;
    // The passed prop reads the parent signal: the child subscribes to it.
    expect(module).toContain(
      'const __oe_childHost0 = { bindings: __oe_host.bindings, propDeps: [label], propDepsFor: __oe_host.propDepsFor?.child([["text", [label], []]]) };',
    );
    // Parent prologue declares the binding exactly like any other read.
    expect(module).toContain('const __oe_requireBinding = (name) =>');
    expect(module).toContain('const label = __oe_requireBinding("label");');
  });

  test('mixed intrinsic/component siblings keep authored order', () => {
    const module = generate(
      'function Row(props) { return <li>{props.text}</li>; }\nfunction C(props) { return <section><h1>a</h1><Row text="x" /><p>b</p></section>; }\n',
    ).module!;
    const heading = module.indexOf('document.createElement("h1")');
    const child = module.indexOf('Row__mount(__oe_childScope');
    const paragraph = module.indexOf('document.createElement("p")');
    expect(heading).toBeGreaterThanOrEqual(0);
    expect(child).toBeGreaterThan(heading);
    expect(paragraph).toBeGreaterThan(child);
    // The parent appends the child's returned nodes to the enclosing element.
    expect(module).toContain(
      'for (const __oe_child of __oe_childNodes3) __oe_el0.appendChild(__oe_child);',
    );
  });

  test('a component-reference instance owns a child scope and cleans up its range', () => {
    const module = generate(
      'function Row(props) { return <li>{props.text}</li>; }\nfunction C(props) { return <Row text="x" />; }\n',
    ).module!;
    expect(module).toContain('const __oe_childScope0 = __oe_scope.child();');
    expect(module).toContain('try {');
    expect(module).toContain('} catch (error) { __oe_childScope0.dispose(true); throw error; }');
    expect(module).toContain(
      '__oe_childScope0.addRangeCleanup(() => removeNodes(__oe_childNodes0));',
    );
  });

  test('key on a component reference is identity only, never a DOM write or a child prop', () => {
    const module = generate(
      'function Row(props) { return <li>{props.text}</li>; }\nfunction C(props) { return <Row key="row-1" text="x" />; }\n',
    ).module!;
    // `key` is consumed as identity: no prop getter/data property, no DOM write.
    expect(module).not.toContain('get key()');
    expect(module).not.toContain('"row-1"');
    expect(module).not.toMatch(/setAttribute\("key"/);
    expect(module).toContain('text: "x",');
    expect(module).toContain('Row__mount(__oe_childScope');
  });

  test('a component-reference cycle is refused with its cycle path (OEIR_LEAF_COMPONENT_CYCLE)', () => {
    const mutual = generate(
      'function A(props) { return <B />; }\nfunction B(props) { return <A />; }\nfunction Root(props) { return <A />; }\n',
    );
    expect(mutual.module).toBeNull();
    expect(codes(mutual)).toEqual(['OEIR_LEAF_COMPONENT_CYCLE']);
    expect(mutual.diagnostics[0]!.message).toContain('component reference cycle: A -> B -> A');
    const self = generate('function S(props) { return <S />; }\n');
    expect(self.module).toBeNull();
    expect(codes(self)).toEqual(['OEIR_LEAF_COMPONENT_CYCLE']);
    expect(self.diagnostics[0]!.message).toContain('component reference cycle: S -> S');
  });

  test('a component reference with caller-owned children inside a list entry is refused', () => {
    const result = generate(`import { signal } from '@openelement/element';
function Item(props) { return <li>{props.children}</li>; }
function List(props) {
  const items = signal([]);
  return <ul>{items.value.map((item) => <li><Item>{item.text}</Item></li>)}</ul>;
}
`);
    expect(result.module).toBeNull();
    expect(codes(result)).toEqual(['OEIR_LEAF_UNSUPPORTED_COMPONENT']);
    expect(result.diagnostics[0]!.message).toContain('need a separate recipe owner for each entry');
    // A condition nested under the list template is still inside it.
    const nested = generate(`import { signal } from '@openelement/element';
function Item(props) { return <li>{props.children}</li>; }
function List(props) {
  const items = signal([]);
  return <ul>{items.value.map((item) => <li>{props.ok ? <Item>{item.text}</Item> : null}</li>)}</ul>;
}
`);
    expect(nested.module).toBeNull();
    expect(codes(nested)).toEqual(['OEIR_LEAF_UNSUPPORTED_COMPONENT']);
  });

  test('component references in condition branches stay admitted', () => {
    const result = generate(
      'function Item(props) { return <li>{props.text}</li>; }\nfunction C(props) { return <ul>{props.ok ? <Item text="a" /> : <Item text="b" />}</ul>; }\n',
    );
    expect(result.module).not.toBeNull();
    const module = result.module!;
    // Alpha19 A2 re-baseline (was a single module-wide count of 2). The condition
    // arm no longer refuses a reference whose target declares a named props
    // parameter, nor one whose call site passes props, so `C` now emits a
    // `C__claim` entry next to `C__mount`, and the claim body's branch-rebuild
    // path mounts the SAME two arms through the same call. Counting per body
    // keeps the pin meaningful: a regression that dropped the claim entry, or
    // that lost either arm, would move one of the two numbers.
    const claimStart = module.indexOf('function C__claim(');
    expect(claimStart, 'the relaxed condition arm must give C a claim entry').toBeGreaterThan(-1);
    expect(module.slice(0, claimStart).match(/Item__mount\(__oe_childScope/g)?.length).toBe(2);
    expect(module.slice(claimStart).match(/Item__mount\(__oe_childScope/g)?.length).toBe(2);
  });

  test('module host contract unions the child props channel', () => {
    const result = generate(NESTED);
    // Row's props reads are the module's props channel; the parent passes them.
    expect(result.requiredProps).toEqual(['props']);
    expect(result.requiredBindings).toEqual([]);
    expect(result.requiresPropsChanged).toBe(true);
  });

  test('nested-component output is deterministic', () => {
    expect(generate(NESTED).module).toBe(generate(NESTED).module);
  });
});
