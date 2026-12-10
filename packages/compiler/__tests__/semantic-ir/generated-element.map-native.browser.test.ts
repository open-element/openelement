import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type Browser } from 'playwright';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { engines } from './generated-leaf.claim.browser-testlib.ts';
import { bundleSsrIsland } from './testlib/generated-claim-bundle.ts';

const tag = 'oe-native-map';
const file = '/project/NativeMap.tsx';

function source(nested: boolean): string {
  return `import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: '${tag}', root: 'shadow', hydrate: 'load',
  properties: { rows: { attribute: false, default: [] } },
});
export default function Rows(props: { rows: { id: string; label: string }[] }) {
  return <ul>{(props.rows.length ? props.rows : null)?.map((row, index) => {
    const label = row.label;
    const position = index + 1;
    return <li key={label + row.id}>{${nested ? 'label && <b>{label}</b>' : 'label'}}{position}</li>;
  })}</ul>;
}`;
}

for (const engine of engines()) {
  describe(engine.name, () => {
    let browser: Browser;
    beforeAll(async () => {
      browser = await engine.launch();
    }, 60_000);
    afterAll(() => browser?.close(), 60_000);

    test.each([
      ['flat', false],
      ['nested', true],
    ] as const)(
      '%s list snapshots native array indexes and evaluates locals before each key once',
      async (_shape, nested) => {
        const compiled = compileGeneratedElementIfAdmitted(source(nested), file, {
          site: { tag, root: 'shadow' },
        });
        if (compiled === null) throw new Error('the generated element must be compiled');
        const code = await bundleSsrIsland(compiled, '__oeNativeMap');
        for (const phase of ['mount', 'claim'] as const) {
          const page = await browser.newPage();
          const errors: string[] = [];
          page.on('pageerror', (error) => errors.push(error.message));
          try {
            await page.addScriptTag({ content: code });
            const result = await page.evaluate(
              async ({ phase, tag }) => {
                const { Element, ssrHost } = (
                  window as unknown as {
                    __oeNativeMap: {
                      Element: CustomElementConstructor;
                      ssrHost(props: unknown): string;
                    };
                  }
                ).__oeNativeMap;
                const calls: string[] = [];
                const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
                const sparse = () => {
                  const rows = new Array<{ id: string; label: string }>(3);
                  Object.defineProperty(rows, 'map', {
                    get() {
                      calls.push('map');
                      return Array.prototype.map;
                    },
                  });
                  const row = (id: string, label: string) => ({
                    get label() {
                      calls.push(`local:${id}`);
                      return label;
                    },
                    get id() {
                      calls.push(`key:${id}`);
                      return id;
                    },
                  });
                  Object.defineProperty(rows, 0, {
                    get() {
                      rows[3] = row('x', 'X');
                      return row('a', 'A');
                    },
                  });
                  rows[2] = row('b', 'B');
                  return rows;
                };
                // A getter leaves this testing input out of the JSON host seed.
                const serverRows = sparse();
                const html = ssrHost({
                  get rows() {
                    return serverRows;
                  },
                });
                const ssrCalls = calls.splice(0);
                const emptyHtml = ssrHost({ rows: [] });
                const frame = document.createElement('div');
                if (phase === 'claim') frame.setHTMLUnsafe(html);
                else frame.append(document.createElement(tag));
                const host = frame.firstElementChild as HTMLElement & { rows: unknown };
                const original = host.shadowRoot?.querySelector('li');
                host.rows = sparse();
                customElements.define(tag, Element);
                document.body.append(frame);
                await tick();
                const texts = () =>
                  [...host.shadowRoot!.querySelectorAll('li')].map((li) => li.textContent);
                const initial = texts();
                const connectCalls = calls.splice(0);
                const keptNode =
                  original === undefined || host.shadowRoot!.querySelector('li') === original;
                host.rows = [];
                await tick();
                const empty = texts();
                host.rows = sparse();
                await tick();
                const updated = texts();
                const updateCalls = calls.splice(0);
                let customMapCalled = false;
                let customMapError = '';
                try {
                  ssrHost({
                    rows: Object.assign([{ id: 'custom', label: 'X' }], {
                      map() {
                        customMapCalled = true;
                        return [];
                      },
                    }),
                  });
                } catch (error) {
                  customMapError = (error as Error).message;
                }
                return {
                  ssrCalls,
                  emptyHtml,
                  connectCalls,
                  initial,
                  keptNode,
                  empty,
                  updated,
                  updateCalls,
                  customMapCalled,
                  customMapError,
                };
              },
              { phase, tag },
            );
            const ordered = ['map', 'local:a', 'key:a', 'local:b', 'key:b'];
            expect(errors, phase).toEqual([]);
            expect(result, phase).toMatchObject({
              ssrCalls: ordered,
              connectCalls: ordered,
              initial: ['A1', 'B3'],
              keptNode: true,
              empty: [],
              updated: ['A1', 'B3'],
              updateCalls: ordered,
              customMapCalled: false,
            });
            expect(result.emptyHtml).not.toContain('<li');
            expect(result.customMapError).toMatch(
              /^NativeMap\.tsx:7:\d+: JSX lists require the native Array.map method$/,
            );
          } finally {
            await page.close();
          }
        }
      },
      60_000,
    );
  });
}
