/** Keep leaf-emitter refusals, host metadata and code-size invariants at their source boundary. */

import { describe, expect, test } from 'vitest';
import { readFileSync } from 'node:fs';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { generateLeafModule } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { ELEMENT_CLASSIFIER as CLASSIFIER } from './testlib/element-classifier.ts';
import { COUNTER, FILE, codes, generate } from './generated-leaf-testlib.ts';

describe('leaf-emitter artifact invariants', () => {
  test('host metadata reports the authored props and binding demand', () => {
    const counter = generate(COUNTER);
    expect(counter.requiredProps).toEqual(['props']);
    expect(counter.requiredBindings).toEqual(['count', 'doubled']);
    expect(counter.requiresPropsChanged).toBe(true);

    const nested = generate(`
      function Row(props) { return <li>{props.text}</li>; }
      function List(props) { return <ul><Row text="x" /><Row text={props.label} /></ul>; }
    `);
    expect(nested.requiredProps).toEqual(['props']);
    expect(nested.requiredBindings).toEqual([]);
    expect(nested.requiresPropsChanged).toBe(true);
    expect(nested.module!.match(/^function Row__mount\(/gm)).toHaveLength(1);

    const keyed = generate(`
      import { signal } from '@openelement/element';
      function List() {
        const items = signal([]);
        return <ul>{items.value.map((item) => <li key={item.id}>{item.label}</li>)}</ul>;
      }
    `);
    expect(keyed.requiredBindings).toEqual(['items']);
  });

  test('emitted leaves remain deterministic direct JavaScript', () => {
    const module = generate(COUNTER).module!;
    expect(generate(COUNTER).module).toBe(module);
    expect(module).not.toMatch(
      /PartProgram|__partProgram|JSON\.(parse|stringify)|switch\s*\(\s*__oe_/,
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

  test('a keyed data attribute compares live values only on native HTML elements', () => {
    const module = generate(`import { signal } from '@openelement/element';
function List(props) {
  const items = signal([]);
  return <ul>{items.value.map((item) => <li key={item.id}>
    <button data-id={item.id}>{item.label}</button>
    <button is="oe-customized" data-id={item.id}>Customized</button>
    <oe-autonomous data-id={item.id} />
  </li>)}</ul>;
}
`).module!;
    const claimAt = module.search(/function \w+__claim\(/);
    const mountPart = claimAt === -1 ? module : module.slice(0, claimAt);
    expect(mountPart).toContain('if (!fresh && el.getAttribute(name) === value) return;');
    expect(mountPart).toContain('else el.setAttribute(name, value);');
    // The native button shares the attribute writer across mount and update. Both
    // custom elements keep an observable assignment on every refresh.
    expect(mountPart.match(/__oe_writeAttr\(__oe_el\d+, "data-id",/g)).toHaveLength(2);
    expect(mountPart).toContain('createTextNode(displayValue((');
    expect(mountPart.match(/__oe_text\d+\.nodeValue !==/g)).toHaveLength(1);
    expect(mountPart.match(/\.setAttribute\("data-id", __oe_value\d+\);/g)).toHaveLength(2);
    expect(mountPart).toContain('.setAttribute("is", "oe-customized");');
  });

  test('static slots outside a list entry keep the inline write (no refresh churn)', () => {
    const text = generate('function C(props) { return <p>{"plain"}</p>; }\n').module!;
    expect(text).not.toMatch(/function __oe_refresh\d+\(/);
    expect(text).toContain('.nodeValue = displayValue(("plain"));');
    const attribute = generate('function C(props) { return <p data-n={1}>x</p>; }\n').module!;
    expect(attribute).not.toMatch(/function __oe_refresh\d+\(/);
    expect(attribute).toContain('attributeValueOf((1))');
    // No `update` hook exists outside an entry builder, so nothing can go stale.
    expect(text).not.toContain('update(next)');
    expect(attribute).not.toContain('update(next)');
  });

  test('non-condition modules keep their raw subscription bytes', () => {
    const module = generate(COUNTER).module!;
    expect(module).not.toContain('() => __oe_refresh');
    expect(module).not.toContain('() => __oe_whenRefresh');
    expect(module).toMatch(/bindSignalWrites\(__oe_scope, count, "count", __oe_refresh\d+\);/);
    expect(module).toMatch(/bindSignalWrites\(__oe_scope, doubled, "doubled", __oe_refresh\d+\);/);
  });
});

describe('M05 leaf v2 — fail-closed boundary (M05b/M06 shapes refused)', () => {
  const REFUSED: ReadonlyArray<{
    label: string;
    source: string;
    code: string;
  }> = [
    {
      label: 'component reference to a name outside the module',
      source: 'function C(props) { return <External text="x" />; }\n',
      code: 'OEIR_LEAF_UNKNOWN_COMPONENT',
    },
    // A destructured-props child is ADMITTED since A18-06 / #1820 (the child
    // lowers its parameter onto the named props record; pinned positively in
    // `generated-element.destructured-props.test.ts`).
    {
      label: 'component reference to a child that owns signal/computed resources',
      source:
        'import { signal } from "@openelement/element";\nfunction Row(props) { const n = signal(0); return <li>{n.value}</li>; }\nfunction C(props) { return <Row />; }\n',
      code: 'OEIR_LEAF_UNSUPPORTED_COMPONENT',
    },
    {
      label: 'event channel as a component prop',
      source:
        'function Row(props) { return <li>{props.text}</li>; }\nfunction C(props) { return <Row onHit={() => props.text} />; }\n',
      code: 'OEIR_LEAF_UNSUPPORTED_ATTRIBUTE',
    },
    {
      label: 'class channel as a component prop',
      source:
        'function Row(props) { return <li>{props.text}</li>; }\nfunction C(props) { return <Row class={props.text} />; }\n',
      code: 'OEIR_LEAF_UNSUPPORTED_ATTRIBUTE',
    },
    {
      label: 'children prop on a component reference',
      source:
        'function Row(props) { return <li>{props.text}</li>; }\nfunction C(props) { return <Row children="x" />; }\n',
      code: 'OEIR_LEAF_UNSUPPORTED_COMPONENT',
    },
    {
      label: 'style channel as a component prop',
      source:
        'function Row(props) { return <li>{props.text}</li>; }\nfunction C(props) { return <Row style={props.text} />; }\n',
      code: 'OEIR_LEAF_UNSUPPORTED_ATTRIBUTE',
    },
    {
      // M06b2a supersedes the whole-node `children projection` refusal: a
      // `{props.children}` site in a component mount is now an admitted
      // projection (see generated-leaf.m06-composition.test.ts; the host/root boundary is the
      // coded `OEIR_LEAF_MISSING_CHILDREN` read). This row pins the remaining
      // boundary: a projection inside a reusable JSX value body is refused.
      label: 'children projection inside a reusable JSX value body',
      source: 'function C(props) { const x = <div>{props.children}</div>; return <p>{x}</p>; }\n',
      code: 'OEIR_LEAF_UNSUPPORTED_NODE',
    },
    // The dynamic `class` channel is ADMITTED since A18-06 / #1820; its phases
    // are pinned by `generated-element.class-channel.test.ts`, not as a refusal.
    {
      label: 'style channel attribute',
      source: 'function C(props) { return <div style={props.style}></div>; }\n',
      code: 'OEIR_LEAF_UNSUPPORTED_ATTRIBUTE',
    },
    {
      // M06b1a-2 supersedes the whole-component `OEIR_LEAF_UNSUPPORTED_RECIPE`
      // refusal: a DIRECT component-local `const x = <div/>` is now a reusable
      // recipe and every `{x}` slot an insertion site (see generated-leaf.m06-composition.test.ts). The code is retained for a JSX value lowered inside an
      // arbitrary expression, which keeps the M02 `__oe_recipe_ref` placeholder
      // and has no generated recipe definition.
      label: 'nested recipe (JSX in expression)',
      source:
        'function C(props) { return <main title={props.ok ? <b>a</b> : <i>b</i>}></main>; }\n',
      code: 'OEIR_LEAF_UNSUPPORTED_RECIPE',
    },
    {
      label: 'static javascript: URL',
      source: 'function C(props) { return <a href="javascript:alert(1)">x</a>; }\n',
      code: 'OEIR_LEAF_UNSAFE_ATTRIBUTE',
    },
  ];
  for (const entry of REFUSED) {
    test(`refuses ${entry.label}`, () => {
      const result = generate(entry.source);
      expect(result.module).toBeNull();
      expect(codes(result)).toContain(entry.code);
    });
  }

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

  test('a reserved generated-namespace binding fails closed', () => {
    const front = compileFunctionModule(
      `import { signal } from '@openelement/element';
function C(props) { const __oe_count = signal(0); return <p>{__oe_count.value}</p>; }
`,
      FILE,
      { importClassifier: CLASSIFIER },
    );
    expect(front.diagnostics).toEqual([]);
    const result = generateLeafModule(front.module!);
    expect(result.module).toBeNull();
    expect(codes(result)).toContain('OEIR_LEAF_INVALID_BINDING');
  });

  test('a module without a component fails closed', () => {
    const front = compileFunctionModule('export const value = 1;\n', FILE);
    expect(front.module).toBeNull();
    // The frontend already fails closed; the generator's direct guard is tested
    // through a synthetic empty module shape.
    const result = generateLeafModule({
      file: FILE,
      components: [],
      expressions: { expressions: [] } as never,
    });
    expect(result.module).toBeNull();
    expect(codes(result)).toContain('OEIR_LEAF_MISSING_COMPONENT');
  });

  test('the generator is not exported from the package entry', () => {
    const entry = readFileSync(new URL('../../src/compiler.ts', import.meta.url), 'utf8');
    expect(entry).not.toContain('generated-leaf');
    expect(entry).not.toContain('generateLeafModule');
  });

  test('the generator source contains no production wiring or class-frontend call', () => {
    const source = readFileSync(
      new URL(
        '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts',
        import.meta.url,
      ),
      'utf8',
    );
    expect(source).not.toMatch(/compileElementProgram\s*\(/);
    expect(source).not.toMatch(
      /from '\.\.\/\.\.\/semantic-core\/(compile|lower-program|emit-program)/,
    );
    expect(source).not.toMatch(/PartProgram/);
    expect(source).not.toMatch(/__partProgram/);
  });
});
