import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { type Browser } from 'playwright';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import { engines } from './generated-leaf.claim.browser-testlib.ts';
import { bundleGeneratedIsland } from './testlib/generated-claim-bundle.ts';

for (const engine of engines()) {
  describe(engine.name, () => {
    let browser: Browser;
    beforeAll(async () => {
      browser = await engine.launch();
    }, 60_000);
    afterAll(() => browser?.close(), 60_000);

    test.each(['light', 'shadow'] as const)(
      'client-only %s island re-arms a reusable list after removal',
      async (root) => {
        const tag = 'oe-reconnect-recipe-list';
        const source = `import { defineIslandConfig } from '@openelement/router';
import { signal } from '@openelement/element';
export const openElement = defineIslandConfig({
  tag: '${tag}', root: '${root}', ssr: false, hydrate: 'only',
  properties: { rows: { attribute: false, default: [] } },
});
export default function Rows(props: { rows: string[] }) {
  const clicks = signal(0);
  const list = <ul>{props.rows.map((row) => <li key={row}>{row}</li>)}</ul>;
  return <section><button onClick={() => clicks.value++}>{clicks.value}</button>{list}</section>;
}`;
        const compiled = compileGeneratedElementIfAdmitted(source, '/project/Rows.tsx', {
          site: { tag, root },
        });
        if (compiled === null) throw new Error('the generated element must be compiled');
        expect(compiled.ssrHostExport).toBeNull();
        const code = await bundleGeneratedIsland(compiled, '__oeReconnectRecipeList');
        const page = await browser.newPage();
        const errors: string[] = [];
        page.on('pageerror', (error) => errors.push(error.message));
        try {
          await page.addScriptTag({ content: code });
          const result = await page.evaluate(async (tag) => {
            const api = (
              window as unknown as {
                __oeReconnectRecipeList: { Element: CustomElementConstructor };
              }
            ).__oeReconnectRecipeList;
            customElements.define(tag, api.Element);
            const tick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
            const host = document.createElement(tag) as HTMLElement & { rows: string[] };
            host.rows = ['a'];
            document.body.append(host);
            await tick();
            const parent = host.shadowRoot ?? host;
            const button = () => parent.querySelector('button')!;
            const texts = () => [...parent.querySelectorAll('li')].map((node) => node.textContent);
            const initial = texts();
            button().click();
            await tick();
            const before = button().textContent;
            // Foreign siblings are outside the shell's generated region.
            const foreign = parent.appendChild(document.createElement('aside'));
            host.remove();
            host.rows = ['b'];
            document.body.append(host);
            await tick();
            const reconnected = texts();
            button().click();
            host.rows = ['b', 'c'];
            await tick();
            return {
              initial,
              before,
              reconnected,
              updated: texts(),
              after: button().textContent,
              foreignKept: foreign.isConnected,
              regions: parent.querySelectorAll('section').length,
            };
          }, tag);
          expect(errors).toEqual([]);
          expect(result).toEqual({
            initial: ['a'],
            before: '1',
            reconnected: ['b'],
            updated: ['b', 'c'],
            after: '2',
            foreignKept: true,
            regions: 1,
          });
        } finally {
          await page.close();
        }
      },
    );
  });
}
