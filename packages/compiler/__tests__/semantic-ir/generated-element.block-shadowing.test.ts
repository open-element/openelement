/**
 * Alpha19 RED slice — two sibling nested blocks that shadow ONE name inside a
 * guard arm (LOCAL, Node; no DOM).
 *
 * Defect under test (`component-switch-grammar.ts`, the non-switch arm path):
 * a nested block lowers its own `locals` into the SHARED `steps` array
 * (`body = inSwitch ? [] : steps`). Two sibling nested blocks that each declare
 * the same name therefore emit two `const t` declarations into one generated
 * scope, so the emitted module is not valid JavaScript at all — the bundler
 * reports `[PARSE_ERROR]` `Identifier 't' has already been declared`. In native
 * JavaScript the two blocks are separate lexical scopes and the authored code
 * is legal, so the component must compile and render.
 *
 * The `block` step added for switch clauses fixes this class ONLY inside a
 * switch clause; the `if` arm path is unchanged. This file pins:
 *
 * - the `if` arm shape (RED today — the emitted module does not parse);
 * - the `switch` clause shape (already correct — a regression guard for the
 *   `block` step, so a fix to the `if` path cannot undo it);
 * - the single-nested-block control (no shadowing, no collision).
 *
 * Every assertion is on observable behaviour: the authored component must
 * compile, the emitted module must be loadable JavaScript, and the SSR host
 * must render exactly what native JavaScript would render for the same props.
 * No assertion reaches into the internal step model or the emitted text shape.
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
  readonly label: string;
  readonly b: boolean;
  readonly c: boolean;
}

/** One authored prop set and the visible text native JavaScript would render. */
interface Row {
  readonly props: Props;
  readonly text: string;
}

function sidecar(tag: string): string {
  return (
    "import { defineIslandConfig } from '@openelement/router';\n" +
    'export const openElement = defineIslandConfig({\n' +
    `  tag: '${tag}',\n` +
    "  hydrate: 'load',\n" +
    "  root: 'shadow',\n" +
    "  properties: { b: { default: false }, c: { default: false }, label: { default: '' } },\n" +
    '});\n'
  );
}

/**
 * Two sibling nested blocks inside an `if` guard arm, each declaring its own
 * `t`. Each block returns only on its own test, so the arm can fall through and
 * the shared-fallback guard path carries both declarations.
 */
const IF_ARM_SOURCE =
  sidecar('page-if-block-shadow') +
  `function IfArmBlocks(props: { b: boolean; c: boolean; label: string }) {
  if (props.label === "x") {
    { const t = props.label; if (props.b) return <p>first:{t}</p>; }
    { const t = props.label; if (props.c) return <p>second:{t}</p>; }
  }
  return <p>fallback:{props.label}</p>;
}
export default IfArmBlocks;
`;

/** The same two sibling blocks inside a `switch` clause — the working counterpart. */
const SWITCH_CLAUSE_SOURCE =
  sidecar('page-switch-block-shadow') +
  `function SwitchClauseBlocks(props: { b: boolean; c: boolean; label: string }) {
  switch (props.label) {
    case "x":
      { const t = props.label; if (props.b) return <p>first:{t}</p>; }
      { const t = props.label; if (props.c) return <p>second:{t}</p>; }
  }
  return <p>fallback:{props.label}</p>;
}
export default SwitchClauseBlocks;
`;

/** The control: one nested block, one declaration, nothing to collide with. */
const SINGLE_BLOCK_SOURCE =
  sidecar('page-single-block') +
  `function SingleBlock(props: { b: boolean; c: boolean; label: string }) {
  if (props.label === "x") {
    { const t = props.label; if (props.b) return <p>first:{t}</p>; }
  }
  return <p>fallback:{props.label}</p>;
}
export default SingleBlock;
`;

/** Native-JavaScript truth table for the two-block shape. */
const TWO_BLOCK_ROWS: readonly Row[] = [
  { props: { label: 'x', b: true, c: false }, text: 'first:x' },
  { props: { label: 'x', b: false, c: true }, text: 'second:x' },
  { props: { label: 'x', b: false, c: false }, text: 'fallback:x' },
  { props: { label: 'y', b: true, c: true }, text: 'fallback:y' },
];

/** Native-JavaScript truth table for the single-block control. */
const SINGLE_BLOCK_ROWS: readonly Row[] = [
  { props: { label: 'x', b: true, c: false }, text: 'first:x' },
  { props: { label: 'x', b: false, c: true }, text: 'fallback:x' },
  { props: { label: 'y', b: true, c: false }, text: 'fallback:y' },
];

/** The text a reader sees: no element tags and no claim/anchor comment markers. */
function visibleText(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, '');
}

/**
 * Compile, bundle and load the emitted module, then drive its SSR host.
 *
 * Bundling is the load step: a module whose emitted text is not valid
 * JavaScript cannot be produced at all, so an authoring shape that the grammar
 * mis-lowers fails here rather than silently rendering the wrong branch.
 */
async function render(source: string, tag: string, rows: readonly Row[]): Promise<string[]> {
  const compiled = compileGeneratedElementIfAdmitted(source, `/proj/${tag}.tsx`, {
    site: { tag, root: 'shadow' },
  });
  expect(compiled, 'the authored component must compile').not.toBeNull();
  expect(compiled!.ssrHostExport).toEqual(expect.any(String));
  const dir = mkdtempSync(join(tmpdir(), 'oe-block-shadowing-'));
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
    if (!('output' in built))
      throw new Error('block-shadowing build unexpectedly started a watcher');
    const chunk = built.output.find((item) => item.type === 'chunk');
    if (chunk?.type !== 'chunk') throw new Error('block-shadowing bundle produced no JavaScript');
    const out = join(dir, 'mod.js');
    writeFileSync(out, chunk.code);
    const loaded = (await import(pathToFileURL(out).href)) as {
      ssrHost(props: Props): string;
    };
    return rows.map((row) => visibleText(loaded.ssrHost(row.props)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('Alpha19 sibling nested blocks that shadow one name', () => {
  test('an if guard arm with two sibling nested blocks renders both arms', async () => {
    const rendered = await render(IF_ARM_SOURCE, 'page-if-block-shadow', TWO_BLOCK_ROWS);
    expect(rendered).toEqual(TWO_BLOCK_ROWS.map((row) => row.text));
  });

  test('a switch clause with two sibling nested blocks renders both arms', async () => {
    const rendered = await render(SWITCH_CLAUSE_SOURCE, 'page-switch-block-shadow', TWO_BLOCK_ROWS);
    expect(rendered).toEqual(TWO_BLOCK_ROWS.map((row) => row.text));
  });

  test('an if guard arm with a single nested block renders its arm', async () => {
    const rendered = await render(SINGLE_BLOCK_SOURCE, 'page-single-block', SINGLE_BLOCK_ROWS);
    expect(rendered).toEqual(SINGLE_BLOCK_ROWS.map((row) => row.text));
  });
});
