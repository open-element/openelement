/** Exercise the production function-component frontend model and diagnostics. */

import { describe, expect, test } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import ts from 'typescript';
import {
  compileFunctionModule,
  type FunctionFrontendResult,
} from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { forbiddenSinkReason } from '@openelement/protocol/forbidden-sinks';

const FILE = '/proj/src/function-component.tsx';
const ELEMENT = '@openelement/element';

const CLASSIFIER = {
  classifySymbol: (specifier: string, importedName: string | null) => {
    if (specifier !== ELEMENT) return undefined;
    if (importedName === 'signal' || importedName === 'computed') return 'factory' as const;
    return 'value' as const;
  },
  classifyValue: () => undefined,
  classifyCall: (specifier: string, importedName: string | null) => {
    if (specifier !== ELEMENT) return undefined;
    if (importedName === 'signal') return { call: 'signal' as const };
    if (importedName === 'computed') return { call: 'computed' as const };
    return undefined;
  },
};

function compile(source: string): FunctionFrontendResult {
  return compileFunctionModule(source, FILE, { importClassifier: CLASSIFIER });
}

function codes(result: FunctionFrontendResult): string[] {
  return result.diagnostics.map((diagnostic) => diagnostic.code);
}

function expectDiagnostic(
  result: FunctionFrontendResult,
  code: string,
  source: string,
  slice?: string,
): void {
  const diagnostic = result.diagnostics.find((candidate) => candidate.code === code);
  expect(diagnostic, `expected ${code}; got [${codes(result).join(', ')}]`).toBeDefined();
  expect(diagnostic!.file).toBe(FILE);
  expect(diagnostic!.line).toBeGreaterThanOrEqual(1);
  expect(diagnostic!.character).toBeGreaterThanOrEqual(1);
  expect(diagnostic!.end).toBeGreaterThan(diagnostic!.start);
  if (slice !== undefined) {
    expect(source.slice(diagnostic!.start, diagnostic!.end)).toBe(slice);
  }
}

const ADMITTED = `import { signal, computed } from '@openelement/element';
function Card(props) {
  const count = signal(0);
  const doubled = computed(() => count.value * 2);
  return (
    <div class="card" title={props.title}>
      <h1>{props.title}</h1>
      {props.items.map((item) => <li key={item.id}>{item.text}</li>)}
      {props.show ? <p>{doubled.value}</p> : null}
      {props.children}
    </div>
  );
}
function Plain(props) { return <section>{props.value}</section>; }
`;

// ─── Component model (C+ admitted grammar) ─────────────────────────────────

describe('M03-I-4a production frontend — admitted component model', () => {
  test('discovers every top-level component and builds the model', () => {
    const result = compile(ADMITTED);
    expect(result.diagnostics).toEqual([]);
    expect(result.module).not.toBeNull();
    const names = result.module!.components.map((component) => component.name);
    expect(names).toEqual(['Card', 'Plain']);
    const card = result.module!.components[0]!;
    expect(card.propsParam).toBe('props');
    expect(card.resources.map((resource) => `${resource.name}:${resource.kind}`)).toEqual([
      'count:signal',
      'doubled:computed',
    ]);
    expect(card.roots.map((root) => root.kind)).toEqual(['element']);
    expect(card.roots[0]!.kind === 'element' && card.roots[0]!.tag).toBe('div');
    // Structural nodes come from the admitted grammar, not from text parsing.
    const root = card.roots[0]!;
    const kinds =
      JSON.stringify(root).includes('"list"') && JSON.stringify(root).includes('"condition"');
    expect(kinds).toBe(true);
  });

  test('the module carries the A2 expression sidecar with modes and captures', () => {
    const result = compile(ADMITTED);
    const registry = result.module!.expressions;
    expect(registry.size).toBeGreaterThan(0);
    const records = registry.expressions;
    expect(records.map((record) => record.mode)).toContain('derived');
    expect(records.map((record) => record.mode)).toContain('per-entry');
    for (const record of records) {
      expect(record.lowered.length).toBeGreaterThan(0);
      expect(record.provenance.typescriptVersion).toBe(ts.version);
    }
    // A1 answers captures/dependencies; the frontend never re-derives them.
    const derived = records.find((record) => record.mode === 'derived')!;
    expect(derived.captures.length).toBeGreaterThan(0);
  });

  test('a JSX node inside a lowered expression becomes a recipe reference', () => {
    const source = `import { signal } from '@openelement/element';
function Host(props) {
  const s = signal(0);
  return <main title={props.ok ? <b>{s.value}</b> : <i />}>{props.value}</main>;
}
`;
    const result = compile(source);
    expect(result.diagnostics).toEqual([]);
    const component = result.module!.components[0]!;
    expect(component.recipes).toHaveLength(2);
    const titleRecord = result.module!.expressions.expressions.find(
      (record) => record.lowered.includes('__oe_recipe_ref(') && record.mode !== 'handler',
    );
    expect(titleRecord).toBeDefined();
    expect(titleRecord!.lowered).toContain('__oe_recipe_ref("#recipe0")');
  });

  test('nested intrinsic JSX children are model nodes, not dropped (M05 follow-up)', () => {
    const result = compile(
      'function C(props) { return <section><p><b>bold</b></p><i>it</i></section>; }\n',
    );
    expect(result.diagnostics).toEqual([]);
    const root = result.module!.components[0]!.roots[0]!;
    expect(root.kind).toBe('element');
    if (root.kind !== 'element') return;
    expect(root.children.map((child) => child.kind)).toEqual(['element', 'element']);
    const first = root.children[0]!;
    expect(first.kind === 'element' && first.tag).toBe('p');
    expect(first.kind === 'element' && first.children[0]?.kind).toBe('element');
  });

  test('a snapshot binding after a nested props pattern keeps its own identifier span', () => {
    const source = `type T = { a: { b: number }; c?: number };
function C({ a: { b }, c = 1 }: T) { return <p>{c}</p>; }
`;
    // The model carries EVERY leaf the pattern binds, nested ones included; the
    // span assertion below still isolates the top-level binding's attribution.
    const result = compile(source);
    expect(result.diagnostics).toEqual([]);
    expect(result.module!.components).toHaveLength(1);
    const pattern = result.module!.components[0]!.propsPattern!;
    expect(pattern.bindings.map(({ name }) => name)).toEqual(['b', 'c']);
    const { span } = pattern.bindings.find(({ name }) => name === 'c')!;
    expect(source.slice(span.start, span.end)).toBe('c');
    const start = source.indexOf('c = 1');
    expect(span).toEqual({
      file: FILE,
      start,
      end: start + 1,
      line: 2,
      column: start - source.lastIndexOf('\n', start),
    });
  });

  test('compilation is deterministic', () => {
    const first = compile(ADMITTED);
    const second = compile(ADMITTED);
    expect(second.module!.components.map((component) => component.name)).toEqual(
      first.module!.components.map((component) => component.name),
    );
    expect(second.module!.expressions.expressions).toEqual(first.module!.expressions.expressions);
  });
});

// ─── Fail-closed grammar and expression refusals (C−) ─────────────────────

describe('frontend fails closed with source-located OEC diagnostics', () => {
  test('no function component', () => {
    const source = 'export const value = 1;\n';
    const result = compile(source);
    expect(result.module).toBeNull();
    expectDiagnostic(result, 'OEC9040', source, 'export const value = 1;\n');
  });

  test('a non-admitted statement', () => {
    // `16b-ER` admits top-level early-return guards; a loop (or any other
    // statement kind) stays outside the admitted body grammar.
    const source = `function C(props) {
  while (props.ok) { }
  return <p>b</p>;
}
`;
    const result = compile(source);
    expectDiagnostic(result, 'OEC9041', source);
  });

  test('a declaration outside the admitted forms', () => {
    const source = `function C(props) {
  let { a } = props;
  return <p>{a}</p>;
}
`;
    const result = compile(source);
    expectDiagnostic(result, 'OEC9042', source);
  });

  test.each([
    ['a scalar return instead of JSX', 'function C(props) { return props.value; }', 'OEC9040'],
    ['an array props pattern', 'function C([label]) { return <p>{label}</p>; }', 'OEC9040'],
    [
      'a local without an initializer',
      'function C(props) { let local; return <p>{local}</p>; }',
      'OEC9042',
    ],
    [
      'an object in a conditional child arm',
      'function C(props) { return <main>{props.ok ? {} : null}</main>; }',
      'OEC9042',
    ],
    [
      'an indirect list mapper',
      'function C(props) { return <ul>{props.items.map(renderItem)}</ul>; }',
      'OEC9042',
    ],
    [
      'a fragment used as an attribute recipe',
      'function C(props) { return <main title={props.ok ? <><b>a</b></> : null} />; }',
      'OEC9042',
    ],
    [
      'a mapper producing a bare value',
      'function C(props) { return <ul>{props.items.map((item) => item)}</ul>; }',
      'OEC9042',
    ],
    [
      'a handler reading this',
      'function C(props) { return <button onClick={() => this.onHit(1)}>go</button>; }',
      'OEC9043',
    ],
  ])('refuses %s with an authored location', (_, source, code) => {
    const result = compile(source);
    expect(result.module).toBeNull();
    expectDiagnostic(result, code, source);
  });

  test('spread attributes and value-position props.children fail closed', () => {
    const spread = `function C(props) { return <div {...props} />; }\n`;
    expectDiagnostic(compile(spread), 'OEC9042', spread);
    // M06b2a supersedes the whole-shape `children on a component reference`
    // refusal: `<Box>…</Box>` now lowers its JSX children to a children recipe
    // passed as `props.children` (JSX value model §4.4). The value-position
    // boundary that remains is a `props.children` read inside an expression —
    // it is a recipe projection channel, not a readable value.
    const childrenValue = `function C(props) { return <Box title={String(props.children)} />; }\n`;
    expectDiagnostic(compile(childrenValue), 'OEC9042', childrenValue);
  });

  test.each([
    ['child', 'function C(props) { return <p>{missing}</p>; }'],
    [
      'computed initializer',
      `import { computed } from '@openelement/element';
function C(props) {
  const derived = computed(() => missing.value);
  return <p>{derived.value}</p>;
}`,
    ],
  ])('an unresolved binding in a %s keeps the original code and span', (_, source) => {
    const result = compile(source);
    expect(result.module).toBeNull();
    const diagnostic = result.diagnostics.find((candidate) => candidate.code === 'OEC9043');
    expect(diagnostic).toBeDefined();
    expect(diagnostic!.message).toContain('OEIR_UNRESOLVED_BINDING');
    expect(source.slice(diagnostic!.start, diagnostic!.end)).toBe('missing');
  });

  test('context-sensitive constructs are refused', () => {
    const source = 'function C(props) { return <p>{this}</p>; }\n';
    const diagnostic = compile(source).diagnostics.find((candidate) =>
      candidate.message.includes('OEIR_UNSUPPORTED_THIS'),
    );
    expect(diagnostic).toBeDefined();
    expect(diagnostic!.code).toBe('OEC9043');
  });

  test('erasure is integrated: an originally deferred expression now lowers', () => {
    const source = `import { signal } from '@openelement/element';
function C(props) {
  const s = signal(0);
  return <p>{(s.value as number) + (props.count as number)}</p>;
}
`;
    const result = compile(source);
    expect(result.diagnostics).toEqual([]);
    const record = result.module!.expressions.expressions.find((candidate) =>
      candidate.lowered.replace(/\s+/g, '').includes('s.value'),
    );
    expect(record).toBeDefined();
    expect(record!.lowered.replace(/\s+/g, '')).toContain('s.value');
    expect(record!.lowered).not.toContain(' as ');
  });
});

// ─── Security admission reuses the canonical predicates ───────────────────

describe('security admission reuses the canonical deny lists/classifier', () => {
  test('the frontend holds no second sink table (shared predicate only)', () => {
    const core = new URL('../../src/internal/compiler/semantic-core/', import.meta.url);
    const files = readdirSync(core).filter((name) =>
      /^(?:function-frontend|jsx-|attribute-).*\.ts$/.test(name),
    );
    const calls = new Set<string>();
    for (const file of files) {
      const text = readFileSync(new URL(file, core), 'utf8');
      const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest);
      const imports = new Map<string, string>();
      for (const statement of source.statements) {
        if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
          continue;
        const bindings = statement.importClause?.namedBindings;
        if (!bindings || !ts.isNamedImports(bindings) || statement.importClause?.isTypeOnly)
          continue;
        for (const binding of bindings.elements) {
          if (binding.isTypeOnly) continue;
          const name = (binding.propertyName ?? binding.name).text;
          imports.set(binding.name.text, statement.moduleSpecifier.text + '#' + name);
        }
      }
      // Inspect executable syntax, so a comment cannot stand in for a guard.
      const visit = (node: ts.Node): void => {
        if (ts.isStringLiteralLike(node)) {
          expect(node.text, file).not.toMatch(/^(?:srcdoc|__proto__|constructor|prototype)$/i);
        }
        if (ts.isCallExpression(node) && ts.isIdentifier(node.expression)) {
          const target = imports.get(node.expression.text);
          if (target) calls.add(file + ':' + target);
        }
        ts.forEachChild(node, visit);
      };
      visit(source);
    }
    const sink = '@openelement/protocol/forbidden-sinks#forbiddenSinkReason';
    expect(calls).toContain(`function-frontend-node-tree.ts:${sink}`);
    expect(calls).toContain(`attribute-screening.ts:${sink}`);
    expect(calls).toContain('attribute-screening.ts:./analyze-module.ts#isSafeAttributeName');
    expect(calls).toContain(
      'jsx-attributes.ts:./attribute-classification.ts#classifyIntrinsicAttribute',
    );
    for (const name of ['srcdoc', '__proto__', 'constructor', 'prototype']) {
      expect(
        (['attr', 'bool', 'prop'] as const).some(
          (kind) => forbiddenSinkReason(kind, name) !== null,
        ),
        name,
      ).toBe(true);
    }
  });

  test('a component prop can reuse an intrinsic sink name', () => {
    const result = compileFunctionModule(
      'function Row(props) { return <li>{props.text}</li>; }\nfunction Fixture(props) { return <Row srcdoc={props.raw} />; }\n',
      FILE,
    );
    // `srcdoc` is a component prop here, not an intrinsic attribute: the
    // function model must not reinterpret it as a DOM sink.
    expect(result.diagnostics).toEqual([]);
  });
});

// ─── Parallel-entry boundary (no class-frontend wrapping, no Part Program) ─

describe('compiler-private parallel entry boundary', () => {
  test('the frontend does not call the class pipeline or emit a Part Program', () => {
    const raw = readFileSync(
      new URL('../../src/internal/compiler/semantic-core/function-frontend.ts', import.meta.url),
      'utf8',
    );
    // Strip comments: the header documents the boundary with these words.
    const source = raw.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
    expect(source).not.toMatch(/compileElementProgram\s*\(/);
    expect(source).not.toMatch(/from '\.\/(compile|lower-program|emit-program|emit-module)\.ts'/);
    expect(source).not.toMatch(/PartProgram/);
    expect(source).not.toMatch(/__partProgram/);
    expect(source).not.toMatch(/ts\.createProgram\s*\(/);
    expect(source).not.toMatch(/ts\.transpileModule\s*\(/);
  });

  test('the frontend is not exported from the package entry', () => {
    const entry = readFileSync(new URL('../../src/compiler.ts', import.meta.url), 'utf8');
    expect(entry).not.toContain('function-frontend');
  });

  test('the function model contains no serialized program/wire field', () => {
    const result = compile(ADMITTED);
    const serialized = JSON.stringify(result.module!.components);
    expect(serialized).not.toContain('partProgram');
    expect(serialized).not.toContain('__oe_program');
  });
});

describe('source-located intrinsic sink refusals', () => {
  test.each([
    ['literal srcdoc attribute', '<div srcdoc={props.raw} />', 'OEC9011', 'srcdoc={props.raw}'],
    [
      'custom element srcdoc attribute',
      '<x-widget srcdoc={props.raw}></x-widget>',
      'OEC9011',
      'srcdoc={props.raw}',
    ],
    [
      'conditional srcdoc attribute',
      '<main>{props.ok ? <x-widget srcdoc={props.raw}></x-widget> : <i />}</main>',
      'OEC9011',
      'srcdoc={props.raw}',
    ],
    [
      'list template srcdoc attribute',
      '<ul>{props.items.map((item) => <li srcdoc={item.text}></li>)}</ul>',
      'OEC9011',
      'srcdoc={item.text}',
    ],
    [
      'attribute recipe srcdoc attribute',
      '<main title={props.ok ? <x-widget srcdoc={props.raw}></x-widget> : null}></main>',
      'OEC9011',
      'srcdoc={props.raw}',
    ],
    ['prototype sink', '<div __proto__={props.raw} />', 'OEC9011', '__proto__={props.raw}'],
    [
      'custom element prototype sink',
      '<x-widget __proto__={props.raw}></x-widget>',
      'OEC9011',
      '__proto__={props.raw}',
    ],
    ['static HTML sink', '<div innerHTML="raw" />', 'OEC9011', 'innerHTML="raw"'],
    ['dynamic HTML sink', '<div innerHTML={props.html} />', 'OEC9044', 'innerHTML={props.html}'],
    ['raw-text script', '<script>alert(1)</script>', 'OEC9010', 'script'],
    ['raw-text style', '<style>raw text</style>', 'OEC9010', 'style'],
  ])('refuses %s at the authored span', (_, render, code, span) => {
    const source = `function Fixture(props) {
  return ${render};
}
`;
    const result = compile(source);
    expect(result.module).toBeNull();
    expectDiagnostic(result, code, source, span);
  });
});
