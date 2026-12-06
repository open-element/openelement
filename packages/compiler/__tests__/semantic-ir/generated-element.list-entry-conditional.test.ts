/**
 * Alpha19 RED slice — Spelling 乙 of "a condition inside a list entry".
 *
 * Vitest project: `compiler`. The lifecycle half drives real Chromium through
 * the `playwright` package directly, exactly like the siblings
 * `generated-element.claimable-shapes.test.ts` and
 * `generated-element.nested-list-claim.test.ts` in this same project, so the
 * runner itself needs no DOM.
 *
 * The owner decision under test: the conditional IS the list callback's
 * RETURNED expression, with PLAIN ELEMENT arms —
 *
 *   props.items.map((item) => (item.on ? <b class="on">…</b> : <i class="off">…</i>))
 *
 * — and its `return`-block equivalent. This is ordinary TSX and must be
 * genuinely supported: the island must compile, expose an SSR host producer,
 * and the claim must adopt the server nodes in place instead of re-mounting a
 * region whose recipe dies on its first disconnect→reconnect.
 *
 * The sibling `generated-element.claimable-shapes.test.ts` owns the OTHER
 * spelling (the condition nested INSIDE the entry element). This file owns
 * only the returned-expression spelling and does not import from it.
 *
 * Every assertion is on observable behaviour: the compiled island must expose
 * an SSR host producer, the SSR bytes must parse into the DOM native JavaScript
 * builds for the same props, the claim must adopt those server nodes in place
 * with zero DOM mutations, and the claimed (and separately, a freshly mounted)
 * element must keep updating across a prop update, a disconnect, a reconnect
 * and a second prop update with zero page errors. No assertion reads emitted
 * source text, an internal step model, a golden or a byte-identity artifact.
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
  readonly on: boolean;
}

const FIRST: Row[] = [
  { id: 'a', label: 'A', on: true },
  { id: 'b', label: 'B', on: false },
];
/** Same positions, both branches flipped and both labels changed. */
const SWAPPED: Row[] = [
  { id: 'a', label: 'A2', on: false },
  { id: 'b', label: 'B2', on: true },
];
/** One entry — the list must shrink. */
const TRIMMED: Row[] = [{ id: 'a', label: 'A3', on: true }];

/** The island sidecar: property-only channels, no attribute channel. */
function sidecar(tag: string, properties: string): string {
  return (
    "import { defineIslandConfig } from '@openelement/router';\n" +
    'export const openElement = defineIslandConfig({\n' +
    `  tag: '${tag}',\n` +
    "  hydrate: 'load',\n" +
    "  root: 'shadow',\n" +
    `  properties: ${properties},\n` +
    '});\n'
  );
}

const ITEMS_PROPERTIES = '{ items: { attribute: false, default: [] } }';

/** One authored island: the sidecar, optional module declarations, one root. */
function island(tag: string, body: string, declarations = ''): string {
  return (
    sidecar(tag, ITEMS_PROPERTIES) +
    declarations +
    'function Root(props: { items: Array<{ id: string; label: string; on: boolean }> }) {\n' +
    body +
    '\n}\nexport default Root;\n'
  );
}

// ── the two Spelling 乙 bodies ───────────────────────────────────────────────

/** The conditional IS the arrow's returned expression. */
const ARROW_BODY = `  return (
    <ul>
      {props.items.map((item) => (
        item.on ? <b class="on">{item.label}</b> : <i class="off">{item.label}</i>
      ))}
    </ul>
  );`;

/** The `return`-block equivalent of the same returned expression. */
const BLOCK_BODY = `  return (
    <ul>
      {props.items.map((item) => {
        return item.on ? <b class="on">{item.label}</b> : <i class="off">{item.label}</i>;
      })}
    </ul>
  );`;

interface Shape {
  /** Which authored spelling of the returned expression this is. */
  readonly key: 'arrow' | 'block';
  readonly tag: string;
  readonly body: string;
  /**
   * The element tags in document order for `FIRST`, produced by the IN-PAGE
   * reference builder below. It anchors that builder so a degenerate (empty)
   * reference can never let the SSR-vs-native comparison pass vacuously.
   */
  readonly initialStructure: string;
  /** The visible text for `FIRST`, from the same reference builder. */
  readonly initialText: string;
}

const ARROW_SHAPE: Shape = {
  key: 'arrow',
  tag: 'oe-list-entry-conditional-arrow',
  body: ARROW_BODY,
  initialStructure: 'ul b.on i.off',
  initialText: 'AB',
};

const BLOCK_SHAPE: Shape = {
  key: 'block',
  tag: 'oe-list-entry-conditional-block',
  body: BLOCK_BODY,
  initialStructure: 'ul b.on i.off',
  initialText: 'AB',
};

// ── the boundary guard ──────────────────────────────────────────────────────

const GUARD_TAG = 'oe-list-entry-component-guard';

/**
 * A conditional whose arms are COMPONENT references inside a list entry. The
 * owner declined to widen component references inside a list entry, so this
 * must stay refused — today and after the Spelling 乙 fix.
 */
const GUARD_DECLARATIONS =
  'function Child(props: { value: string }) {\n' +
  '  return <span class="child">{props.value}</span>;\n' +
  '}\n';

const GUARD_BODY = `  return (
    <ul>
      {props.items.map((item) => (
        <li key={item.id}>{item.on ? <Child value={item.label} /> : null}</li>
      ))}
    </ul>
  );`;

// ── compile + bundle ────────────────────────────────────────────────────────

type CompileOutcome =
  | { readonly compiled: CompiledGeneratedElement }
  | { readonly diagnostics: readonly ElementCompilerDiagnostic[] };

function compile(tag: string, source: string): CompileOutcome {
  try {
    const compiled = compileGeneratedElementIfAdmitted(source, `/proj/${tag}.tsx`, {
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
    .map(
      (item) =>
        `${item.code} @ ${item.file}:${item.line}:${item.character} ` +
        `[${item.start}-${item.end}] ${item.message}`,
    )
    .join(' | ');
}

/** Compile and fail the test with the lane's own diagnostics when it refuses. */
function admitted(shape: Shape): CompiledGeneratedElement {
  const outcome = compile(shape.tag, island(shape.tag, shape.body));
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
  return bundleSsrIsland(compiled, '__oeListEntryConditional');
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
  /** What native JavaScript builds for `ssrProps`. */
  readonly native: Dom;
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
      async ({ phase, tag, ssrProps, steps }) => {
        const api = (
          window as unknown as {
            __oeListEntryConditional: {
              Element: CustomElementConstructor;
              ssrHost(props: unknown): string;
            };
          }
        ).__oeListEntryConditional;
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
         * written out with `createElement`, into a real shadow root. The
         * conditional IS the entry: one `<b class="on">` or `<i class="off">`
         * per item, straight into the `<ul>`.
         */
        const buildNative = (
          items: ReadonlyArray<{ id: string; label: string; on: boolean }>,
        ): ShadowRoot => {
          const root = document.createElement('div').attachShadow({ mode: 'open' });
          const ul = document.createElement('ul');
          root.append(ul);
          for (const item of items) {
            const entry = document.createElement(item.on ? 'b' : 'i');
            entry.className = item.on ? 'on' : 'off';
            entry.textContent = item.label;
            ul.append(entry);
          }
          return root;
        };

        // 0. What native JavaScript builds for the SSR props.
        const nativeItems = ssrProps.items as ReadonlyArray<{
          id: string;
          label: string;
          on: boolean;
        }>;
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
            currentItems = step.props.items as ReadonlyArray<{
              id: string;
              label: string;
              on: boolean;
            }>;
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
      { phase, tag: shape.tag, ssrProps, steps },
    );
    return { pageErrors, ...result };
  } finally {
    await page.close();
  }
}

// ── the two authored bodies ─────────────────────────────────────────────────

function suite(shape: Shape): void {
  describe(`a conditional returned by a list callback is claimable (${shape.key})`, () => {
    test('the compiled island emits an SSR host producer', () => {
      const compiled = admitted(shape);
      expect(compiled.ssrHostExport, 'the island must emit an SSR host producer').toEqual(
        expect.any(String),
      );
    }, 60_000);

    test('the SSR bytes parse into the DOM native JavaScript builds for the same props', async () => {
      const code = await bundle(admitted(shape));
      const result = await drive(code, shape, 'claim', { items: FIRST }, []);

      expect(result.pageErrors, 'the page must report no uncaught error').toEqual([]);
      expect(result.errors, 'the window must report no uncaught error').toEqual([]);
      // The anchor: the reference builder itself must be non-degenerate.
      expect(result.native.structure, 'the reference builder shape').toBe(shape.initialStructure);
      expect(result.native.text, 'the reference builder text').toBe(shape.initialText);
      expect(result.server, 'the SSR bytes must render what native JavaScript renders').toEqual(
        result.native,
      );
    }, 180_000);

    test('the claim adopts every server node in place and stays live through the lifecycle', async () => {
      const code = await bundle(admitted(shape));
      const result = await drive(code, shape, 'claim', { items: FIRST }, [
        { kind: 'update', props: { items: SWAPPED } },
        { kind: 'disconnect' },
        { kind: 'reconnect' },
        { kind: 'update', props: { items: TRIMMED } },
      ]);

      expect(result.pageErrors, 'the page must report no uncaught error').toEqual([]);
      expect(result.errors, 'the window must report no uncaught error').toEqual([]);
      expect(result.server, 'the SSR bytes must render one branch per entry').toEqual(
        result.native,
      );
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
        'the claimed entries stay live through the whole lifecycle',
      ).toEqual(result.stages.map((stage) => stage.expected));
    }, 180_000);

    test('a fresh mount stays live through the same lifecycle', async () => {
      const code = await bundle(admitted(shape));
      const result = await drive(code, shape, 'mount', { items: FIRST }, [
        { kind: 'update', props: { items: SWAPPED } },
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
        'the mounted entries stay live through the whole lifecycle',
      ).toEqual(result.stages.map((stage) => stage.expected));
    }, 180_000);
  });
}

suite(ARROW_SHAPE);
suite(BLOCK_SHAPE);

// ── boundary guard ──────────────────────────────────────────────────────────

describe('a component reference in a list entry condition branch stays refused', () => {
  test('the lane refuses it with the M06b1b child update hook diagnostic', () => {
    const outcome = compile(GUARD_TAG, island(GUARD_TAG, GUARD_BODY, GUARD_DECLARATIONS));
    if (!('diagnostics' in outcome)) {
      throw new Error('the lane admitted a component reference inside a list entry');
    }
    const refused = outcome.diagnostics.filter(
      (item) => item.code === 'OEIR_LEAF_UNSUPPORTED_COMPONENT',
    );
    expect(
      refused.length,
      `expected OEIR_LEAF_UNSUPPORTED_COMPONENT; got ${describeDiagnostics(outcome.diagnostics)}`,
    ).toBeGreaterThan(0);
    for (const diagnostic of refused) {
      expect(diagnostic.message, 'the refusal names the missing child update hook').toContain(
        'needs the child update hook (M06b1b)',
      );
      expect(diagnostic.file, 'the diagnostic names the authored module').toBe(
        `/proj/${GUARD_TAG}.tsx`,
      );
    }
  }, 60_000);
});
