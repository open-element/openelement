/**
 * S4-02 — generated-name conflict handling has ONE implementation, and the
 * emitted-name facts are structured leaf metadata.
 *
 * Before this guard the conflict rule was re-implemented in five places:
 *
 * 1. the generated-element tail's inline `collisionNames` token scan,
 * 2. that stage's `identifierOccurs` / `exportsSsrFunction` text probes
 *    (`emit-support.ts`),
 * 3. the root retained-setup fixed-name check (`component-setup.ts`),
 * 4. the leaf retained-setup fixed-name check (`component-leaf-setup.ts`),
 * 5. the body-globals check in the leaf generator (`generate.ts`),
 *
 * plus a POST-EMIT string replace in the tail that deleted the compiler-owned
 * `ssrPropsSource` expression it had injected into the leaf text, so the token
 * scan would not flag its own reference.
 *
 * The rule now lives in `semantic-ir/generated-names.ts` (exact-name collision,
 * emitted-token collection, token/owned-name intersection). The leaf generator
 * reports the phase functions it wrote and the identifier tokens of its OWN
 * text (the injected `ssrPropsSource` subtracted) as return-only facts, so the
 * tail checks membership instead of re-deriving the generation.
 *
 * This file pins the single ownership structurally and the preserved
 * fail-closed behaviour behaviourally.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { GENERATED_ELEMENT_IMPORT_CLASSIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { generateLeafModule } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import {
  authoredNameCollision,
  collidingGeneratedNames,
  emittedIdentifierTokens,
} from '../../src/internal/compiler/semantic-ir/generated-names.ts';

const COMPILER_SRC = new URL('../../src/', import.meta.url);

function readCompilerSource(relative: string): string {
  return readFileSync(new URL(relative, COMPILER_SRC), 'utf8');
}

function allCompilerSources(): Array<{ file: string; text: string }> {
  const files: Array<{ file: string; text: string }> = [];
  const walk = (url: URL, prefix: string): void => {
    for (const entry of readdirSync(url, { withFileTypes: true })) {
      const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) walk(new URL(`${entry.name}/`, url), relative);
      else if (entry.name.endsWith('.ts')) {
        files.push({ file: relative, text: readFileSync(new URL(`${entry.name}`, url), 'utf8') });
      }
    }
  };
  walk(COMPILER_SRC, '');
  return files;
}

const SIDECAR =
  "import { defineIslandConfig } from '@openelement/router';\n" +
  'export const openElement = defineIslandConfig({\n' +
  "  tag: 's4-02',\n" +
  "  hydrate: 'load',\n" +
  "  root: 'shadow',\n" +
  "  properties: { label: { default: '' } },\n" +
  '});\n';

const SIMPLE_SOURCE = `${SIDECAR}export default function Root(props: { label: string }) {
  return <p>{props.label}</p>;
}
`;

/** The compiler-owned props-source expression the element lane injects. */
const INJECTED_PROPS_SOURCE = 'resolveGeneratedElementProps(__oeElementDescriptor, __oe_props)';

function leafModel() {
  const front = compileFunctionModule(SIMPLE_SOURCE, 'app/components/s4-02.tsx', {
    importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  });
  expect(front.diagnostics).toEqual([]);
  return front.module!;
}

describe('S4-02: generated-name collision handling has ONE owner', () => {
  test('the retired text probes and post-emit replace are gone from the emitter', () => {
    const support = readCompilerSource(
      'internal/compiler/semantic-ir/generated-element/emit-support.ts',
    );
    expect(support).not.toContain('identifierOccurs');
    expect(support).not.toContain('exportsSsrFunction');

    const emit = readCompilerSource('internal/compiler/semantic-ir/generated-element/emit.ts');
    expect(emit).not.toContain('identifierOccurs');
    expect(emit).not.toContain('exportsSsrFunction');
    // The post-emit string surgery (subtracting the source this stage injected)
    // is gone: the leaf reports its own tokens instead.
    expect(emit).not.toContain('replaceAll(directPropsSource');
    expect(emit).not.toContain('collisionText');
    expect(emit).toContain('collidingGeneratedNames(leaf.ownIdentifierTokens, collisionNames)');
  });

  test('the conflict primitives are declared exactly once and every site imports them', () => {
    const sources = allCompilerSources();
    for (const primitive of [
      'export function authoredNameCollision',
      'export function emittedIdentifierTokens',
      'export function collidingGeneratedNames',
    ]) {
      const declaring = sources
        .filter(({ text }) => text.includes(primitive))
        .map(({ file }) => file);
      expect(declaring, primitive).toEqual(['internal/compiler/semantic-ir/generated-names.ts']);
    }

    // The five former implementations now call the one rule (or read the one
    // token fact) instead of carrying their own copy.
    const setup = readCompilerSource(
      'internal/compiler/semantic-ir/generated-leaf/component-setup.ts',
    );
    expect(setup).toContain("from '../generated-names.ts'");
    expect(setup).toContain('authoredNameCollision(fixedNames, authoredNames)');

    const leafSetup = readCompilerSource(
      'internal/compiler/semantic-ir/generated-leaf/component-leaf-setup.ts',
    );
    expect(leafSetup).toContain("from '../generated-names.ts'");
    expect(leafSetup).toContain('authoredNameCollision(fixedNames, authoredNames)');

    const generate = readCompilerSource('internal/compiler/semantic-ir/generated-leaf/generate.ts');
    expect(generate).toContain("from '../generated-names.ts'");
    expect(generate).toContain('authoredNameCollision(');
    expect(generate).toContain('ownIdentifierTokens: emittedIdentifierTokens(');

    const emit = readCompilerSource('internal/compiler/semantic-ir/generated-element/emit.ts');
    expect(emit).toContain("from '../generated-names.ts'");
  });

  test('the collision rule keeps the conservative whole-token semantics', () => {
    // Exact spellings for authored-vs-owned sets.
    expect(authoredNameCollision(['__oeElementTag'], ['label', '__oeElementTag'])).toBe(
      '__oeElementTag',
    );
    expect(authoredNameCollision(['__oeElementTag'], ['__oeElementTagExtra'])).toBeUndefined();

    // Token form: `ProfileElement` must not hide inside `ProfileElementExtra`, a
    // digit-prefixed run is not the name, and a same-token occurrence inside a
    // string/comment still counts (module scope, conservative direction).
    expect(emittedIdentifierTokens('const ProfileElement = 1;').has('ProfileElement')).toBe(true);
    expect(emittedIdentifierTokens('const ProfileElementExtra = 1;').has('ProfileElement')).toBe(
      false,
    );
    expect(emittedIdentifierTokens('const 123__oeTag = 1;').has('__oeTag')).toBe(false);
    expect(emittedIdentifierTokens('const s = "__oeTag";').has('__oeTag')).toBe(true);
    expect(
      collidingGeneratedNames(emittedIdentifierTokens('x __oeA y'), ['__oeA', '__oeB']),
    ).toEqual(['__oeA']);
  });
});

describe('S4-02: the leaf reports its own identifier tokens', () => {
  test('the injected props-source expression is not part of the leaf OWN tokens', () => {
    const leaf = generateLeafModule(leafModel(), {
      rootInstance: 'Root',
      ssrPropsSource: INJECTED_PROPS_SOURCE,
    });
    expect(leaf.diagnostics).toEqual([]);
    // The source IS part of the emitted bytes (the root SSR producer binds it)…
    expect(leaf.module).toContain(INJECTED_PROPS_SOURCE);
    // …but it is the CALLER's compiler-owned source, not a name this emission
    // introduced, so the tail's collision list must not see it.
    expect(leaf.ownIdentifierTokens.has('resolveGeneratedElementProps')).toBe(false);
    expect(leaf.ownIdentifierTokens.has('__oeElementDescriptor')).toBe(false);
    expect(collidingGeneratedNames(leaf.ownIdentifierTokens, ['__oeElementDescriptor'])).toEqual(
      [],
    );
  });

  test('tokens the leaf really wrote stay visible to the collision check', () => {
    const leaf = generateLeafModule(leafModel());
    expect(leaf.diagnostics).toEqual([]);
    // The generated component/phase names are this emission's own text.
    expect(leaf.ownIdentifierTokens.has('Root__mount')).toBe(true);
    expect(leaf.ownIdentifierTokens.has('Root__claim')).toBe(true);
    expect(collidingGeneratedNames(leaf.ownIdentifierTokens, ['Root__mount'])).toEqual([
      'Root__mount',
    ]);
  });

  test('a collision is still refused end to end with the same coded diagnostic', () => {
    // `__oeElementTag` is a tail identifier; a component that mentions it fails
    // closed through the generated-element lane (the pre-fix behaviour).
    try {
      compileGeneratedElementIfAdmitted(
        `${SIDECAR}export default function Root(__oeElementTag: { label: string }) {
  return <p>{__oeElementTag.label}</p>;
}
`,
        'app/components/s4-02-collision.tsx',
        { site: { tag: 's4-02', root: 'shadow' } },
      );
      expect.unreachable('the generated-element lane must refuse the collision');
    } catch (error) {
      const diagnostics = (error as { diagnostics?: Array<{ code: string; message: string }> })
        .diagnostics;
      expect(error).toBeInstanceOf(CompiledElementError);
      expect(diagnostics?.map(({ code }) => code)).toContain(
        'OEIR_GENERATED_ELEMENT_NAME_COLLISION',
      );
      expect(
        diagnostics?.find(({ code }) => code === 'OEIR_GENERATED_ELEMENT_NAME_COLLISION')?.message,
      ).toContain('__oeElementTag');
    }
  });
});
