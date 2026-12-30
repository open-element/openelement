/**
 * The compiler-erased `emit(name, detail?, options?)` intrinsic: lowering to a
 * native host `CustomEvent` dispatch with no shared runtime helper, option
 * spreading, alias provenance and host-element forwarding.
 */
import { expect, test } from 'vitest';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import type { GeneratedElementSite } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import {
  compileGeneratedRecipeModuleIfAdmitted,
  IN_BUILD_RECIPE_MODULE_OPTIONS,
} from '../../src/internal/compiler/semantic-ir/generated-element/recipe-module.ts';

const FILE = '/proj/src/islands/emit-card.tsx';
const SITE: GeneratedElementSite = { tag: 'x-emit-card' };

function compile(source: string): string {
  const compiled = compileGeneratedElementIfAdmitted(source, FILE, { site: SITE });
  expect(compiled, 'the emit fixture must compile').not.toBeNull();
  return compiled!.code;
}

test('emit lowers to a native CustomEvent dispatch on the host element', () => {
  const code = compile(`
import { emit, signal } from '@openelement/element';
export const openElement = ({ root: 'shadow' });
export default function EmitCard() {
  const count = signal(0);
  return <button type="button" onClick={() => emit('seat-change', { count: count.value })}>Emit</button>;
}
`);
  expect(code).toMatch(
    /__oe_host\.__oe_hostElement\.dispatchEvent\(new CustomEvent\(\s*["']seat-change["']\s*,\s*\{[\s\S]*?detail:\s*\{\s*count\s*:\s*count\s*\.\s*value\s*\}[\s\S]*?bubbles:\s*true,\s*composed:\s*true\s*\}\)\)/,
  );
  // The intrinsic import is erased; only the internal leaf runtime remains.
  const imports = code
    .split('\n')
    .filter((line) => line.startsWith('import '))
    .join('\n');
  expect(imports).not.toContain('"@openelement/element"');
  expect(imports).not.toMatch(/\bemit\b/);
  // The host-element channel is forwarded through the generated recipe host.
  expect(code).toContain('__oe_hostElement: __oe_host.__oe_hostElement');
});

test('emit keeps its optional detail and options spread, including aliases and onConnect callbacks', () => {
  const code = compile(`
import { emit as fire, onConnect } from '@openelement/element';
export const openElement = ({ root: 'light' });
export default function EmitCard() {
  onConnect(() => {
    fire('plain');
    fire('cancelable', null, { cancelable: true, bubbles: false });
  });
  return <button type="button" onClick={() => fire('clicked')}>Emit</button>;
}
`);
  expect(code).toMatch(
    /new CustomEvent\(\s*["']plain["']\s*,\s*\{\s*detail:\s*void 0,\s*bubbles:\s*true,\s*composed:\s*true\s*\}\)/,
  );
  expect(code).toMatch(
    /new CustomEvent\(\s*["']cancelable["'][\s\S]*?cancelable\s*:\s*true[\s\S]*?bubbles\s*:\s*false/,
  );
  expect(code).not.toContain('fire(');
  expect(code).toContain('__oe_host.__oe_hostElement.dispatchEvent');
});

test('a local emit function is not the intrinsic and keeps its authored call', () => {
  const compiled = compileGeneratedElementIfAdmitted(
    `
export const openElement = ({ root: 'light' });
export default function EmitCard() {
  const emit = (name: string) => name;
  return <button type="button" onClick={() => emit('local')}>Local</button>;
}
`,
    FILE,
    { site: SITE },
  );
  expect(compiled).not.toBeNull();
  // `emit` is a local function, so no host dispatch is synthesized.
  expect(compiled!.code).not.toContain('__oe_host.__oe_hostElement.dispatchEvent');
});

test('generic emit<T>(...) erases type arguments and lowers like plain emit', () => {
  const code = compile(`
import { emit } from '@openelement/element';
export const openElement = ({ root: 'light' });
export default function EmitCard() {
  return <button type="button" onClick={() => emit<number>('count', 1)}>Emit</button>;
}
`);
  expect(code).toMatch(
    /__oe_host\.__oe_hostElement\.dispatchEvent\(new CustomEvent\(\s*["']count["']\s*,\s*\{[\s\S]*?detail:\s*1[\s\S]*?bubbles:\s*true[\s\S]*?composed:\s*true/,
  );
  expect(code).not.toContain('emit<');
  expect(code).not.toContain('from "@openelement/element"');
});

test.each([
  ['spread arguments', `onClick={() => emit(..."x")}`],
  ['too few arguments', `onClick={() => emit()}`],
  ['too many arguments', `onClick={() => emit('a', 'b', {}, 'extra')}`],
  ['a value reference', `onClick={() => { const fn = emit; fn('a'); }}`],
])('invalid emit usage is refused with a clear compile-time diagnostic: %s', (_, body) => {
  let caught: unknown;
  try {
    compile(`
import { emit } from '@openelement/element';
export const openElement = ({ root: 'light' });
export default function EmitCard() {
  return <button type="button" ${body}>Emit</button>;
}
`);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(CompiledElementError);
  const diagnostic = (caught as CompiledElementError).diagnostics[0]!;
  expect(diagnostic.message).toContain('[OEIR_EXPRESSION_INVALID]');
  expect(diagnostic.message).toContain('emit');
  if (body.includes('...')) expect(diagnostic.message).toContain('spread');
  else if (body.includes('emit()') || body.includes("'extra'")) {
    expect(diagnostic.message).toContain('1 to 3 arguments');
  } else expect(diagnostic.message).toContain('called directly');
});

test('a setup value reference to emit is refused with a clear compile-time diagnostic', () => {
  let caught: unknown;
  try {
    compile(`
import { emit } from '@openelement/element';
export const openElement = ({ root: 'light' });
export default function EmitCard() {
  const fn = emit;
  return <button type="button" onClick={() => fn('a')}>Emit</button>;
}
`);
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(CompiledElementError);
  const diagnostic = (caught as CompiledElementError).diagnostics[0]!;
  expect(diagnostic.message).toContain('[OEIR_EXPRESSION_INVALID]');
  expect(diagnostic.message).toContain('emit');
  expect(diagnostic.message).toContain('called directly');
});

test('emit in a cross-module recipe module fails closed at compile time', () => {
  let caught: unknown;
  try {
    compileGeneratedRecipeModuleIfAdmitted(
      `import { emit } from '@openelement/element';
export function Child(props: { label: string }) {
  return <button onClick={() => emit('picked', props.label)}>{props.label}</button>;
}
`,
      '/proj/app/components/child.tsx',
      { recipeModule: { components: ['Child'] }, ...IN_BUILD_RECIPE_MODULE_OPTIONS },
    );
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(CompiledElementError);
  const diagnostic = (caught as CompiledElementError).diagnostics[0]!;
  expect(diagnostic.code).toBe('OEIR_GENERATED_ELEMENT_RECIPE_COMPONENT_UNSUPPORTED');
  expect(diagnostic.message).toContain('host-element operations');
  expect(diagnostic.message).toContain('emit');
});
