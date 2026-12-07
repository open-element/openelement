import { afterAll, beforeAll, expect, test } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { bundleSsrIsland } from './testlib/generated-claim-bundle.ts';

let browser: Browser;
beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(() => browser?.close());

function author(tag: string, keyed: boolean, spread: boolean): string {
  const inputs = spread
    ? 'label="earlier" {...row}'
    : 'id={row.id} label={row.label} kind={row.kind}';
  return `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: '${tag}', root: 'shadow', hydrate: 'load',
  properties: { rows: { attribute: false, default: [] } },
});
type RowProps = { id: string; label: string; kind?: string; marker?: string; key?: string };
function Row(props: RowProps) {
  return <li data-id={props.id}>{props.label + '|' + (props.kind ?? 'missing') + '|' + (props.marker ?? 'missing') + '|' + (props.key ?? 'hidden')}</li>;
}
function Rows(props: { rows: RowProps[] }) {
  return <ul>{props.rows.map((row) => <Row ${keyed ? 'key={row.id} ' : ''}${inputs} marker="later" />)}</ul>;
}
export default Rows;`;
}

test.each([
  [false, true],
  [true, true],
  [true, false],
])(
  'list child props retain and update rows (keyed=%s, spread=%s)',
  async (keyed, spread) => {
    const tag = `oe-${keyed ? 'keyed' : 'positional'}-child-${spread ? 'spread' : 'explicit'}`;
    const compiled = compileGeneratedElementIfAdmitted(
      author(tag, keyed, spread),
      '/project/Rows.tsx',
      {
        site: { tag, root: 'shadow' },
      },
    );
    if (compiled === null) throw new Error('the generated element lane did not admit Rows');
    const code = await bundleSsrIsland(compiled, '__oeListChildSpread');
    for (const phase of ['claim', 'mount'] as const) {
      const page = await browser.newPage();
      const errors: string[] = [];
      page.on('pageerror', (error) => errors.push(error.message));
      try {
        await page.addScriptTag({ content: code });
        const result = await page.evaluate(
          async ({ tag, phase, keyed, spread }) => {
            const api = (
              window as unknown as {
                __oeListChildSpread: {
                  Element: CustomElementConstructor;
                  ssrHost(props: unknown): string;
                };
              }
            ).__oeListChildSpread;
            const reads: string[] = [];
            const row = (id: string, label: string, kind?: string) => ({
              id,
              marker: 'spread',
              key: 'hidden-key',
              ...(kind === undefined ? {} : { kind }),
              get label() {
                reads.push(label);
                return label;
              },
            });
            const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
            const frame = document.createElement('div');
            if (phase === 'claim') {
              // A supplied prop accessor takes the content-only seed path. That
              // isolates authored prop reads from host JSON serialization.
              frame.setHTMLUnsafe(
                api.ssrHost({
                  get rows() {
                    return [row('a', 'A', 'present'), row('b', 'B')];
                  },
                }),
              );
            } else {
              frame.append(document.createElement(tag));
            }
            const ssrReads = reads.splice(0);
            const host = frame.firstElementChild as HTMLElement & { rows: unknown };
            const items = () => [...(host.shadowRoot?.querySelectorAll('li') ?? [])];
            const text = () => items().map((item) => item.textContent);
            const original = items();
            const mutations: MutationRecord[] = [];
            const observer = new MutationObserver((records) => mutations.push(...records));
            if (host.shadowRoot !== null) {
              observer.observe(host.shadowRoot, {
                subtree: true,
                childList: true,
                characterData: true,
                attributes: true,
              });
            }
            host.rows = [row('a', 'A', 'present'), row('b', 'B')];
            customElements.define(tag, api.Element);
            document.body.append(frame);
            await settle();
            mutations.push(...observer.takeRecords());
            observer.disconnect();
            const mounted = items();
            const claimedInPlace =
              original.length === 2 && original.every((node, i) => mounted[i] === node);
            const initial = text();
            const initialReads = reads.splice(0);
            let failure: { message: string | undefined; text: (string | null)[] } | null = null;
            if (spread) {
              let message: string | undefined;
              try {
                host.rows = [
                  {
                    id: 'a',
                    get label(): string {
                      throw new Error('row getter');
                    },
                  },
                  row('b', 'wrong'),
                ];
              } catch (error) {
                message = (error as Error).message;
              }
              failure = { message, text: text() };
              reads.splice(0);
            }
            host.rows = [row('b', 'B2'), row('a', 'A2')];
            await settle();
            const beforeDetach = items();
            const reorderedInPlace = mounted.every(
              (node, i) => beforeDetach[keyed ? 1 - i : i] === node,
            );
            const updated = text();
            const updatedReads = reads.splice(0);
            frame.remove();
            await settle();
            document.body.append(frame);
            await settle();
            const reconnectedInPlace = items().every((node, i) => node === beforeDetach[i]);
            const reconnectReads = reads.splice(0);
            host.rows = [row('a', 'A3', 'restored')];
            await settle();
            const removedInPlace = items()[0] === beforeDetach[keyed ? 1 : 0];
            return {
              ssrReads,
              initial,
              initialReads,
              claimedInPlace,
              mutations: mutations.length,
              failure,
              updated,
              updatedReads,
              reorderedInPlace,
              reconnectedInPlace,
              reconnectReads,
              removed: text(),
              removedReads: reads,
              removedInPlace,
            };
          },
          { tag, phase, keyed, spread },
        );
        expect(errors).toEqual([]);
        expect(result.initial).toEqual(['A|present|later|hidden', 'B|missing|later|hidden']);
        expect(result.initialReads).toEqual(['A', 'B']);
        if (phase === 'claim') {
          expect(result.ssrReads).toEqual(['A', 'B']);
          expect(result.claimedInPlace).toBe(true);
          expect(result.mutations).toBe(0);
        }
        if (spread) expect(result.failure).toEqual({ message: 'row getter', text: result.initial });
        expect(result.updated).toEqual(['B2|missing|later|hidden', 'A2|missing|later|hidden']);
        // Spreads eagerly copy their getters in authored row order. Explicit
        // props remain per-read getters and their slots can refresh in scheduler order.
        if (spread) expect(result.updatedReads).toEqual(['B2', 'A2']);
        else expect([...result.updatedReads].sort()).toEqual(['A2', 'B2']);
        expect(result.reorderedInPlace).toBe(true);
        expect(result.reconnectedInPlace).toBe(true);
        expect(result.reconnectReads).toEqual(['B2', 'A2']);
        expect(result.removed).toEqual(['A3|restored|later|hidden']);
        expect(result.removedReads).toEqual(['A3']);
        expect(result.removedInPlace).toBe(true);
      } finally {
        await page.close();
      }
    }
  },
  120_000,
);

test('a sparse child root stays inside its keyed entry when its range grows or shrinks', async () => {
  const tag = 'oe-changing-child-root';
  const source = author(tag, true, true)
    .replace('return <li data-id={props.id}>', 'return props.kind ? <li data-id={props.id}>')
    .replace('</li>;', '</li> : null;');
  const compiled = compileGeneratedElementIfAdmitted(source, '/project/Changing.tsx', {
    site: { tag, root: 'shadow' },
  });
  if (compiled === null) throw new Error('the generated element lane did not admit Rows');
  const code = await bundleSsrIsland(compiled, '__oeChangingChildRoot');
  const page = await browser.newPage();
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  try {
    await page.addScriptTag({ content: code });
    const result = await page.evaluate(async (tag) => {
      const api = (
        window as unknown as {
          __oeChangingChildRoot: {
            Element: CustomElementConstructor;
            ssrHost(props: unknown): string;
          };
        }
      ).__oeChangingChildRoot;
      const frame = document.createElement('div');
      const a = { id: 'a', label: 'A', kind: 'shown' };
      const b = { id: 'b', label: 'B', kind: 'shown' };
      const c = { id: 'c', label: 'C', kind: 'shown' };
      frame.setHTMLUnsafe(api.ssrHost({ rows: [a, b] }));
      const host = frame.firstElementChild as HTMLElement & { rows: unknown };
      const elements = () => [...(host.shadowRoot?.querySelectorAll('li') ?? [])];
      const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
      const original = elements();
      customElements.define(tag, api.Element);
      document.body.append(frame);
      await settle();
      const claimed = elements();
      host.rows = [b, c, { ...a, kind: undefined }];
      await settle();
      const shrunk = elements();
      host.rows = [a, c, b];
      await settle();
      const grown = elements();
      return {
        claimed: claimed.length === 2 && claimed.every((node, index) => node === original[index]),
        shrunk: shrunk.map((node) => node.dataset.id),
        grown: grown.map((node) => node.dataset.id),
        preserved: shrunk[0] === original[1] && grown[1] === shrunk[1] && grown[2] === original[1],
        fresh: grown[0] !== original[0],
      };
    }, tag);
    expect(errors).toEqual([]);
    expect(result).toEqual({
      claimed: true,
      shrunk: ['b', 'c'],
      grown: ['a', 'c', 'b'],
      preserved: true,
      fresh: true,
    });
  } finally {
    await page.close();
  }
}, 120_000);
