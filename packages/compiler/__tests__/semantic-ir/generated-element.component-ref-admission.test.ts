/**
 * The component-reference prop admission, pinned on both compile lanes.
 *
 * The admission has ONE owner: `admitComponentRefProps`
 * (generated-leaf/component-ref-props.ts). `emitComponentRefProps` (the mount,
 * claim and cross-module SSR prop records) and the module-local SSR reference
 * (`emitSsrComponentRef`, generated-leaf/server-component.ts) both call it. It
 * skips `key`, refuses a prop named `children` with
 * `OEIR_LEAF_UNSUPPORTED_COMPONENT`, and sends every other prop through
 * `componentPropAdmitted` (`OEIR_LEAF_UNSUPPORTED_ATTRIBUTE`). A refusal does
 * not stop the loop, and every diagnostic carries the reference's own span.
 *
 * What a compile can observe (measured, not assumed):
 *
 * - A refused reference surfaces exactly ONE diagnostic. The mount phase runs
 *   first and its refusal stops the claim and SSR phases, so the reported
 *   diagnostic is always the mount phase's. The SSR call site's refusal is
 *   never reported through these entries; the positive controls are the rows
 *   that execute the SSR call, in its admitting branch.
 * - A static attribute whose name passes the name pattern is an ordinary prop:
 *   `class="box"` is admitted. Only a dynamic attribute has a channel to refuse.
 * - On the recipe lane a `children` prop value never reaches the admission. The
 *   claimability walk (or, for a JSX value, the recipe-shape gate) refuses the
 *   export first, so that lane pins the channel refusal and those shadows.
 */

import { describe, expect, test } from 'vitest';
import {
  CompiledElementError,
  type ElementCompilerDiagnostic,
} from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import {
  compileGeneratedElementCrossModuleIfAdmitted,
  compileGeneratedElementIfAdmitted,
} from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { compileGeneratedRecipeModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/recipe-module.ts';
import type { GeneratedComponentModuleResolver } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';

const FILE = '/proj/app/islands/root.tsx';
const CHILD_MODULE_ID = 'app/islands/child.tsx';

/** The children-prop refusal, verbatim (the tag is the referenced component). */
const CHILDREN_PROP =
  "'children' on component '<Frame>' must be authored as JSX children, not a prop value: " +
  'it is the recipe projection channel (JSX value model §4.4)';
/** The dynamic class-channel refusal, verbatim. */
const CLASS_CHANNEL =
  "prop channel 'class' on component '<Frame>' is outside the M06b1 slice " +
  '(class/style/innerHTML/event/ref stay refused)';
/** The recipe entry's claimability refusal, verbatim. */
const NOT_CLAIMABLE =
  "export 'Root' is not claimable (its markup cannot adopt server bytes), " +
  'so the parent could neither claim nor SSR it in this slice';
/** The recipe entry's recipe-shape refusal, verbatim. */
const REUSABLE_JSX_VALUE =
  "export 'Root' is outside the B2 cross-module component slice: it declares a reusable JSX value; " +
  'recipe definitions inside a composed child are outside the B2 slice';

const SIDECAR = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ root: 'light', ssr: true, properties: { label: { default: '' } } });
`;

/** A same-module child that does NOT project `props.children`. */
const FRAME = `function Frame(props: { label: string }) {
  return <p class="frame">{props.label}</p>;
}
`;

/**
 * Compile and return the diagnostics the compile threw. A compile that does not
 * refuse fails the test: no case here may pass by skipping its refusal.
 */
function refusals(compile: () => unknown): ElementCompilerDiagnostic[] {
  try {
    compile();
  } catch (error) {
    expect(error).toBeInstanceOf(CompiledElementError);
    return (error as CompiledElementError).diagnostics;
  }
  throw new Error('the compile must refuse this module');
}

/** The authored position of one exact substring: offsets plus 1-based line and column. */
function positionOf(
  source: string,
  needle: string,
): {
  readonly start: number;
  readonly end: number;
  readonly line: number;
  readonly character: number;
} {
  const start = source.indexOf(needle);
  if (start < 0) throw new Error(`not authored: ${needle}`);
  return {
    start,
    end: start + needle.length,
    line: source.slice(0, start).split('\n').length,
    character: start - source.lastIndexOf('\n', start),
  };
}

/** The one diagnostic the admission loop reports for `reference`: the reference's own span. */
function refusalAt(source: string, reference: string, code: string, message: string) {
  const { start, end, line, character } = positionOf(source, reference);
  return { code, message, file: FILE, line, character, start, end };
}

function codeOf(compiled: unknown): string {
  expect(compiled).not.toBeNull();
  return (compiled as { readonly code: string }).code;
}

/** Every per-read child props record in the module, in emission order (mount, claim, SSR). */
function childPropsRecords(code: string): string[][] {
  return [...code.matchAll(/__oe_childProps\d+ = \{([^}]*)\}/g)].map((match) =>
    (match[1] ?? '')
      .split('\n')
      .map((member) => member.trim())
      .filter((member) => member !== ''),
  );
}

/** An admitted module-local reference is called in mount, claim and SSR, each with its own record. */
function expectAdmittedInEveryPhase(code: string): void {
  expect(code).toMatch(
    /__oe_childNodes\d+ = Frame__mount\(__oe_childScope\d+, __oe_childProps\d+, __oe_childHost\d+\);/,
  );
  expect(code).toMatch(
    /__oe_childNodes\d+ = Frame__claim\(__oe_childScope\d+, __oe_childProps\d+, __oe_childHost\d+, [^)]+\);/,
  );
  expect(code).toMatch(/__oe_out\d+\.push\(Frame__ssr\(__oe_childProps\d+, __oe_host\)\);/);
}

function islandSource(jsx: string): string {
  return `${SIDECAR}${FRAME}export default function Root(props: { label: string }) {
  return <main class="root">${jsx}</main>;
}
`;
}

function islandCrossSource(jsx: string): string {
  return `${SIDECAR}import { Frame } from './child.tsx';
export default function Root(props: { label: string }) {
  return <main class="root">${jsx}</main>;
}
`;
}

function recipeSource(jsx: string): string {
  return `${FRAME}export function Root(props: { label: string }) {
  return <main class="root">${jsx}</main>;
}
`;
}

function compileIsland(source: string): unknown {
  return compileGeneratedElementIfAdmitted(source, FILE, { site: { tag: 'x-root' } });
}

function compileRecipe(source: string): unknown {
  // The in-build recipe policy. Without `crossModuleChildren` a same-module
  // component reference is outside the recipe-shape grammar altogether.
  return compileGeneratedRecipeModuleIfAdmitted(source, FILE, {
    recipeModule: { components: ['Root'] },
    crossModuleChildren: true,
  });
}

interface Lane {
  readonly source: (jsx: string) => string;
  readonly compile: (source: string) => unknown;
}

/**
 * The cases both lanes answer identically through `componentPropAdmitted`.
 * Each admitted compile builds one props record per phase: mount, claim, SSR.
 */
function channelCases(lane: Lane): void {
  test('A2: a static class attribute is an admitted prop: no diagnostic, a class member in every phase', () => {
    const code = codeOf(lane.compile(lane.source('<Frame class="box" />')));
    expect(childPropsRecords(code)).toEqual([
      ['class: "box",'],
      ['class: "box",'],
      ['class: "box",'],
    ]);
  });

  test('A2: a dynamic class attribute is refused by the prop channel admission', () => {
    const reference = '<Frame class={props.label} />';
    const source = lane.source(reference);
    expect(refusals(() => lane.compile(source))).toEqual([
      refusalAt(source, reference, 'OEIR_LEAF_UNSUPPORTED_ATTRIBUTE', CLASS_CHANNEL),
    ]);
  });

  test('A3: a key attribute is consumed before admission: no diagnostic and no key member', () => {
    const code = codeOf(lane.compile(lane.source('<Frame key="k" label="x" />')));
    expect(childPropsRecords(code)).toEqual([['label: "x",'], ['label: "x",'], ['label: "x",']]);
  });
}

describe('island lane: a module-local component reference (compileGeneratedElementIfAdmitted)', () => {
  channelCases({ source: islandSource, compile: compileIsland });

  test('A1: a children prop value is refused with exactly one diagnostic, whatever the value form', () => {
    for (const reference of [
      '<Frame label="x" children={<b>child</b>} />',
      '<Frame label="x" children="child" />',
      '<Frame label="x" children={props.label} />',
    ]) {
      const source = islandSource(reference);
      expect(refusals(() => compileIsland(source))).toEqual([
        refusalAt(source, reference, 'OEIR_LEAF_UNSUPPORTED_COMPONENT', CHILDREN_PROP),
      ]);
    }
  });

  test('A4: the loop continues after a refusal: children AND the class channel are both reported', () => {
    const reference = '<Frame children={<b>x</b>} class={props.label} />';
    const source = islandSource(reference);
    expect(refusals(() => compileIsland(source))).toEqual([
      refusalAt(source, reference, 'OEIR_LEAF_UNSUPPORTED_COMPONENT', CHILDREN_PROP),
      refusalAt(source, reference, 'OEIR_LEAF_UNSUPPORTED_ATTRIBUTE', CLASS_CHANNEL),
    ]);
  });

  test('A5: the diagnostic sits on the reference, not on the attribute or the root element', () => {
    const source = islandSource('<Frame label="x" children={<b>child</b>} />');
    const [diagnostic] = refusals(() => compileIsland(source));
    // Layout: the sidecar is lines 1-2, Frame lines 3-5 and the default export line 6;
    // `  return <main class="root">` puts `<Frame` at line 7, column 29.
    expect(diagnostic).toMatchObject({ file: FILE, line: 7, character: 29 });
    expect(diagnostic?.character).not.toBe(positionOf(source, 'children=').character);
  });

  test('A6: positive control: an admitted reference with JSX children is compiled into every phase', () => {
    // The plain Frame ignores the JSX children; the reference itself is admitted.
    expectAdmittedInEveryPhase(
      codeOf(compileIsland(islandSource('<Frame label="x"><b>child</b></Frame>'))),
    );
  });

  test('A7: a static prop name outside the name pattern is refused by name; a hyphenated name is admitted', () => {
    for (const name of ['\u00e9', '$x']) {
      const reference = `<Frame ${name}="x" />`;
      const source = islandSource(reference);
      expect(refusals(() => compileIsland(source))).toEqual([
        refusalAt(
          source,
          reference,
          'OEIR_LEAF_UNSUPPORTED_ATTRIBUTE',
          `prop name '${name}' on component '<Frame>' is invalid`,
        ),
      ]);
    }
    const code = codeOf(compileIsland(islandSource('<Frame a-b="x" />')));
    expect(childPropsRecords(code)).toEqual([['"a-b": "x",'], ['"a-b": "x",'], ['"a-b": "x",']]);
  });
});

describe('island lane: an imported component reference (compileGeneratedElementCrossModuleIfAdmitted)', () => {
  // No children fact: the resolver states what the child exports, nothing about projection.
  const frameResolver: GeneratedComponentModuleResolver = (specifier) =>
    specifier === './child.tsx' ? { moduleId: CHILD_MODULE_ID, components: ['Frame'] } : null;

  test('A1: a children prop value on an imported Frame is refused with exactly one diagnostic at the authored tag', () => {
    const reference = '<Frame label="x" children={<b>child</b>} />';
    const source = islandCrossSource(reference);
    expect(
      refusals(() =>
        compileGeneratedElementCrossModuleIfAdmitted(source, FILE, {
          site: { tag: 'x-root' },
          componentModules: frameResolver,
        }),
      ),
    ).toEqual([refusalAt(source, reference, 'OEIR_LEAF_UNSUPPORTED_COMPONENT', CHILDREN_PROP)]);
  });
});

/** The recipe entry's one diagnostic for an export it refuses before emission (the export's own span). */
function exportRefusal(message: string) {
  return expect.objectContaining({
    code: 'OEIR_GENERATED_ELEMENT_RECIPE_COMPONENT_UNSUPPORTED',
    message,
    file: FILE,
    line: 4,
    character: 1,
  });
}

describe('recipe lane: a module-local component reference (compileGeneratedRecipeModuleIfAdmitted)', () => {
  channelCases({ source: recipeSource, compile: compileRecipe });

  test('A5: the diagnostic sits on the reference, not on the export or the root element', () => {
    const source = recipeSource('<Frame class={props.label} />');
    const [diagnostic] = refusals(() => compileRecipe(source));
    // Layout: Frame is lines 1-3 and the export line 4;
    // `  return <main class="root">` puts `<Frame` at line 5, column 29.
    expect(diagnostic).toMatchObject({ file: FILE, line: 5, character: 29 });
  });

  test('A6: positive control: an admitted reference is compiled into every phase', () => {
    expectAdmittedInEveryPhase(codeOf(compileRecipe(recipeSource('<Frame label="x" />'))));
  });

  test('A1/A4/A7: a children prop value or an invalid prop name never reaches the loop: the export is not claimable', () => {
    for (const jsx of [
      '<Frame label="x" children="child" />',
      '<Frame label="x" children={props.label} />',
      '<Frame children="x" class={props.label} />',
      '<Frame \u00e9="x" />',
      '<Frame $x="x" />',
    ]) {
      expect(refusals(() => compileRecipe(recipeSource(jsx)))).toEqual([
        exportRefusal(NOT_CLAIMABLE),
      ]);
    }
  });

  test('A1/A6: a JSX-valued prop or JSX children is refused by the recipe-shape gate before any emission', () => {
    for (const jsx of [
      '<Frame label="x" children={<b>child</b>} />',
      '<Frame label="x"><b>child</b></Frame>',
    ]) {
      expect(refusals(() => compileRecipe(recipeSource(jsx)))).toEqual([
        exportRefusal(REUSABLE_JSX_VALUE),
      ]);
    }
  });
});
