/**
 * A18-06 / #1818 — `props.children` across module boundaries and depth-2
 * recipe composition (ADR-0185 D-2/D-4/D-6, delivered surface amendment).
 *
 * The caller-owned children recipe already crosses a module boundary as an
 * ordinary JS object in the shipped `props.children` slot: mount inserts it,
 * claim claims through it with an explicit live cursor, SSR calls the caller's
 * renderer. This suite owns the emitted shapes, the depth-2 graph edges and the
 * fail-closed rows; the browser file owns the real-engine claim/update rows.
 */

import { describe, expect, test } from 'vitest';
import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { compileGeneratedElementCrossModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { compileGeneratedRecipeModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/recipe-module.ts';
import {
  GENERATED_ELEMENT_DIAGNOSTIC,
  type GeneratedComponentModuleResolver,
} from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';

const CHILD_FILE = '/proj/app/islands/child.tsx';
const CHILD_MODULE_ID = 'app/islands/child.tsx';
const MID_FILE = '/proj/app/islands/mid.tsx';
const MID_MODULE_ID = 'app/islands/mid.tsx';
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

function compileFrame(): string {
  const compiled = compileGeneratedRecipeModuleIfAdmitted(CHILD_SOURCE, CHILD_FILE, {
    recipeModule: { components: ['Frame'], children: ['Frame'] },
    crossModuleChildren: true,
  });
  expect(compiled).not.toBeNull();
  return compiled!.code;
}

function compileParent(
  jsx = '<main class="root"><Frame label="x"><b class="only">child</b></Frame></main>',
  resolver: GeneratedComponentModuleResolver | null = frameResolver,
): string {
  const source = `${SIDECAR}import { Frame } from './child.tsx';
export default function Root(props: { label: string }) {
  return ${jsx};
}
`;
  const compiled = compileGeneratedElementCrossModuleIfAdmitted(source, PARENT_FILE, {
    site: { tag: 'x-root' },
    componentModules: resolver,
  });
  expect(compiled).not.toBeNull();
  return compiled!.code;
}

function functionText(code: string, name: string): string {
  const start = code.indexOf(`function ${name}(`);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = code.indexOf('\n}', start);
  return code.slice(start, end === -1 ? undefined : end);
}

function count(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

describe('props.children crosses the emitted recipe entry', () => {
  test('the child entry keeps exactly the four frozen ABI members', () => {
    const code = compileFrame();
    // ADR-0186 D-4: ABI v1 has exactly mount/claim/ssr/source. The children
    // channel rides the props record, never a fifth entry member.
    const entry = code.slice(code.indexOf('export const __oe_component_Frame'));
    expect(entry).toContain('mount: Frame__mount,');
    expect(entry).toContain('claim: __oe_recipeClaim_Frame,');
    expect(entry).toContain('ssr: Frame__ssr,');
    expect(entry).toContain('source: ');
    expect(count(entry.slice(0, entry.indexOf('});')), ':')).toBe(4);
  });

  test('the exported ssr wrapper reads the caller renderer from props.children', () => {
    const code = compileFrame();
    expect(code).toContain('export function Frame__ssr(__oe_props, __oe_host) {');
    expect(code).toContain(
      'return __oe_ssrComponent_Frame(__oe_props, __oe_host, __oe_props.children ?? null);',
    );
  });

  test('a projection claim hands the caller-owned recipe the live cursor object', () => {
    const code = compileFrame();
    expect(code).toContain('const __oe_childrenProjection');
    expect(code).toMatch(
      /claimRecipe\(__oe_scope, __oe_childrenRecipe, __oe_el\d+, __oe_claimCursor\)/,
    );
  });

  test('the island keeps its fail-closed root renderer (no caller exists)', () => {
    const code = compileParent();
    // The island root's own exported wrapper is unchanged: an island root has
    // no caller-supplied children renderer.
    expect(code).toContain('return __oe_ssrComponent_Root(__oe_props, __oe_host, null);');
  });

  test('mount and claim pass the caller-owned recipe in props.children', () => {
    const code = compileParent();
    const mount = functionText(code, 'Root__mount');
    expect(mount).toMatch(/const __oe_childProps\d+ = \{\s*children: __oe_recipe\d+,/);
    expect(mount).toContain('.mount(__oe_childScope');
    const claim = functionText(code, 'Root__claim');
    expect(claim).toMatch(/const __oe_childProps\d+ = \{\s*children: __oe_claimRecipe\d+,/);
  });

  test('the caller’s claim-time children recipe accepts and restores the cursor', () => {
    const code = compileParent();
    // The recipe's claim body runs in THIS module's scope but walks the child
    // module's range: it accepts the child's live cursor object, seeds its own
    // module cursor with it and restores afterwards.
    expect(code).toMatch(
      /claim\(__oe_recipeScope\d+, __oe_recipeProps\d+, __oe_recipeParent\d+, __oe_recipeCursor\d+\) \{/,
    );
    expect(code).toMatch(/const __oe_savedCursor\d+ = __oe_claimCursor;/);
    expect(code).toMatch(
      /if \(__oe_recipeCursor\d+ !== undefined && __oe_recipeCursor\d+ !== null\) __oe_claimCursor = __oe_recipeCursor\d+;/,
    );
    expect(code).toMatch(
      /\} finally \{ if \(__oe_cursorOwned\) \{ __oe_claimCursor = null; __oe_claimPhase2 = null; \} __oe_claimCursor = __oe_savedCursor\d+; \}/,
    );
  });

  test('SSR passes the caller’s generated children renderer in props.children', () => {
    const code = compileParent();
    const ssr = functionText(code, '__oe_ssrComponent_Root');
    expect(ssr).toMatch(/const __oe_childProps\d+ = \{\s*children: __oe_ssrRecipe\d+,/);
    expect(ssr).toContain('.ssr(__oe_childProps');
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
    const code = compileParent('<main class="root"><Frame label="x" /></main>', () => ({
      moduleId: CHILD_MODULE_ID,
      components: ['Frame'],
    }));
    expect(code).toContain('__oe_extComponent0.mount(');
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

describe('depth-2 recipe composition (child composes an imported recipe)', () => {
  const leafFact = { moduleId: GRAND_MODULE_ID, components: ['Leaf'] };
  const midResolver: GeneratedComponentModuleResolver = (specifier) =>
    specifier === './grand.tsx' ? leafFact : null;

  function compileMid(): string {
    const compiled = compileGeneratedRecipeModuleIfAdmitted(MID_SOURCE, MID_FILE, {
      recipeModule: { components: ['Mid'] },
      componentModules: midResolver,
      crossModuleChildren: true,
    });
    expect(compiled).not.toBeNull();
    return compiled!.code;
  }

  test('the child emits one static import of the grandchild entry and calls its phases', () => {
    const code = compileMid();
    expect(code).toContain(
      'import { __oe_component_Leaf as __oe_extComponent0 } from "./grand.tsx";',
    );
    expect(code).toContain('__oe_extComponent0.mount(');
    expect(code).toContain('__oe_extComponent0.claim(');
    expect(code).toContain('__oe_extComponent0.ssr(');
    // The frozen four-member entry is emitted for the child's own export too.
    expect(code).toContain('export const __oe_component_Mid = Object.freeze({');
    // No shell, no element class, no default export.
    expect(code).not.toContain('customElements.define');
    expect(code).not.toContain('export default');
  });

  test('the grandchild import is one row even when referenced twice', () => {
    const source = `import { Leaf } from './grand.tsx';
export function Mid(props: { label: string }) {
  return <section class="mid"><Leaf label={props.label} /><Leaf label="static" /></section>;
}
`;
    const compiled = compileGeneratedRecipeModuleIfAdmitted(source, MID_FILE, {
      recipeModule: { components: ['Mid'] },
      componentModules: midResolver,
      crossModuleChildren: true,
    });
    expect(compiled).not.toBeNull();
    expect(count(compiled!.code, 'from "./grand.tsx"')).toBe(1);
  });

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

  test('a host graph cycle is refused at the authored import before any bytes', () => {
    try {
      compileGeneratedRecipeModuleIfAdmitted(MID_SOURCE, MID_FILE, {
        recipeModule: {
          components: ['Mid'],
          cycle: {
            specifier: './grand.tsx',
            imported: 'Leaf',
            chain: [MID_MODULE_ID, GRAND_MODULE_ID, MID_MODULE_ID],
          },
        },
        componentModules: midResolver,
        crossModuleChildren: true,
      });
      expect.unreachable('the compile must refuse a cyclic recipe graph');
    } catch (error) {
      expect((error as CompiledElementError).diagnostics).toEqual([
        expect.objectContaining({
          code: GENERATED_ELEMENT_DIAGNOSTIC.COMPONENT_MODULE_CYCLE,
          file: MID_FILE,
          line: 1,
          message: expect.stringMatching(/import cycle/),
        }),
      ]);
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
