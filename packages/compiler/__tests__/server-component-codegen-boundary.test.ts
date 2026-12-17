/**
 * Generated literals must survive parsing with their exact authored values.
 * Names in identifier positions must fail compilation with OEC9032 when they
 * are not plain identifiers.
 */
import { describe, expect, test } from 'vitest';
import ts from 'typescript';
import {
  ConstructorEmitter,
  compileServerComponentModule,
} from '../src/internal/compiler/semantic-core/server-component.ts';
import {
  CompiledElementError,
  failAt,
} from '../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { typescriptParser } from '../src/internal/compiler/semantic-core/parse-module.ts';
import type { Lowering } from '../src/internal/compiler/semantic-core/lower-program-core.ts';

const FILE = '/proj/app/server/card.tsx';

/** A name shape no identifier slot may ever carry (it leaves its slot if spliced). */
const HOSTILE_NAME = 'name; globalThis.__injected = 1; //';

/** The generated module for an admitted component, or a loud failure. */
function emittedModule(source: string): string {
  const result = compileServerComponentModule(source, FILE);
  if (result === null) throw new Error('expected an admitted server component module');
  return result.code;
}

/** String-literal payloads of one parsed module, decoded by the TS parser. */
function literalTexts(source: string): string[] {
  const { sourceFile } = typescriptParser.parseModule(source, FILE);
  const values: string[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node))
      values.push(node.text);
    ts.forEachChild(node, visit);
  };
  visit(sourceFile);
  return values;
}

/**
 * One authored module carrying ONE hostile value in four literal slots: a
 * static attribute value (×2), a static text child, and an equality-test
 * literal on a when part.
 */
function hostileLiteralsComponent(value: string): string {
  const literal = JSON.stringify(value);
  return `
export function Card(props: { kind: string }) {
  return <article data-label={${literal}} title={${literal}}>
    <p>{${literal}}</p>
    {props.kind === ${literal} ? <b>yes</b> : <i>no</i>}
  </article>;
}
`;
}

/** The hostile values each covered splice family has to survive. */
const HOSTILE_LITERALS: readonly string[] = [
  '</script><script>globalThis.__injected = 1</script>',
  '"; globalThis.__injected = 1; "',
  "'; globalThis.__injected = 1; '",
  '\\"; globalThis.__injected = 1; //',
  'line\u2028separator\u2029paragraph',
  '${__h("script", {}, [])}',
  'back`tick and ${hole}',
  '\u0000nul and \u001f unit',
];

describe('literal boundary: a hostile value cannot leave its quoted slot', () => {
  test('every hostile value re-parses as the same whole string literal', () => {
    for (const value of HOSTILE_LITERALS) {
      const code = emittedModule(hostileLiteralsComponent(value));
      const reparsed = typescriptParser.parseModule(code, FILE);
      expect(
        reparsed.syntaxDiagnostics,
        `value ${JSON.stringify(value)} broke the emitted module's syntax`,
      ).toEqual([]);
      const literals = literalTexts(code);
      // Four slots received the value; each must still be ONE literal with the
      // exact authored payload. A raw splice would show up as extra statements,
      // a shorter literal or a syntax error instead.
      expect(
        literals.filter((literal) => literal === value).length,
        `value ${JSON.stringify(value)} did not stay inside its literal slots`,
      ).toBeGreaterThanOrEqual(4);
    }
  });

  test('a list item preserves its attribute and text literals in the generated mapper', () => {
    const title = 'path\\name, "quoted"\n<example>';
    const label = 'Example "label"';
    const code = emittedModule(`
      export function Card(props: { rows: Array<{ id: string; label: string }> }) {
        return <ul>{props.rows.map((row) =>
          <li key={row.id} title={${JSON.stringify(title)}}><b>${label}</b>{row.label}</li>
        )}</ul>;
      }
    `);
    expect(typescriptParser.parseModule(code, FILE).syntaxDiagnostics).toEqual([]);
    const literals = literalTexts(code);
    expect(literals).toContain(title);
    expect(literals).toContain(label);
    expect(code).toContain('__t(item.label)');
  });

  test('script delimiters and line separators are escaped in every literal slot', () => {
    const value = '</script>\u2028\u2029';
    const code = emittedModule(hostileLiteralsComponent(value));
    expect(code).not.toMatch(/<\/script>|[\u2028\u2029]/i);
    expect(literalTexts(code).filter((literal) => literal === value)).toHaveLength(4);
    expect(typescriptParser.parseModule(code, FILE).syntaxDiagnostics).toEqual([]);
  });
});

/** Diagnostics raised by one compile, or [] when it succeeded. */
function codesOf(run: () => unknown): string[] {
  try {
    run();
  } catch (error) {
    if (error instanceof CompiledElementError) {
      return error.diagnostics.map((diagnostic) => diagnostic.code);
    }
    throw error;
  }
  return [];
}

/** Messages raised by one compile, or [] when it succeeded. */
function messagesOf(run: () => unknown): string[] {
  try {
    run();
  } catch (error) {
    if (error instanceof CompiledElementError) {
      return error.diagnostics.map((diagnostic) => diagnostic.message);
    }
    throw error;
  }
  return [];
}

/** One emitter over a lowering-shaped tree, with a real fail closure. */
function emitterWith(lowering: Record<string, unknown>, parameter = 'props'): ConstructorEmitter {
  const { sourceFile } = typescriptParser.parseModule(
    'export const probe = 1;\n',
    '/proj/probe.tsx',
  );
  return new ConstructorEmitter(
    sourceFile,
    {
      parts: [],
      componentCalls: new Map(),
      ssrCalls: new Set(),
      synthesizedFields: [],
      ...lowering,
    } as unknown as Lowering,
    parameter,
    failAt(sourceFile),
  );
}

const elementNode = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  k: 'el',
  id: 'e1',
  tag: 'div',
  attrs: [],
  children: [],
  ...overrides,
});

/** A lowering part placed at a sink of `node` (the emitter's sinksOf filter). */
const sinkPart = (part: Record<string, unknown>, node = 'e1'): Record<string, unknown> => ({
  ...part,
  location: { node },
});

/**
 * Every emitter splice that writes a lowering-produced name into an identifier
 * position. `run` must drive exactly that splice with HOSTILE_NAME.
 */
const IDENTIFIER_SPLICES: readonly { label: string; run: () => unknown }[] = [
  {
    label: 'the props parameter (constructor boundary)',
    run: () => emitterWith({}, HOSTILE_NAME),
  },
  {
    label: 'the dynamic text sink',
    run: () =>
      emitterWith({ parts: [{ k: 'text', signal: HOSTILE_NAME }] }).emit({ k: 'part', index: 0 }),
  },
  {
    label: 'the condition signal',
    run: () =>
      emitterWith({
        parts: [
          {
            k: 'when',
            signal: HOSTILE_NAME,
            test: { signal: HOSTILE_NAME, op: 'truthy', value: true },
            on: [{ k: 'text', value: 'a' }],
            off: [{ k: 'text', value: 'b' }],
          },
        ],
      }).emit({ k: 'part', index: 0 }),
  },
  {
    label: 'the each list sink',
    run: () =>
      emitterWith({
        parts: [{ k: 'each', signal: HOSTILE_NAME, item: [{ k: 'text', value: 'a' }] }],
      }).emit({ k: 'part', index: 0 }),
  },
  {
    label: 'the item text field',
    run: () => emitterWith({}).emit({ k: 'ival', field: HOSTILE_NAME }),
  },
  {
    label: 'the nested component binding',
    run: () =>
      emitterWith({
        componentCalls: new Map([
          ['e1', { component: HOSTILE_NAME, propsEntries: [], children: [] }],
        ]),
      }).emit(elementNode()),
  },
  {
    label: 'the attribute sink',
    run: () =>
      emitterWith({ parts: [sinkPart({ k: 'attr', name: 'title', signal: HOSTILE_NAME })] }).emit(
        elementNode(),
      ),
  },
  {
    label: 'the class sink',
    run: () =>
      emitterWith({ parts: [sinkPart({ k: 'class', signal: HOSTILE_NAME })] }).emit(elementNode()),
  },
  {
    label: 'the style sink',
    run: () =>
      emitterWith({ parts: [sinkPart({ k: 'style', signal: HOSTILE_NAME })] }).emit(elementNode()),
  },
  {
    label: 'the innerHTML sink',
    run: () =>
      emitterWith({ parts: [sinkPart({ k: 'html', signal: HOSTILE_NAME })] }).emit(elementNode()),
  },
  {
    label: 'the item attribute field',
    run: () => emitterWith({}).emit(elementNode({ iattrs: [['data-row', HOSTILE_NAME]] })),
  },
  {
    label: 'the __ssr child slot sink',
    run: () =>
      emitterWith({
        ssrCalls: new Set(['host']),
        parts: [sinkPart({ k: 'attr', name: 'slot', signal: HOSTILE_NAME }, 'child')],
      }).emit(
        elementNode({
          id: 'host',
          tag: 'open-card',
          children: [elementNode({ id: 'child', tag: 'span' })],
        }),
      ),
  },
];

describe('identifier boundary: a hostile name fails the compile CLOSED with OEC9032', () => {
  for (const splice of IDENTIFIER_SPLICES) {
    test(splice.label, () => {
      expect(codesOf(splice.run)).toEqual(['OEC9032']);
      expect(messagesOf(splice.run).join('\n')).toContain('is not a plain identifier');
    });
  }

  test('a valid name still emits the expected member access (the boundary is not a blanket refusal)', () => {
    const emitted = emitterWith({ parts: [{ k: 'text', signal: 'label' }] }).emit({
      k: 'part',
      index: 0,
    });
    expect(emitted).toBe('__t(props.label)');
  });

  test('a synthesized class field is a plain identifier and still emits its computed body', () => {
    const synthesized = {
      name: '__compiledClass0',
      computed: { body: { getText: () => 'props.kind === "on"' } },
    };
    const emitted = emitterWith({
      parts: [sinkPart({ k: 'class', signal: '__compiledClass0' })],
      synthesizedFields: [synthesized],
    }).emit(elementNode());
    expect(emitted).toContain('props.kind === "on"');
  });
});

test('the server list diagnostic suggests a compilable props read', () => {
  const component = (expression: string) =>
    `export function Card(props: { items: Array<{ id: string; label: string }> }) {
      return <ul>{${expression}}</ul>;
    }`;
  const rejected = () => compileServerComponentModule(component('props.items.slice()'), FILE);
  expect(codesOf(rejected)).toEqual(['OEC9013']);
  const example = 'props.items.map(item => <li key={item.id}>{item.label}</li>)';
  expect(messagesOf(rejected)[0]).toContain(example);
  expect(emittedModule(component(example))).toContain('props.items');
});

describe('condition boundary: only a finite numeric literal reaches the unquoted splice', () => {
  test('an ordering comparison with a string literal is refused with OEC9013', () => {
    const codes = codesOf(() =>
      compileServerComponentModule(
        `export function Card(props: { n: number }) {
          return <div>{props.n > '1; globalThis.__injected = 1' ? <b>a</b> : <i>b</i>}</div>;
        }`,
        FILE,
      ),
    );
    expect(codes).toContain('OEC9013');
  });

  test('a finite numeric literal is emitted as source text, not a string literal', () => {
    const code = emittedModule(`export function Card(props: { n: number }) {
      return <div>{props.n > 3 ? <b>a</b> : <i>b</i>}</div>;
    }`);
    expect(code).toContain('props.n > 3');
  });
});
