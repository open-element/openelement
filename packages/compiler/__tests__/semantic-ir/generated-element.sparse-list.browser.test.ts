import { afterAll, beforeAll, expect, test } from 'vitest';
import { chromium, type Browser } from 'playwright';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { bundleSsrIsland } from './testlib/generated-claim-bundle.ts';

const TAG = 'oe-sparse-rows';
const SOURCE = `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: '${TAG}', root: 'shadow', hydrate: 'load',
  properties: { rows: { attribute: false, default: [] } },
});
type RowProps = { id?: string; label?: string };
function Row(props: RowProps & { index: number }) {
  return <li data-id={props.id ?? 'undefined'}>{(props.label ?? 'present undefined') + '@' + props.index}</li>;
}
function Rows(props: { rows: { id: string; label: string }[] }) {
  return <ul>{props.rows.map((row, index) => <Row key={row?.id ?? 'undefined-' + index} {...row} index={index} />)}</ul>;
}
export default Rows;`;

let browser: Browser;
let code: string;

beforeAll(async () => {
  const compiled = compileGeneratedElementIfAdmitted(SOURCE, '/project/SparseRows.tsx', {
    site: { tag: TAG, root: 'shadow' },
  });
  if (compiled === null) throw new Error('the generated element lane did not admit Rows');
  code = await bundleSsrIsland(compiled, '__oeSparseRows');
  browser = await chromium.launch();
});

afterAll(() => browser?.close());

test.each(['claim', 'mount'] as const)(
  '%s skips absent indices and keeps authored indexes through a sparse update',
  async (phase) => {
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    try {
      await page.addScriptTag({ content: code });
      const result = await page.evaluate(
        async ({ tag, phase }) => {
          interface Row {
            id: string;
            label: string;
          }
          const api = (
            window as unknown as {
              __oeSparseRows: {
                Element: CustomElementConstructor;
                ssrHost(props: { rows: (Row | undefined)[] }): string;
              };
            }
          ).__oeSparseRows;
          const initial = (read?: () => void) => {
            const rows = new Array<Row | undefined>(5);
            Object.defineProperty(rows, 1, {
              get() {
                read?.();
                rows[3] = { id: 'c', label: 'inserted' };
                rows[5] = { id: 'd', label: 'beyond initial length' };
                return { id: 'a', label: 'first' };
              },
            });
            rows[2] = undefined;
            const prototype = Object.create(Array.prototype) as (Row | undefined)[];
            prototype[4] = { id: 'b', label: 'inherited' };
            Object.setPrototypeOf(rows, prototype);
            return rows;
          };
          const updated = () => {
            const rows = new Array<Row | undefined>(5);
            rows[0] = { id: 'b', label: 'moved' };
            rows[2] = { id: 'a', label: 'moved first' };
            rows[4] = undefined;
            return rows;
          };
          const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
          const frame = document.createElement('div');
          let reads = 0;
          const countRead = () => reads++;
          if (phase === 'claim') {
            frame.setHTMLUnsafe(
              api.ssrHost({
                get rows() {
                  return initial(countRead);
                },
              }),
            );
          } else {
            frame.append(document.createElement(tag));
          }
          const host = frame.firstElementChild as HTMLElement & { rows: (Row | undefined)[] };
          const nodes = () => [...(host.shadowRoot?.querySelectorAll('li') ?? [])];
          const expected = (rows: (Row | undefined)[]) =>
            rows
              .map((row, index) => (row?.label ?? 'present undefined') + '@' + index)
              .filter(Boolean);
          const seeded = nodes();
          const seededText = seeded.map((node) => node.textContent);
          const ssrReads = reads;
          host.rows = initial(countRead);
          customElements.define(tag, api.Element);
          document.body.append(frame);
          await settle();
          const original = nodes();
          const initialText = original.map((node) => node.textContent);
          const clientReads = reads - ssrReads;
          host.rows = updated();
          await settle();
          const final = nodes();
          return {
            seededText,
            ssrReads,
            clientReads,
            initialText,
            initialExpected: expected(initial()),
            nextText: final.map((node) => node.textContent),
            nextExpected: expected(updated()),
            adopted: original.every((node, index) => node === seeded[index]),
            reordered: final[0] === original[3] && final[1] === original[0],
            replacedUndefined: final[2] !== original[1],
          };
        },
        { tag: TAG, phase },
      );
      expect(errors).toEqual([]);
      expect(result.initialExpected).toEqual([
        'first@1',
        'present undefined@2',
        'inserted@3',
        'inherited@4',
      ]);
      expect(result.initialText).toEqual(result.initialExpected);
      expect(result.clientReads).toBe(1);
      expect(result.nextText).toEqual(result.nextExpected);
      if (phase === 'claim') {
        expect(result.seededText).toEqual(result.initialExpected);
        expect(result.ssrReads).toBe(1);
        expect(result.adopted).toBe(true);
      }
      expect(result.reordered).toBe(true);
      expect(result.replacedUndefined).toBe(true);
    } finally {
      await page.close();
    }
  },
);
