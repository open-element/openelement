/**
 * S4-03 — the recipe lane reads the leaf's phase presence as a STRUCTURED FACT,
 * never by probing generated text.
 *
 * Before this fix `generated-element/recipe-module.ts` decided whether a child
 * module had the phase entry points its frozen recipe entry names with three
 * text probes:
 *
 *   leaf.module.includes(`function ${component.name}__mount(`)
 *   leaf.module.includes(`function ${component.name}__claim(`)
 *   leaf.module.includes(`export function ${component.name}__ssr(`)
 *
 * Text probing is a second authority over bytes the leaf generator just
 * produced, and it had no way to answer "what did the emission decide?" — the
 * predicate only works while the emission spelling happens to stay in sync.
 *
 * `GeneratedLeafModule.phases` now reports the phase entry point name each
 * component's emission actually wrote (from the same decisions that wrote the
 * declarations, like the existing `rootInstanceFactory` metadata), and
 * `assertRecipePhaseFunctions` enforces the frozen-entry invariant from it.
 * This file pins the fact, the invariant and the retired probe.
 *
 * Verification repair (S4-03 defect): the invariant's SSR leg is asserted for
 * every entry shape — a shadow entry naming `<Name>__ssr` while the leaf
 * reported no producer, a wrong producer spelling, and a component ABSENT from
 * the fact map all fail closed — and the generated-element tail's host-wrapper
 * decision is pinned to the same name-strict fact read, because
 * `leaf.phases.get(root)?.ssr !== null` answered `undefined !== null` = true
 * (fail OPEN) for a missing entry.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { compileFunctionModule } from '../../src/internal/compiler/semantic-core/function-frontend.ts';
import { compileGeneratedRecipeModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/recipe-module.ts';
import { assertRecipePhaseFunctions } from '../../src/internal/compiler/semantic-ir/generated-element/recipe-module.ts';
import { GENERATED_ELEMENT_IMPORT_CLASSIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { generateLeafModule } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';

const CHILD_FILE = '/proj/app/islands/child.tsx';
const CHILD_SOURCE = `export function Child(props) {
  return <p class="child">{props.label}</p>;
}
`;

function generateChild(options: { omitSsr?: boolean } = {}) {
  const front = compileFunctionModule(CHILD_SOURCE, CHILD_FILE, {
    importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  });
  expect(front.diagnostics).toEqual([]);
  const leaf = generateLeafModule(front.module!, {
    forceSharedClaimCursor: true,
    ...(options.omitSsr === true ? { omitSsr: true } : {}),
  });
  expect(leaf.diagnostics).toEqual([]);
  return leaf;
}

describe('S4-03: the recipe lane reads structured phase facts', () => {
  test('the retired text probe is gone; the lane reads the leaf phase facts', () => {
    const recipeModule = readFileSync(
      new URL(
        '../../src/internal/compiler/semantic-ir/generated-element/recipe-module.ts',
        import.meta.url,
      ),
      'utf8',
    );
    expect(recipeModule).not.toContain('.includes(`function ');
    expect(recipeModule).not.toContain('__mount(`)');
    expect(recipeModule).not.toContain('leaf.module.includes');
    expect(recipeModule).toContain(
      'assertRecipePhaseFunctions({ id, component, phases: leaf.phases, omitSsr })',
    );
  });

  test('the facts agree with the emitted bytes across the producer shapes', () => {
    // Equivalence over the shapes the lane emits: `phases.ssr` is non-null
    // exactly when the module declares the exported producer, and mount/claim
    // are non-null exactly when their declarations exist. This is the
    // fact-vs-bytes check the retired text probe used to answer for itself.
    const shapes: Record<string, string> = {
      simple: 'export function A(props) { return <p>{props.label}</p>; }',
      condition:
        'export function A(props) { return <div>{props.on ? <b>{props.label}</b> : <i>{props.label}</i>}</div>; }',
      list: 'export function A(props) { return <ul>{props.items.map((item) => <li key={item}>{item}</li>)}</ul>; }',
      recipe: 'export function A() { const x = <b>hi</b>; return <div>{x}</div>; }',
      children: 'export function A(props) { return <div>{props.children}</div>; }',
    };
    for (const [name, source] of Object.entries(shapes)) {
      const front = compileFunctionModule(source, `/proj/phase-${name}.tsx`, {
        importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
      });
      expect(front.module, name).not.toBeNull();
      const leaf = generateLeafModule(front.module!, { forceSharedClaimCursor: true });
      expect(leaf.diagnostics, name).toEqual([]);
      const phases = leaf.phases.get('A');
      expect(phases, name).toEqual({
        mount: 'A__mount',
        claim: 'A__claim',
        ssr: leaf.module!.match(/^export function A__ssr\(/m) ? 'A__ssr' : null,
      });
      expect(leaf.module!.match(/^function A__mount\(/m), name).not.toBeNull();
      expect(leaf.module!.match(/^function A__claim\(/m), name).not.toBeNull();
    }
  });

  test('generateLeafModule reports the phase entry points it wrote', () => {
    const leaf = generateChild();
    expect(leaf.phases.get('Child')).toEqual({
      mount: 'Child__mount',
      claim: 'Child__claim',
      ssr: 'Child__ssr',
    });
    // Equivalence: every reported name is a declaration of the emitted bytes —
    // exactly once — and the facts do not invent a phase.
    for (const name of ['Child__mount', 'Child__claim']) {
      expect(leaf.module!.match(new RegExp(`^function ${name}\\(`, 'gm'))).toHaveLength(1);
    }
    expect(leaf.module!.match(/^export function Child__ssr\(/gm)).toHaveLength(1);
  });

  test('omitSsr reports ssr: null and emits no producer', () => {
    const leaf = generateChild({ omitSsr: true });
    expect(leaf.phases.get('Child')).toEqual({
      mount: 'Child__mount',
      claim: 'Child__claim',
      ssr: null,
    });
    expect(leaf.module!.match(/Child__ssr/g)).toBeNull();
  });

  test('a refused module reports no phase facts', () => {
    // A component-reference cycle is the module-level admission refusal: no
    // bytes exist, so no phase fact and no identifier token exist either.
    const front = compileFunctionModule(
      'export function A() { return <B />; }\nexport function B() { return <A />; }\n',
      '/proj/cycle.tsx',
      { importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER },
    );
    expect(front.diagnostics).toEqual([]);
    expect(front.module).not.toBeNull();
    const leaf = generateLeafModule(front.module!);
    expect(leaf.module).toBeNull();
    expect(leaf.phases.size).toBe(0);
    expect(leaf.ownIdentifierTokens.size).toBe(0);
  });

  test('the frozen-entry invariant passes on the real facts and fails closed on a missing phase', () => {
    const leaf = generateChild();
    const component = leafModel();
    // The real facts satisfy the invariant for both the SSR and client-only
    // entry shapes.
    expect(() =>
      assertRecipePhaseFunctions({
        id: 's4-03',
        component,
        phases: leaf.phases,
        omitSsr: false,
      }),
    ).not.toThrow();
    expect(() =>
      assertRecipePhaseFunctions({
        id: 's4-03',
        component,
        phases: generateChild({ omitSsr: true }).phases,
        omitSsr: true,
      }),
    ).not.toThrow();

    // A component whose leaf emitted no claim is refused with the same coded,
    // source-located diagnostic the text probe raised.
    const noClaim = new Map([['Child', { mount: 'Child__mount', claim: null, ssr: 'Child__ssr' }]]);
    try {
      assertRecipePhaseFunctions({ id: 's4-03', component, phases: noClaim, omitSsr: false });
      expect.unreachable('a missing claim phase must fail closed');
    } catch (error) {
      expect(error).toBeInstanceOf(CompiledElementError);
      const diagnostics = (error as CompiledElementError).diagnostics;
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]!.code).toBe('OEIR_GENERATED_ELEMENT_RECIPE_COMPONENT_UNSUPPORTED');
      expect(diagnostics[0]!.message).toContain('did not emit the mount/claim/SSR phase functions');
    }

    // A wrong spelling is a missing declaration too: the frozen entry would
    // reference a symbol the module does not declare.
    const wrongName = new Map([
      ['Child', { mount: 'Other__mount', claim: 'Child__claim', ssr: 'Child__ssr' }],
    ]);
    expect(() =>
      assertRecipePhaseFunctions({ id: 's4-03', component, phases: wrongName, omitSsr: false }),
    ).toThrow(CompiledElementError);

    // S4-03 verification defect repair: the SSR leg is a named phase too. A
    // shadow entry that names `<Name>__ssr` while the leaf reported no producer
    // (`ssr: null`) is exactly the bundler missing-export shape the invariant
    // exists to refuse, and the guard used to assert only the claim leg.
    const noSsr = new Map([['Child', { mount: 'Child__mount', claim: 'Child__claim', ssr: null }]]);
    try {
      assertRecipePhaseFunctions({ id: 's4-03', component, phases: noSsr, omitSsr: false });
      expect.unreachable('an SSR-naming entry with no emitted producer must fail closed');
    } catch (error) {
      expect(error).toBeInstanceOf(CompiledElementError);
      const diagnostics = (error as CompiledElementError).diagnostics;
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]!.code).toBe('OEIR_GENERATED_ELEMENT_RECIPE_COMPONENT_UNSUPPORTED');
    }

    // A wrong producer spelling is a missing declaration too (the entry would
    // reference a symbol the module does not declare).
    const wrongSsr = new Map([
      ['Child', { mount: 'Child__mount', claim: 'Child__claim', ssr: 'Other__ssr' }],
    ]);
    expect(() =>
      assertRecipePhaseFunctions({ id: 's4-03', component, phases: wrongSsr, omitSsr: false }),
    ).toThrow(CompiledElementError);

    // A component absent from the fact map is a missing declaration as well: no
    // phase fact records a declaration, so the invariant must refuse. The retired
    // text probe was fail-closed on this shape; the structured read stays so.
    expect(() =>
      assertRecipePhaseFunctions({ id: 's4-03', component, phases: new Map(), omitSsr: false }),
    ).toThrow(CompiledElementError);

    // A client-only entry does not name the producer, so an absent ssr is fine.
    expect(() =>
      assertRecipePhaseFunctions({
        id: 's4-03',
        component,
        phases: new Map([['Child', { mount: 'Child__mount', claim: 'Child__claim', ssr: null }]]),
        omitSsr: true,
      }),
    ).not.toThrow();
  });

  test('the emitter tail reads the phase fact fail-closed, never a null-check fallback', () => {
    // S4-03 verification defect repair: the host-wrapper decision in the
    // generated-element tail reads the SAME phase fact. Its comparison must be
    // name-strict — a missing entry means "no declaration", while the former
    // `?.ssr !== null` spelling answered `undefined !== null` = true and was
    // fail-OPEN (it would have appended a wrapper referencing a symbol that does
    // not exist). The retired spelling must not come back.
    const emitSource = readFileSync(
      new URL('../../src/internal/compiler/semantic-ir/generated-element/emit.ts', import.meta.url),
      'utf8',
    );
    expect(emitSource).toContain('const rootPhases = leaf.phases.get(rootName);');
    expect(emitSource).toContain('rootPhases?.ssr === names.ssrProducer');
    expect(emitSource).not.toContain('leaf.phases.get(rootName)?.ssr !== null');
  });

  test('the real recipe lane names exactly the reported phase functions', () => {
    const leaf = generateChild();
    const recipe = compileGeneratedRecipeModuleIfAdmitted(CHILD_SOURCE, CHILD_FILE, {
      recipeModule: { components: ['Child'] },
    });
    expect(recipe).not.toBeNull();
    const phases = leaf.phases.get('Child')!;
    expect(recipe!.components).toEqual([{ name: 'Child', entryName: '__oe_component_Child' }]);
    expect(recipe!.code).toContain(`  mount: ${phases.mount},`);
    expect(recipe!.code).toContain(`  ssr: ${phases.ssr},`);
    expect(recipe!.code.match(/^function Child__mount\(/gm)).toHaveLength(1);
  });
});

/** The compiled component model the invariant assertions borrow. */
function leafModel() {
  const front = compileFunctionModule(CHILD_SOURCE, CHILD_FILE, {
    importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  });
  return front.module!.components[0]!;
}
