/**
 * Sibling blocks may declare the same local name. Each guard or switch arm
 * uses its own lexical binding through generated render.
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
    const chunk = await buildGeneratedChunk(dir, entry);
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
