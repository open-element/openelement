/**
 * A19-01 — the authored static parameter default is the generated descriptor
 * row's default carrier (consumer-form guard over the compiler → element seam).
 *
 * The seam: the COMPILER admits an authored parameter default
 * (`function C({ count = 7 })`) and writes it into the emitted descriptor row;
 * the ELEMENT shell reads that row and materialises the value a render or an
 * instance starts from. This file asserts the CONSUMER side only: it takes the
 * rows the compiler actually EMITTED (the descriptor literal inside the
 * compiled module text — never a hand-written row, never a re-spelled copy) and
 * hands them to the real shell entry `resolveGeneratedElementProps`, then
 * asserts the value the consumer resolves.
 *
 * Either side drifting fails here: if the compiler stopped carrying the
 * authored default, the shell would hand back its implicit type zero; if the
 * shell stopped honouring the carrier spelling, the resolved value would not be
 * the authored one.
 *
 * Not claimed here: the browser mount/claim vertical (registered on the same
 * seam row), the compiler-side refusal texts beyond the one fail-closed shape
 * the row's vaccine clause names, and the property-only non-primitive rows.
 */
import { expect, test } from 'vitest';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import type { GeneratedElementSite } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import {
  resolveGeneratedElementProps,
  type GeneratedElementDescriptor,
  type GeneratedElementProperty,
} from '../../../element/src/internal/compiled/generated-element/shell.ts';

const FILE = '/proj/src/islands/counter.tsx';
const SITE: GeneratedElementSite = { tag: 'x-counter' };

/** One island module: the sidecar entries plus the component body, verbatim. */
function island(entries: string, component: string): string {
  return (
    "import { defineIslandConfig } from '@openelement/router';\n" +
    `export const openElement = defineIslandConfig({ root: 'shadow', hydrate: 'idle', properties: { ${entries} } });\n` +
    component
  );
}

/**
 * Compile one island and return the descriptor rows the shell consumes. The
 * rows are the compiler's OWN emitted source, evaluated exactly as the emitted
 * module evaluates them — the crossing artifact itself, not a second spelling.
 */
function emittedRows(source: string): GeneratedElementProperty[] {
  const compiled = compileGeneratedElementIfAdmitted(source, FILE, { site: SITE });
  expect(compiled).not.toBeNull();
  const table = /\n {2}properties: \[\n([\s\S]*?)\n {2}\],/.exec(compiled!.code);
  expect(table, 'the compiled module carries no descriptor properties table').not.toBeNull();
  return new Function(`return [\n${table![1]}\n];`)() as GeneratedElementProperty[];
}

/** The real consumer: the SSR props record the emitted `<Name>__ssrHost` resolves. */
function resolvedProps(
  rows: readonly GeneratedElementProperty[],
  props?: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const descriptor: GeneratedElementDescriptor = {
    tag: SITE.tag,
    properties: rows,
    createRecipe: (() => ({ mount: () => [], createProps: () => ({}) })) as never,
  };
  return resolveGeneratedElementProps(descriptor, props);
}

test('an authored static parameter default is the value the consumer resolves', () => {
  const rows = emittedRows(
    island(
      'count: {}, flag: {}, label: {}, text: {}',
      `export default function Counter({ count = 7, flag = true, label = 'ready', text }: { count: number; flag: boolean; label: string; text: string }) {
  return <button>{count}{String(flag)}{label}{text}</button>;
}
`,
    ),
  );
  const resolved = resolvedProps(rows);

  // The authored number/boolean default is the row's declared default: the
  // shell's implicit type zero (0 / false) never shadows it.
  expect(resolved.count).toBe(7);
  expect(resolved.flag).toBe(true);
  // The string carrier preserves absence, so the emitted parameter initializer
  // (`const { label = 'ready' } = __oe_props;`) is the one that supplies it.
  expect(resolved.label).toBeUndefined();
  // Negative control: a member with no default anywhere still reads the type
  // zero, so the assertions above can only be the carrier's doing.
  expect(resolved.text).toBe('');
});

test('an explicit sidecar default still wins over the authored parameter default', () => {
  const rows = emittedRows(
    island(
      "count: { default: 3 }, label: { default: 'fixed' }",
      `export default function Counter({ count = 7, label = 'ready' }: { count: number; label: string }) {
  return <button>{count}{label}</button>;
}
`,
    ),
  );
  const resolved = resolvedProps(rows);

  expect(resolved.count).toBe(3);
  expect(resolved.label).toBe('fixed');
});

test('a supplied value overrides the carried default and a supplied undefined falls back to it', () => {
  const rows = emittedRows(
    island(
      'count: {}',
      `export default function Counter({ count = 7 }: { count: number }) {
  return <button>{count}</button>;
}
`,
    ),
  );

  expect(resolvedProps(rows, { count: 1 }).count).toBe(1);
  expect(resolvedProps(rows, { count: undefined }).count).toBe(7);
});

test('the shell refuses a string parameter-default carrier that returns a value', () => {
  expect(() => resolvedProps([{ name: 'label', type: 'string', default: () => 'ready' }])).toThrow(
    /parameter default carrier must return undefined/,
  );
});

test('an optional non-string member with no default anywhere is refused, not compiled', () => {
  expect(() =>
    compileGeneratedElementIfAdmitted(
      island(
        'count: {}',
        `export default function Counter({ count }: { count?: number }) {
  return <button>{count}</button>;
}
`,
      ),
      FILE,
      { site: SITE },
    ),
  ).toThrow(/cannot preserve a missing number/);
});
