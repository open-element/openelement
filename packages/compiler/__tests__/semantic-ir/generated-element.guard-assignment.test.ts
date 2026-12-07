import { expect, test } from 'vitest';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';

const tag = 'oe-guard-assignment';
const source = `
import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: '${tag}', root: 'light',
  properties: { active: { default: false }, fallback: { default: 'waiting' } },
});
function Probe(props: { active: boolean; fallback: string }) {
  let outer = 'outer';
  if (props.active) {
    let label = String('re');
    label += 'ady';
    return <button>{label}</button>;
  }
  return <p>{outer}:{props.fallback}</p>;
}
export default Probe;
`;

function compile(authored = source) {
  return compileGeneratedElementIfAdmitted(authored, 'app/islands/guard-assignment.tsx', {
    site: { tag },
  });
}

test('emits SSR and claim for a guarded lexical assignment', () => {
  const artifact = compile();
  expect(artifact?.lightSsr).toBe(true);
  expect(artifact?.code).toContain('Probe__claim');
});

test.each([
  [
    'write to an outer local',
    "label += 'ady';",
    "outer += 'ady';",
    'write the preceding guarded let',
  ],
  ['write to const', 'let label', 'const label', 'ExpressionStatement'],
  ['reactive initializer', "String('re')", 'props.fallback', 'requires snapshot inputs'],
  ['reactive assignment', "'ady'", 'props.fallback', 'requires snapshot inputs'],
  ['outer alias in assignment', "'ady'", 'outer', 'requires snapshot inputs'],
  ['nested assignment', "'ady'", "(outer += '!')", 'requires snapshot inputs'],
  [
    'handler capture',
    '<button>',
    '<button onClick={() => { label += "later"; }}>',
    'cannot be captured or written',
  ],
  ['render write', '{label}', "{(label += 'later')}", 'cannot be captured or written'],
  [
    'destructuring write',
    '{label}',
    "{([label] = ['later'], label)}",
    'cannot be captured or written',
  ],
  [
    'nonadjacent assignment',
    "label += 'ady';",
    "label += 'x'; const gap = 1; label += String(gap);",
    'cannot be captured or written',
  ],
])('keeps a source-located refusal for %s', (_kind, from, to, detail) => {
  expect(() => compile(source.replace(from, to))).toThrow(
    new RegExp(`guard-assignment\\.tsx:\\d+:\\d+ - error OEC9041: [^\\n]*${detail}`),
  );
});

test('emits a mutable continuation after a top-level early return', () => {
  const authored = source.replace(
    `  if (props.active) {
    let label = String('re');
    label += 'ady';
    return <button>{label}</button>;
  }
  return <p>{outer}:{props.fallback}</p>;`,
    `  if (!props.active) return <p>{outer}:{props.fallback}</p>;
  let label = String('re');
  label += 'ady';
  return <button>{label}</button>;`,
  );
  expect(compile(authored)?.lightSsr).toBe(true);
});

test('a non-returning conditional assignment is ordered setup before the JSX return', () => {
  const authored = `
export const openElement = { tag: '${tag}', hydrate: 'only', root: 'shadow', properties: { label: {} } };
export default function Probe(props: { label: string }) {
  let s = props.label;
  if (s === 'x') s = 'y';
  return <button>{s}</button>;
}`;
  const compiled = compile(authored);
  expect(compiled?.code).toMatch(
    /let s = [^;]+;[\s\S]*if \(\s*s\s+===\s+'x'\s*\)\s+s\s+=\s+'y'\s*;/,
  );
  expect(compiled?.code).toContain('createInstance: __oe_rootInstance');
});

test('a setup assignment cannot escape into an event callback', () => {
  const authored = `
export const openElement = { tag: '${tag}', root: 'shadow', properties: { label: {} } };
export default function Probe(props: { label: string }) {
  let s = props.label;
  if (s === 'x') s = 'y';
  return <button onClick={() => { s = 'later'; }}>{s}</button>;
}`;
  expect(() => compile(authored)).toThrow(
    'guard-assignment.tsx:6:35 - error OEC9041: a mutable setup snapshot cannot be written outside setup',
  );
});
