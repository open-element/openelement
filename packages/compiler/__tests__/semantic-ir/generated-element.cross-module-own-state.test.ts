/**
 * Check recipe own-state admission, authored refusals and the emitted ref channel.
 */

import { describe, expect, test } from 'vitest';
import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import {
  compileGeneratedRecipeModuleIfAdmitted,
  type CompiledGeneratedRecipeModule,
} from '../../src/internal/compiler/semantic-ir/generated-element/recipe-module.ts';
import { GENERATED_ELEMENT_DIAGNOSTIC } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';

const CHILD_FILE = '/proj/app/components/counter.tsx';

/** Compile the recipe directly so the Node rows cover authored diagnostics. */
function compileChild(
  source: string,
  options: { readonly ownState?: boolean; readonly components?: readonly string[] } = {},
): CompiledGeneratedRecipeModule {
  const compiled = compileGeneratedRecipeModuleIfAdmitted(source, CHILD_FILE, {
    recipeModule: { components: options.components ?? ['Counter'] },
    ...(options.ownState === false ? {} : { ownState: true }),
  });
  expect(compiled).not.toBeNull();
  return compiled!;
}

/** The emitted body of one generated function, up to its closing brace line. */
function functionText(code: string, name: string): string {
  const start = code.indexOf(`function ${name}(`);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = code.indexOf('\n}', start);
  return code.slice(start, end === -1 ? undefined : end);
}

describe('recipe ref handles are client-only', () => {
  test('a ref handle is created per projection and the ref channel attaches the node', () => {
    const code = compileChild(
      `import { ref, signal } from '@openelement/element';
export function Handle(props: { label: string }) {
  const box = ref();
  const hits = signal(0);
  return (
    <section class="handle">
      <input ref={box} class="field" value={props.label} />
      <button class="go" onClick={() => { hits.value = hits.value + 1; box.current?.focus(); }}>go</button>
    </section>
  );
}
`,
      { components: ['Handle'] },
    ).code;
    const mount = functionText(code, 'Handle__mount');
    const claim = functionText(code, 'Handle__claim');
    // The handle is a compiler-owned object created by the phase that owns the
    // projection; the shipped ref channel drives it on attach and detach.
    expect(mount).toContain(
      'const box = (() => { const fn = (element) => { fn.current = element; };',
    );
    expect(mount).toContain('const __oe_refCleanup');
    expect(claim).toContain(
      'const box = (() => { const fn = (element) => { fn.current = element; };',
    );
    // A handle's initializer is client-only: it renders no SSR bytes.
    expect(functionText(code, 'Handle__ssr')).not.toContain('box');
  });
});

describe('own-state refusals stay coded and authored-located', () => {
  test('a non-deterministic initializer is refused with its own code', () => {
    const cases: readonly { readonly source: string; readonly name: string }[] = [
      {
        name: 'Clock',
        source: `import { signal } from '@openelement/element';
export function Clock(props: { label: string }) {
  const started = signal(Date.now());
  return <p>{started.value}{props.label}</p>;
}
`,
      },
      {
        name: 'Dice',
        source: `import { computed } from '@openelement/element';
export function Dice(props: { label: string }) {
  const roll = computed(() => Math.random() * 6);
  return <p>{roll.value}{props.label}</p>;
}
`,
      },
      {
        name: 'Stamp',
        source: `import { signal } from '@openelement/element';
export function Stamp(props: { label: string }) {
  const at = signal(new Date());
  return <p>{at.value.getTime()}{props.label}</p>;
}
`,
      },
    ];
    for (const { source, name } of cases) {
      expect(() =>
        compileGeneratedRecipeModuleIfAdmitted(source, CHILD_FILE, {
          recipeModule: { components: [name] },
          ownState: true,
        }),
      ).toThrow(
        expect.objectContaining({
          diagnostics: [
            expect.objectContaining({
              code: GENERATED_ELEMENT_DIAGNOSTIC.RECIPE_COMPONENT_NONDETERMINISTIC,
              file: CHILD_FILE,
              message: expect.stringMatching(
                /server renderer and the claim would evaluate different values/,
              ),
            }),
          ],
        }),
      );
    }
  });

  test('a deterministic initializer from props is admitted', () => {
    const code = compileChild(`import { computed, signal } from '@openelement/element';
export function Counter(props: { label: string }) {
  const count = signal(props.label.length + 3);
  const doubled = computed(() => count.value * 2);
  return <p>{count.value}:{doubled.value}</p>;
}
`).code;
    expect(code).toContain('const count = signal((props . label  . length   +  3));');
  });

  test('context and host resources stay outside the slice', () => {
    for (const { source, reason, name } of [
      {
        source: `import { useContext } from '@openelement/element';
export function Themed(props: { label: string }) {
  const theme = useContext('theme');
  return <p>{theme}{props.label}</p>;
}
`,
        name: 'Themed',
        reason: /'context' resource/,
      },
      {
        source: `import { useHost } from '@openelement/element';
export function Hosted(props: { label: string }) {
  const host = useHost();
  return <p>{props.label}</p>;
}
`,
        name: 'Hosted',
        reason: /'host' resource/,
      },
    ] as const) {
      expect(() =>
        compileGeneratedRecipeModuleIfAdmitted(source, CHILD_FILE, {
          recipeModule: { components: [name] },
          ownState: true,
        }),
      ).toThrow(
        expect.objectContaining({
          diagnostics: [
            expect.objectContaining({
              code: GENERATED_ELEMENT_DIAGNOSTIC.RECIPE_COMPONENT_UNSUPPORTED,
              message: expect.stringMatching(reason),
            }),
          ],
        }),
      );
    }
  });

  test('the PRE-SLICE refusal is preserved when the host does not enable own state', () => {
    // The precompiled PACKAGE producer compiles through the same lane without
    // the option: its component ABI v1 bytes must not gain per-projection state.
    const source = `import { signal } from '@openelement/element';
export function Counter(props: { label: string }) {
  const count = signal(2);
  return <p>{count.value}{props.label}</p>;
}
`;
    expect(() => compileChild(source, { ownState: false })).toThrow(
      expect.objectContaining({
        diagnostics: [
          expect.objectContaining({
            code: GENERATED_ELEMENT_DIAGNOSTIC.RECIPE_COMPONENT_UNSUPPORTED,
            message: expect.stringMatching(/declares own component resources/),
          }),
        ],
      }),
    );
  });

  test('non-event write channels stay refused even with own state', () => {
    expect(() =>
      compileGeneratedRecipeModuleIfAdmitted(
        `export function Styled(props: { color: string }) {
  return <p style={props.color}>x</p>;
}
`,
        CHILD_FILE,
        { recipeModule: { components: ['Styled'] }, ownState: true },
      ),
    ).toThrow(
      expect.objectContaining({
        diagnostics: [
          expect.objectContaining({
            code: GENERATED_ELEMENT_DIAGNOSTIC.RECIPE_COMPONENT_UNSUPPORTED,
            message: expect.stringMatching(/'style' channel/),
          }),
        ],
      }),
    );
  });

  test('lifecycle, conditions and lists keep their pre-slice refusals', () => {
    for (const { source, reason, name } of [
      {
        source: `import { onConnect } from '@openelement/element';
export function Life(props: { label: string }) {
  onConnect(() => {});
  return <p>{props.label}</p>;
}
`,
        name: 'Life',
        reason: /lifecycle intrinsics/,
      },
      {
        source: `export function Flow(props: { label: string; on: boolean }) {
  return <p>{props.on ? <b>{props.label}</b> : <i>off</i>}</p>;
}
`,
        name: 'Flow',
        reason: /condition or a list/,
      },
      {
        name: 'List',
        source: `export function List(props: { items: string[] }) {
  return <ul>{props.items.map((item) => <li>{item}</li>)}</ul>;
}
`,
        reason: /condition or a list/,
      },
    ] as const) {
      expect(() =>
        compileGeneratedRecipeModuleIfAdmitted(source, CHILD_FILE, {
          recipeModule: { components: [name] },
          ownState: true,
        }),
      ).toThrow(
        expect.objectContaining({
          diagnostics: [
            expect.objectContaining({
              code: GENERATED_ELEMENT_DIAGNOSTIC.RECIPE_COMPONENT_UNSUPPORTED,
              message: expect.stringMatching(reason),
            }),
          ],
        }),
      );
    }
  });

  test('the diagnostic is an error with an authored span, never a silent drop', () => {
    try {
      compileGeneratedRecipeModuleIfAdmitted(
        `import { signal } from '@openelement/element';
export function Clock(props: { label: string }) {
  const started = signal(Date.now());
  return <p>{started.value}{props.label}</p>;
}
`,
        CHILD_FILE,
        { recipeModule: { components: ['Clock'] }, ownState: true },
      );
      expect.unreachable('the compile must throw');
    } catch (error) {
      expect(error).toBeInstanceOf(CompiledElementError);
      const diagnostic = (error as CompiledElementError).diagnostics[0]!;
      expect(diagnostic.code).toBe(GENERATED_ELEMENT_DIAGNOSTIC.RECIPE_COMPONENT_NONDETERMINISTIC);
      expect(diagnostic.line).toBe(2);
      expect(diagnostic.file).toBe(CHILD_FILE);
    }
  });
});
