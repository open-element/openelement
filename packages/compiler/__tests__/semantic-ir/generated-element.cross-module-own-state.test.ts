/**
 * A18-06 / #1818 increment B — a cross-module recipe child's OWN state.
 *
 * The shipped B2 slice refused every component resource inside a recipe child
 * ("a B2 child owns no reactive state and reads only its props"). Increment B
 * admits the child's own `signal`/`computed`/`local`/`ref` as PER-PROJECTION
 * state and the client-only DOM channels that make it observable (`event`/`ref`)
 * — without a new executor, a new reactivity engine, a fifth frozen-entry member
 * or cross-module retention:
 *
 * - the child has no shell instance and its caller supplies no bindings record,
 *   so its reactive resources are created ONCE PER PROJECTION at the head of its
 *   own mount/claim body (the same evaluated-once position a setup local already
 *   has in a non-retained child) and once per render inside its SSR producer
 *   (the shipped ADR-0183 D-4 per-render rule the island root uses);
 * - tracked slots subscribe through the SHIPPED `bindSignalWrites` on the
 *   projection scope the parent created and disposes, so dispose releases the
 *   child's subscriptions with the parent's, and an update renders only the
 *   child's own slots;
 * - the claim re-creates the same state from the same initializer, and the lane
 *   refuses an initializer whose value the server cannot reproduce
 *   (`Math.random`, `Date.now`, zero-argument `Date` construction) with its own
 *   coded diagnostic, so the claimed state can never disagree with the SSR
 *   bytes by construction of the admitted slice.
 *
 * This file owns the emitted shapes and the fail-closed rows; the browser file
 * owns the real-engine SSR → claim → update → dispose vertical.
 */

import { describe, expect, test } from 'vitest';
import { CompiledElementError } from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import { compileGeneratedElementCrossModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import {
  compileGeneratedRecipeModuleIfAdmitted,
  type CompiledGeneratedRecipeModule,
} from '../../src/internal/compiler/semantic-ir/generated-element/recipe-module.ts';
import {
  GENERATED_ELEMENT_DIAGNOSTIC,
  type GeneratedComponentModuleResolver,
} from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';

const CHILD_FILE = '/proj/app/components/counter.tsx';
const CHILD_MODULE_ID = 'app/components/counter.tsx';
const PARENT_FILE = '/proj/app/islands/root.tsx';

const SIDECAR = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({ root: 'light', ssr: true, properties: { label: { default: '' } } });
`;

/** The canonical own-state child: signal + computed + snapshot + event write. */
const OWN_STATE_CHILD = `import { computed, signal } from '@openelement/element';
export function Counter(props: { label: string }) {
  const count = signal(2);
  const doubled = computed(() => count.value * 2);
  const snapshot = props.label.toUpperCase();
  return (
    <section class="counter">
      <b class="own">{count.value}:{doubled.value}:{snapshot}</b>
      <button class="bump" onClick={() => { count.value = count.value + 1; }}>+</button>
    </section>
  );
}
`;

const COUNTER_FACT = { moduleId: CHILD_MODULE_ID, components: ['Counter'] };

/** A host resolver for the one child module this suite compiles. */
function counterResolver(specifier: string): ReturnType<GeneratedComponentModuleResolver> {
  return specifier === './counter.tsx' ? COUNTER_FACT : null;
}

function compileChild(
  source = OWN_STATE_CHILD,
  options: { readonly ownState?: boolean; readonly components?: readonly string[] } = {},
): CompiledGeneratedRecipeModule {
  const compiled = compileGeneratedRecipeModuleIfAdmitted(source, CHILD_FILE, {
    recipeModule: { components: options.components ?? ['Counter'] },
    ...(options.ownState === false ? {} : { ownState: true }),
  });
  expect(compiled).not.toBeNull();
  return compiled!;
}

function compileParent(
  jsx = '<main class="root"><Counter label="a" /></main>',
  resolver: GeneratedComponentModuleResolver | null = counterResolver,
): string {
  const source = `${SIDECAR}import { Counter } from './counter.tsx';
export default function Root(props: { label: string }) {
  return ${jsx};
}
`;
  const compiled = compileGeneratedElementCrossModuleIfAdmitted(source, PARENT_FILE, {
    site: { tag: 'x-own-state-root' },
    componentModules: resolver,
  });
  expect(compiled).not.toBeNull();
  return compiled!.code;
}

/** The emitted body of one generated function, up to its closing brace line. */
function functionText(code: string, name: string): string {
  const start = code.indexOf(`function ${name}(`);
  expect(start).toBeGreaterThanOrEqual(0);
  const end = code.indexOf('\n}', start);
  return code.slice(start, end === -1 ? undefined : end);
}

function count(haystack: string, needle: string): number {
  return haystack.split(needle).length - 1;
}

describe('a recipe child own-state resource is created per projection', () => {
  test('the frozen entry keeps exactly the four ABI v1 members', () => {
    const code = compileChild().code;
    // ADR-0186 D-4: NO setup member is added. Per-projection state needs no
    // entry surface at all; that is the whole point of this shape.
    const entry = code.slice(code.indexOf('export const __oe_component_Counter'));
    expect(entry).toContain('mount: Counter__mount,');
    expect(entry).toContain('claim: __oe_recipeClaim_Counter,');
    expect(entry).toContain('ssr: Counter__ssr,');
    expect(count(entry.slice(0, entry.indexOf('});')), ':')).toBe(4);
    expect(code).not.toContain('setup:');
  });

  test('mount creates the signal and computed at the head of its body and subscribes on its scope', () => {
    const code = compileChild().code;
    const mount = functionText(code, 'Counter__mount');
    // The projection owns the value: created in the body, before the first DOM
    // write, from the same initializer the server evaluated.
    expect(mount).toContain('const count = signal((2));');
    expect(mount).toContain('const doubled = computed(');
    expect(mount).toContain('const snapshot = (props . label  . toUpperCase  ());');
    // The tracked slots subscribe on the projection scope the caller disposes.
    expect(mount).toContain('bindSignalWrites(__oe_scope, count, "count", ');
    expect(mount).toContain('bindSignalWrites(__oe_scope, doubled, "doubled", ');
    // No host-binding demand: the child has no retained bindings record.
    expect(mount).not.toContain('__oe_requireBinding("count")');
    expect(mount).not.toContain('__oe_requireBinding("doubled")');
    // The event write path is admitted (client-only channel).
    expect(mount).toContain('addEventListener("click"');
    expect(mount).toContain('__oe_scope.add(() => __oe_el');
  });

  test('claim re-creates the same deterministic state and opens the same subscriptions', () => {
    const code = compileChild().code;
    const claim = functionText(code, 'Counter__claim');
    expect(claim).toContain('const count = signal((2));');
    expect(claim).toContain('const doubled = computed(');
    expect(claim).toContain('const snapshot = (props . label  . toUpperCase  ());');
    expect(claim).toContain('bindSignalWrites(__oe_scope, count, "count", ');
    expect(claim).toContain('bindSignalWrites(__oe_scope, doubled, "doubled", ');
    // The claim-time writes run in the wrapper's drained activation steps, so
    // the shared cursor owner validates the whole range before any write.
    expect(claim).toContain('__oe_claimPhase2.push(');
  });

  test('the SSR producer creates the state per render and renders its initial values', () => {
    const code = compileChild().code;
    const ssr = functionText(code, 'Counter__ssr');
    expect(ssr).toContain('const count = signal((2));');
    expect(ssr).toContain('const doubled = computed(');
    expect(ssr).toContain('const snapshot = (props . label  . toUpperCase  ());');
    expect(ssr).toContain('displayValue((count . value))');
    expect(ssr).toContain('displayValue((doubled . value))');
    // Client-only channels never render SSR bytes.
    expect(ssr).not.toContain('onClick');
    expect(ssr).not.toContain('addEventListener');
  });

  test('the module imports the shipped signal primitives exactly once each', () => {
    const code = compileChild().code;
    expect(
      code.match(
        /^import \{ .*\} from "@openelement\/element\/internal\/compiled\/leaf-runtime";$/m,
      ),
    ).not.toBeNull();
    const runtimeImport = code.split('\n').find((line) => line.startsWith('import { '))!;
    expect(runtimeImport).toContain('signal');
    expect(runtimeImport).toContain('computed');
  });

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

  test('the island parent uses one static entry import and the regular child host record', () => {
    const parent = compileParent();
    expect(parent).toContain(
      'import { __oe_component_Counter as __oe_extComponent0 } from "./counter.tsx";',
    );
    // The regular child host carries the coarse dependency list and optional
    // field selector. The projection owns its own setup.
    expect(parent).toContain(
      'const __oe_childHost2 = { bindings: __oe_host.bindings, propDeps: [], propDepsFor: __oe_host.propDepsFor?.child([]) };',
    );
    expect(parent).not.toContain('setup:');
    // The parent's own state (a root signal here) is untouched by the change.
    expect(parent).toContain('__oe_extComponent0.mount(');
  });

  test('a parent prop write keeps the child prop slot live (pinned interaction)', () => {
    const parent = compileParent(
      '<main class="root"><b class="own">{props.label}</b><Counter label={props.label} /></main>',
    );
    // A dynamic prop read crosses to the child as a per-read getter and the
    // defining scope's propDeps are the refresh channel, exactly as before.
    expect(parent).toMatch(/get label\(\) \{ return \(/);
    expect(parent).toContain('const __oe_childHost');
    expect(parent).toContain('propDeps: [__oe_propsChanged]');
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
    expect(() => compileChild(OWN_STATE_CHILD, { ownState: false })).toThrow(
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
