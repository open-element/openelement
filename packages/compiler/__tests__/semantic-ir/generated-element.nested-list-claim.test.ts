/**
 * Alpha19 RED slice — a NESTED LIST inside a list entry must become CLAIMABLE.
 *
 * Vitest project: `compiler`. The lifecycle half drives real Chromium through
 * the `playwright` package directly, exactly like the sibling
 * `generated-element.claimable-shapes.test.ts` and
 * `generated-element.map-index-block.test.ts` in this same project, so the
 * runner itself needs no DOM.
 *
 * The owner decision under test (option D): a list nested inside a list entry
 * is ordinary TSX and must be genuinely supported — which means the island must
 * emit a `claim` (and therefore an SSR host producer) instead of a mount-only
 * root whose recipe permanently dies on its first disconnect→reconnect.
 *
 * `generated-element.map-index-block.test.ts` already pins the SSR TEXT of this
 * shape, but a text-only assertion would turn green for an implementation that
 * emits an SSR host and still emits NO claim — leaving the original defect (the
 * island dies permanently on its first disconnect→reconnect) in place. This
 * file closes that hole by driving the full claim lifecycle.
 *
 * Both authored bodies the sibling uses for this shape are covered:
 *   - `closure` — the inner callback CLOSES OVER the enclosing entry's `item`/`i`;
 *   - `shadow`  — the inner callback's parameter SHADOWS the outer index name.
 *
 * Every assertion is on observable behaviour: the compiled island must expose
 * an SSR host producer, the SSR bytes must parse into the DOM that native
 * JavaScript builds for the same props, the claim must adopt those server nodes
 * in place with zero DOM mutations, and the claimed (and separately, a freshly
 * mounted) element must keep updating across a prop update, a disconnect, a
 * reconnect and a second prop update with zero page errors. No assertion reads
 * emitted source text, an internal step model, a golden or a byte-identity
 * artifact.
 */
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
  readonly children?: readonly { readonly labels: readonly Row[] }[];
}

const A: Row = { id: 'a', label: 'A' };
const B: Row = { id: 'b', label: 'B' };
const C: Row = { id: 'c', label: 'C' };

const INITIAL: Row[] = [A, B, C];
/** Same keys, new labels — every entry local must re-evaluate. */
const RELABELLED: Row[] = [
  { id: 'a', label: 'X' },
  { id: 'b', label: 'Y' },
  { id: 'c', label: 'Z' },
];
/** One entry — the inner list must shrink with the outer one. */
const TRIMMED: Row[] = [A];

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
    'function Rows(props: { items: Array<{ id: string; label: string; children: { labels: { id: string; label: string }[] }[] }> }) {\n' +
    body +
    '\n}\nexport default Rows;\n'
  );
}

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

interface Shape {
  /** Which inner-callback binding rule the authored body exercises. */
  readonly key: 'closure' | 'shadow' | 'bare';
  readonly tag: string;
  readonly body: string;
  /**
   * The text a reader sees for `INITIAL`, pinned by the sibling
   * `generated-element.map-index-block.test.ts` — it anchors the in-page
   * reference builder so a degenerate (empty) builder cannot pass.
   */
  readonly initialText: string;
  /** The element tags in document order for `INITIAL`. */
  readonly initialStructure: string;
}

const CLOSURE_SHAPE: Shape = {
  key: 'closure',
  tag: 'oe-nested-list-closure',
  body: CLOSURE_BODY,
  initialText: 'A0A@0B@0C@0B1A@1B@1C@1C2A@2B@2C@2',
  initialStructure: 'ul li b i span em em em li b i span em em em li b i span em em em',
};

const SHADOW_SHAPE: Shape = {
  key: 'shadow',
  tag: 'oe-nested-list-shadow',
  body: SHADOW_BODY,
  initialText: 'A0ABCB1ABCC2ABC',
  initialStructure: 'ul li b i span em em em li b i span em em em li b i span em em em',
};

// ── compile + bundle ────────────────────────────────────────────────────────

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
function admitted(shape: Shape): CompiledGeneratedElement {
  const outcome = compile(shape.tag, shape.body);
  if ('diagnostics' in outcome) {
    throw new Error(`${shape.tag} was refused: ${describeDiagnostics(outcome.diagnostics)}`);
  }
  return outcome.compiled;
}

/**
 * Bundle the compiled island with the REAL element runtime and the REAL shell,
 * as an IIFE the page can load with a script tag.
 */
function bundle(compiled: CompiledGeneratedElement): Promise<string> {
  return bundleSsrIsland(compiled, '__oeNestedListClaim');
}

// ── real-Chromium lifecycle harness ─────────────────────────────────────────

/** One prop assignment applied to the live host element. */
type Update = { readonly kind: 'update'; readonly props: Record<string, unknown> };
/** Take the host out of the document (the retained-DOM disconnect path). */
type Disconnect = { readonly kind: 'disconnect' };
/** Put the same host back (the reconnect claim path). */
type Reconnect = { readonly kind: 'reconnect' };
type Step = Update | Disconnect | Reconnect;

interface Dom {
  /** Element tags in document order, each with its class when it has one. */
  readonly structure: string;
  /** The shadow root's concatenated text; comment markers contribute nothing. */
  readonly text: string;
}

interface Stage {
  readonly kind: Step['kind'];
  readonly attached: boolean;
  readonly dom: Dom;
  /** The DOM native JavaScript builds for the props in effect at this stage. */
  readonly expected: Dom;
}

interface Drive {
  readonly pageErrors: readonly string[];
  readonly errors: readonly { message: string; code: string | null }[];
  /** What native JavaScript builds for `ssrProps`; null when the phase is mount. */
  readonly native: Dom | null;
  /** The parsed SSR bytes; null when the phase is mount. */
  readonly server: Dom | null;
  /** The shadow root right after the claim / mount settled. */
  readonly initial: Dom;
  /** The claim adopted every server node instead of re-mounting the region. */
  readonly sameNodes: boolean;
  readonly claimMutations: number;
  readonly stages: readonly Stage[];
}

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(() => browser?.close());

/**
 * SSR bytes → claim (or a fresh mount) → prop update → disconnect → reconnect
 * → prop update, in real Chromium, with every page error captured.
 */
async function drive(
  code: string,
  shape: Shape,
  phase: 'claim' | 'mount',
  ssrProps: Record<string, unknown>,
  steps: readonly Step[],
): Promise<Drive> {
  const page = await browser.newPage();
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  try {
    await page.addScriptTag({ content: code });
    const result = await page.evaluate(
      async ({ phase, tag, shapeKey, ssrProps, steps }) => {
        const api = (
          window as unknown as {
            __oeNestedListClaim: {
              Element: CustomElementConstructor;
              ssrHost(props: unknown): string;
            };
          }
        ).__oeNestedListClaim;
        // Custom-element reaction exceptions arrive as queued tasks, so two
        // macrotasks make the capture settle.
        const settle = async (): Promise<void> => {
          for (let i = 0; i < 2; i += 1) await new Promise((resolve) => setTimeout(resolve, 0));
        };
        const errors: Array<{ message: string; code: string | null }> = [];
        const onError = (event: Event): void => {
          const failure = (event as ErrorEvent).error as
            | { message?: string; code?: string }
            | undefined;
          errors.push({
            message: failure?.message ?? (event as ErrorEvent).message,
            code: failure?.code ?? null,
          });
        };
        window.addEventListener('error', onError);

        const describeDom = (root: ShadowRoot | null): { structure: string; text: string } => {
          if (root === null) return { structure: 'NO_SHADOW_ROOT', text: '' };
          const parts: string[] = [];
          const walk = (node: ParentNode): void => {
            for (const child of node.children) {
              parts.push(
                child.tagName.toLowerCase() + (child.className === '' ? '' : `.${child.className}`),
              );
              walk(child);
            }
          };
          walk(root);
          return { structure: parts.join(' '), text: root.textContent ?? '' };
        };
        const allNodes = (root: Node): Node[] => {
          const found: Node[] = [];
          const walker = document.createTreeWalker(root, NodeFilter.SHOW_ALL);
          for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
            found.push(node);
          }
          return found;
        };

        /**
         * The DOM plain JavaScript builds for these props — the authored JSX
         * written out with `createElement`, into a real shadow root.
         */
        const buildNative = (items: readonly Row[]): ShadowRoot => {
          const root = document.createElement('div').attachShadow({ mode: 'open' });
          const ul = document.createElement('ul');
          root.append(ul);
          if (shapeKey === 'bare') {
            for (const item of items) {
              for (const child of item.children ?? []) {
                for (const nested of child.labels) {
                  const li = document.createElement('li');
                  li.textContent = nested.label;
                  ul.append(li);
                }
              }
            }
            return root;
          }
          items.forEach((item, i) => {
            const li = document.createElement('li');
            const label = document.createElement('b');
            label.textContent = item.label;
            const index = document.createElement('i');
            index.textContent = String(i);
            const span = document.createElement('span');
            for (const other of items) {
              const em = document.createElement('em');
              em.textContent = shapeKey === 'closure' ? other.label + '@' + i : other.label;
              span.append(em);
            }
            li.append(label, index, span);
            ul.append(li);
          });
          return root;
        };

        // 0. What native JavaScript builds for the SSR props.
        const nativeItems = ssrProps.items as readonly Row[];
        const native = describeDom(buildNative(nativeItems));

        // 1. SSR bytes parsed by the real browser parser (claim), or a bare host.
        const frame = document.createElement('div');
        if (phase === 'claim') frame.setHTMLUnsafe(api.ssrHost(ssrProps));
        else frame.append(document.createElement(tag));
        const host = frame.firstElementChild as HTMLElement & Record<string, unknown>;
        const serverRoot = phase === 'claim' ? host.shadowRoot : null;
        const serverNodes = serverRoot === null ? [] : allNodes(serverRoot);
        const server = phase === 'claim' ? describeDom(serverRoot) : null;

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

        // 2. Claim (or mount): define the element and connect the host.
        for (const [name, value] of Object.entries(ssrProps)) host[name] = value;
        customElements.define(tag, api.Element);
        document.body.append(frame);
        await settle();
        mutations.push(...observer.takeRecords().map((record) => record.type));
        observer.disconnect();

        const root = host.shadowRoot;
        const claimedNodes = root === null ? [] : allNodes(root);
        const sameNodes =
          phase === 'claim' &&
          serverRoot !== null &&
          root === serverRoot &&
          serverNodes.length > 0 &&
          serverNodes.length === claimedNodes.length &&
          serverNodes.every((node, index) => node === claimedNodes[index]);
        const initial = describeDom(root);

        // 3. Prop update → disconnect → reconnect → prop update.
        const stages: Array<{
          kind: string;
          attached: boolean;
          dom: { structure: string; text: string };
          expected: { structure: string; text: string };
        }> = [];
        let currentItems = nativeItems;
        for (const step of steps) {
          if (step.kind === 'update') {
            for (const [name, value] of Object.entries(step.props)) host[name] = value;
            currentItems = step.props.items as readonly Row[];
            await settle();
          } else if (step.kind === 'disconnect') {
            frame.remove();
            await settle();
          } else {
            document.body.append(frame);
            await settle();
          }
          stages.push({
            kind: step.kind,
            attached: host.isConnected,
            dom: describeDom(host.shadowRoot),
            expected: describeDom(buildNative(currentItems)),
          });
        }

        window.removeEventListener('error', onError);
        return {
          errors,
          native,
          server,
          initial,
          sameNodes,
          claimMutations: mutations.length,
          stages,
        };
      },
      { phase, tag: shape.tag, shapeKey: shape.key, ssrProps, steps },
    );
    return { pageErrors, ...result };
  } finally {
    await page.close();
  }
}

// ── the two authored bodies ─────────────────────────────────────────────────

function suite(shape: Shape): void {
  describe(`a nested list inside a list entry is claimable (${shape.key})`, () => {
    test('the compiled island emits an SSR host producer', () => {
      const compiled = admitted(shape);
      expect(compiled.ssrHostExport, 'the island must emit an SSR host producer').toEqual(
        expect.any(String),
      );
    }, 60_000);

    test('the SSR bytes parse into the DOM native JavaScript builds for the same props', async () => {
      const code = await bundle(admitted(shape));
      const result = await drive(code, shape, 'claim', { items: INITIAL }, []);

      expect(result.pageErrors, 'the page must report no uncaught error').toEqual([]);
      expect(result.errors, 'the window must report no uncaught error').toEqual([]);
      // The anchor: the reference builder and the SSR bytes must both carry the
      // text the sibling `map-index-block` suite already pins for this shape.
      expect(result.native?.text, 'the reference builder must be non-degenerate').toBe(
        shape.initialText,
      );
      expect(result.native?.structure, 'the reference builder shape').toBe(shape.initialStructure);
      expect(result.server, 'the SSR bytes must render what native JavaScript renders').toEqual(
        result.native,
      );
    }, 180_000);

    test('the claim adopts every server node in place and stays live through the lifecycle', async () => {
      const code = await bundle(admitted(shape));
      const result = await drive(code, shape, 'claim', { items: INITIAL }, [
        { kind: 'update', props: { items: RELABELLED } },
        { kind: 'disconnect' },
        { kind: 'reconnect' },
        { kind: 'update', props: { items: TRIMMED } },
      ]);

      expect(result.pageErrors, 'the page must report no uncaught error').toEqual([]);
      expect(result.errors, 'the window must report no uncaught error').toEqual([]);
      expect(result.server, 'the SSR bytes must render the nested list').toEqual(result.native);
      expect(result.initial, 'the claim must keep the server DOM').toEqual(result.server);
      expect(result.sameNodes, 'the claim must adopt every server node').toBe(true);
      expect(result.claimMutations, 'the claim must not write matching server DOM').toBe(0);
      expect(
        result.stages.map((stage) => stage.kind),
        'the lifecycle order',
      ).toEqual(['update', 'disconnect', 'reconnect', 'update']);
      expect(
        result.stages.map((stage) => stage.attached),
        'the host must disconnect and reconnect',
      ).toEqual([true, false, true, true]);
      expect(
        result.stages.map((stage) => stage.dom),
        'the claimed nested list stays live through the whole lifecycle',
      ).toEqual(result.stages.map((stage) => stage.expected));
    }, 180_000);

    test('a fresh mount stays live through the same lifecycle', async () => {
      const code = await bundle(admitted(shape));
      const result = await drive(code, shape, 'mount', { items: INITIAL }, [
        { kind: 'update', props: { items: RELABELLED } },
        { kind: 'disconnect' },
        { kind: 'reconnect' },
        { kind: 'update', props: { items: TRIMMED } },
      ]);

      expect(result.pageErrors, 'the page must report no uncaught error').toEqual([]);
      expect(result.errors, 'the window must report no uncaught error').toEqual([]);
      expect(result.server, 'a mount has no server bytes').toBeNull();
      expect(result.initial, 'the mount must render what native JavaScript renders').toEqual(
        result.native,
      );
      expect(
        result.stages.map((stage) => stage.kind),
        'the lifecycle order',
      ).toEqual(['update', 'disconnect', 'reconnect', 'update']);
      expect(
        result.stages.map((stage) => stage.attached),
        'the host must disconnect and reconnect',
      ).toEqual([true, false, true, true]);
      expect(
        result.stages.map((stage) => stage.dom),
        'the mounted nested list stays live through the whole lifecycle',
      ).toEqual(result.stages.map((stage) => stage.expected));
    }, 180_000);
  });
}

suite(CLOSURE_SHAPE);
suite(SHADOW_SHAPE);

test.each([
  [
    'arrow',
    'props.items.map((row) => row.children.map((child) => child.labels.map((label) => <li key={label.id}>{label.label}</li>)))',
  ],
  [
    'block',
    'props.items.map((row) => { const children = row.children; return children.map((child) => child.labels.map((label) => <li key={label.id}>{label.label}</li>)); })',
  ],
])(
  'a bare nested mapper (%s) claims and updates all entry ranges',
  async (spelling, mapper) => {
    const shape: Shape = {
      key: 'bare',
      tag: `oe-bare-map-${spelling}`,
      body: `return <ul>{${mapper}}</ul>;`,
      initialStructure: 'ul li li',
      initialText: 'AB',
    };
    const first: Row = { id: 'first', label: '', children: [{ labels: [A, B] }, { labels: [] }] };
    const empty: Row = { id: 'empty', label: '', children: [] };
    const reordered: Row = {
      ...first,
      children: [{ labels: [B, { ...A, label: 'X' }] }, { labels: [C] }],
    };
    const code = await bundle(admitted(shape));
    for (const phase of ['mount', 'claim'] as const) {
      const result = await drive(code, shape, phase, { items: [first, empty] }, [
        { kind: 'update', props: { items: [reordered, empty] } },
        { kind: 'update', props: { items: [empty, reordered] } },
        { kind: 'disconnect' },
        { kind: 'reconnect' },
        { kind: 'update', props: { items: [] } },
        { kind: 'update', props: { items: [empty, first] } },
      ]);
      expect(result.pageErrors).toEqual([]);
      expect(result.errors).toEqual([]);
      expect(result.initial).toEqual({
        structure: shape.initialStructure,
        text: shape.initialText,
      });
      if (phase === 'claim') {
        expect(result.server).toEqual(result.initial);
        expect(result.sameNodes).toBe(true);
        expect(result.claimMutations).toBe(0);
      }
      expect(result.stages.map(({ dom }) => dom)).toEqual(
        result.stages.map(({ expected }) => expected),
      );
      expect(result.stages.map(({ dom }) => dom.text)).toEqual([
        'BXC',
        'BXC',
        'BXC',
        'BXC',
        '',
        'AB',
      ]);
    }
  },
  180_000,
);

test('an arbitrary call returned by a mapper keeps the existing diagnostic', () => {
  const outcome = compile(
    'oe-bare-map-control',
    'return <ul>{props.items.map((row) => String(row.label))}</ul>;',
  );
  expect(outcome).toMatchObject({
    diagnostics: [{ code: 'OEC9042', message: 'a conditional branch must be JSX or null' }],
  });
});

test('a nested map still requires an inline callback', () => {
  const outcome = compile(
    'oe-bare-map-invalid-callback',
    'return <ul>{props.items.map((row) => row.children.map(renderChild))}</ul>;',
  );
  expect(outcome).toMatchObject({
    diagnostics: [{ code: 'OEC9042', message: 'a list mapper must be a single inline function' }],
  });
});
