/**
 * Alpha19 close-out §二 item 12 — the unified return/slot conditional-arm
 * grammar, MODEL level (the browser phase proof is a separate file).
 *
 * Every row of the target table is asserted at four authored statement
 * positions of the same expression `X` in a default-export component, and the
 * named rows at a fifth, the expression body:
 *
 * - SLOT — `{X}` as the only child of `<p>`;
 * - GUARD — `if (props.a) return X; return <p>b</p>;`
 * - CONT — `if (props.b) return <p>a</p>; return X;`
 * - FINAL — a straight-line body `return X;`
 * - EXPR — `const P = (props) => X; export default P;` (rows 1, 2, 12 and the
 *   controls 3, 9): the same return builder as FINAL, so the FINAL target.
 *
 * One test per row and position asserts either admitted + the exact recursive
 * node kinds, or refused + code + message + offending text. A target REFUSED
 * cell pins the exact refusal span: today's whole-expression span, except the
 * inadmissible arm's where the return positions move to it (GUARD and CONT
 * row 13: `'t'`).
 *
 * A row whose target equals the HEAD verdict is a control, green at HEAD.
 * Every other row is RED until the return grammar lands: SLOT 8, 14; GUARD and
 * CONT 4, 5, 8, 11, 12, 13 (span only), 14; FINAL 1, 2, 4, 5, 6, 8, 12, 14;
 * EXPR 1, 2, 12; the FINAL structural equality of rows 1, 2 and 12; and a
 * switch arm. Each RED test sits next to controls, through the same helpers.
 *
 * Differences between slot and return positions that stay are asserted in tests
 * named for the difference (rows 3 and 7 are green at HEAD; rows 11 and 16 are
 * red until the return positions move). Mapper-return conditions are recorded
 * at the model boundary as well.
 *
 * No DOM: everything goes through `compileFunctionModule`, the model path the
 * `generated-element.early-return.test.ts` helpers call.
 */
import { describe, expect, test } from 'vitest';
import {
  compileFunctionModule,
  type FunctionModelComponent,
  type FunctionModelCondition,
  type FunctionModelModule,
  type FunctionModelNode,
} from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { GENERATED_ELEMENT_IMPORT_CLASSIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';

/** The one refusal of every REFUSED cell: code and message. */
const BRANCH_SHAPE = 'a conditional branch must be JSX or null';
const FILE = '/proj/app/islands/page-return-slot.tsx';

function sidecar(tag: string, properties: string): string {
  return (
    "import { defineIslandConfig } from '@openelement/router';\n" +
    'export const openElement = defineIslandConfig({\n' +
    `  tag: '${tag}',\n` +
    "  hydrate: 'load',\n" +
    "  root: 'shadow',\n" +
    `  properties: { ${properties} },\n` +
    '});\n'
  );
}

const PROPS = 'props: { a: boolean; b: boolean; label: string }';
const PREFIX = sidecar(
  'page-return-slot',
  "a: { default: false }, b: { default: false }, label: { default: '' }",
);
const LIST_PROPS = 'props: { a: boolean; b: boolean; label: string; items: number[] }';
const LIST_PREFIX = sidecar(
  'page-return-slot',
  "a: { default: false }, b: { default: false }, label: { default: '' }, items: { attribute: false, default: [] }",
);

/** The real-app shape: sidecar, one default-export function component. */
function island(body: string, props: string = PROPS, prefix: string = PREFIX): string {
  return `${prefix}function P(${props}) {\n${body}}\nexport default P;\n`;
}

/** The expression body: a named concise-body arrow, discovered like a function. */
function exprIsland(x: string, props: string = PROPS, prefix: string = PREFIX): string {
  return `${prefix}const P = (${props}) => ${x};\nexport default P;\n`;
}

/** Every position, the expression body (EXPR) included. */
const POSITIONS = ['SLOT', 'GUARD', 'CONT', 'FINAL', 'EXPR'] as const;
type Position = (typeof POSITIONS)[number];

/** The component body that authors `X` at a position. */
function at(position: Position, x: string): string {
  switch (position) {
    case 'SLOT':
      return island(`  return <p>{${x}}</p>;\n`);
    case 'GUARD':
      return island(`  if (props.a) return ${x};\n  return <p>b</p>;\n`);
    case 'CONT':
      return island(`  if (props.b) return <p>a</p>;\n  return ${x};\n`);
    case 'FINAL':
      return island(`  return ${x};\n`);
    case 'EXPR':
      return exprIsland(x);
  }
}

interface Verdict {
  readonly module: FunctionModelModule | null;
  /** Every diagnostic as `CODE line:column message [offending text]`. */
  readonly refusals: readonly string[];
}

/** The real compile path, the one `component()` of the early-return tests calls. */
function compile(source: string): Verdict {
  const result = compileFunctionModule(source, FILE, {
    importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  });
  return {
    module: result.module,
    refusals: result.diagnostics.map(
      (diagnostic) =>
        `${diagnostic.code} ${diagnostic.line}:${diagnostic.character} ${diagnostic.message} ` +
        `[${source.slice(diagnostic.start, diagnostic.end)}]`,
    ),
  };
}

function spanAt(source: string, needle: string): { line: number; column: number } {
  const start = source.indexOf(needle);
  expect(start, `needle not found: ${needle}`).toBeGreaterThanOrEqual(0);
  if (start < 0) throw new Error(`needle not found: ${needle}`);
  const lines = source.slice(0, start).split('\n');
  return { line: lines.length, column: (lines.at(-1) ?? '').length + 1 };
}

function textOf(source: string, span: { start: number; end: number }): string {
  return source.slice(span.start, span.end);
}

/** Refused with `OEC9042` + the branch-shape message, located at exactly this text. */
function expectRefusal(source: string, needle: string): void {
  const expected = spanAt(source, needle);
  const verdict = compile(source);
  expect(verdict.module, `\`${needle}\` must be refused`).toBeNull();
  expect(verdict.refusals[0]).toBe(
    `OEC9042 ${expected.line}:${expected.column} ${BRANCH_SHAPE} [${needle}]`,
  );
}

/** The component roots of an admitted source (the refusals fail the test otherwise). */
function rootsOf(source: string): readonly FunctionModelNode[] {
  const verdict = compile(source);
  expect(verdict.refusals, 'expected an admitted component').toEqual([]);
  return verdict.module?.components[0]?.roots ?? [];
}

/** The nodes the grammar lowered `X` to at the authored position. */
function loweredAt(
  component: FunctionModelComponent,
  position: Position,
): readonly FunctionModelNode[] {
  const root = component.roots[0];
  if (position === 'SLOT') return root?.kind === 'element' ? root.children : [];
  if (position === 'GUARD') return root?.kind === 'condition' ? root.consequent : [];
  if (position === 'CONT') return root?.kind === 'condition' ? (root.alternate ?? []) : [];
  return component.roots;
}

/** A recursive kind sketch: one node bare, a list in brackets, `∅` = a null alternate. */
function shapeOf(node: FunctionModelNode): string {
  if (node.kind !== 'condition') return node.kind;
  const alternate = node.alternate === null ? '∅' : nodesShape(node.alternate);
  return `condition[${nodesShape(node.consequent)},${alternate}]`;
}

function nodesShape(nodes: readonly FunctionModelNode[]): string {
  if (nodes.length === 1) return shapeOf(nodes[0]!);
  return nodes.length === 0 ? '[]' : `[${nodes.map(shapeOf).join(',')}]`;
}

/** Every condition node, in authored (pre-order) order. */
function conditionNodes(nodes: readonly FunctionModelNode[]): FunctionModelCondition[] {
  const found: FunctionModelCondition[] = [];
  const visit = (node: FunctionModelNode): void => {
    if (node.kind !== 'condition') return;
    found.push(node);
    for (const child of node.consequent) visit(child);
    for (const child of node.alternate ?? []) visit(child);
  };
  for (const node of nodes) visit(node);
  return found;
}

/** A span-free projection: kinds, tags, authored expression texts, static text. */
function skeleton(node: FunctionModelNode, source: string): unknown {
  switch (node.kind) {
    case 'condition':
      return {
        kind: node.kind,
        test: textOf(source, node.test.span),
        mode: node.test.mode,
        consequent: node.consequent.map((child) => skeleton(child, source)),
        alternate: node.alternate?.map((child) => skeleton(child, source)) ?? null,
      };
    case 'element':
      return {
        kind: node.kind,
        tag: node.tag,
        children: node.children.map((child) => skeleton(child, source)),
      };
    case 'text':
      return { kind: node.kind, value: node.value };
    case 'dynamic-text':
      return { kind: node.kind, expression: textOf(source, node.expression.span) };
    default:
      return { kind: node.kind };
  }
}

type Target =
  | { readonly kind: 'admitted'; readonly shape: string }
  | { readonly kind: 'refused'; readonly offending: string };

/** Admitted at this position and lowered to exactly this recursive kind sketch. */
function admittedAs(shape: string): Target {
  return { kind: 'admitted', shape };
}

/** Refused with the branch-shape refusal at exactly this offending text. */
function refusedAt(offending: string): Target {
  return { kind: 'refused', offending };
}

const NESTED = 'condition[element,condition[element,dynamic-text]]';
const SCALAR = 'condition[element,dynamic-text]';
const NOTHING = 'condition[element,[]]';

interface Row {
  readonly n: number;
  readonly x: string;
  /** The condition tests an admitted lowering lowers, in authored order. */
  readonly tests: readonly string[];
  readonly slot: Target;
  /** GUARD and CONT are one column: the same return-output grammar. */
  readonly guard: Target;
  readonly final: Target;
}

/**
 * THE TARGET verdict table (close-out §二 item 12). `x` is the expression `X`.
 * GUARD and CONT share `guard`.
 */
const ROWS: readonly Row[] = [
  {
    n: 1,
    x: 'props.a ? <b>x</b> : <i>y</i>',
    tests: ['props.a'],
    slot: admittedAs('condition[element,element]'),
    guard: admittedAs('condition[element,element]'),
    final: admittedAs('condition[element,element]'),
  },
  {
    n: 2,
    x: 'props.a ? <b>x</b> : null',
    tests: ['props.a'],
    slot: admittedAs(NOTHING),
    guard: admittedAs(NOTHING),
    final: admittedAs(NOTHING),
  },
  // Rows 3 and 7 stay different by position: a deliberate difference, not a defect.
  {
    n: 3,
    x: "props.a ? <b>x</b> : 't'",
    tests: ['props.a'],
    slot: admittedAs(SCALAR),
    guard: admittedAs('condition[element,text]'),
    final: admittedAs('condition[element,text]'),
  },
  {
    n: 4,
    x: 'props.a ? <b>x</b> : 0',
    tests: ['props.a'],
    slot: admittedAs(SCALAR),
    guard: admittedAs(SCALAR),
    final: admittedAs(SCALAR),
  },
  {
    n: 5,
    x: 'props.a ? <b>x</b> : true',
    tests: ['props.a'],
    slot: admittedAs(SCALAR),
    guard: admittedAs(SCALAR),
    final: admittedAs(SCALAR),
  },
  {
    n: 6,
    x: 'props.a ? <b>x</b> : false',
    tests: ['props.a'],
    slot: admittedAs(NOTHING),
    guard: admittedAs(NOTHING),
    final: admittedAs(NOTHING),
  },
  {
    n: 7,
    x: 'props.a ? <b>x</b> : props.label',
    tests: ['props.a'],
    slot: admittedAs(SCALAR),
    guard: admittedAs(SCALAR),
    final: admittedAs(SCALAR),
  },
  {
    n: 8,
    x: 'props.a ? <b>x</b> : (props.b ? <i>n</i> : 0)',
    tests: ['props.a', 'props.b'],
    slot: admittedAs(NESTED),
    guard: admittedAs(NESTED),
    final: admittedAs(NESTED),
  },
  {
    n: 9,
    x: 'props.a ? {} : null',
    tests: [],
    slot: refusedAt('{}'),
    guard: refusedAt('{}'),
    final: refusedAt('props.a ? {} : null'),
  },
  {
    n: 10,
    x: 'props.a ? String(props.label) : null',
    tests: [],
    slot: refusedAt('String(props.label)'),
    guard: refusedAt('String(props.label)'),
    final: refusedAt('props.a ? String(props.label) : null'),
  },
  // Row 11 stays three shapes: one dynamic-text in a slot, condition[text,dynamic-text]
  // behind a guard, refused as a straight-line root.
  {
    n: 11,
    x: "props.a ? 't' : 0",
    tests: ['props.a'],
    slot: admittedAs('dynamic-text'),
    guard: admittedAs('condition[text,dynamic-text]'),
    final: refusedAt("props.a ? 't' : 0"),
  },
  {
    n: 12,
    x: 'props.a && <b>x</b>',
    tests: ['props.a'],
    slot: admittedAs('condition[element,∅]'),
    guard: admittedAs(NOTHING),
    final: admittedAs(NOTHING),
  },
  // Row 13: GUARD and CONT refuse at the inadmissible arm `'t'`; a straight-line
  // root keeps the whole-expression refusal (no JSX anywhere in the expression).
  {
    n: 13,
    x: "props.a && 't'",
    tests: [],
    slot: refusedAt("'t'"),
    guard: refusedAt("'t'"),
    final: refusedAt("props.a && 't'"),
  },
  // Row 14: a nested `&&` arm goes through the same recursion as a conditional.
  // The slot leaves the `&&` node's alternate null; the return positions lower
  // it as an empty arm.
  {
    n: 14,
    x: 'props.a ? <b>x</b> : (props.b && <i>y</i>)',
    tests: ['props.a', 'props.b'],
    slot: admittedAs('condition[element,condition[element,∅]]'),
    guard: admittedAs('condition[element,condition[element,[]]]'),
    final: admittedAs('condition[element,condition[element,[]]]'),
  },
];

function rowOf(n: number): Row {
  const row = ROWS.find((entry) => entry.n === n);
  if (row === undefined) throw new Error(`no row ${n}`);
  return row;
}

/** The target of a row at a position; EXPR shares FINAL's return builder and target. */
function targetAt(row: Row, position: Position): Target {
  if (position === 'SLOT') return row.slot;
  if (position === 'FINAL' || position === 'EXPR') return row.final;
  return row.guard;
}

/** Admitted: no diagnostic, and the exact recursive node kinds at the position. */
function expectAdmitted(row: Row, position: Position, shape: string): void {
  const source = at(position, row.x);
  const verdict = compile(source);
  expect(
    verdict.refusals,
    `${position} row ${row.n}: the target admits \`${row.x}\` as ${shape}`,
  ).toEqual([]);
  const component = verdict.module?.components[0];
  expect(component, `${position} row ${row.n}: one component`).toBeDefined();
  if (component === undefined) return;
  const lowered = loweredAt(component, position);
  expect(nodesShape(lowered), `${position} row ${row.n} node kinds`).toBe(shape);
  // The condition test is lowered once: every condition node carries one test.
  const conditions = conditionNodes(lowered);
  for (const condition of conditions) {
    expect(condition.andTests, `${position} row ${row.n}: one test`).toBeUndefined();
  }
  expect(conditions.map((condition) => textOf(source, condition.test.span))).toEqual(
    row.tests.slice(0, conditions.length),
  );
}

function assertRow(row: Row, position: Position): void {
  const target = targetAt(row, position);
  if (target.kind === 'refused') {
    expectRefusal(at(position, row.x), target.offending);
    return;
  }
  expectAdmitted(row, position, target.shape);
}

const POSITION_TITLES: Record<Position, string> = {
  SLOT: 'SLOT position: {X} as the only child of <p>',
  GUARD: 'GUARD position: if (props.a) return X; return <p>b</p>;',
  CONT: 'CONT position: if (props.b) return <p>a</p>; return X;',
  FINAL: 'FINAL position: a straight-line return X;',
  EXPR: 'EXPR position: a named arrow const P = (props) => X; export default P;',
};

/** EXPR is asserted for these rows only; its target is the FINAL target. */
const EXPR_ROWS: readonly number[] = [1, 2, 12, 3, 9];

function positionSuite(position: Position): void {
  describe(POSITION_TITLES[position], () => {
    for (const row of ROWS) {
      if (position === 'EXPR' && !EXPR_ROWS.includes(row.n)) continue;
      const target = targetAt(row, position);
      const verdict =
        target.kind === 'refused'
          ? `is refused at \`${target.offending}\``
          : `is admitted as ${target.shape}`;
      test(`row ${row.n}: \`${row.x}\` ${verdict}`, () => assertRow(row, position));
    }
  });
}

for (const position of POSITIONS) positionSuite(position);

describe('slot and return positions deliberately stay different (named for the difference)', () => {
  test('rows 3 and 7: a string-literal arm is static text in return position and dynamic-text in a slot; a text read is dynamic-text everywhere', () => {
    for (const n of [3, 7]) {
      for (const position of POSITIONS) assertRow(rowOf(n), position);
    }
  });

  test('row 11 (no JSX anywhere): one dynamic-text in a slot, condition[text,dynamic-text] behind a guard, refused as a straight-line root', () => {
    for (const position of POSITIONS) assertRow(rowOf(11), position);
  });

  // Row 16 (not a ROWS row): a nested conditional whose every arm is scalar.
  const ROW_16: Row = {
    n: 16,
    x: "props.a ? <b>x</b> : (props.b ? 't' : 0)",
    tests: ['props.a', 'props.b'],
    slot: admittedAs('condition[element,dynamic-text]'),
    guard: admittedAs('condition[element,condition[text,dynamic-text]]'),
    final: admittedAs('condition[element,condition[text,dynamic-text]]'),
  };

  test('row 16 (a nested conditional whose every arm is scalar): one dynamic-text in a slot, condition[element,condition[text,dynamic-text]] in the return positions', () => {
    // The four statement positions the close-out names for this row.
    for (const position of ['SLOT', 'GUARD', 'CONT', 'FINAL'] as const) {
      assertRow(ROW_16, position);
    }
  });
});

describe('a straight-line conditional root is the equivalent guard form (span ignored)', () => {
  const GUARD_FORMS: ReadonlyArray<{ readonly n: number; readonly body: string }> = [
    { n: 1, body: '  if (props.a) return <b>x</b>;\n  return <i>y</i>;\n' },
    { n: 2, body: '  if (props.a) return <b>x</b>;\n  return null;\n' },
    { n: 12, body: '  if (props.a) return <b>x</b>;\n  return null;\n' },
  ];

  test('control: the guard forms lower to condition[element,element] and condition[element,[]]', () => {
    for (const form of GUARD_FORMS) {
      expect(nodesShape(rootsOf(island(form.body)))).toBe(
        form.n === 1 ? 'condition[element,element]' : 'condition[element,[]]',
      );
    }
  });

  for (const form of GUARD_FORMS) {
    const row = rowOf(form.n);
    test(`row ${row.n}: the FINAL root of \`${row.x}\` is structurally the guard root`, () => {
      const finalSource = at('FINAL', row.x);
      const guardSource = island(form.body);
      const final = compile(finalSource);
      expect(final.refusals, `FINAL row ${row.n}: the target admits \`${row.x}\``).toEqual([]);
      expect(final.module?.components[0]?.roots.map((node) => skeleton(node, finalSource))).toEqual(
        rootsOf(guardSource).map((node) => skeleton(node, guardSource)),
      );
    });
  }
});

describe('list-entry returns use the slot condition grammar', () => {
  test.each([
    ['props.a ? <li>a</li> : <li>{item}</li>', 'condition[element,element]'],
    ['props.a && <li>{item}</li>', 'condition[element,∅]'],
  ])('lowers %s as an entry condition', (expression, expected) => {
    const source = island(
      `  return <ul>{props.items.map((item) => (${expression}))}</ul>;\n`,
      LIST_PROPS,
      LIST_PREFIX,
    );
    const root = rootsOf(source)[0];
    const list = root?.kind === 'element' ? root.children[0] : undefined;
    expect(list?.kind).toBe('list');
    expect(nodesShape(list?.kind === 'list' ? list.template : [])).toBe(expected);
  });
});

describe('a switch arm goes through the same return grammar as a guard arm', () => {
  function switchBody(fallback: string): string {
    return (
      '  switch (props.label) {\n' +
      "    case 'x':\n" +
      '      return <b>x</b>;\n' +
      '    default:\n' +
      `      return ${fallback};\n` +
      '  }\n'
    );
  }

  /**
   * The sketch with the one static `text` node whose value is `staticText` — the
   * control's default arm — read as the dynamic text `expression`. The case arm's
   * own static text is identical in both sources and stays as it is.
   */
  function asDynamicText(sketch: unknown, staticText: string, expression: string): unknown {
    if (Array.isArray(sketch)) {
      return sketch.map((entry) => asDynamicText(entry, staticText, expression));
    }
    if (sketch === null || typeof sketch !== 'object') return sketch;
    const node = sketch as Record<string, unknown>;
    if (node.kind === 'text' && node.value === staticText) {
      return { kind: 'dynamic-text', expression };
    }
    const out: Record<string, unknown> = {};
    for (const [key, child] of Object.entries(node)) {
      out[key] = asDynamicText(child, staticText, expression);
    }
    return out;
  }

  test('a switch arm with an inadmissible value is one dynamic-text, where a string literal is static text', () => {
    const literal = island(switchBody("'t'"));
    const value = island(switchBody('0'));
    // The control: one case arm, and the default arm is one static text.
    const control = compile(literal);
    expect(control.refusals, 'a string-literal switch arm is static text').toEqual([]);
    const controlRoots = control.module?.components[0]?.roots ?? [];
    expect(nodesShape(controlRoots)).toBe('condition[condition[element,text],[]]');
    const verdict = compile(value);
    expect(verdict.refusals, 'the target admits the switch arm').toEqual([]);
    expect(verdict.module?.components[0]?.roots.map((node) => skeleton(node, value))).toEqual(
      controlRoots.map((node) => asDynamicText(skeleton(node, literal), 't', '0')),
    );
  });
});
