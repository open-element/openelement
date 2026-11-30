/**
 * ADR-0186 D-3 — the consumer imports the DECLARED entry.
 *
 * A precompiled package's `componentManifest` row names the entry export the
 * package actually ships (`row.entry`), and the host parses/validates it. The
 * compiler must import THAT declared name; the `recipeEntryName` convention is
 * only the in-build lane's fallback (its host is the compiler's own emitter, so
 * the convention IS the declared name there).
 *
 * The additive `GeneratedComponentModuleFact.entries` is how a package host
 * carries the declared map without changing any existing host: absent = the
 * convention (every pre-I2 host keeps identical bytes), present = authoritative
 * for every export it names.
 */

import { expect, test } from 'vitest';
import { compileGeneratedElementCrossModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';

const file = 'app/islands/declared-entry.tsx';
const sidecar = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ root: 'shadow', ssr: true });
`;
const component = `import { Leaf } from '@acme/leaf-kit/leaf';
export default function Root() {
  return <div class="root"><Leaf label="hello" /></div>;
}`;

const PACKAGE_MODULE_ID = 'node_modules/@acme/leaf-kit/dist/leaf.js';

function compileWithFact(fact: {
  readonly moduleId: string;
  readonly components: readonly string[];
  readonly entries?: Readonly<Record<string, string>>;
}): string {
  const compiled = compileGeneratedElementCrossModuleIfAdmitted(sidecar + component, file, {
    site: { tag: 'declared-entry' },
    componentModules: (specifier) => (specifier === '@acme/leaf-kit/leaf' ? fact : null),
  });
  expect(compiled).not.toBeNull();
  return compiled!.code;
}

test('a declared entry map imports exactly the declared entry (ADR-0186 D-3)', () => {
  // The package declares a name that is NOT the convention: a consumer that
  // re-derived `__oe_component_Leaf` would emit an import the module lacks.
  const code = compileWithFact({
    moduleId: PACKAGE_MODULE_ID,
    components: ['Leaf'],
    entries: { Leaf: '__oe_component_Leaf_v2' },
  });
  expect(code).toContain(
    'import { __oe_component_Leaf_v2 as __oe_extComponent0 } from "@acme/leaf-kit/leaf";',
  );
  expect(code).not.toContain('__oe_component_Leaf as');
  expect(code).toMatch(/__oe_extComponent0\.mount\(/);
  expect(code).toMatch(/__oe_extComponent0\.claim\(/);
  expect(code).toMatch(/__oe_extComponent0\.ssr\(/);
});

test('a fact without a declared entry map keeps the convention derivation (existing hosts)', () => {
  // The in-build recipe lane's host IS the compiler's emitter, so the
  // convention is the declared name there. Every pre-I2 host answers this shape
  // and must keep byte-identical imports.
  const code = compileWithFact({
    moduleId: 'app/components/child.tsx',
    components: ['Leaf'],
  });
  expect(code).toContain(
    'import { __oe_component_Leaf as __oe_extComponent0 } from "@acme/leaf-kit/leaf";',
  );
});

test('an empty declared entry map still answers through the convention', () => {
  // Additive optional field: an older/serialized fact may carry an empty map.
  const code = compileWithFact({
    moduleId: PACKAGE_MODULE_ID,
    components: ['Leaf'],
    entries: {},
  });
  expect(code).toContain(
    'import { __oe_component_Leaf as __oe_extComponent0 } from "@acme/leaf-kit/leaf";',
  );
});
