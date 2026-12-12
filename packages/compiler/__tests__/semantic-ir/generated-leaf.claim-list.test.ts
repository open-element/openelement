/**
 * Check list marker bytes, mapper bindings, key evaluation and source maps
 * through the generated leaf producer.
 */

import { describe, expect, test } from 'vitest';
import ts from 'typescript';
import { originalPositionFor, TraceMap } from '@jridgewell/trace-mapping';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { generateLeafModule } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import * as compiledRuntime from '../../../element/src/internal/compiled/leaf-runtime.ts';
import { instantiate } from './testlib/leaf-runtime.ts';
import { LEAF_UNSUPPORTED_KEY } from '../../../element/src/internal/compiled/runtime/list-key.ts';
import { ELEMENT_CLASSIFIER as CLASSIFIER } from './testlib/element-classifier.ts';

const FILE = '/proj/src/claim-list.tsx';

const BOARD = `import { signal } from '@openelement/element';
function Board(props) {
  const items = signal([{ id: 'a', label: 'A' }, { id: 'c', label: 'C' }]);
  const open = signal(true);
  const count = signal(0);
  return <section>
    {open.value ? <p class="on">open</p> : <em class="off">closed</em>}
    <ul>{items.value.map((item) => <li key={item.id}>{item.label}: {count.value}</li>)}</ul>
  </section>;
}
`;

function compileWithDiagnostics(authoredSource: string) {
  const front = compileFunctionModule(authoredSource, FILE, { importClassifier: CLASSIFIER });
  expect(front.diagnostics, 'frontend admission').toEqual([]);
  return generateLeafModule(front.module!, { authoredSource });
}

function compile(authoredSource: string) {
  const generated = compileWithDiagnostics(authoredSource);
  expect(generated.diagnostics.map((item) => item.message)).toEqual([]);
  expect(generated.module).not.toBeNull();
  return generated;
}

test('a host binding discovered after a keyed list cannot capture its minimum', () => {
  const generated = compile(`
    const Math = 'host value';
    function Counter(props: { items: string[] }) {
      return <section><ul>{props.items.map(item => <li key={item}>{item}</li>)}</ul><p>{Math}</p></section>;
    }
  `);
  expect(generated.requiredBindings).toEqual(['Math']);
  expect(generated.module).toContain('const Math = __oe_requireBinding("Math");');
  expect(generated.module).toContain(
    'next.length < previous.length ? next.length : previous.length',
  );
  expect(generated.module).not.toContain('Math.min(next.length, previous.length)');
});

test('a guard-local shadow changes only the keyed claim inside its arm', () => {
  const generated = compile(`
    function Counter(props: { label: string; items: string[] }) {
      if (props.label) {
        const Math = props.label;
        return <section><p>{Math}</p><ul>{props.items.map(item => <li key={item}>{item}</li>)}</ul></section>;
      }
      return <ul>{props.items.map(item => <li key={item}>{item}</li>)}</ul>;
    }
  `);
  expect(generated.module?.match(/Math\.min\(next\.length, previous\.length\)/gu)).toHaveLength(1);
  expect(
    generated.module?.match(/next\.length < previous\.length \? next\.length : previous\.length/gu),
  ).toHaveLength(1);
});

interface Host {
  readonly bindings: Record<string, unknown>;
}

function ssr(loaded: Record<string, unknown>, name: string) {
  const value = loaded[`${name}__ssr`];
  expect(typeof value, `${name}__ssr`).toBe('function');
  return value as (props: Record<string, unknown>, host: Host) => string;
}

function codeOf(run: () => unknown): string | null {
  try {
    run();
    return 'NO_THROW';
  } catch (error) {
    return (error as { code?: string }).code ?? null;
  }
}

function positionAt(text: string, offset: number): { line: number; column: number } {
  const before = text.slice(0, offset);
  return {
    line: before.split('\n').length,
    column: offset - (before.lastIndexOf('\n') + 1),
  };
}

describe('M08 list — generated wire, claimability and SSR bytes', () => {
  const generated = compile(BOARD);
  const loaded = instantiate(generated.module!);

  test('mount and claim use one anchor/end pair plus one key marker per entry', () => {
    const module = generated.module!;
    expect(module).toContain('function Board__mount');
    expect(module).toContain('function Board__claim');
    expect(module).toContain('emitComment(MARKERS.each)');
    expect(module).toContain('emitComment(MARKERS.eachEnd)');
    expect(module).toContain('entryKeyMarker(');
    expect(module).toContain('assertEachAnchor(');
    expect(module).toContain('assertEachEndMarker(');
    expect(module).toContain('readEntryKeyMarker(');
    expect(module).toContain('entrySeedMismatch(');
    // No per-entry end marker / branch-id-like second vocabulary.
    expect(module).not.toContain('eachEntryEnd');
    expect(module).not.toContain('oe:k:s::');
  });

  test('SSR bytes are the exact S2 Board wire', () => {
    const open = { value: true };
    const count = { value: 0 };
    const items = {
      value: [
        { id: 'a', label: 'A' },
        { id: 'c', label: 'C' },
      ],
    };
    expect(ssr(loaded, 'Board')({}, { bindings: { open, items, count } })).toBe(
      '<section><!--oe:when--><p class="on">open</p><!--oe:/when--><ul><!--oe:each--><!--oe:k:s:61--><li><!--oe:t:0-->A<!--oe:/t:0-->: <!--oe:t:1-->0<!--oe:/t:1--></li><!--oe:k:s:63--><li><!--oe:t:0-->C<!--oe:/t:0-->: <!--oe:t:1-->0<!--oe:/t:1--></li><!--oe:/each--></ul></section>',
    );
    open.value = false;
    count.value = 2;
    expect(ssr(loaded, 'Board')({}, { bindings: { open, items, count } })).toBe(
      '<section><!--oe:when--><em class="off">closed</em><!--oe:/when--><ul><!--oe:each--><!--oe:k:s:61--><li><!--oe:t:0-->A<!--oe:/t:0-->: <!--oe:t:1-->2<!--oe:/t:1--></li><!--oe:k:s:63--><li><!--oe:t:0-->C<!--oe:/t:0-->: <!--oe:t:1-->2<!--oe:/t:1--></li><!--oe:/each--></ul></section>',
    );
  });

  test('string/number/boolean keys encode with distinct kinds', () => {
    const source = `import { signal } from '@openelement/element';
function Strings(props) {
  const items = signal(['', 'a', 'é']);
  return <ul>{items.value.map((item) => <li key={item}>{item}</li>)}</ul>;
}
function Numbers(props) {
  const items = signal([0, 1, 1e21]);
  return <ul>{items.value.map((item) => <li key={item}>{item}</li>)}</ul>;
}
function Booleans(props) {
  const items = signal([true, false]);
  return <ul>{items.value.map((item) => <li key={item}>{item}</li>)}</ul>;
}
`;
    const tree = compile(source);
    const api = instantiate(tree.module!);
    const strings = { value: ['', 'a', 'é'] };
    const numbers = { value: [0, 1, 1e21] };
    const booleans = { value: [true, false] };
    const stringHtml = ssr(api, 'Strings')({}, { bindings: { items: strings } });
    for (const token of ['s:', 's:61', 's:c3a9']) {
      expect(stringHtml).toContain(`<!--oe:k:${token}-->`);
    }
    const numberHtml = ssr(api, 'Numbers')({}, { bindings: { items: numbers } });
    for (const token of ['n:0', 'n:1', 'n:1e+21']) {
      expect(numberHtml).toContain(`<!--oe:k:${token}-->`);
    }
    // 0 and -0 share the canonical token, exactly like mount's `===`.
    expect(compiledRuntime.encodeListKey(-0)).toBe(compiledRuntime.encodeListKey(0));
    const booleanHtml = ssr(api, 'Booleans')({}, { bindings: { items: booleans } });
    for (const token of ['b:1', 'b:0']) {
      expect(booleanHtml).toContain(`<!--oe:k:${token}-->`);
    }
    // Kind separation: "1" / 1 / true never share a token.
    expect(compiledRuntime.encodeListKey('1')).not.toBe(compiledRuntime.encodeListKey(1));
    expect(compiledRuntime.encodeListKey(1)).not.toBe(compiledRuntime.encodeListKey(true));
  });

  test('an indexed entry claim call explicitly supplies both unassigned item and index slots', () => {
    const tree = compile(`import { signal } from '@openelement/element';
function Indexed(props) {
  const items = signal([]);
  return <ul>{items.value.map((item, index) => <li key={item.id}>{item.label}: {index}</li>)}</ul>;
}
`);
    // This is an emitted-call contract, not evidence of visible DOM damage.
    // The Chromium suite separately exercises the unmodified generated module.
    const emitted = ts.createSourceFile('indexed.js', tree.module!, ts.ScriptTarget.Latest, true);
    const builders: ts.FunctionDeclaration[] = [];
    const calls: ts.CallExpression[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isFunctionDeclaration(node) && node.name?.text.startsWith('__oe_eachEntryClaim')) {
        builders.push(node);
      }
      if (ts.isCallExpression(node)) calls.push(node);
      ts.forEachChild(node, visit);
    };
    visit(emitted);
    expect(builders).toHaveLength(1);
    const builder = builders[0]!;
    expect(builder.parameters).toHaveLength(4);
    const invocations = calls.filter(
      (call) => ts.isIdentifier(call.expression) && call.expression.text === builder.name!.text,
    );
    expect(invocations).toHaveLength(1);
    expect(invocations[0]!.arguments).toHaveLength(builder.parameters.length);
    expect(invocations[0]!.arguments.slice(2).map((argument) => argument.getText(emitted))).toEqual(
      ['null', 'null'],
    );
  });

  test('nested entries preserve authored bindings while SSR and DOM helpers keep their own names', () => {
    const tree = compile(`function Rows({ rows, prefix }: { rows: string[][]; prefix: string }) {
  return <ul>{rows.map((escapeText: string[], MARKERS: number) => {
    const attributeValueOf = { prefix: prefix, MARKERS };
    const document = attributeValueOf.prefix;
    return <li key={MARKERS} title={document}>{escapeText.map((displayValue: string, assertSafeUrlAttribute: number) =>
      <i key={assertSafeUrlAttribute} title={document}>{((__oe_row_displayValue) => displayValue + __oe_row_displayValue)('!')}</i>
    )}</li>;
  })}</ul>;
}`);
    const api = instantiate(tree.module!);
    const html = ssr(api, 'Rows')({ rows: [['a&b']], prefix: '<test>' }, { bindings: {} });
    expect(html).toContain('<li title="&lt;test&gt;">');
    expect(html).toContain('<i title="&lt;test&gt;"><!--oe:t:0-->a&amp;b!<!--oe:/t:0--></i>');
    expect(generated.module).not.toMatch(/__oe_runtime_|__oe_readDocument/);
  });

  test('a setup binding named TypeError preserves the native array diagnostic', () => {
    const tree = compile(`function Rows(props) {
      const TypeError = props.rows;
      return <ul>{TypeError.map(item => <li>{item}</li>)}</ul>;
    }`);
    const render = ssr(instantiate(tree.module!), 'Rows');
    expect(() => render({ rows: { map() {} } }, { bindings: {} })).toThrow(
      'JSX lists require the native Array.map method',
    );
  });

  test('a mapper index cannot capture a compiler-owned binding', () => {
    const tree = compileWithDiagnostics(`
      function Rows(props) {
        return <ul>{props.rows.map((item, __oe_eachEntryKey) => <li key={item.id}>{__oe_eachEntryKey}</li>)}</ul>;
      }
    `);
    expect(tree.module).toBeNull();
    expect(tree.diagnostics).toContainEqual(
      expect.objectContaining({
        code: 'OEIR_LEAF_INVALID_BINDING',
        message: expect.stringContaining('__oe_eachEntryKey'),
      }),
    );
  });

  test('a mapper parameter named `index` cannot collide with generated state', () => {
    const tree = compile(`import { signal } from '@openelement/element';
function IndexParam(props) {
  const items = signal([10, 20]);
  return <ul>{items.value.map((index) => <li key={index}>{index}</li>)}</ul>;
}
`);
    const api = instantiate(tree.module!);
    expect(ssr(api, 'IndexParam')({}, { bindings: { items: { value: [10, 20] } } })).toBe(
      '<ul><!--oe:each--><!--oe:k:n:10--><li><!--oe:t:0-->10<!--oe:/t:0--></li><!--oe:k:n:20--><li><!--oe:t:0-->20<!--oe:/t:0--></li><!--oe:/each--></ul>',
    );
  });

  test('a mapper parameter named `props` shadows component props without a props parameter', () => {
    const tree = compile(`import { signal } from '@openelement/element';
function PropsParam() {
  const items = signal([{ id: 'a', label: 'A' }]);
  return <ul>{items.value.map((props) => <li key={props.id}>{props.label}</li>)}</ul>;
}
`);
    expect(tree.diagnostics).toEqual([]);
    expect(tree.module).toContain('function PropsParam__claim');
    expect(tree.module).toContain('function PropsParam__ssr');
    expect(tree.requiredProps).toEqual([]);
    expect(tree.requiredBindings).toEqual(['items']);
    const api = instantiate(tree.module!);
    expect(
      ssr(api, 'PropsParam')({}, { bindings: { items: { value: [{ id: 'a', label: 'A' }] } } }),
    ).toBe(
      '<ul><!--oe:each--><!--oe:k:s:61--><li><!--oe:t:0-->A<!--oe:/t:0--></li><!--oe:/each--></ul>',
    );
  });

  test('a mapper parameter named `props` is entry-local even with a component props parameter', () => {
    const tree = compile(`import { signal } from '@openelement/element';
function PropsParam(p) {
  const items = signal([{ id: 'a', label: 'A' }]);
  return <ul>{items.value.map((props) => <li key={props.id}>{props.label}</li>)}</ul>;
}
`);
    expect(tree.diagnostics).toEqual([]);
    expect(tree.module).toContain('function PropsParam__claim');
    // The declared component props parameter keeps the established host
    // contract, but the list/key reads are entry-local, not props deps.
    expect(tree.requiredProps).toEqual(['p']);
    expect(tree.requiredBindings).toEqual(['items']);
    expect(tree.requiresPropsChanged).toBe(false);
    expect(tree.module).not.toContain('__oe_bindPropWrites(');
    const api = instantiate(tree.module!);
    expect(
      ssr(api, 'PropsParam')({}, { bindings: { items: { value: [{ id: 'a', label: 'A' }] } } }),
    ).toBe(
      '<ul><!--oe:each--><!--oe:k:s:61--><li><!--oe:t:0-->A<!--oe:/t:0--></li><!--oe:/each--></ul>',
    );
  });

  test('an unkeyed list keeps mount positional identity (index key)', () => {
    const tree = compile(`import { signal } from '@openelement/element';
function Unkeyed(props) {
  const items = signal(['a', 'b']);
  return <ul>{items.value.map((item) => <li>{item}</li>)}</ul>;
}
`);
    expect(tree.module).toContain('function Unkeyed__claim');
    expect(tree.module).toContain('function Unkeyed__ssr');
    const api = instantiate(tree.module!);
    expect(ssr(api, 'Unkeyed')({}, { bindings: { items: { value: ['a', 'b'] } } })).toBe(
      '<ul><!--oe:each--><!--oe:k:n:0--><li><!--oe:t:0-->a<!--oe:/t:0--></li><!--oe:k:n:1--><li><!--oe:t:0-->b<!--oe:/t:0--></li><!--oe:/each--></ul>',
    );
  });

  test('unsupported keys throw before the SSR string is returned', () => {
    const tree = compile(`import { signal } from '@openelement/element';
function Objects(props) {
  const items = signal([]);
  return <ul>{items.value.map((item) => <li key={item}>{item.label}</li>)}</ul>;
}
`);
    const api = instantiate(tree.module!);
    const object = { id: 'a', label: 'A' };
    expect(
      codeOf(() => ssr(api, 'Objects')({}, { bindings: { items: { value: [object] } } })),
    ).toBe(LEAF_UNSUPPORTED_KEY);
    expect(codeOf(() => ssr(api, 'Objects')({}, { bindings: { items: { value: [null] } } }))).toBe(
      LEAF_UNSUPPORTED_KEY,
    );
    // The error is coded and the caller received no partial string.
  });

  test('duplicate keys are legal in SSR and emit one marker per occurrence', () => {
    const tree = compile(`import { signal } from '@openelement/element';
function Dupes(props) {
  const items = signal([]);
  return <ul>{items.value.map((item) => <li key={item.id}>{item.label}</li>)}</ul>;
}
`);
    const api = instantiate(tree.module!);
    expect(
      ssr(api, 'Dupes')(
        {},
        {
          bindings: {
            items: {
              value: [
                { id: 'a', label: 'A' },
                { id: 'a', label: 'A2' },
              ],
            },
          },
        },
      ),
    ).toBe(
      '<ul><!--oe:each--><!--oe:k:s:61--><li><!--oe:t:0-->A<!--oe:/t:0--></li><!--oe:k:s:61--><li><!--oe:t:0-->A2<!--oe:/t:0--></li><!--oe:/each--></ul>',
    );
  });

  test('SSR evaluates items once and each key once per item', () => {
    let itemReads = 0;
    let keyReads = 0;
    const entries = ['a', 'b', 'c'].map((id) => ({
      get id() {
        keyReads += 1;
        return id;
      },
      label: 'x',
    }));
    const items = {
      get value() {
        itemReads += 1;
        return entries;
      },
    };
    ssr(loaded, 'Board')({}, { bindings: { open: { value: true }, count: { value: 0 }, items } });
    expect(itemReads).toBe(1);
    expect(keyReads).toBe(3);
  });

  test('source map positions cover the list items/key/entry slot', () => {
    const map = new TraceMap(
      generated.sourceMap as unknown as ConstructorParameters<typeof TraceMap>[0],
    );
    for (const placement of generated.placements) {
      const decoded = originalPositionFor(map, {
        line: placement.generatedLine,
        column: placement.generatedColumn,
      });
      expect(decoded.line, placement.exprId).toBe(placement.authoredLine);
      expect(decoded.column, placement.exprId).toBe(placement.authoredColumn);
    }
    const itemsAt = positionAt(BOARD, BOARD.indexOf('items.value.map'));
    const keyAt = positionAt(BOARD, BOARD.indexOf('item.id'));
    const labelAt = positionAt(BOARD, BOARD.indexOf('item.label'));
    for (const where of [itemsAt, keyAt, labelAt]) {
      expect(
        generated.placements.some(
          (placement) =>
            placement.authoredLine === where.line && placement.authoredColumn === where.column,
        ),
        JSON.stringify(where),
      ).toBe(true);
    }
  });
});

describe('M08 list — claimability boundaries stay mount-only', () => {
  test('a list under a restricted parser context has no claim/SSR and no module diagnostic', () => {
    const tree = compile(
      `import { signal } from '@openelement/element';
function C(props) {
  const items = signal([]);
  return <div><textarea>{items.value.map((item) => <li key={item}>{item}</li>)}</textarea></div>;
}
`,
    );
    expect(tree.diagnostics).toEqual([]);
    expect(tree.module).not.toContain('function C__claim');
    expect(tree.module).not.toContain('function C__ssr');
    // Mount-only keeps the historical shape: no list end/key wire.
    expect(tree.module).not.toContain('MARKERS.eachEnd');
    expect(tree.module).not.toContain('entryKeyMarker(');
  });

  test('nested condition and property in an entry claim; an insertion site stays mount-only', () => {
    const insertion = compile(
      `import { signal } from '@openelement/element';
function C(props) {
  const items = signal([]);
  const chip = <i>c</i>;
  return <ul>{items.value.map((item) => <li>{item}{chip}</li>)}</ul>;
}
`,
    );
    expect(insertion.diagnostics).toEqual([]);
    expect(insertion.module).not.toContain('function C__claim');
    expect(insertion.module).not.toContain('function C__ssr');
    expect(insertion.module).not.toContain('MARKERS.eachEnd');

    const property = compile(
      `import { signal } from '@openelement/element';
function C(props) {
  const items = signal([]);
  return <ul>{items.value.map((item) => <li><input value={item.value} /></li>)}</ul>;
}
`,
    );
    // A property channel inside a list entry is claimable since F16 (SSR renders
    // it as an attribute). The insertion-site case above stays mount-only.
    expect(property.diagnostics).toEqual([]);
    expect(property.module).toContain('function C__claim');
    expect(property.module).toContain('function C__ssr');

    const condition = compile(
      `import { signal } from '@openelement/element';
function C(props) {
  const items = signal([]);
  return <ul>{items.value.map((item) => <li>{item.on ? <b>on</b> : <i>off</i>}</li>)}</ul>;
}
`,
    );
    expect(condition.diagnostics).toEqual([]);
    expect(condition.module).toContain('function C__claim');
    expect(condition.module).toContain('function C__ssr');
  });

  test('a list inside a reusable JSX value stays mount-only until it has a consumer test', () => {
    const reusable = compile(
      `import { signal } from '@openelement/element';
function C(props) {
  const items = signal([]);
  const rows = <ul>{items.value.map((item) => <li key={item}>{item}</li>)}</ul>;
  return <div>{rows}</div>;
}
`,
    );
    expect(reusable.diagnostics).toEqual([]);
    expect(reusable.module).not.toContain('function C__claim');
    expect(reusable.module).not.toContain('function C__ssr');
    // Mount-only keeps the historical shape: no list end/key wire.
    expect(reusable.module).not.toContain('MARKERS.eachEnd');
    expect(reusable.module).not.toContain('entryKeyMarker(');
  });

  test('a heterogeneous list key diagnostic is runtime, not a compile refusal', () => {
    const tree = compile(`import { signal } from '@openelement/element';
function C(props) {
  const items = signal([]);
  return <ul>{items.value.map((item) => <li key={item}>{item}</li>)}</ul>;
}
`);
    expect(tree.diagnostics).toEqual([]);
    expect(tree.module).toContain('function C__claim');
    expect(tree.module).toContain('tryEncodeListKey(');
  });
});
