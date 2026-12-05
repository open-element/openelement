/**
 * Alpha19 P1 — text conditions (文本条件): what a conditional expression does in
 * ATTRIBUTE position versus in CHILD position, pinned behaviourally.
 *
 * The two positions do not share a gate. `jsx-attributes.ts` lowers an attribute
 * value straight through `host.expression(...)`; `function-frontend-slots.ts`
 * classifies a `{...}` child slot and decides between one `dynamic-text` slot,
 * a `condition` with per-arm channels, or a refusal.
 *
 * Every assertion here is on observable behaviour: the authored component is
 * compiled with `compileGeneratedElementIfAdmitted`, the emitted module is
 * BUNDLED with a real Vite production build (bundling is the load step, so a
 * module that is not valid JavaScript fails there), the bundle is imported and
 * its SSR host is driven. The observed values are the rendered host's attribute
 * pairs and the visible text a reader sees — never emitted source text, never
 * an internal step model.
 *
 * Refusals are pinned with the diagnostic code, the message and the authored
 * span the diagnostic points at; a refusal is a legitimate outcome and is
 * recorded as one.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, test } from 'vitest';
import { build } from 'vite';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { GENERATED_ELEMENT_SHELL_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-element/contract.ts';
import { GENERATED_LEAF_RUNTIME_SPECIFIER } from '../../src/internal/compiler/semantic-ir/generated-leaf/generate.ts';
import { LEAF_RUNTIME_ENTRY } from './testlib/generated-claim-bundle.ts';
import { REPO_ROOT } from './testlib/element-classifier.ts';

interface Props {
  readonly flag: boolean;
  readonly label: string;
}

const PROPS: Props = { flag: true, label: 'L' };
const PROPS_FLIPPED: Props = { flag: false, label: 'L' };

function sidecar(tag: string): string {
  return (
    "import { defineIslandConfig } from '@openelement/router';\n" +
    'export const openElement = defineIslandConfig({\n' +
    `  tag: '${tag}',\n` +
    "  hydrate: 'load',\n" +
    "  root: 'shadow',\n" +
    "  properties: { flag: { default: false }, label: { default: '' } },\n" +
    '});\n'
  );
}

/** The five arm shapes the checklist names: 0, '', null, a boolean, mixed content. */
const ATTRIBUTE_SOURCE =
  sidecar('a19-text-attr') +
  `export default function AttrText(props: { flag: boolean; label: string }) {
  return (
    <p
      data-zero={props.flag ? 0 : 1}
      data-empty={props.flag ? '' : 'x'}
      data-null={props.flag ? null : 'x'}
      data-bool={props.flag ? true : false}
      data-mixed={props.flag ? \`\${props.label}!\` : props.label + '?'}
    >body</p>
  );
}
`;

const CHILD_SOURCE =
  sidecar('a19-text-child') +
  `export default function ChildText(props: { flag: boolean; label: string }) {
  return (
    <div>
      <p>zero[{props.flag ? 0 : 1}]</p>
      <p>empty[{props.flag ? '' : 'x'}]</p>
      <p>null[{props.flag ? null : 'x'}]</p>
      <p>bool[{props.flag ? true : false}]</p>
      <p>mixed[{props.flag ? \`\${props.label}!\` : props.label + '?'}]</p>
    </div>
  );
}
`;

/** A scalar arm beside a structural arm: each arm picks its own channel. */
const MIXED_SOURCE =
  sidecar('a19-text-mixed') +
  `export default function MixedText(props: { flag: boolean; label: string }) {
  return (
    <div>
      <p>scalar[{props.flag ? 'yes' : <b>no</b>}]</p>
      <p>both[{props.flag ? <b>b</b> : <i>i</i>}]</p>
    </div>
  );
}
`;

/** An arm that is neither a scalar, nor JSX, nor nullish. */
const CALL_ARM_SOURCE =
  sidecar('a19-text-call') +
  `function format(v: string) { return v; }
export default function CallArm(props: { flag: boolean; label: string }) {
  return <p>[{props.flag ? <b>b</b> : format(props.label)}]</p>;
}
`;

/** A JSX arm in attribute position. */
const ATTRIBUTE_JSX_SOURCE =
  sidecar('a19-text-attr-jsx') +
  `export default function AttrJsx(props: { flag: boolean; label: string }) {
  return <p title={props.flag ? <b>b</b> : 'x'}>t</p>;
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
): { line: number; column: number; start: number; end: number } {
  const start = source.indexOf(needle);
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
    const diagnostics = (error as { diagnostics?: readonly Refusal[] }).diagnostics ?? [];
    return diagnostics;
  }
}

function expectRefusal(
  source: string,
  tag: string,
  code: string,
  needle: string,
  messagePart: string,
): void {
  const expected = spanAt(source, needle);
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

/** The text a reader sees: no element tags and no claim/anchor comment markers. */
function visibleText(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, '');
}

/** The attribute pairs the rendered host really wrote onto its `<tagName>` element. */
function attributesOf(html: string, tagName: string): Record<string, string> {
  const open = html.indexOf(`<${tagName} `);
  expect(open, `no <${tagName}> in the rendered host: ${html}`).toBeGreaterThanOrEqual(0);
  const close = html.indexOf('>', open);
  const attributeText = html.slice(open + tagName.length + 2, close);
  const out: Record<string, string> = {};
  for (const match of attributeText.matchAll(/([^\s=]+)="([^"]*)"/g)) out[match[1]!] = match[2]!;
  return out;
}

/** Compile, bundle and load the emitted module, then drive its SSR host. */
async function render(source: string, tag: string, rows: readonly Props[]): Promise<string[]> {
  const compiled = compileGeneratedElementIfAdmitted(source, `/proj/${tag}.tsx`, {
    site: { tag, root: 'shadow' },
  });
  expect(compiled, `${tag}: the authored component must compile`).not.toBeNull();
  expect(compiled!.ssrHostExport).toEqual(expect.any(String));
  const dir = mkdtempSync(join(tmpdir(), 'oe-a19-text-'));
  try {
    writeFileSync(join(dir, 'island.js'), compiled!.code);
    const entry = join(dir, 'entry.js');
    writeFileSync(entry, `export { ${compiled!.ssrHostExport} as ssrHost } from './island.js';`);
    const result = await build({
      root: dir,
      configFile: false,
      logLevel: 'silent',
      resolve: {
        alias: {
          [GENERATED_LEAF_RUNTIME_SPECIFIER]: LEAF_RUNTIME_ENTRY,
          [GENERATED_ELEMENT_SHELL_SPECIFIER]: join(
            REPO_ROOT,
            'packages/element/src/internal/compiled/generated-element/shell.ts',
          ),
        },
      },
      build: {
        write: false,
        minify: false,
        lib: { entry, formats: ['es'], fileName: () => 'mod.js' },
      },
    });
    const built = Array.isArray(result) ? result[0]! : result;
    if (!('output' in built)) throw new Error('a19-text build unexpectedly started a watcher');
    const chunk = built.output.find((item) => item.type === 'chunk');
    if (chunk?.type !== 'chunk') throw new Error('a19-text bundle produced no JavaScript');
    const out = join(dir, 'mod.js');
    writeFileSync(out, chunk.code);
    const loaded = (await import(pathToFileURL(out).href)) as {
      ssrHost(props: Props): string;
    };
    return rows.map((row) => loaded.ssrHost(row));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('Alpha19 text conditions — attribute position versus child position', () => {
  test('attribute position admits every arm shape and stringifies it', async () => {
    const [truthy, falsy] = await render(ATTRIBUTE_SOURCE, 'a19-text-attr', [PROPS, PROPS_FLIPPED]);
    // 0 and '' survive as their own string form; the boolean keyword stringifies;
    // the mixed template/concat arm renders its concatenated text. The nullish
    // arm omits the attribute entirely instead of writing "null".
    expect(attributesOf(truthy!, 'p')).toEqual({
      'data-zero': '0',
      'data-empty': '',
      'data-bool': 'true',
      'data-mixed': 'L!',
    });
    expect(attributesOf(falsy!, 'p')).toEqual({
      'data-zero': '1',
      'data-empty': 'x',
      'data-null': 'x',
      'data-bool': 'false',
      'data-mixed': 'L?',
    });
  });

  test('child position admits every scalar arm shape as one text slot', async () => {
    const [truthy, falsy] = await render(CHILD_SOURCE, 'a19-text-child', [PROPS, PROPS_FLIPPED]);
    expect(visibleText(truthy!)).toBe('zero[0]empty[]null[]bool[true]mixed[L!]');
    expect(visibleText(falsy!)).toBe('zero[1]empty[x]null[x]bool[false]mixed[L?]');
  });

  test('the two positions differ only for the nullish arm', async () => {
    const [truthy] = await render(ATTRIBUTE_SOURCE, 'a19-text-attr', [PROPS]);
    const [childTruthy] = await render(CHILD_SOURCE, 'a19-text-child', [PROPS]);
    const attributes = attributesOf(truthy!, 'p');
    const text = visibleText(childTruthy!);
    // Same string form for 0, '', the boolean and the mixed arm.
    expect(attributes['data-zero']).toBe('0');
    expect(text).toContain('zero[0]');
    expect(attributes['data-empty']).toBe('');
    expect(text).toContain('empty[]');
    expect(attributes['data-bool']).toBe('true');
    expect(text).toContain('bool[true]');
    expect(attributes['data-mixed']).toBe('L!');
    expect(text).toContain('mixed[L!]');
    // The one divergence: attribute position omits the attribute for null,
    // child position renders the empty string.
    expect('data-null' in attributes).toBe(false);
    expect(text).toContain('null[]');
  });

  test('a mixed scalar/JSX child conditional renders each arm through its own channel', async () => {
    const [truthy, falsy] = await render(MIXED_SOURCE, 'a19-text-mixed', [PROPS, PROPS_FLIPPED]);
    expect(visibleText(truthy!)).toBe('scalar[yes]both[b]');
    expect(visibleText(falsy!)).toBe('scalar[no]both[i]');
  });

  test('a child arm that is neither scalar nor JSX nor nullish is refused at that arm', () => {
    expectRefusal(
      CALL_ARM_SOURCE,
      'a19-text-call',
      'OEC9042',
      'format(props.label)',
      'a conditional branch must be JSX or null',
    );
  });

  test('a JSX arm in attribute position is refused at that attribute value', () => {
    expectRefusal(
      ATTRIBUTE_JSX_SOURCE,
      'a19-text-attr-jsx',
      'OEIR_LEAF_UNSUPPORTED_RECIPE',
      "props.flag ? <b>b</b> : 'x'",
      'a JSX value inside an expression lowers to a recipe reference',
    );
  });
});
