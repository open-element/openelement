/**
 * Top-level `effect(fn)` auto-scoping inside compiled components: lowered to a
 * connection-scoped connect registration (never SSR), while nested and plain
 * uses keep their existing behavior.
 */
import { expect, test } from 'vitest';
import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import type { GeneratedElementSite } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';

const FILE = '/proj/src/islands/effect-card.tsx';
const SITE: GeneratedElementSite = { tag: 'x-effect-card' };

function compile(source: string): string {
  const compiled = compileGeneratedElementIfAdmitted(source, FILE, { site: SITE });
  expect(compiled, 'the effect fixture must compile').not.toBeNull();
  return compiled!.code;
}

function functionBody(code: string, name: string): string {
  const start = code.indexOf(`function ${name}(`);
  if (start === -1) return '';
  let depth = 0;
  for (let index = start; index < code.length; index += 1) {
    if (code[index] === '{') depth += 1;
    else if (code[index] === '}' && --depth === 0) return code.slice(start, index + 1);
  }
  return code.slice(start);
}

const EFFECT_SOURCE = `
import { effect, signal } from '@openelement/element';
export const openElement = ({ root: 'light' });
export default function EffectCard() {
  const count = signal(0);
  effect(() => {
    globalThis.__oeEffectLog.push(count.value);
    return () => { globalThis.__oeEffectCleanup.push(count.value); };
  });
  return <button type="button" onClick={() => count.value++}>{count.value}</button>;
}
`;

test('top-level effect lowers into a connection-scoped connect wrapper and never enters SSR', () => {
  const code = compile(EFFECT_SOURCE);
  const factory = functionBody(code, '__oe_rootInstance');
  expect(factory).toMatch(/__oe_connect\.push\(\(\)\s*=>\s*\(effect\s*\(\s*\(\)\s*=>\s*\{/);
  expect(factory).toMatch(/return\s*\(\)\s*=>\s*\{/);
  // The runtime effect import is retained; the authored intrinsic call is
  // wrapped, not erased (unlike onConnect).
  expect(code).toContain('import { effect } from "@openelement/element";');
  const ssr = functionBody(code, 'EffectCard__ssr');
  expect(ssr).not.toContain('__oe_connect');
  expect(ssr).not.toContain('__oeEffectLog');
  expect(ssr).not.toContain('effect(');
});

test('effect inside onConnect keeps its existing callback body', () => {
  const code = compile(`
import { effect, onConnect } from '@openelement/element';
export const openElement = ({ root: 'light' });
export default function NestedEffect() {
  onConnect(() => effect(() => {
    globalThis.__nestedRuns += 1;
  }));
  return <p>nested</p>;
}
`);
  const factory = functionBody(code, '__oe_rootInstance');
  expect(factory).toMatch(/__oe_connect\.push\(\(\(\)\s*=>\s*effect\s*\(\s*\(\)\s*=>\s*\{/);
  expect(factory).not.toMatch(/__oe_connect\.push\(\(\)\s*=>\s*\(/);
});

test('a top-level effect with the wrong arity fails closed with the form diagnostic', () => {
  let thrown: unknown;
  try {
    compile(`
import { effect } from '@openelement/element';
export const openElement = ({ root: 'light' });
export default function BadEffect() {
  effect();
  return <p>bad</p>;
}
`);
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(CompiledElementError);
  expect((thrown as CompiledElementError).diagnostics[0]?.code).toBe('OEC9042');
});
