/**
 * Check diagnostics for imported children and nested recipes, including the
 * original resolver contract without a children fact.
 */

import { describe, expect, test } from 'vitest';
import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { compileGeneratedElementCrossModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { compileGeneratedRecipeModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/recipe-module.ts';
import { GENERATED_ELEMENT_DIAGNOSTIC } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';

const CHILD_FILE = '/proj/app/islands/child.tsx';
const CHILD_MODULE_ID = 'app/islands/child.tsx';
const MID_FILE = '/proj/app/islands/mid.tsx';
const GRAND_MODULE_ID = 'app/islands/grand.tsx';
const PARENT_FILE = '/proj/app/islands/root.tsx';

const SIDECAR = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ root: 'light', ssr: true, properties: { label: { default: '' } } });
`;

/** The slice's canonical children-projecting child. */
const CHILD_SOURCE = `export function Frame(props: { label: string }) {
  return <p class="frame">{props.label}<span class="slot">{props.children}</span></p>;
}
`;

const MID_SOURCE = `import { Leaf } from './grand.tsx';
export function Mid(props: { label: string }) {
  return <section class="mid"><Leaf label={props.label} /><b class="own">{props.label}</b></section>;
}
`;

const FRAME_FACT = {
  moduleId: CHILD_MODULE_ID,
  components: ['Frame'],
  children: ['Frame'],
};

function frameResolver(specifier: string) {
  return specifier === './child.tsx' ? FRAME_FACT : null;
}

describe('imported recipe children admission', () => {
  test.each([
    'function Frame(props) { return <g>{props.children}</g>; }',
    "import { Frame } from './child.tsx';",
  ])('a projection under SVG fails at compile time with %s', (frame) => {
    const source = `${SIDECAR}${frame}
export default function Root(props: { label: string }) {
  return <svg><Frame><circle /></Frame></svg>;
}`;
    expect(() =>
      compileGeneratedElementCrossModuleIfAdmitted(source, PARENT_FILE, {
        site: { tag: 'x-root' },
        componentModules: frameResolver,
      }),
    ).toThrow(/OEIR_LEAF_UNSUPPORTED_TEXT_CONTEXT.*props.children projection under <svg>/);
  });

  test('a children-less reference to a children-projecting child fails closed at the tag', () => {
    const source = `${SIDECAR}import { Frame } from './child.tsx';
export default function Root(props: { label: string }) {
  return <main class="root"><Frame label={props.label} /></main>;
}
`;
    try {
      compileGeneratedElementCrossModuleIfAdmitted(source, PARENT_FILE, {
        site: { tag: 'x-root' },
        componentModules: frameResolver,
      });
      expect.unreachable('the compile must refuse a children-less reference');
    } catch (error) {
      expect(error).toBeInstanceOf(CompiledElementError);
      const diagnostics = (error as CompiledElementError).diagnostics;
      expect(diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'OEIR_LEAF_MISSING_CHILDREN',
            file: PARENT_FILE,
            line: 5,
            message: expect.stringMatching(
              /projects props\.children but this reference passes no JSX children/,
            ),
          }),
        ]),
      );
    }
  });

  test('a host that states no children fact keeps the pre-children posture', () => {
    // Backward compatibility: a host answer without the `children` fact cannot
    // prove a projection exists, so it is not refused at the parent tag; the
    // child's runtime guard stays the fail-closed boundary.
    const source = `${SIDECAR}import { Frame } from './child.tsx';
export default function Root(props: { label: string }) {
  return <main class="root"><Frame label="x" /></main>;
}
`;
    const compiled = compileGeneratedElementCrossModuleIfAdmitted(source, PARENT_FILE, {
      site: { tag: 'x-root' },
      componentModules: () => ({ moduleId: CHILD_MODULE_ID, components: ['Frame'] }),
    });
    expect(compiled?.code).toContain('__oe_extComponent0.mount(');
  });

  test('a children prop value is refused: children is the JSX projection channel', () => {
    const source = `${SIDECAR}import { Frame } from './child.tsx';
export default function Root(props: { label: string }) {
  return <main class="root"><Frame label={props.label} children={<b>x</b>} /></main>;
}
`;
    try {
      compileGeneratedElementCrossModuleIfAdmitted(source, PARENT_FILE, {
        site: { tag: 'x-root' },
        // No children fact: the props-channel refusal owns the authored prop.
        componentModules: () => ({ moduleId: CHILD_MODULE_ID, components: ['Frame'] }),
      });
      expect.unreachable('the compile must refuse a children prop value');
    } catch (error) {
      const diagnostics = (error as CompiledElementError).diagnostics;
      expect(diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: 'OEIR_LEAF_UNSUPPORTED_COMPONENT',
            message: expect.stringMatching(/must be authored as JSX children/),
          }),
        ]),
      );
    }
  });

  test('a child’s projection inside a condition/list stays outside the recipe slice', () => {
    for (const body of [
      'return <p>{props.ok ? <span>{props.children}</span> : null}</p>;',
      'return <ul>{props.items.map((item: string) => <li>{item}</li>)}</ul>;',
    ]) {
      try {
        compileGeneratedRecipeModuleIfAdmitted(
          `export function Frame(props: { ok: boolean }) {\n  ${body}\n}\n`,
          CHILD_FILE,
          {
            recipeModule: { components: ['Frame'] },
            crossModuleChildren: true,
          },
        );
        expect.unreachable('the compile must refuse control flow in a recipe child');
      } catch (error) {
        const diagnostics = (error as CompiledElementError).diagnostics;
        expect(diagnostics).toEqual(
          expect.arrayContaining([
            expect.objectContaining({
              code: GENERATED_ELEMENT_DIAGNOSTIC.RECIPE_COMPONENT_UNSUPPORTED,
              message: expect.stringMatching(/condition or a list/),
              file: CHILD_FILE,
            }),
          ]),
        );
      }
    }
  });

  test('the precompiled package producer refuses the children channel (ABI v1)', () => {
    try {
      compileGeneratedRecipeModuleIfAdmitted(CHILD_SOURCE, CHILD_FILE, {
        recipeModule: { components: ['Frame'] },
      });
      expect.unreachable('the package producer must refuse a children projection');
    } catch (error) {
      const diagnostics = (error as CompiledElementError).diagnostics;
      expect(diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: GENERATED_ELEMENT_DIAGNOSTIC.RECIPE_COMPONENT_UNSUPPORTED,
            message: expect.stringMatching(/PRECOMPILED package component/),
            file: CHILD_FILE,
          }),
        ]),
      );
    }
  });
});

describe('nested recipe import diagnostics', () => {
  test('an unresolved imported child fails closed at the authored tag', () => {
    try {
      compileGeneratedRecipeModuleIfAdmitted(MID_SOURCE, MID_FILE, {
        recipeModule: { components: ['Mid'] },
        crossModuleChildren: true,
      });
      expect.unreachable('the compile must refuse an unresolved imported child');
    } catch (error) {
      expect(error).toBeInstanceOf(CompiledElementError);
      expect((error as CompiledElementError).diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: GENERATED_ELEMENT_DIAGNOSTIC.RECIPE_COMPONENT_UNSUPPORTED,
            file: MID_FILE,
            message: expect.stringMatching(/from an imported module the host did not resolve/),
          }),
        ]),
      );
    }
  });

  test('an island target keeps the exclusive-role refusal', () => {
    try {
      compileGeneratedRecipeModuleIfAdmitted(MID_SOURCE, MID_FILE, {
        recipeModule: { components: ['Mid'] },
        crossModuleChildren: true,
        componentModules: (specifier) =>
          specifier === './grand.tsx'
            ? { moduleId: GRAND_MODULE_ID, components: ['Leaf'], island: true }
            : null,
      });
      expect.unreachable('the compile must refuse an island target');
    } catch (error) {
      expect((error as CompiledElementError).diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: GENERATED_ELEMENT_DIAGNOSTIC.MODULE_ROLE_CONFLICT,
            file: MID_FILE,
          }),
        ]),
      );
    }
  });

  test('a missing grandchild export is refused at the authored tag', () => {
    try {
      compileGeneratedRecipeModuleIfAdmitted(MID_SOURCE, MID_FILE, {
        recipeModule: { components: ['Mid'] },
        crossModuleChildren: true,
        componentModules: () => ({ moduleId: GRAND_MODULE_ID, components: ['Other'] }),
      });
      expect.unreachable('the compile must refuse a non-admitted export');
    } catch (error) {
      expect((error as CompiledElementError).diagnostics).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            code: GENERATED_ELEMENT_DIAGNOSTIC.COMPONENT_EXPORT_REFUSED,
            file: MID_FILE,
            line: 3,
          }),
        ]),
      );
    }
  });
});
