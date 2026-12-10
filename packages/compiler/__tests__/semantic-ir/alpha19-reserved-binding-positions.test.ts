/**
 * Exercise named props aliases and reserved binding names through the production Vite
 * bundle. Diagnostics for reserved names must identify the authored binding.
 */

import { visibleText } from './testlib/ssr-text.ts';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, test } from 'vitest';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { buildGeneratedChunk } from './testlib/generated-claim-bundle.ts';

interface Props {
  readonly label: string;
}

function sidecar(tag: string, properties = "label: { default: '' }"): string {
  return (
    "import { signal } from '@openelement/element';\n" +
    "import { defineIslandConfig } from '@openelement/router';\n" +
    'export const openElement = defineIslandConfig({\n' +
    `  tag: '${tag}',\n` +
    "  hydrate: 'load',\n" +
    "  root: 'shadow',\n" +
    `  properties: { ${properties} },\n` +
    '});\n'
  );
}

/** A legal root component whose props parameter is simply not spelled `props`. */
const ROOT_NAMED_PROPS_SOURCE =
  sidecar('a19-id-root-named') +
  `export default function Root(foo: { label: string }) {
  return <p>{foo.label}</p>;
}
`;

/** The same component beside a retained root setup factory (a `signal` resource). */
const ROOT_NAMED_PROPS_WITH_SETUP_SOURCE =
  sidecar('a19-id-root-named-setup') +
  `export default function Root(foo: { label: string }) {
  const s = signal('s');
  return <p>{foo.label}:{s.value}</p>;
}
`;

/** A child component whose props parameter is not spelled `props`. */
const CHILD_NAMED_PROPS_SOURCE =
  sidecar('a19-id-child-named') +
  `function Item(foo: { label: string }) { return <span>{foo.label}</span>; }
export default function Panel(props: { label: string }) {
  const s = signal('s');
  return <div><Item label={props.label} />{s.value}</div>;
}
`;

/** The control: the same shapes with the parameter spelled `props`. */
const ROOT_CONTROL_SOURCE =
  sidecar('a19-id-control') +
  `export default function Root(props: { label: string }) {
  const s = signal('s');
  return <p>{props.label}:{s.value}</p>;
}
`;

const NAMED_INTERNAL_PROPS_SOURCE =
  sidecar('a19-id-named-internal') +
  `export default function Root(__oe_foo: { label: string }) {
  return <p>{__oe_foo.label}</p>;
}
`;

const NAMED_TAIL_PROPS_SOURCE =
  sidecar('a19-id-named-tail') +
  `export default function Root(__oeElementTag: { label: string }) {
  return <p>{__oeElementTag.label}</p>;
}
`;

const DESTRUCTURED_INTERNAL_SOURCE =
  sidecar('a19-id-destructured') +
  `export default function Root({ __oe_x }: { __oe_x: string }) {
  return <p>{__oe_x}</p>;
}
`;

const LOCAL_INTERNAL_SOURCE =
  sidecar('a19-id-local') +
  `export default function Root(props: { label: string }) {
  const __oe_x = props.label;
  return <p>{__oe_x}</p>;
}
`;

const HELPER_INTERNAL_SOURCE =
  sidecar('a19-id-helper') +
  `function __oe_x(v: string) { return v; }
export default function Root(props: { label: string }) {
  return <p>{__oe_x(props.label)}</p>;
}
`;

const MAPPER_INTERNAL_SOURCE =
  sidecar('a19-id-mapper') +
  `export default function Root(props: { label: string }) {
  const rows = [{ id: 'a' }];
  return <ul>{rows.map((__oe_x) => <li key={__oe_x.id}>{props.label}</li>)}</ul>;
}
`;

const HANDLER_PARAM_SOURCE =
  sidecar('a19-id-handler') +
  `export default function Root(props: { label: string }) {
  return <button onClick={(__oe_scope) => __oe_scope}>{props.label}</button>;
}
`;

const AUTHORED_TAG_EXPORT_SOURCE =
  sidecar('a19-id-tag-export') +
  `export const __oeElementTag = 'authored';
export default function Root(props: { label: string }) {
  return <p>{props.label}</p>;
}
`;

interface Refusal {
  readonly code: string;
  readonly message: string;
  readonly line: number;
  readonly character: number;
  readonly start: number;
  readonly end: number;
}

/** The authored position of `needle`, in the compiler's own 1-based convention. */
function spanAt(
  source: string,
  needle: string,
  occurrence: 'first' | 'last' = 'first',
): { line: number; column: number; start: number; end: number } {
  const start = occurrence === 'first' ? source.indexOf(needle) : source.lastIndexOf(needle);
  expect(start, `needle not found: ${needle}`).toBeGreaterThanOrEqual(0);
  const lines = source.slice(0, start).split('\n');
  return {
    line: lines.length,
    column: (lines[lines.length - 1] ?? '').length + 1,
    start,
    end: start + needle.length,
  };
}

/** Every diagnostic the element lane raised for `source` (empty when admitted). */
function refusals(source: string, tag: string): readonly Refusal[] {
  try {
    compileGeneratedElementIfAdmitted(source, `/proj/${tag}.tsx`, {
      site: { tag, root: 'shadow' },
    });
    return [];
  } catch (error) {
    return (error as { diagnostics?: readonly Refusal[] }).diagnostics ?? [];
  }
}

function expectRefusal(
  source: string,
  tag: string,
  code: string,
  needle: string,
  messagePart: string,
  occurrence: 'first' | 'last' = 'first',
): void {
  const expected = spanAt(source, needle, occurrence);
  const all = refusals(source, tag);
  expect(all.length, `${tag}: the authored component must be refused`).toBeGreaterThan(0);
  const first = all[0]!;
  expect(first.code).toBe(code);
  expect({ line: first.line, character: first.character }).toEqual({
    line: expected.line,
    character: expected.column,
  });
  expect({ start: first.start, end: first.end }).toEqual({
    start: expected.start,
    end: expected.end,
  });
  expect(first.message).toContain(messagePart);
}

interface LoadedModule {
  readonly ssrHost: (props: Props) => string;
  readonly __oeElementTag?: string;
}

/** Compile, bundle and import the emitted module, then drive its SSR host. */
async function load(source: string, tag: string): Promise<LoadedModule> {
  const compiled = compileGeneratedElementIfAdmitted(source, `/proj/${tag}.tsx`, {
    site: { tag, root: 'shadow' },
  });
  expect(compiled, `${tag}: the authored component must compile`).not.toBeNull();
  expect(compiled!.ssrHostExport).toEqual(expect.any(String));
  const dir = mkdtempSync(join(tmpdir(), 'oe-a19-id-'));
  try {
    writeFileSync(join(dir, 'island.js'), compiled!.code);
    const entry = join(dir, 'entry.js');
    writeFileSync(
      entry,
      `export { ${compiled!.ssrHostExport} as ssrHost } from './island.js';\n` +
        `export * from './island.js';\n`,
    );
    const chunk = await buildGeneratedChunk(dir, entry);
    const out = join(dir, 'mod.js');
    writeFileSync(out, chunk.code);
    return (await import(pathToFileURL(out).href)) as LoadedModule;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('Alpha19 authored bindings that collide with generated identifiers', () => {
  test('a root props parameter not named "props" compiles, loads and renders', async () => {
    const loaded = await load(ROOT_NAMED_PROPS_SOURCE, 'a19-id-root-named');
    expect(visibleText(loaded.ssrHost({ label: 'L' }))).toBe('L');
  });

  test('a root props parameter not named "props" beside a setup factory loads and renders', async () => {
    const loaded = await load(ROOT_NAMED_PROPS_WITH_SETUP_SOURCE, 'a19-id-root-named-setup');
    expect(visibleText(loaded.ssrHost({ label: 'L' }))).toBe('L:s');
  });

  test('a child props parameter not named "props" loads and renders', async () => {
    const loaded = await load(CHILD_NAMED_PROPS_SOURCE, 'a19-id-child-named');
    expect(visibleText(loaded.ssrHost({ label: 'L' }))).toBe('Ls');
  });

  test('the control — the same shape spelled "props" — loads and renders', async () => {
    const loaded = await load(ROOT_CONTROL_SOURCE, 'a19-id-control');
    expect(visibleText(loaded.ssrHost({ label: 'L' }))).toBe('L:s');
  });

  test('a named props parameter beginning with "__oe_" is refused at that parameter', () => {
    // The refusal must be coded and must land on the authored parameter
    // identifier. Which stage owns it is deliberately NOT pinned: refusing in
    // the props-parameter grammar is as correct as refusing in the leaf
    // emitter, and it reports earlier, so pinning a code here would reject a
    // correct fix.
    const expected = spanAt(NAMED_INTERNAL_PROPS_SOURCE, '__oe_foo');
    const all = refusals(NAMED_INTERNAL_PROPS_SOURCE, 'a19-id-named-internal');
    expect(all.length, 'the authored component must be refused').toBeGreaterThan(0);
    const first = all[0]!;
    expect(typeof first.code, 'the refusal must be coded').toBe('string');
    expect(first.code.length, 'the refusal must carry a diagnostic code').toBeGreaterThan(0);
    expect({ line: first.line, character: first.character }).toEqual({
      line: expected.line,
      character: expected.column,
    });
    expect({ start: first.start, end: first.end }).toEqual({
      start: expected.start,
      end: expected.end,
    });
  });

  test('a destructured props binding beginning with "__oe_" is refused at that binding', () => {
    expectRefusal(
      DESTRUCTURED_INTERNAL_SOURCE,
      'a19-id-destructured',
      'OEIR_GENERATED_ELEMENT_PROPS_TYPE_UNSUPPORTED',
      '__oe_x',
      'props bindings beginning with "__oe_" are reserved for generated code',
    );
  });

  test('a component-local binding beginning with "__oe_" is refused at its read', () => {
    expectRefusal(
      LOCAL_INTERNAL_SOURCE,
      'a19-id-local',
      'OEIR_LEAF_INVALID_BINDING',
      '__oe_x',
      "binding '__oe_x' is not a usable identifier",
      'last',
    );
  });

  test('a helper function beginning with "__oe_" is refused at its call', () => {
    expectRefusal(
      HELPER_INTERNAL_SOURCE,
      'a19-id-helper',
      'OEIR_LEAF_INVALID_BINDING',
      '__oe_x(props.label)',
      "binding '__oe_x' is not a usable identifier",
    );
  });

  test('a list mapper parameter beginning with "__oe_" is refused at the mapper call', () => {
    expectRefusal(
      MAPPER_INTERNAL_SOURCE,
      'a19-id-mapper',
      'OEIR_LEAF_INVALID_BINDING',
      'rows.map((__oe_x) => <li key={__oe_x.id}>{props.label}</li>)',
      "list mapper parameter '__oe_x' is not usable",
    );
  });

  test('a named props parameter spelled like a CE-tail identifier is refused', () => {
    const all = refusals(NAMED_TAIL_PROPS_SOURCE, 'a19-id-named-tail');
    expect(all.length, 'the authored component must be refused').toBeGreaterThan(0);
    expect(all[0]!.code).toBe('OEIR_GENERATED_ELEMENT_NAME_COLLISION');
    expect(all[0]!.message).toContain('__oeElementTag');
  });

  test('an event-handler parameter spelled like a generated name compiles, loads and renders', async () => {
    const loaded = await load(HANDLER_PARAM_SOURCE, 'a19-id-handler');
    expect(visibleText(loaded.ssrHost({ label: 'L' }))).toBe('L');
  });

  test('an authored module-level __oeElementTag export does not break the emitted module', async () => {
    const loaded = await load(AUTHORED_TAG_EXPORT_SOURCE, 'a19-id-tag-export');
    expect(visibleText(loaded.ssrHost({ label: 'L' }))).toBe('L');
    expect(loaded.__oeElementTag).toBe('a19-id-tag-export');
  });
});
