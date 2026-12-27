/**
 * Check lowering and authored diagnostics for early returns and guarded setup,
 * including the boundary for a conditional shared recipe.
 */

import { describe, expect, test } from 'vitest';
import ts from 'typescript';
import {
  compileFunctionModule,
  type FunctionModelComponent,
  type FunctionModelModule,
  type FunctionModelNode,
} from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import {
  GENERATED_ELEMENT_DIAGNOSTIC,
  GENERATED_ELEMENT_IMPORT_CLASSIFIER,
} from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { compileGeneratedRecipeModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/recipe-module.ts';
import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';

const FILE = '/proj/app/islands/page-early-return.tsx';
const RECIPE_FILE = '/proj/app/components/early-return-child.tsx';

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

const GUARD_PROPERTIES = [
  'denied: { default: false }',
  'empty: { default: false }',
  "label: { default: '' }",
  'rows: { attribute: false, default: [] }',
].join(', ');

/** The real-app shape: derived local, permission/empty guards, populated list. */
const GUARD_SOURCE =
  sidecar('page-early-return', GUARD_PROPERTIES) +
  'function EarlyReturnPage(props: {\n' +
  '  denied: boolean;\n' +
  '  empty: boolean;\n' +
  '  label: string;\n' +
  '  rows: Array<{ id: string; label: string }>;\n' +
  '}) {\n' +
  '  const label = props.label;\n' +
  '  if (props.denied) return <p id="denied" class="denied">denied:{label}</p>;\n' +
  '  if (props.empty) return <p id="empty" class="empty">none</p>;\n' +
  '  return (\n' +
  '    <ul id="rows">\n' +
  '      {props.rows.map((row) => <li key={row.id} data-id={row.id}>{row.label}</li>)}\n' +
  '    </ul>\n' +
  '  );\n' +
  '}\n' +
  'export default EarlyReturnPage;\n';

function frontend(source: string): FunctionModelModule {
  const result = compileFunctionModule(source, FILE, {
    importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  });
  expect(
    result.diagnostics,
    result.diagnostics.map((diagnostic) => diagnostic.message).join('\n'),
  ).toEqual([]);
  expect(result.module).not.toBeNull();
  return result.module!;
}

function component(source: string): FunctionModelComponent {
  return frontend(source).components[0]!;
}

function compileElement(source: string, tag: string, file = FILE) {
  const compiled = compileGeneratedElementIfAdmitted(source, file, {
    site: { tag, root: 'shadow' },
  });
  expect(compiled).not.toBeNull();
  return compiled!;
}

/** Exact authored span of `needle` in `source` (line, column, start, end). */
function spanAt(
  source: string,
  needle: string,
): { line: number; column: number; start: number; end: number } {
  const start = source.indexOf(needle);
  expect(start, `needle not found: ${needle}`).toBeGreaterThanOrEqual(0);
  const before = source.slice(0, start);
  const lines = before.split('\n');
  return {
    line: lines.length,
    column: (lines[lines.length - 1] ?? '').length + 1,
    start,
    end: start + needle.length,
  };
}

/** The diagnostic fields the parity/refusal rows are pinned on. */
function refusal(source: string) {
  const result = compileFunctionModule(source, FILE, {
    importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  });
  expect(result.module).toBeNull();
  expect(result.diagnostics.length).toBeGreaterThan(0);
  const diagnostic = result.diagnostics[0]!;
  return {
    code: diagnostic.code,
    file: diagnostic.file,
    line: diagnostic.line,
    character: diagnostic.character,
    start: diagnostic.start,
    end: diagnostic.end,
    message: diagnostic.message,
  };
}

function expectRefusal(source: string, code: string, needle: string, messagePart?: string): void {
  const expected = spanAt(source, needle);
  const diagnostic = refusal(source);
  expect(diagnostic.code).toBe(code);
  expect(diagnostic.file).toBe(FILE);
  expect({ line: diagnostic.line, character: diagnostic.character }).toEqual({
    line: expected.line,
    character: expected.column,
  });
  expect({ start: diagnostic.start, end: diagnostic.end }).toEqual({
    start: expected.start,
    end: expected.end,
  });
  if (messagePart !== undefined) expect(diagnostic.message).toContain(messagePart);
}

describe('16b-ER early-return guard grammar: admitted shapes', () => {
  test('derived locals + one guard + final return lower to one condition root', () => {
    const source =
      sidecar('page-single-guard', "empty: { default: false }, label: { default: '' }") +
      'function SingleGuard(props: { empty: boolean; label: string }) {\n' +
      '  const label = props.label;\n' +
      '  if (props.empty) return <p class="empty">none</p>;\n' +
      '  return <p class="full">{label}</p>;\n' +
      '}\n' +
      'export default SingleGuard;\n';
    const model = component(source);
    // The derived local keeps the pre-slice snapshot admission.
    expect(model.resources.map((resource) => [resource.name, resource.kind])).toEqual([
      ['label', 'local'],
    ]);
    expect(model.roots).toHaveLength(1);
    const guard = model.roots[0]!;
    expect(guard.kind).toBe('condition');
    if (guard.kind !== 'condition') return;
    const guardSpan = spanAt(source, 'if (props.empty)');
    expect({ line: guard.span.line, column: guard.span.column }).toEqual({
      line: guardSpan.line,
      column: guardSpan.column,
    });
    expect(guard.consequent.map((node) => node.kind)).toEqual(['element']);
    // The final return is the condition's alternate (branch-false path).
    expect(guard.alternate).not.toBeNull();
    expect(guard.alternate!.map((node) => node.kind)).toEqual(['element']);
    const emptyParagraph = guard.consequent[0]!;
    if (emptyParagraph.kind === 'element') {
      expect(emptyParagraph.children.some((child) => child.kind === 'text')).toBe(true);
    }
  });

  test('multiple guards nest: each condition alternate is the next guard, final return innermost', () => {
    const model = component(GUARD_SOURCE);
    expect(model.roots).toHaveLength(1);
    const first = model.roots[0]!;
    expect(first.kind).toBe('condition');
    if (first.kind !== 'condition') return;
    const firstSpan = spanAt(GUARD_SOURCE, 'if (props.denied)');
    expect({ line: first.span.line, column: first.span.column }).toEqual({
      line: firstSpan.line,
      column: firstSpan.column,
    });
    // Branch 1: the permission paragraph.
    expect(first.consequent[0]!.kind).toBe('element');
    expect(first.alternate).not.toBeNull();
    const second = first.alternate![0]!;
    expect(second.kind).toBe('condition');
    if (second.kind !== 'condition') return;
    const secondSpan = spanAt(GUARD_SOURCE, 'if (props.empty)');
    expect({ line: second.span.line, column: second.span.column }).toEqual({
      line: secondSpan.line,
      column: secondSpan.column,
    });
    // Branch 2: the empty paragraph; the final populated list is the innermost
    // alternate.
    expect(second.consequent[0]!.kind).toBe('element');
    const populated = second.alternate![0]!;
    expect(populated.kind).toBe('element');
    if (populated.kind === 'element') {
      expect(populated.tag).toBe('ul');
      // The keyed list lives in the populated branch.
      expect(populated.children.some((node) => node.kind === 'list')).toBe(true);
    }
  });

  test('an else-if/else chain lowers to nested conditions and is terminal (no final return)', () => {
    const source =
      sidecar('page-guard-chain', "mode: { default: 'a' }, label: { default: '' }") +
      'function GuardChain(props: { mode: string; label: string }) {\n' +
      '  const label = props.label;\n' +
      '  if (props.mode === "a") return <p id="a">a:{label}</p>;\n' +
      '  else if (props.mode === "b") return <p id="b">b:{label}</p>;\n' +
      '  else return <p id="c">c:{label}</p>;\n' +
      '}\n' +
      'export default GuardChain;\n';
    const model = component(source);
    expect(model.roots).toHaveLength(1);
    const first = model.roots[0]!;
    expect(first.kind).toBe('condition');
    if (first.kind !== 'condition') return;
    const nested = first.alternate![0]!;
    expect(nested.kind).toBe('condition');
    if (nested.kind !== 'condition') return;
    // The terminal `else` is not a condition: it is the returned paragraph.
    expect(nested.alternate!.map((node) => node.kind)).toEqual(['element']);
  });

  test('a one-return block guard is the same shape with braces', () => {
    const source =
      sidecar('page-block-guard', 'empty: { default: false }') +
      'function BlockGuard(props: { empty: boolean }) {\n' +
      '  if (props.empty) { return <p>none</p>; }\n' +
      '  return <p>full</p>;\n' +
      '}\n' +
      'export default BlockGuard;\n';
    const model = component(source);
    expect(model.roots).toHaveLength(1);
    expect(model.roots[0]!.kind).toBe('condition');
    if (model.roots[0]!.kind === 'condition') {
      expect(model.roots[0]!.consequent.map((node) => node.kind)).toEqual(['element']);
    }
  });

  test('the guard grammar is opt-in: a straight-line body keeps one root and no condition', () => {
    const source =
      sidecar('page-straight-line', "label: { default: '' }") +
      'function StraightLine(props: { label: string }) {\n' +
      '  const text = props.label.trim();\n' +
      '  return <p>{text}</p>;\n' +
      '}\n' +
      'export default StraightLine;\n';
    const model = component(source);
    expect(model.roots.map((node) => node.kind)).toEqual(['element']);
    expect(model.resources.map((resource) => resource.kind)).toEqual(['local']);
  });
});

describe('16b-ER early-return guard grammar: generated element artifact', () => {
  test('the three-branch shape emits claim, SSR and the host producer (nested when claim)', () => {
    const compiled = compileElement(GUARD_SOURCE, 'page-early-return');
    expect(compiled.component).toBe('EarlyReturnPage');
    expect(compiled.ssrHostExport).toBe('EarlyReturnPage__ssrHost');
    expect(compiled.code).toContain('function EarlyReturnPage__mount');
    expect(compiled.code).toContain('function EarlyReturnPage__claim');
    expect(compiled.code).toContain('function EarlyReturnPage__ssr');
    expect(compiled.code).toContain('function EarlyReturnPage__ssrHost');
    // Two conditions (denied, empty) => the root anchor plus the nested anchor
    // claimed from the same cursor, and the nested branch claim functions.
    const claim = compiled.code.slice(compiled.code.indexOf('function EarlyReturnPage__claim'));
    expect(claim.match(/assertWhenAnchor\(/g)?.length).toBe(2);
    expect(claim).toContain('function __oe_whenElseClaim');
    // The derived local is evaluated in the retained root setup factory (the
    // same snapshot surface the pre-slice grammar admitted).
    expect(compiled.code).toContain('function __oe_rootInstance');
    expect(compiled.code).toContain('const label = (props . label)');
  });

  test('a keyed list inside a populated guard branch stays on the claim/SSR path', () => {
    const source =
      sidecar('page-guarded-list', GUARD_PROPERTIES) +
      'function GuardedList(props: {\n' +
      '  denied: boolean;\n' +
      '  empty: boolean;\n' +
      '  label: string;\n' +
      '  rows: Array<{ id: string; label: string }>;\n' +
      '}) {\n' +
      '  if (props.empty) return <p id="empty">none</p>;\n' +
      '  return <ul id="rows">{props.rows.map((row) => <li key={row.id}>{row.label}</li>)}</ul>;\n' +
      '}\n' +
      'export default GuardedList;\n';
    const compiled = compileElement(source, 'page-guarded-list');
    expect(compiled.ssrHostExport).toBe('GuardedList__ssrHost');
    expect(compiled.code).toContain('function GuardedList__claim');
    expect(compiled.code).toContain('function GuardedList__ssr');
    const claim = compiled.code.slice(compiled.code.indexOf('function GuardedList__claim'));
    // The list claim lives inside the condition branch claim chunk.
    expect(claim).toContain('assertEachAnchor(');
    expect(claim).toContain('assertEachEndMarker(');
    expect(claim).toContain('reconcileEachEntries');
  });

  test('page roots use the same lane: a page-tag module emits the host producer the router renders', () => {
    const compiled = compileElement(GUARD_SOURCE, 'page-early-return');
    expect(compiled.ssrHostExport).not.toBeNull();
    expect(compiled.lightSsr).toBe(false);
    expect(compiled.tag).toBe('page-early-return');
    // The root class is the one the island entry registers; the page root wraps
    // it through the page definition, so the guard shape reaches SSR/claim
    // through this exact emitted module.
    expect(compiled.code).toContain('export const __oeElementTag = "page-early-return"');
  });
});

describe('16b-ER early-return guard grammar: source-located refusals', () => {
  const guardPrefix = sidecar(
    'page-refusals',
    "a: { default: false }, b: { default: false }, label: { default: '' }",
  );

  test.each([
    [
      'function title() { return props.label; }',
      'if (props.a) { HELPER return <p>{title()}</p>; } return null;',
    ],
    [
      'function title() { return count.value; }',
      'return <ul>{[1].map(item => { HELPER return <li>{title()}</li>; })}</ul>;',
    ],
  ])('diagnoses hidden reactive reads in %s', (helper, body) => {
    const source =
      guardPrefix +
      `
      import {signal} from '@openelement/element';
      export default function P(props: {a:boolean; b:boolean; label:string}) {
        const count = signal(0);
        ${body.replace('HELPER', helper)}
      }`;
    expectRefusal(source, 'OEC9041', helper, 'pass the reactive value');
  });

  test('a helper cannot silently capture an outer binding across a split guard', () => {
    const source =
      guardPrefix +
      `
      export default function P(props: {a:boolean; b:boolean; label:string}) {
        const label = "outer";
        if (props.a) {
          if (props.b) return null;
          const label = props.label;
          function display() { return label; }
          return <p>{display()}</p>;
        }
        return <p>{label}</p>;
      }`;
    expect(() => compileElement(source, 'page-refusals')).toThrow("move 'label' before the guard");
  });

  test('a guard then-branch with a side effect is refused at the block span', () => {
    const source =
      guardPrefix +
      'function P(props: { a: boolean; b: boolean; label: string }) {\n' +
      '  if (props.a) { props.a; return <p>a</p>; }\n' +
      '  return <p>b</p>;\n' +
      '}\n' +
      'export default P;\n';
    expectRefusal(
      source,
      'OEC9041',
      '{ props.a; return <p>a</p>; }',
      'outside the admitted component grammar',
    );
  });

  test('a declaration after a guard compiles on the guard continuation', () => {
    const source =
      guardPrefix +
      'function P(props: { a: boolean; b: boolean; label: string }) {\n' +
      '  if (props.a) return <p>a</p>;\n' +
      '  const x = props.label;\n' +
      '  return <p>{x}</p>;\n' +
      '}\n' +
      'export default P;\n';
    const compiled = compileElement(source, 'page-refusals');
    expect(compiled.ssrHostExport).toBe('P__ssrHost');
    expect(compiled.code).toMatch(/const x = \(props\s*\.\s*label\);/);
  });

  test('guarded resource declarations keep the instance-owned setup boundary', () => {
    const source =
      guardPrefix +
      "import { signal } from '@openelement/element';\n" +
      'function P(props: { a: boolean; b: boolean; label: string }) {\n' +
      '  if (props.a) return <p>a</p>;\n' +
      '  const resource = signal(0);\n' +
      '  return <button onClick={() => resource.value++}>{resource.value}</button>;\n' +
      '}\n' +
      'export default P;\n';
    expectRefusal(
      source,
      'OEC9041',
      'resource = signal(0)',
      'component resources belong in setup before the first guard',
    );
  });

  test('a side-effecting statement before a guard keeps the pre-slice statement refusal', () => {
    const source =
      guardPrefix +
      'function P(props: { a: boolean; b: boolean; label: string }) {\n' +
      '  props.a;\n' +
      '  if (props.a) return <p>a</p>;\n' +
      '  return <p>b</p>;\n' +
      '}\n' +
      'export default P;\n';
    expectRefusal(source, 'OEC9041', 'props.a;', 'outside the admitted component grammar');
  });

  test('a guard without an else and without a final return is a coverage refusal at the if', () => {
    const source =
      guardPrefix +
      'function P(props: { a: boolean; b: boolean; label: string }) {\n' +
      '  if (props.a) return <p>a</p>;\n' +
      '}\n' +
      'export default P;\n';
    expectRefusal(
      source,
      'OEC9041',
      'if (props.a) return <p>a</p>;',
      'without an else must be followed by another guard or a final return',
    );
  });

  test('a final return after a terminal else chain is refused at the dead return', () => {
    const source =
      guardPrefix +
      'function P(props: { a: boolean; b: boolean; label: string }) {\n' +
      '  if (props.a) return <p>a</p>;\n' +
      '  else return <p>b</p>;\n' +
      '  return <p>c</p>;\n' +
      '}\n' +
      'export default P;\n';
    expectRefusal(
      source,
      'OEC9041',
      'return <p>c</p>;',
      'the final return is unreachable: the guard chain returns on every path',
    );
  });

  test('an else body that is not a return/if is refused at the else statement', () => {
    const source =
      guardPrefix +
      'function P(props: { a: boolean; b: boolean; label: string }) {\n' +
      '  if (props.a) return <p>a</p>;\n' +
      '  else props.b;\n' +
      '  return <p>b</p>;\n' +
      '}\n' +
      'export default P;\n';
    expectRefusal(source, 'OEC9042', 'props.b;', 'else-branch must be a single `return <JSX/>`');
  });

  test('simple nested guard fallthrough shares one continuation arm', () => {
    const source =
      guardPrefix +
      'function P(props: { a: boolean; b: boolean; label: string }) {\n' +
      '  if (props.a) { if (props.b) return <p>b</p>; }\n' +
      '  return <p>c</p>;\n' +
      '}\n' +
      'export default P;\n';
    const model = component(source);
    const guard = model.roots[0];
    expect(guard?.kind).toBe('condition');
    if (guard?.kind !== 'condition') throw new Error('expected the nested guard');
    expect(guard.andTests).toHaveLength(1);
    expect(guard.alternate?.[0]?.kind).toBe('element');
  });

  test('an early return inside a list mapper stays refused at the mapper body', () => {
    const source =
      guardPrefix +
      'function P(props: { a: boolean; b: boolean; label: string; items: number[] }) {\n' +
      '  return <ul>{props.items.map((item) => { if (props.a) return <li>a</li>; return <li>{item}</li>; })}</ul>;\n' +
      '}\n' +
      'export default P;\n';
    expectRefusal(
      source,
      'OEC9042',
      '{ if (props.a) return <li>a</li>; return <li>{item}</li>; }',
      'a conditional branch must be JSX or null',
    );
  });

  test('a top-level conditional return with a non-admissible arm keeps the branch-shape refusal', () => {
    const source =
      guardPrefix +
      'function P(props: { a: boolean; b: boolean; label: string }) {\n' +
      '  return props.a ? props.label.toUpperCase() : <p>b</p>;\n' +
      '}\n' +
      'export default P;\n';
    expectRefusal(
      source,
      'OEC9042',
      'props.label.toUpperCase()',
      'a conditional branch must be JSX or null',
    );
  });
});

describe('16b-ER: the shared recipe child lane keeps its coded refusal', () => {
  test('a guarded export is refused with the B2 slice diagnostic at the component span', () => {
    const source =
      'export function GuardedChild(props: { empty: boolean; label: string }) {\n' +
      '  const label = props.label;\n' +
      '  if (props.empty) return <p>none</p>;\n' +
      '  return <p>{label}</p>;\n' +
      '}\n';
    let thrown: CompiledElementError | null = null;
    try {
      compileGeneratedRecipeModuleIfAdmitted(source, RECIPE_FILE, {
        site: null,
        recipeModule: { components: ['GuardedChild'] },
      });
    } catch (error) {
      thrown = error as CompiledElementError;
    }
    expect(thrown).toBeInstanceOf(CompiledElementError);
    const diagnostic = thrown!.diagnostics[0]!;
    expect(diagnostic.code).toBe(GENERATED_ELEMENT_DIAGNOSTIC.RECIPE_COMPONENT_UNSUPPORTED);
    expect(diagnostic.message).toContain('B2 cross-module component slice');
    expect({ line: diagnostic.line, character: diagnostic.character }).toEqual({
      line: 1,
      character: 1,
    });
  });

  test('a guarded export without a derived local is refused as a conditional child', () => {
    const source =
      'export function GuardedChild(props: { empty: boolean }) {\n' +
      '  if (props.empty) return <p>none</p>;\n' +
      '  return <p>full</p>;\n' +
      '}\n';
    let thrown: CompiledElementError | null = null;
    try {
      compileGeneratedRecipeModuleIfAdmitted(source, RECIPE_FILE, {
        site: null,
        recipeModule: { components: ['GuardedChild'] },
      });
    } catch (error) {
      thrown = error as CompiledElementError;
    }
    expect(thrown).toBeInstanceOf(CompiledElementError);
    expect(thrown!.diagnostics[0]!.code).toBe(
      GENERATED_ELEMENT_DIAGNOSTIC.RECIPE_COMPONENT_UNSUPPORTED,
    );
    expect(thrown!.diagnostics[0]!.message).toContain('it contains a condition or a list');
  });
});

describe('Alpha19 authored switch returns and synchronous helpers', () => {
  test.each([
    [
      'switchreturn keeps its continuation fallback',
      'switch(props.label){case "x":return <span>x</span>}return <button>{props.label}</button>',
    ],
    [
      'helper can be called from returned JSX',
      'function format(value:string){return value.toUpperCase()} return <button>{format(props.label)}</button>',
    ],
    [
      'switch with a terminal default is a component',
      'switch(props.label){case "x":return <span>x</span>;default:return <button>{props.label}</button>}',
    ],
    [
      'a synchronous declaration is hoisted past a return',
      'return <button>{format(props.label)}</button>; function format(value:string){return value.toUpperCase()}',
    ],
    [
      'setup can call a synchronous declaration before its declaration',
      'const snapshot = format(props.label); function format(value:string){return value.toUpperCase()} return <button>{snapshot}:{props.label}</button>',
    ],
    [
      'a synchronous helper can capture a setup local',
      'const prefix = props.label; function format(value:string){return prefix + ":" + value.toUpperCase()} return <button>{format(props.label)}</button>',
    ],
    [
      'a synchronous helper can call itself',
      'function suffix(value:string):string{return value.length === 0 ? "!" : value.charAt(0) + suffix(value.slice(1))} return <button>{suffix(props.label)}</button>',
    ],
  ])('%s without losing the generated SSR host entry', (_name, body) => {
    const tag = 'page-control-flow';
    const source =
      sidecar(tag, "label: { default: '' }") +
      `export default function ControlFlow(props: { label: string }) { ${body} }\n`;
    // Do not prescribe a lowering, resource layout, or generated variable name.
    // The matching Chromium cases assert the actual SSR/mount/claim/update output.
    expect(frontend(source).components).toHaveLength(1);
    expect(compileElement(source, tag).ssrHostExport).toEqual(expect.any(String));
  });
});

void ts;
void ((): FunctionModelNode[] => []);
