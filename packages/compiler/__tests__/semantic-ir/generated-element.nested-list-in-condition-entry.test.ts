/**
 * A4 verification slice — the shape that A3 newly ADMITS and nothing covers.
 *
 * Removing `structure-claimability.ts:139` (`case 'condition'`: `if (chunk ===
 * 'list') return false`) admits a condition inside a list entry. The chunk the
 * condition hands to its branch children is `'condition'`, NOT `'list'`, so the
 * `case 'list'` guard at `:169` — which only refuses `chunk === 'list'` — no
 * longer protects anything once a condition intervenes.
 *
 * The shape below is therefore newly claimable after A3 and has no test today:
 * a LIST nested inside a CONDITION nested inside a LIST ENTRY.
 *
 * The purpose of this file is to measure, not to assume:
 * - If it passes, it becomes the regression pin that keeps the admitted surface
 *   honest, and A3's boundary is proven rather than guessed.
 * - If it fails, A3 widened the claim surface past what the claim emitter
 *   supports, and the claimability gate must be narrowed (the chunk string
 *   loses list-entry ancestry; that is a design decision for the lead).
 *
 * Every assertion is on observable behaviour. No assertion reads emitted text,
 * an internal step model or a golden.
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
  readonly tags: readonly string[];
}

const TAG = 'oe-claimable-nested-list-in-cond-entry';

const SIDECAR =
  "import { defineIslandConfig } from '@openelement/router';\n" +
  'export const openElement = defineIslandConfig({\n' +
  `  tag: '${TAG}',\n` +
  "  hydrate: 'load',\n" +
  "  root: 'shadow',\n" +
  '  properties: { items: { attribute: false, default: [] } },\n' +
  '});\n';

/** list inside condition inside list entry — the shape A3 newly admits. */
const BODY = `  return (
    <ul>
      {props.items.map((item) => (
        <li key={item.id}>
          {item.on ? (
            <ul class="tags">
              {item.tags.map((tag) => (
                <li key={tag}>{tag}</li>
              ))}
            </ul>
          ) : (
            <i class="off">{item.label}</i>
          )}
        </li>
      ))}
    </ul>
  );`;

const SOURCE =
  SIDECAR +
  'function Root(props: { items: Array<{ id: string; label: string; on: boolean; tags: string[] }> }) {\n' +
  BODY +
  '\n}\nexport default Root;\n';

function compile(): CompiledGeneratedElement {
  const compiled = compileGeneratedElementIfAdmitted(SOURCE, `/proj/${TAG}.tsx`, {
    site: { tag: TAG, root: 'shadow' },
  });
  if (compiled === null) throw new Error(`the lane did not own /proj/${TAG}.tsx`);
  return compiled;
}

function bundle(compiled: CompiledGeneratedElement): Promise<string> {
  return bundleSsrIsland(compiled, '__oeA4');
}

type Update = { readonly kind: 'update'; readonly props: Record<string, unknown> };
type Disconnect = { readonly kind: 'disconnect' };
type Reconnect = { readonly kind: 'reconnect' };
type Step = Update | Disconnect | Reconnect;

interface Dom {
  readonly structure: string;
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
  readonly sameNodes: boolean;
  readonly claimMutations: number;
  readonly stages: readonly Stage[];
}

let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(() => browser?.close());

async function drive(
  code: string,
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
            __oeA4: {
              Element: CustomElementConstructor;
              ssrHost(props: unknown): string;
            };
          }
        ).__oeA4;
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
        return { errors, server, claimed, sameNodes, claimMutations: mutations.length, stages };
      },
      { tag: TAG, ssrProps, steps },
    );
    return { pageErrors, ...result };
  } finally {
    await page.close();
  }
}

describe('a list inside a condition inside a list entry', () => {
  test('the compiled island emits an SSR host producer', () => {
    const compiled = compile();
    expect(compiled.ssrHostExport, 'the island must emit an SSR host producer').toEqual(
      expect.any(String),
    );
  }, 60_000);

  test('SSR bytes are claimed in place and survive disconnect, reconnect and prop updates', async () => {
    const code = await bundle(compile());
    const first: Row[] = [
      { id: 'a', label: 'A', on: true, tags: ['x', 'y'] },
      { id: 'b', label: 'B', on: false, tags: [] },
    ];
    const swapped: Row[] = [
      { id: 'a', label: 'A2', on: false, tags: ['x', 'y'] },
      { id: 'b', label: 'B2', on: true, tags: ['z'] },
    ];
    const trimmed: Row[] = [{ id: 'a', label: 'A3', on: true, tags: ['q'] }];
    const result = await drive(code, { items: first }, [
      { kind: 'update', props: { items: swapped } },
      { kind: 'disconnect' },
      { kind: 'reconnect' },
      { kind: 'update', props: { items: trimmed } },
    ]);

    expect(result.pageErrors, 'the page must report no uncaught error').toEqual([]);
    expect(result.errors, 'the window must report no uncaught error').toEqual([]);
    expect(result.server, 'the SSR bytes must render the nested list per entry').toEqual({
      structure: 'ul li ul.tags li li li i.off',
      text: 'xyB',
    });
    expect(result.claimed, 'the claim must keep the server DOM').toEqual({
      structure: 'ul li ul.tags li li li i.off',
      text: 'xyB',
    });
    expect(result.sameNodes, 'the claim must adopt every server node').toBe(true);
    expect(result.claimMutations, 'the claim must not write matching server DOM').toBe(0);
    expect(result.stages, 'the claimed entries stay live through the whole lifecycle').toEqual([
      {
        kind: 'update',
        attached: true,
        dom: { structure: 'ul li i.off li ul.tags li', text: 'A2z' },
      },
      {
        kind: 'disconnect',
        attached: false,
        dom: { structure: 'ul li i.off li ul.tags li', text: 'A2z' },
      },
      {
        kind: 'reconnect',
        attached: true,
        dom: { structure: 'ul li i.off li ul.tags li', text: 'A2z' },
      },
      {
        kind: 'update',
        attached: true,
        dom: { structure: 'ul li ul.tags li', text: 'q' },
      },
    ]);
  }, 180_000);
});
