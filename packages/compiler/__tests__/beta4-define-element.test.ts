/**
 * ADR-0207 §6 (B4-04/B4-12b): the narrowed Layer-2 `defineElement` contract —
 * `hydrate` default strategy, deprecated `root`/`formAssociated` compatibility,
 * native `<template shadowrootmode>` roots, and the explicit-tag rule for
 * published component packages.
 */
import { expect, test } from 'vitest';
import {
  DEFINED_ELEMENT_DIAGNOSTIC,
  definedElementSite,
  finalizeDefinedElementModule,
  normalizeDefinedElement,
  normalizeZeroConfigStandaloneComponent,
} from '../src/internal/compiler/defined-element.ts';
import { CompiledElementError } from '../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { compileGeneratedElementIfAdmitted } from '../src/internal/compiler/semantic-ir/generated-element/compile.ts';

const FILE = 'src/counter.tsx';

test('defineElement accepts hydrate, props reflection and a native shadowrootmode root', () => {
  const source = `
import { defineElement, signal } from '@openelement/element';
function Counter({ label = 'count' }: { label?: string }) {
  const count = signal(0);
  return (
    <template shadowrootmode="open">
      <button type="button" onClick={() => count.value++}>{label}: {count.value}</button>
    </template>
  );
}
export default defineElement(Counter, {
  tag: 'acme-counter',
  hydrate: 'visible',
  props: { label: { reflect: true } },
});
`;
  const definition = normalizeDefinedElement(source, FILE);
  expect(definition).not.toBeNull();
  expect(definition).toMatchObject({
    tag: 'acme-counter',
    root: 'shadow',
    hydrate: 'visible',
  });
  expect(definition!.source).toContain('"hydrate":"visible"');
  expect(definition!.source).toContain('"root":"shadow"');
  expect(definedElementSite(definition!)).toMatchObject({
    tag: 'acme-counter',
    root: 'shadow',
    standalone: true,
  });
  const compiled = compileGeneratedElementIfAdmitted(definition!.source, FILE, {
    site: definedElementSite(definition!),
  });
  expect(compiled).not.toBeNull();
  expect(compiled!.code).toMatch(/root: "(?:open|shadow-open)",/);
  expect(compiled!.code).toMatch(
    /\{ name: "label", attribute: "label", type: "string", reflect: true, default: [^}]+\},/,
  );
  const finalized = finalizeDefinedElementModule({
    definition: definition!,
    generatedCode: compiled!.code,
  });
  expect(finalized.code).toContain('customElements.define("acme-counter"');
});

test('deprecated root and formAssociated remain accepted during the Beta 4 window', () => {
  const source = `
import { defineElement } from '@openelement/element';
function Legacy() { return <p>legacy</p>; }
export default defineElement(Legacy, {
  tag: 'legacy-widget',
  root: 'closed',
  formAssociated: true,
});
`;
  const definition = normalizeDefinedElement(source, FILE);
  expect(definition).toMatchObject({ tag: 'legacy-widget', root: 'closed' });
  const compiled = compileGeneratedElementIfAdmitted(definition!.source, FILE, {
    site: definedElementSite(definition!),
  });
  expect(compiled!.code).toContain('root: "closed"');
  expect(compiled!.code).toContain('formAssociated: true');
});

test('a published component package module requires an explicit tag with code, loc, reason and fix', () => {
  const source = `
import { defineElement, signal } from '@openelement/element';
function Counter() {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>{count.value}</button>;
}
export default defineElement(Counter, { hydrate: 'visible' });
`;
  let thrown: unknown;
  try {
    normalizeDefinedElement(source, FILE, { requireTag: true });
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(CompiledElementError);
  const diagnostic = (thrown as CompiledElementError).diagnostics[0]!;
  expect(diagnostic).toMatchObject({
    code: DEFINED_ELEMENT_DIAGNOSTIC.TAG_REQUIRED,
    loc: { file: FILE, line: 7 },
    reason: expect.stringContaining('explicit public tag'),
    fix: expect.stringContaining('tag'),
  });
  expect(diagnostic.line).toBeGreaterThan(0);
  expect(diagnostic.character).toBeGreaterThan(0);
});

test('zero-config standalone admission derives deterministic tags only for live components', () => {
  const live = normalizeZeroConfigStandaloneComponent(
    `import { signal } from '@openelement/element';
export default function Counter() { const n = signal(0); return <button onClick={() => n.value++}>{n.value}</button>; }
`,
    'src/counter.tsx',
  );
  expect(live).toMatchObject({ tag: 'oe-counter', root: 'light' });
  const staticComponent = normalizeZeroConfigStandaloneComponent(
    `export default function Card() { return <article>static</article>; }`,
    'src/card.tsx',
  );
  expect(staticComponent).toBeNull();
  const sidecar = normalizeZeroConfigStandaloneComponent(
    `import { signal } from '@openelement/element';
export const openElement = { root: 'shadow' };
export default function Legacy() { const n = signal(0); return <p>{n.value}</p>; }
`,
    'src/legacy.tsx',
  );
  expect(sidecar).toBeNull();
});
