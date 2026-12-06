/**
 * Alpha19 RED slice — the list mapper's INDEX parameter and its BLOCK body.
 *
 * Vitest project: `compiler` (the Node project that includes every
 * `packages/compiler/__tests__` `*.test.ts` file). The client half drives real
 * Chromium through the `playwright` package directly, exactly like the sibling
 * `generated-element.control-flow.browser.test.ts` in this same project, so no
 * DOM is required from the runner itself.
 *
 * Two defects under test (spec row `map-index、map-block`):
 *
 * 1. `map-index` — `items.map((item, i) => …)`: the second parameter is the
 *    entry's positional index. Before the fix the frontend recorded only the
 *    FIRST parameter, so `i` reached the emitter as an ordinary read and the
 *    lane answered with the module-level host-binding refusal
 *    (`GENERATED_ELEMENT_DIAGNOSTIC.UNBOUND_BINDING`, reported at 1:1 with the
 *    "no production binding source exists in M09-1" wording) instead of a list.
 *
 * 2. `map-block` — `items.map((item) => { const text = …; return <li/>; })`:
 *    the callback body was handed straight to the branch builder, which only
 *    admits JSX or nullish, so a `const` + `return` body was refused with
 *    `OEC9042`.
 *
 * Every assertion is on observable behaviour: the authored module must
 * compile, the SSR host must render what native JavaScript renders for the same
 * props, and the claimed/mounted client must keep the same DOM nodes and show
 * the same index/local values after a reorder, a delete and a re-insertion. No
 * assertion reaches into the internal step model, the emitted text or a golden.
 */
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { chromium, type Browser } from 'playwright';
import {
  CompiledElementError,
  type ElementCompilerDiagnostic,
} from '../../src/internal/compiler/semantic-core/compiler-diagnostics.ts';
import {
  compileGeneratedElementIfAdmitted,
  type CompiledGeneratedElement,
} from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { bundleSsrIsland } from './testlib/generated-claim-bundle.ts';

interface Row {
  readonly id: string;
  readonly label: string;
}

const A: Row = { id: 'a', label: 'A' };
const B: Row = { id: 'b', label: 'B' };
const C: Row = { id: 'c', label: 'C' };

/** The island sidecar: one property-only array row, no attribute channel. */
function sidecar(tag: string): string {
  return (
    "import { defineIslandConfig } from '@openelement/router';\n" +
    'export const openElement = defineIslandConfig({\n' +
    `  tag: '${tag}',\n` +
    "  hydrate: 'load',\n" +
    "  root: 'shadow',\n" +
    '  properties: { items: { attribute: false, default: [] } },\n' +
    '});\n'
  );
}

/** One authored island: the sidecar plus a component whose body is `body`. */
function island(tag: string, body: string): string {
  return (
    sidecar(tag) +
    'function Rows(props: { items: Array<{ id: string; label: string }> }) {\n' +
    body +
    '\n}\nexport default Rows;\n'
  );
}

type CompileOutcome =
  | { readonly compiled: CompiledGeneratedElement }
  | { readonly diagnostics: readonly ElementCompilerDiagnostic[] };

function compile(tag: string, body: string): CompileOutcome {
  try {
    const compiled = compileGeneratedElementIfAdmitted(island(tag, body), `/proj/${tag}.tsx`, {
      site: { tag, root: 'shadow' },
    });
    if (compiled === null) throw new Error(`the lane did not own /proj/${tag}.tsx`);
    return { compiled };
  } catch (error) {
    if (error instanceof CompiledElementError) return { diagnostics: error.diagnostics };
    throw error;
  }
}

function describeDiagnostics(diagnostics: readonly ElementCompilerDiagnostic[]): string {
  return diagnostics
    .map((item) => `${item.code} @ ${item.line}:${item.character} ${item.message}`)
    .join(' | ');
}

/** Compile and fail the test with the lane's own diagnostics when it refuses. */
function admitted(tag: string, body: string): CompiledGeneratedElement {
  const outcome = compile(tag, body);
  if ('diagnostics' in outcome) {
    throw new Error(`${tag} was refused: ${describeDiagnostics(outcome.diagnostics)}`);
  }
  return outcome.compiled;
}

function bundle(compiled: CompiledGeneratedElement, format: 'es' | 'iife'): Promise<string> {
  return bundleSsrIsland(compiled, '__oeMapIndexBlock', format);
}

/** The text a reader sees: no element tags and no claim/anchor comment markers. */
function visibleText(html: string): string {
  return html.replace(/<!--[\s\S]*?-->/g, '').replace(/<[^>]*>/g, '');
}

/** Load the emitted module in Node and drive its SSR host once per prop set. */
async function ssrTexts(
  compiled: CompiledGeneratedElement,
  propSets: ReadonlyArray<readonly Row[]>,
): Promise<string[]> {
  const code = await bundle(compiled, 'es');
  const dir = mkdtempSync(join(tmpdir(), 'oe-map-index-block-ssr-'));
  try {
    const out = join(dir, 'mod.js');
    writeFileSync(out, code);
    const loaded = (await import(pathToFileURL(out).href)) as { ssrHost(props: unknown): string };
    return propSets.map((items) => visibleText(loaded.ssrHost({ items })));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ── browser harness ─────────────────────────────────────────────────────────

interface Step {
  readonly rows: ReadonlyArray<readonly [string, string]>;
  readonly reused: readonly boolean[];
  readonly previousConnected: readonly boolean[];
}

interface Drive {
  readonly errors: readonly string[];
  readonly steps: readonly Step[];
  readonly sameNodes: boolean;
  readonly mutations: readonly string[];
}

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(() => browser?.close());

/**
 * Mount or claim the generated element in real Chromium, then push every prop
 * set of `sequence` and record what the shadow root shows.
 *
 * `reused[i]` is true when the row at position `i` is the SAME `<li>` node the
 * previous step showed; `previousConnected[i]` reports whether the previous
 * step's `i`-th `<li>` is still in the document after this update.
 */
async function drive(
  code: string,
  tag: string,
  phase: 'mount' | 'claim',
  sequence: ReadonlyArray<readonly Row[]>,
): Promise<Drive> {
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.addScriptTag({ content: code });
    const result = await page.evaluate(
      async ({ phase, tag, sequence }) => {
        const api = (
          window as unknown as {
            __oeMapIndexBlock: {
              Element: CustomElementConstructor;
              ssrHost(props: unknown): string;
            };
          }
        ).__oeMapIndexBlock;
        const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
        const allNodes = (root: Node): Node[] => {
          const found: Node[] = [];
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
          for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
            found.push(node);
          }
          return found;
        };
        const frame = document.createElement('div');
        if (phase === 'claim') frame.setHTMLUnsafe(api.ssrHost({ items: sequence[0] }));
        else frame.append(document.createElement(tag));
        const host = frame.firstElementChild as HTMLElement & { items: unknown };
        host.items = sequence[0];
        const serverRoot = host.shadowRoot;
        const serverNodes = serverRoot === null ? [] : allNodes(serverRoot);
        const mutations: string[] = [];
        const observer = new MutationObserver((records) => {
          mutations.push(...records.map((record) => record.type));
        });
        if (serverRoot !== null) {
          observer.observe(serverRoot, {
            subtree: true,
            childList: true,
            characterData: true,
            attributes: true,
          });
        }
        customElements.define(tag, api.Element);
        document.body.append(frame);
        await tick();
        mutations.push(...observer.takeRecords().map((record) => record.type));
        observer.disconnect();
        const root = host.shadowRoot;
        if (root === null) throw new Error('the generated element produced no shadow root');
        const claimedNodes = allNodes(root);
        const sameNodes =
          phase === 'claim' &&
          serverNodes.length > 0 &&
          root === serverRoot &&
          serverNodes.length === claimedNodes.length &&
          serverNodes.every((node, index) => node === claimedNodes[index]);
        const snapshot = (): Array<{ label: string; index: string; node: Element }> =>
          [...root.querySelectorAll('li')].map((li) => ({
            label: li.querySelector('b')?.textContent ?? '',
            index: li.querySelector('i')?.textContent ?? '',
            node: li,
          }));
        const steps: Array<{
          rows: Array<[string, string]>;
          reused: boolean[];
          previousConnected: boolean[];
        }> = [];
        let previous: Array<{ label: string; index: string; node: Element }> = [];
        for (let step = 0; step < sequence.length; step += 1) {
          if (step > 0) {
            host.items = sequence[step];
            await tick();
          }
          const current = snapshot();
          steps.push({
            rows: current.map((row) => [row.label, row.index]),
            reused: current.map((row) => previous.some((before) => before.node === row.node)),
            previousConnected: previous.map((before) => before.node.isConnected),
          });
          previous = current;
        }
        frame.remove();
        return { steps, sameNodes, mutations };
      },
      { phase, tag, sequence },
    );
    return { errors, ...result };
  } finally {
    await page.close();
  }
}

// ── authored bodies ─────────────────────────────────────────────────────────

const INDEX_TAG = 'oe-map-index';

/** `(item, i)` — the index parameter, rendered beside the item label. */
const INDEX_BODY = `  return (
    <ul>
      {props.items.map((item, i) => (
        <li key={item.id}><b>{item.label}</b><i>{i}</i></li>
      ))}
    </ul>
  );`;

/** An inner arrow that CLOSES OVER the outer entry's index and item. */
const CLOSURE_BODY = `  return (
    <ul>
      {props.items.map((item, i) => (
        <li key={item.id}>
          <b>{item.label}</b>
          <i>{i}</i>
          <span>{props.items.map((other) => <em key={other.id}>{other.label + '@' + i}</em>)}</span>
        </li>
      ))}
    </ul>
  );`;

/** An inner callback whose parameter SHADOWS the outer index parameter. */
const SHADOW_BODY = `  return (
    <ul>
      {props.items.map((item, i) => (
        <li key={item.id}>
          <b>{item.label}</b>
          <i>{i}</i>
          <span>{props.items.map((i) => <em key={i.id}>{i.label}</em>)}</span>
        </li>
      ))}
    </ul>
  );`;

const BLOCK_TAG = 'oe-map-block';

/** `const` then `return`, with the const used inside the returned JSX. */
const BLOCK_BODY = `  return (
    <ul>
      {props.items.map((item) => {
        const text = item.label;
        return <li key={item.id}><b>{text}</b></li>;
      })}
    </ul>
  );`;

/** Two `const` declarations; the second one reads the index parameter. */
const BLOCK_TWO_CONST_BODY = `  return (
    <ul>
      {props.items.map((item, i) => {
        const text = item.label;
        const position = i + 1;
        return <li key={item.id}><b>{text}</b><i>{position}</i></li>;
      })}
    </ul>
  );`;

const REFUSAL_TAG = 'oe-map-refusal';

/** A statement the entry grammar genuinely does not admit (a guard). */
const GUARD_BODY = `  return (
    <ul>
      {props.items.map((item) => {
        if (item.label === 'A') return <li key={item.id}>first</li>;
        return <li key={item.id}>{item.label}</li>;
      })}
    </ul>
  );`;

/** A statement the entry grammar genuinely does not admit (a `let`). */
const LET_BODY = `  return (
    <ul>
      {props.items.map((item) => {
        let text = item.label;
        return <li key={item.id}>{text}</li>;
      })}
    </ul>
  );`;

/** The authored character range of the `{props.items.map( … )}` callback slot. */
function callbackRange(source: string): { readonly start: number; readonly end: number } {
  const start = source.indexOf('{props.items.map(');
  const end = source.lastIndexOf(')}');
  if (start < 0 || end < 0) throw new Error('the authored source has no list callback slot');
  return { start, end: end + 2 };
}

// ── map-index ───────────────────────────────────────────────────────────────

describe('map-index: the second mapper parameter is an entry local', () => {
  test('the index parameter compiles and renders its positional value in SSR', async () => {
    const compiled = admitted(INDEX_TAG, INDEX_BODY);
    expect(await ssrTexts(compiled, [[A, B, C]])).toEqual(['A0B1C2']);
  }, 60_000);

  test('the index follows the position after a reorder in SSR', async () => {
    const compiled = admitted(INDEX_TAG, INDEX_BODY);
    expect(
      await ssrTexts(compiled, [
        [C, A, B],
        [B, C, A],
      ]),
    ).toEqual(['C0A1B2', 'B0C1A2']);
  }, 60_000);

  test('an inner closure reads the enclosing entry index and item', async () => {
    const compiled = admitted('oe-map-index-closure', CLOSURE_BODY);
    expect(await ssrTexts(compiled, [[A, B, C]])).toEqual(['A0A@0B@0C@0B1A@1B@1C@1C2A@2B@2C@2']);
  }, 60_000);

  test('an inner callback that shadows the index name leaves the outer index intact', async () => {
    const compiled = admitted('oe-map-index-shadow', SHADOW_BODY);
    expect(await ssrTexts(compiled, [[A, B, C]])).toEqual(['A0ABCB1ABCC2ABC']);
  }, 60_000);

  test('mount and claim keep the index through a reorder, a delete and a re-insertion', async () => {
    const code = await bundle(admitted(INDEX_TAG, INDEX_BODY), 'iife');
    const sequence = [
      [A, B, C],
      [C, A, B],
      [C, B],
      [C, A, B],
      [A, B, C],
    ];
    for (const phase of ['mount', 'claim'] as const) {
      const result = await drive(code, INDEX_TAG, phase, sequence);
      expect(result.errors, phase).toEqual([]);
      expect(
        result.steps.map((step) => step.rows),
        `${phase}: rendered label/index pairs`,
      ).toEqual([
        [
          ['A', '0'],
          ['B', '1'],
          ['C', '2'],
        ],
        [
          ['C', '0'],
          ['A', '1'],
          ['B', '2'],
        ],
        [
          ['C', '0'],
          ['B', '1'],
        ],
        [
          ['C', '0'],
          ['A', '1'],
          ['B', '2'],
        ],
        [
          ['A', '0'],
          ['B', '1'],
          ['C', '2'],
        ],
      ]);
      expect(
        result.steps.map((step) => step.reused),
        `${phase}: the same keyed <li> nodes must survive a reorder`,
      ).toEqual([
        [false, false, false],
        [true, true, true],
        [true, true],
        [true, false, true],
        [true, true, true],
      ]);
      expect(
        result.steps.map((step) => step.previousConnected),
        `${phase}: a deleted entry's nodes leave the document`,
      ).toEqual([[], [true, true, true], [true, false, true], [true, true], [true, true, true]]);
      if (phase === 'claim') {
        expect(result.sameNodes, 'claim retains every server node').toBe(true);
        expect(result.mutations, 'claim must not write matching server DOM').toEqual([]);
      }
    }
  }, 180_000);
});

// ── map-block ───────────────────────────────────────────────────────────────

describe('map-block: a block-bodied mapper with const then return', () => {
  test('a const declaration followed by a return compiles and renders', async () => {
    const compiled = admitted(BLOCK_TAG, BLOCK_BODY);
    expect(await ssrTexts(compiled, [[A, B, C]])).toEqual(['ABC']);
  }, 60_000);

  test('two const declarations, the second reading the index, render', async () => {
    const compiled = admitted('oe-map-block-two', BLOCK_TWO_CONST_BODY);
    expect(await ssrTexts(compiled, [[A, B, C]])).toEqual(['A1B2C3']);
  }, 60_000);

  test('mount and claim re-evaluate the entry locals on a same-key replacement', async () => {
    const code = await bundle(admitted('oe-map-block-two', BLOCK_TWO_CONST_BODY), 'iife');
    const relabelled = [
      { id: 'a', label: 'X' },
      { id: 'b', label: 'Y' },
      { id: 'c', label: 'Z' },
    ];
    for (const phase of ['mount', 'claim'] as const) {
      const result = await drive(code, 'oe-map-block-two', phase, [[A, B, C], relabelled]);
      expect(result.errors, phase).toEqual([]);
      expect(
        result.steps.map((step) => step.rows),
        `${phase}: the entry locals must re-evaluate for the retained nodes`,
      ).toEqual([
        [
          ['A', '1'],
          ['B', '2'],
          ['C', '3'],
        ],
        [
          ['X', '1'],
          ['Y', '2'],
          ['Z', '3'],
        ],
      ]);
      expect(result.steps[1]!.reused, `${phase}: a same-key replacement keeps its nodes`).toEqual([
        true,
        true,
        true,
      ]);
      if (phase === 'claim') {
        expect(result.sameNodes, 'claim retains every server node').toBe(true);
        expect(result.mutations, 'claim must not write matching server DOM').toEqual([]);
      }
    }
  }, 180_000);
});

// ── diagnostic location ─────────────────────────────────────────────────────

describe('a mapper shape the entry grammar does not admit points back into the callback', () => {
  test.each([
    ['a guard statement inside the callback body', GUARD_BODY],
    ['a let declaration inside the callback body', LET_BODY],
  ])(
    '%s is refused at the callback, not at an internal stage',
    (_name, body) => {
      const outcome = compile(REFUSAL_TAG, body);
      if (!('diagnostics' in outcome)) {
        throw new Error('the lane admitted a mapper body the entry grammar does not carry');
      }
      const source = island(REFUSAL_TAG, body);
      const range = callbackRange(source);
      const refused = outcome.diagnostics.filter((item) => item.code === 'OEC9042');
      expect(refused.length, describeDiagnostics(outcome.diagnostics)).toBeGreaterThan(0);
      for (const diagnostic of refused) {
        expect(diagnostic.file, 'the diagnostic names the authored module').toBe(
          `/proj/${REFUSAL_TAG}.tsx`,
        );
        // Not the module-level 1:1 refusal shape.
        expect(diagnostic.start, diagnostic.message).toBeGreaterThan(0);
        expect(diagnostic.line, diagnostic.message).toBeGreaterThan(1);
        // And it lands inside the authored callback slot.
        expect(diagnostic.start, diagnostic.message).toBeGreaterThanOrEqual(range.start);
        expect(diagnostic.end, diagnostic.message).toBeLessThanOrEqual(range.end);
      }
    },
    60_000,
  );
});
