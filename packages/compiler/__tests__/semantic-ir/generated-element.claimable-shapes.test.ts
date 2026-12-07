/**
 * Alpha19 RED slice — two ordinary authored shapes that must become CLAIMABLE.
 *
 * Vitest project: `compiler`. The lifecycle half drives real Chromium through
 * the `playwright` package directly, exactly like the sibling
 * `generated-element.map-index-block.test.ts` in this same project, so the
 * runner itself needs no DOM.
 *
 * The owner decision under test: a component reference WITH props inside a
 * condition branch, and a condition inside a list entry, are ordinary TSX and
 * must be genuinely supported — which means the island must emit a claim (and
 * therefore an SSR host producer) instead of a mount-only root whose recipe
 * permanently dies on its first disconnect→reconnect.
 *
 * Every assertion is on observable behaviour: the compiled island must expose
 * an SSR host producer, the SSR bytes the producer emits must parse into the
 * DOM native JavaScript would build for the same props, the claim must adopt
 * those nodes in place, and the claimed element must keep updating across a
 * prop update, a disconnect, a reconnect and a second prop update with zero
 * page errors. No assertion reads emitted text, an internal step model or a
 * golden.
 */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { chromium, type Browser } from 'playwright';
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

// ── shape 1: a component reference WITH props inside a condition branch ─────

const CONDITION_CHILD_TAG = 'oe-claimable-condition-child';

const CONDITION_CHILD_SIDECAR = sidecar(
  CONDITION_CHILD_TAG,
  "{ on: { attribute: false, default: true }, value: { attribute: false, default: 'a' } }",
);

/** `{cond ? <Child value={x} /> : null}` — the branch carries real props. */
const CONDITION_CHILD_BODY = `  return (
    <div class="wrap">
      {props.on ? <Child value={props.value} /> : null}
    </div>
  );`;

const CONDITION_CHILD_SOURCE =
  CONDITION_CHILD_SIDECAR +
  'function Child(props: { value: string }) {\n' +
  '  return <span class="child">{props.value}</span>;\n' +
  '}\n' +
  'function Root(props: { on: boolean; value: string }) {\n' +
  CONDITION_CHILD_BODY +
  '\n}\nexport default Root;\n';

// ── shape 2: a condition inside a list entry ────────────────────────────────

const LIST_CONDITION_TAG = 'oe-claimable-list-condition';

const LIST_CONDITION_SIDECAR = sidecar(
  LIST_CONDITION_TAG,
  '{ items: { attribute: false, default: [] } }',
);

/** `{items.map(item => <li>{item.on ? <b/> : <i/>}</li>)}` — a branch per entry. */
const LIST_CONDITION_BODY = `  return (
    <ul>
      {props.items.map((item) => {
        const show = item.on;
        return (
          <li key={item.id}>
            {show ? <b class="on">{item.label}</b> : <i class="off">{item.label}</i>}
          </li>
        );
      })}
    </ul>
  );`;

const LIST_CONDITION_SOURCE =
  LIST_CONDITION_SIDECAR +
  'function Root(props: { items: Array<{ id: string; label: string; on: boolean }> }) {\n' +
  LIST_CONDITION_BODY +
  '\n}\nexport default Root;\n';

// ── compile + bundle ────────────────────────────────────────────────────────

function compile(tag: string, source: string): CompiledGeneratedElement {
  const compiled = compileGeneratedElementIfAdmitted(source, `/proj/${tag}.tsx`, {
    site: { tag, root: 'shadow' },
  });
  if (compiled === null) throw new Error(`the lane did not own /proj/${tag}.tsx`);
  return compiled;
}

/**
 * Bundle the compiled island with the REAL element runtime and the REAL shell,
 * as an IIFE the page can load with a script tag.
 */
function bundle(compiled: CompiledGeneratedElement): Promise<string> {
  return bundleSsrIsland(compiled, '__oeClaimableShapes');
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
}

interface Drive {
  readonly pageErrors: readonly string[];
  readonly errors: readonly { message: string; code: string | null }[];
  readonly server: Dom;
  readonly claimed: Dom;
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
 * SSR bytes → claim → prop update → disconnect → reconnect → prop update, in
 * real Chromium, with every page error captured.
 */
async function drive(
  code: string,
  tag: string,
  ssrProps: Record<string, unknown>,
  steps: readonly Step[],
): Promise<Drive> {
  const page = await browser.newPage();
  const pageErrors: string[] = [];
  page.on('pageerror', (error) => pageErrors.push(error.message));
  try {
    await page.addScriptTag({ content: code });
    const result = await page.evaluate(
      async ({ tag, ssrProps, steps }) => {
        const api = (
          window as unknown as {
            __oeClaimableShapes: {
              Element: CustomElementConstructor;
              ssrHost(props: unknown): string;
            };
          }
        ).__oeClaimableShapes;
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

        // 1. SSR bytes, parsed by the real browser parser.
        const frame = document.createElement('div');
        frame.setHTMLUnsafe(api.ssrHost(ssrProps));
        const host = frame.firstElementChild as HTMLElement & Record<string, unknown>;
        const serverRoot = host.shadowRoot;
        const serverNodes = serverRoot === null ? [] : allNodes(serverRoot);
        const server = describeDom(serverRoot);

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

        // 2. Claim: define the element and connect the server-rendered host.
        for (const [name, value] of Object.entries(ssrProps)) host[name] = value;
        customElements.define(tag, api.Element);
        document.body.append(frame);
        await settle();
        mutations.push(...observer.takeRecords().map((record) => record.type));
        observer.disconnect();

        const root = host.shadowRoot;
        const claimedNodes = root === null ? [] : allNodes(root);
        const sameNodes =
          serverRoot !== null &&
          root === serverRoot &&
          serverNodes.length > 0 &&
          serverNodes.length === claimedNodes.length &&
          serverNodes.every((node, index) => node === claimedNodes[index]);
        const claimed = describeDom(root);

        // 3. Prop update → disconnect → reconnect → prop update.
        const stages: Stage[] = [];
        for (const step of steps) {
          if (step.kind === 'update') {
            for (const [name, value] of Object.entries(step.props)) host[name] = value;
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
          });
        }

        window.removeEventListener('error', onError);
        return {
          errors,
          server,
          claimed,
          sameNodes,
          claimMutations: mutations.length,
          stages,
        };
      },
      { tag, ssrProps, steps },
    );
    return { pageErrors, ...result };
  } finally {
    await page.close();
  }
}

// ── shape 1 ─────────────────────────────────────────────────────────────────

describe('a component reference with props inside a condition branch is claimable', () => {
  test('the compiled island emits an SSR host producer', () => {
    const compiled = compile(CONDITION_CHILD_TAG, CONDITION_CHILD_SOURCE);
    expect(compiled.ssrHostExport, 'the island must emit an SSR host producer').toEqual(
      expect.any(String),
    );
  }, 60_000);

  test('SSR bytes are claimed in place and survive disconnect, reconnect and prop updates', async () => {
    const code = await bundle(compile(CONDITION_CHILD_TAG, CONDITION_CHILD_SOURCE));
    const result = await drive(code, CONDITION_CHILD_TAG, { on: true, value: 'alpha' }, [
      { kind: 'update', props: { value: 'beta' } },
      { kind: 'disconnect' },
      { kind: 'reconnect' },
      { kind: 'update', props: { value: 'gamma' } },
    ]);

    expect(result.pageErrors, 'the page must report no uncaught error').toEqual([]);
    expect(result.errors, 'the window must report no uncaught error').toEqual([]);
    expect(result.server, 'the SSR bytes must render the condition branch').toEqual({
      structure: 'div.wrap span.child',
      text: 'alpha',
    });
    expect(result.claimed, 'the claim must keep the server DOM').toEqual({
      structure: 'div.wrap span.child',
      text: 'alpha',
    });
    expect(result.sameNodes, 'the claim must adopt every server node').toBe(true);
    expect(result.claimMutations, 'the claim must not write matching server DOM').toBe(0);
    expect(result.stages, 'the claimed branch stays live through the whole lifecycle').toEqual([
      { kind: 'update', attached: true, dom: { structure: 'div.wrap span.child', text: 'beta' } },
      {
        kind: 'disconnect',
        attached: false,
        dom: { structure: 'div.wrap span.child', text: 'beta' },
      },
      {
        kind: 'reconnect',
        attached: true,
        dom: { structure: 'div.wrap span.child', text: 'beta' },
      },
      { kind: 'update', attached: true, dom: { structure: 'div.wrap span.child', text: 'gamma' } },
    ]);
  }, 180_000);
});

// ── shape 2 ─────────────────────────────────────────────────────────────────

describe('a condition inside a list entry is claimable', () => {
  test('the compiled island emits an SSR host producer', () => {
    const compiled = compile(LIST_CONDITION_TAG, LIST_CONDITION_SOURCE);
    expect(compiled.ssrHostExport, 'the island must emit an SSR host producer').toEqual(
      expect.any(String),
    );
  }, 60_000);

  test('SSR bytes are claimed in place and survive disconnect, reconnect and prop updates', async () => {
    const code = await bundle(compile(LIST_CONDITION_TAG, LIST_CONDITION_SOURCE));
    const first: Row[] = [
      { id: 'a', label: 'A', on: true },
      { id: 'a', label: 'B', on: false },
    ];
    const swapped: Row[] = [
      { id: 'a', label: 'A2', on: false },
      { id: 'a', label: 'B2', on: true },
    ];
    const trimmed: Row[] = [{ id: 'a', label: 'A3', on: true }];
    const result = await drive(code, LIST_CONDITION_TAG, { items: first }, [
      {
        kind: 'update',
        props: { items: first.map((row) => ({ ...row, label: `${row.label}1` })) },
      },
      { kind: 'update', props: { items: swapped } },
      { kind: 'disconnect' },
      { kind: 'reconnect' },
      { kind: 'update', props: { items: trimmed } },
    ]);

    expect(result.pageErrors, 'the page must report no uncaught error').toEqual([]);
    expect(result.errors, 'the window must report no uncaught error').toEqual([]);
    expect(result.server, 'the SSR bytes must render one branch per entry').toEqual({
      structure: 'ul li b.on li i.off',
      text: 'AB',
    });
    expect(result.claimed, 'the claim must keep the server DOM').toEqual({
      structure: 'ul li b.on li i.off',
      text: 'AB',
    });
    expect(result.sameNodes, 'the claim must adopt every server node').toBe(true);
    expect(result.claimMutations, 'the claim must not write matching server DOM').toBe(0);
    expect(result.stages, 'the claimed entries stay live through the whole lifecycle').toEqual([
      { kind: 'update', attached: true, dom: { structure: 'ul li b.on li i.off', text: 'A1B1' } },
      { kind: 'update', attached: true, dom: { structure: 'ul li i.off li b.on', text: 'A2B2' } },
      {
        kind: 'disconnect',
        attached: false,
        dom: { structure: 'ul li i.off li b.on', text: 'A2B2' },
      },
      {
        kind: 'reconnect',
        attached: true,
        dom: { structure: 'ul li i.off li b.on', text: 'A2B2' },
      },
      { kind: 'update', attached: true, dom: { structure: 'ul li b.on', text: 'A3' } },
    ]);
  }, 180_000);
});
