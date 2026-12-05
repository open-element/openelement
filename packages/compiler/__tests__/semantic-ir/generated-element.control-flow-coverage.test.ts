/**
 * Coverage lane for the Alpha19 control-flow slice — TEST-ONLY, no production
 * edit (`fix(compiler): emit switch, hoisted helpers and early returns in
 * component bodies`).
 *
 * The rows are the gaps an independent review listed for that commit:
 *   - the switch-clause `block` step and the `guardCapture` path (no test at all);
 *   - `break` inside an `if` inside a clause, a nested `switch`, a `switch`
 *     inside an `if` arm, and a non-terminal `switch` followed by another guard;
 *   - a case label or a discriminant that reads a setup local or a signal;
 *   - SSR pruning of a helper whose only reader is another helper;
 *   - the refusals that had no negative row (unreachable statement after a
 *     terminating switch, labeled `break`, `continue`, `throw`, a clause-level
 *     `const`, an unbound `async function`, a generator, an overload signature).
 *
 * Assertions stay on observable behaviour: the admitted/refused verdict with its
 * diagnostic code and authored span, the emitted function model (the guard
 * selection steps and the arm captures are part of that model), and the HTML the
 * emitted SSR host actually produces in Node. Nothing here asserts on private
 * lowering state.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build } from 'vite';
import { describe, expect, test } from 'vitest';
import {
  compileFunctionModule,
  type FunctionModelComponent,
  type FunctionModelGuardStep,
} from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { GUARD_FALLTHROUGH } from '../../src/internal/compiler/semantic-core/function-model.ts';
import {
  GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  GENERATED_ELEMENT_SHELL_SPECIFIER,
} from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

const FILE = '/proj/app/islands/control-flow-coverage.tsx';
const TAG = 'oe-cf-coverage';

const LABEL_PROPS = '{ label: string }';
const LABEL_TABLE = "label: { default: '' }";
const FLAG_PROPS = '{ label: string; flag: boolean }';
const FLAG_TABLE = "label: { default: '' }, flag: { default: false }";
const OTHER_PROPS = '{ label: string; other: string }';
const OTHER_TABLE = "label: { default: '' }, other: { default: '' }";
const SIGNAL_IMPORT = "import { signal } from '@openelement/element';\n";

function sidecar(properties: string): string {
  return (
    "import { defineIslandConfig } from '@openelement/router';\n" +
    'export const openElement = defineIslandConfig({\n' +
    `  tag: '${TAG}',\n` +
    "  hydrate: 'load',\n" +
    "  root: 'shadow',\n" +
    `  properties: { ${properties} },\n` +
    '});\n'
  );
}

/** One authored module: the island sidecar, an optional import, the body under test. */
function authored(body: string, props: string, properties: string, preamble = ''): string {
  return (
    sidecar(properties) +
    preamble +
    `export default function Coverage(props: ${props}) {\n${body}\n}\n`
  );
}

function frontend(source: string): FunctionModelComponent {
  const result = compileFunctionModule(source, FILE, {
    importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  });
  expect(
    result.diagnostics,
    result.diagnostics.map((diagnostic) => diagnostic.message).join('\n'),
  ).toEqual([]);
  expect(result.module).not.toBeNull();
  return result.module!.components[0]!;
}

/** Exact authored span of `needle` in `source` (line, column, start, end). */
function spanAt(
  source: string,
  needle: string,
): { line: number; column: number; start: number; end: number } {
  const start = source.indexOf(needle);
  expect(start, `needle not found: ${needle}`).toBeGreaterThanOrEqual(0);
  const lines = source.slice(0, start).split('\n');
  return {
    line: lines.length,
    column: (lines[lines.length - 1] ?? '').length + 1,
    start,
    end: start + needle.length,
  };
}

interface Refusal {
  readonly code: string;
  readonly message: string;
  readonly line: number;
  readonly character: number;
  readonly start: number;
  readonly end: number;
}

function refusals(source: string): readonly Refusal[] {
  const result = compileFunctionModule(source, FILE, {
    importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  });
  expect(result.module).toBeNull();
  expect(result.diagnostics.length).toBeGreaterThan(0);
  return result.diagnostics.map((diagnostic) => ({
    code: diagnostic.code,
    message: diagnostic.message,
    line: diagnostic.line,
    character: diagnostic.character,
    start: diagnostic.start,
    end: diagnostic.end,
  }));
}

/** The first diagnostic, source-located at `needle`, with `code` and `messagePart`. */
function expectRefusal(source: string, code: string, needle: string, messagePart: string): void {
  const expected = spanAt(source, needle);
  const first = refusals(source)[0]!;
  expect(first.code).toBe(code);
  expect({ line: first.line, character: first.character }).toEqual({
    line: expected.line,
    character: expected.column,
  });
  expect({ start: first.start, end: first.end }).toEqual({
    start: expected.start,
    end: expected.end,
  });
  expect(first.message).toContain(messagePart);
}

interface LoadedSsr {
  readonly ssrHost: (props: Record<string, unknown>) => string;
  readonly code: string;
}

/** Compile, bundle and import the emitted module, then call its real SSR host. */
async function loadSsr(source: string): Promise<LoadedSsr> {
  const compiled = compileGeneratedElementIfAdmitted(source, FILE, {
    site: { tag: TAG, root: 'shadow' },
  });
  expect(compiled).not.toBeNull();
  expect(compiled!.ssrHostExport).toEqual(expect.any(String));
  const dir = mkdtempSync(join(tmpdir(), 'oe-cf-coverage-'));
  try {
    writeFileSync(join(dir, 'island.js'), compiled!.code);
    const entry = join(dir, 'entry.js');
    writeFileSync(entry, `export { ${compiled!.ssrHostExport} as ssrHost } from './island.js';\n`);
    const result = await build({
      root: dir,
      configFile: false,
      logLevel: 'silent',
      resolve: {
        alias: {
          [GENERATED_LEAF_RUNTIME_SPECIFIER]: join(
            REPO_ROOT,
            'packages/element/src/internal/compiled/leaf-runtime.ts',
          ),
          [GENERATED_ELEMENT_SHELL_SPECIFIER]: join(
            REPO_ROOT,
            'packages/element/src/internal/compiled/generated-element/shell.ts',
          ),
        },
      },
      build: {
        write: false,
        minify: false,
        lib: { entry, formats: ['es'], fileName: () => 'mod.mjs' },
      },
    });
    const built = Array.isArray(result) ? result[0]! : result;
    if (!('output' in built)) throw new Error('coverage build unexpectedly started a watcher');
    const chunk = built.output.find((item) => item.type === 'chunk');
    if (chunk?.type !== 'chunk') throw new Error('coverage build produced no JavaScript');
    const out = join(dir, 'mod.mjs');
    writeFileSync(out, chunk.code);
    const loaded = (await import(pathToFileURL(out).href)) as {
      ssrHost: (props: Record<string, unknown>) => string;
    };
    return { ssrHost: loaded.ssrHost, code: compiled!.code };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

async function ssrOutputs(
  source: string,
  inputs: readonly Record<string, unknown>[],
): Promise<readonly string[]> {
  const { ssrHost } = await loadSsr(source);
  return inputs.map((input) => ssrHost(input));
}

/** The emitted `<Name>__ssr` producer body, without the sibling module sections. */
function ssrProducerSource(code: string): string {
  const start = code.indexOf('Coverage__ssr(');
  expect(start, 'the emitted module has no SSR producer').toBeGreaterThanOrEqual(0);
  const end = code.indexOf('\n// ----', start);
  return code.slice(start, end === -1 ? code.length : end);
}

function kinds(steps: readonly FunctionModelGuardStep[]): readonly string[] {
  return steps.map((step) => step.kind);
}

/** The visible text of an SSR host payload: comments and tags are not content. */
function visibleText(html: string): string {
  return html
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<[^>]+>/g, '')
    .trim();
}

describe('Alpha19 switch clause block step and guard captures', () => {
  test('a braced clause body is a real block step, so two clauses may declare one name', async () => {
    const source = authored(
      `  switch (props.label) {
    case "a": { const t = props.label + "_A"; return <span>{t}</span>; }
    case "b": { const t = props.label + "_B"; return <span>{t}</span>; }
    default: return <button>{props.label}</button>;
  }`,
      LABEL_PROPS,
      LABEL_TABLE,
    );
    const guard = frontend(source).roots[0]!;
    expect(guard.kind).toBe('condition');
    if (guard.kind !== 'condition') return;
    const selection = guard.guardSelection!;
    expect(selection.selector).toBe(spanAt(source, 'switch (props.label)').start);
    expect(kinds(selection.steps)).toEqual(['switch']);
    const step = selection.steps[0]!;
    if (step.kind !== 'switch') return;
    expect(step.clauses.map((clause) => clause.test === null)).toEqual([false, false, true]);
    // Each braced clause owns a `block` step; the unbraced default does not.
    expect(step.clauses.map((clause) => kinds(clause.steps))).toEqual([
      ['block'],
      ['block'],
      ['select'],
    ]);
    const block = step.clauses[0]!.steps[0]!;
    if (block.kind !== 'block') return;
    expect(kinds(block.steps)).toEqual(['locals', 'select']);
    // Two same-named clause locals must not collide in one generated scope.
    const [a, b, z] = await ssrOutputs(source, [{ label: 'a' }, { label: 'b' }, { label: 'z' }]);
    expect(a).toContain('<span');
    expect(visibleText(a)).toBe('a_A');
    expect(b).toContain('<span');
    expect(visibleText(b)).toBe('b_B');
    expect(z).toContain('<button');
    expect(visibleText(z)).toBe('z');
  });

  test('each returning arm of a clause captures the clause local it reads', async () => {
    const source = authored(
      `  switch (props.label) {
    case "a": {
      const t = props.label;
      if (props.flag) return <span>{t}-yes</span>;
      return <span>{t}-no</span>;
    }
    default: return <button>{props.label}</button>;
  }`,
      FLAG_PROPS,
      FLAG_TABLE,
    );
    const guard = frontend(source).roots[0]!;
    if (guard.kind !== 'condition') throw new Error('expected a guard condition root');
    const selection = guard.guardSelection!;
    const step = selection.steps[0]!;
    if (step.kind !== 'switch') throw new Error('expected a switch guard step');
    const block = step.clauses[0]!.steps[0]!;
    if (block.kind !== 'block') throw new Error('expected a clause block step');
    expect(kinds(block.steps)).toEqual(['locals', 'test', 'select']);
    // Both arms read the same clause local, so both carry a guard capture.
    const outer = guard.consequent[0]!;
    if (outer.kind !== 'condition') throw new Error('expected the selected arm condition');
    const inner = outer.alternate![0]!;
    if (inner.kind !== 'condition') throw new Error('expected the second arm condition');
    for (const arm of [outer, inner]) {
      const locals = arm.consequentLocals ?? [];
      expect(locals.map((local) => local.binding.name)).toEqual(['t']);
      expect(locals[0]!.guardCapture).toEqual({ selector: selection.selector, index: 0 });
      expect(arm.guardMatch?.selector).toBe(selection.selector);
      expect(arm.guardMatch!.arm).toBeGreaterThan(GUARD_FALLTHROUGH);
    }
    expect(outer.guardMatch!.arm).not.toBe(inner.guardMatch!.arm);
    const [yes, no, fallback] = await ssrOutputs(source, [
      { label: 'a', flag: true },
      { label: 'a', flag: false },
      { label: 'z', flag: false },
    ]);
    expect(visibleText(yes)).toBe('a-yes');
    expect(visibleText(no)).toBe('a-no');
    expect(fallback).toContain('<button');
    expect(visibleText(fallback)).toBe('z');
  });

  test('an unbraced clause body lowers straight onto the clause steps', async () => {
    const source = authored(
      `  switch (props.label) {
    case "a": return <span>a</span>;
    default: return <button>{props.label}</button>;
  }`,
      LABEL_PROPS,
      LABEL_TABLE,
    );
    const guard = frontend(source).roots[0]!;
    if (guard.kind !== 'condition') throw new Error('expected a guard condition root');
    const step = guard.guardSelection!.steps[0]!;
    if (step.kind !== 'switch') throw new Error('expected a switch guard step');
    expect(step.clauses.map((clause) => kinds(clause.steps))).toEqual([['select'], ['select']]);
    const [a, z] = await ssrOutputs(source, [{ label: 'a' }, { label: 'z' }]);
    expect(a).toContain('<span');
    expect(visibleText(a)).toBe('a');
    expect(z).toContain('<button');
    expect(visibleText(z)).toBe('z');
  });
});

describe('Alpha19 switch positions inside a component body', () => {
  test('break inside an if inside a clause leaves the switch for the continuation', async () => {
    const source = authored(
      `  switch (props.label) {
    case "a": if (props.flag) { break; } return <span>a</span>;
    default: return <button>{props.label}</button>;
  }
  return <p>tail</p>;`,
      FLAG_PROPS,
      FLAG_TABLE,
    );
    const guard = frontend(source).roots[0]!;
    if (guard.kind !== 'condition') throw new Error('expected a guard condition root');
    const step = guard.guardSelection!.steps[0]!;
    if (step.kind !== 'switch') throw new Error('expected a switch guard step');
    const test = step.clauses[0]!.steps[0]!;
    if (test.kind !== 'test') throw new Error('expected an if step inside the clause');
    // The authored `{ break; }` arm is a real block step around the break step.
    expect(kinds(test.then)).toEqual(['block']);
    expect(kinds(test.otherwise)).toEqual([]);
    const braced = test.then[0]!;
    if (braced.kind !== 'block') throw new Error('expected a block step for the if arm');
    expect(kinds(braced.steps)).toEqual(['break']);
    const [broken, kept, other] = await ssrOutputs(source, [
      { label: 'a', flag: true },
      { label: 'a', flag: false },
      { label: 'z', flag: false },
    ]);
    expect(visibleText(broken)).toBe('tail');
    expect(visibleText(kept)).toBe('a');
    expect(other).toContain('<button');
    expect(visibleText(other)).toBe('z');
  });

  test('break inside a braced clause body leaves the switch for the continuation', async () => {
    const source = authored(
      `  switch (props.label) {
    case "a": { if (props.flag) break; return <span>a</span>; }
    default: return <button>{props.label}</button>;
  }
  return <p>tail</p>;`,
      FLAG_PROPS,
      FLAG_TABLE,
    );
    const guard = frontend(source).roots[0]!;
    if (guard.kind !== 'condition') throw new Error('expected a guard condition root');
    const step = guard.guardSelection!.steps[0]!;
    if (step.kind !== 'switch') throw new Error('expected a switch guard step');
    const block = step.clauses[0]!.steps[0]!;
    if (block.kind !== 'block') throw new Error('expected a clause block step');
    expect(kinds(block.steps)).toEqual(['test', 'select']);
    const [broken, kept, other] = await ssrOutputs(source, [
      { label: 'a', flag: true },
      { label: 'a', flag: false },
      { label: 'z', flag: false },
    ]);
    expect(visibleText(broken)).toBe('tail');
    expect(visibleText(kept)).toBe('a');
    expect(other).toContain('<button');
    expect(visibleText(other)).toBe('z');
  });

  test('a nested switch selects inside its own clause', async () => {
    const source = authored(
      `  switch (props.label) {
    case "x": switch (props.other) {
      case "y": return <span>xy</span>;
      default: return <span>x</span>;
    }
    default: return <button>{props.label}</button>;
  }`,
      OTHER_PROPS,
      OTHER_TABLE,
    );
    const [xy, x, other] = await ssrOutputs(source, [
      { label: 'x', other: 'y' },
      { label: 'x', other: 'q' },
      { label: 'z', other: 'y' },
    ]);
    expect(xy).toContain('<span>xy</span>');
    expect(visibleText(xy)).toBe('xy');
    expect(visibleText(x)).toBe('x');
    expect(other).toContain('<button');
    expect(visibleText(other)).toBe('z');
  });

  test('a switch inside an if arm keeps the outer continuation', async () => {
    const source = authored(
      `  if (props.flag) {
    switch (props.label) {
      case "x": return <span>x</span>;
      default: return <span>o</span>;
    }
  }
  return <button>{props.label}</button>;`,
      FLAG_PROPS,
      FLAG_TABLE,
    );
    const [x, o, outside] = await ssrOutputs(source, [
      { label: 'x', flag: true },
      { label: 'z', flag: true },
      { label: 'x', flag: false },
    ]);
    expect(x).toContain('<span>x</span>');
    expect(visibleText(x)).toBe('x');
    expect(o).toContain('<span>o</span>');
    expect(visibleText(o)).toBe('o');
    expect(outside).toContain('<button');
    expect(visibleText(outside)).toBe('x');
  });

  test('a non-terminal switch followed by another guard keeps both', async () => {
    const source = authored(
      `  switch (props.label) {
    case "x": return <span>x</span>;
  }
  if (props.flag) return <p>flag</p>;
  return <button>{props.label}</button>;`,
      FLAG_PROPS,
      FLAG_TABLE,
    );
    const [x, flag, tail] = await ssrOutputs(source, [
      { label: 'x', flag: true },
      { label: 'z', flag: true },
      { label: 'z', flag: false },
    ]);
    expect(x).toContain('<span>x</span>');
    expect(visibleText(x)).toBe('x');
    expect(flag).toContain('<p>flag</p>');
    expect(visibleText(flag)).toBe('flag');
    expect(tail).toContain('<button');
    expect(visibleText(tail)).toBe('z');
  });
});

describe('Alpha19 case labels and discriminants that read setup state', () => {
  test('a case label reading a setup local keeps that local in the SSR producer', async () => {
    const source = authored(
      `  const key = props.label;
  switch (props.label) {
    case key: return <span>hit</span>;
    default: return <button>{props.label}</button>;
  }`,
      LABEL_PROPS,
      LABEL_TABLE,
    );
    const { ssrHost, code } = await loadSsr(source);
    // The label is the only reader of `key`, so a walk that ignored case labels
    // would prune the declaration and the producer would throw at SSG.
    expect(ssrProducerSource(code)).toMatch(/const key = /);
    expect(visibleText(ssrHost({ label: 'x' }))).toBe('hit');
    expect(visibleText(ssrHost({ label: 'y' }))).toBe('hit');
  });

  test('a discriminant reading a setup local keeps that local in the SSR producer', async () => {
    const source = authored(
      `  const key = props.label;
  switch (key) {
    case "x": return <span>x</span>;
    default: return <button>{props.label}</button>;
  }`,
      LABEL_PROPS,
      LABEL_TABLE,
    );
    const { ssrHost, code } = await loadSsr(source);
    expect(ssrProducerSource(code)).toMatch(/const key = /);
    expect(visibleText(ssrHost({ label: 'x' }))).toBe('x');
    expect(ssrHost({ label: 'y' })).toContain('<button');
    expect(visibleText(ssrHost({ label: 'y' }))).toBe('y');
  });

  test('a case label reading a signal keeps the signal in the SSR producer', async () => {
    const source = authored(
      `  const mode = signal("x");
  switch (props.label) {
    case mode.value: return <span>hit</span>;
    default: return <button>{props.label}</button>;
  }`,
      LABEL_PROPS,
      LABEL_TABLE,
      SIGNAL_IMPORT,
    );
    const { ssrHost, code } = await loadSsr(source);
    expect(ssrProducerSource(code)).toMatch(/const mode = signal\(/);
    expect(visibleText(ssrHost({ label: 'x' }))).toBe('hit');
    expect(ssrHost({ label: 'y' })).toContain('<button');
    expect(visibleText(ssrHost({ label: 'y' }))).toBe('y');
  });

  test('a discriminant reading a signal keeps the signal in the SSR producer', async () => {
    const source = authored(
      `  const mode = signal(props.label);
  switch (mode.value) {
    case "x": return <span>x</span>;
    default: return <button>{props.label}</button>;
  }`,
      LABEL_PROPS,
      LABEL_TABLE,
      SIGNAL_IMPORT,
    );
    const { ssrHost, code } = await loadSsr(source);
    expect(ssrProducerSource(code)).toMatch(/const mode = signal\(/);
    expect(visibleText(ssrHost({ label: 'x' }))).toBe('x');
    expect(ssrHost({ label: 'y' })).toContain('<button');
    expect(visibleText(ssrHost({ label: 'y' }))).toBe('y');
  });

  test('a clause block local reading an outer setup local keeps it SSR-reachable', async () => {
    const source = authored(
      `  const base = props.label;
  switch (props.label) {
    case "x": { const t = base + "!"; return <span>{t}</span>; }
    default: return <button>{props.label}</button>;
  }`,
      LABEL_PROPS,
      LABEL_TABLE,
    );
    const { ssrHost, code } = await loadSsr(source);
    // `base` is read only from a `locals` step nested in a `block` step.
    expect(ssrProducerSource(code)).toMatch(/const base = /);
    expect(visibleText(ssrHost({ label: 'x' }))).toBe('x!');
    expect(ssrHost({ label: 'y' })).toContain('<button');
    expect(visibleText(ssrHost({ label: 'y' }))).toBe('y');
  });
});

describe('Alpha19 SSR pruning of a helper whose only reader is another helper', () => {
  const CHAIN = `  function leaf(v: string) { return v + "?"; }
  function inner(v: string) { return leaf(v).toUpperCase(); }
  function outer(v: string) { return inner(v) + "!"; }`;

  test('a helper read only by a server-reachable helper stays declared and renders', async () => {
    const source = authored(
      `${CHAIN}
  return <button>{outer(props.label)}</button>;`,
      LABEL_PROPS,
      LABEL_TABLE,
    );
    const { ssrHost, code } = await loadSsr(source);
    const producer = ssrProducerSource(code);
    // The transitive closure must keep `leaf` and `inner`, whose only reader is
    // another helper; under-declaration is a runtime ReferenceError at SSG.
    expect(producer).toMatch(/function\s+leaf\s*\(/);
    expect(producer).toMatch(/function\s+inner\s*\(/);
    expect(producer).toMatch(/function\s+outer\s*\(/);
    expect(visibleText(ssrHost({ label: 'alpha' }))).toBe('ALPHA?!');
  });

  test('a helper read only by a pruned helper is pruned with it', async () => {
    const source = authored(
      `${CHAIN}
  return <button onClick={() => outer(props.label)}>{props.label}</button>;`,
      LABEL_PROPS,
      LABEL_TABLE,
    );
    const { ssrHost, code } = await loadSsr(source);
    const producer = ssrProducerSource(code);
    // `outer` is reachable only from an event channel, so the whole chain is
    // pruned from the server producer together.
    expect(producer).not.toMatch(/function\s+leaf\s*\(/);
    expect(producer).not.toMatch(/function\s+inner\s*\(/);
    expect(producer).not.toMatch(/function\s+outer\s*\(/);
    expect(visibleText(ssrHost({ label: 'alpha' }))).toBe('alpha');
  });
});

describe('Alpha19 control-flow refusals', () => {
  test('the final return after a terminating switch is unreachable', () => {
    const source = authored(
      `  switch (props.label) {
    case "x": return <span>x</span>;
    default: return <button>{props.label}</button>;
  }
  return <p>dead</p>;`,
      LABEL_PROPS,
      LABEL_TABLE,
    );
    expectRefusal(
      source,
      'OEC9041',
      'return <p>dead</p>;',
      'the final return is unreachable: the guard chain returns on every path',
    );
  });

  test('a declaration after a terminating switch is unreachable', () => {
    const source = authored(
      `  switch (props.label) {
    case "x": return <span>x</span>;
    default: return <button>{props.label}</button>;
  }
  const dead = props.label;`,
      LABEL_PROPS,
      LABEL_TABLE,
    );
    expectRefusal(
      source,
      'OEC9041',
      'const dead = props.label;',
      'this statement is unreachable: the preceding guard chain returns on every path',
    );
  });

  test('a statement after a clause arm exits is unreachable', () => {
    const source = authored(
      `  switch (props.label) {
    case "x": return <span>x</span>; void 0;
    default: return <button>{props.label}</button>;
  }`,
      LABEL_PROPS,
      LABEL_TABLE,
    );
    expectRefusal(
      source,
      'OEC9041',
      'void 0;',
      'this statement is unreachable: the preceding switch arm exits',
    );
  });

  test('a statement after a returning clause block is unreachable', () => {
    const source = authored(
      `  switch (props.label) {
    case "x": { return <span>x</span>; void 0; }
    default: return <button>{props.label}</button>;
  }`,
      LABEL_PROPS,
      LABEL_TABLE,
    );
    expectRefusal(
      source,
      'OEC9041',
      'void 0;',
      'this statement is unreachable: the preceding guard chain returns on every path',
    );
  });

  test('a labeled break is refused at the label', () => {
    // The label name is deliberately not a substring of the sidecar import
    // (`@openelement/router` contains "outer"), so the span needle is unique.
    const source = authored(
      `  escape: switch (props.label) {
    case "x": { break escape; }
    default: return <button>{props.label}</button>;
  }
  return <p>tail</p>;`,
      LABEL_PROPS,
      LABEL_TABLE,
    );
    expectRefusal(source, 'OEC9043', 'escape', 'OEIR_UNSUPPORTED_LABEL');
  });

  test('continue inside a clause is refused', () => {
    const source = authored(
      `  switch (props.label) {
    case "x": continue;
    default: return <button>{props.label}</button>;
  }
  return <p>tail</p>;`,
      LABEL_PROPS,
      LABEL_TABLE,
    );
    expectRefusal(
      source,
      'OEC9041',
      'continue;',
      "statement 'ContinueStatement' is outside the admitted component grammar",
    );
  });

  test('throw inside a clause is refused', () => {
    const source = authored(
      `  switch (props.label) {
    case "x": throw new Error("boom");
    default: return <button>{props.label}</button>;
  }
  return <p>tail</p>;`,
      LABEL_PROPS,
      LABEL_TABLE,
    );
    expectRefusal(
      source,
      'OEC9041',
      'throw new Error("boom");',
      "statement 'ThrowStatement' is outside the admitted component grammar",
    );
  });

  test('a clause-level const without braces is refused', () => {
    const source = authored(
      `  switch (props.label) {
    case "x": const t = props.label; return <span>{t}</span>;
    default: return <button>{props.label}</button>;
  }`,
      LABEL_PROPS,
      LABEL_TABLE,
    );
    expectRefusal(
      source,
      'OEC9041',
      'const t = props.label;',
      "statement 'VariableStatement' is outside the admitted component grammar",
    );
  });

  test('an unbound async function declaration is refused while its sync twin is admitted', () => {
    const refused = authored(
      `  async function format(v: string) { return v.toUpperCase(); }
  return <button>{format(props.label)}</button>;`,
      LABEL_PROPS,
      LABEL_TABLE,
    );
    expectRefusal(
      refused,
      'OEC9041',
      'async function format(v: string) { return v.toUpperCase(); }',
      "statement 'FunctionDeclaration' is outside the admitted component grammar",
    );
    const admitted = authored(
      `  function format(v: string) { return v.toUpperCase(); }
  return <button>{format(props.label)}</button>;`,
      LABEL_PROPS,
      LABEL_TABLE,
    );
    expect(frontend(admitted).roots.map((node) => node.kind)).toEqual(['element']);
  });

  test('a generator declaration is refused while its plain twin is admitted', () => {
    const refused = authored(
      `  function* format(v: string) { yield v; }
  return <button>{props.label}</button>;`,
      LABEL_PROPS,
      LABEL_TABLE,
    );
    expectRefusal(
      refused,
      'OEC9041',
      'function* format(v: string) { yield v; }',
      "statement 'FunctionDeclaration' is outside the admitted component grammar",
    );
    const admitted = authored(
      `  function format(v: string) { return v; }
  return <button>{props.label}</button>;`,
      LABEL_PROPS,
      LABEL_TABLE,
    );
    expect(frontend(admitted).roots.map((node) => node.kind)).toEqual(['element']);
  });

  test('an overload signature is refused once per signature', () => {
    const source = authored(
      `  function format(v: string): string;
  function format(v: number): string;
  function format(v: unknown) { return String(v); }
  return <button>{format(props.label)}</button>;`,
      LABEL_PROPS,
      LABEL_TABLE,
    );
    const all = refusals(source);
    expect(all.map((diagnostic) => diagnostic.code)).toEqual(['OEC9041', 'OEC9041']);
    expect(all.map((diagnostic) => diagnostic.start)).toEqual([
      spanAt(source, 'function format(v: string): string;').start,
      spanAt(source, 'function format(v: number): string;').start,
    ]);
    for (const diagnostic of all) {
      expect(diagnostic.message).toContain(
        "statement 'FunctionDeclaration' is outside the admitted component grammar",
      );
    }
  });
});
