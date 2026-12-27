import { nativeScopedDsd } from '../../../../tools/lib/scoped-dsd-probe.ts';
import { firefox, webkit } from 'playwright';
import { expect, test } from 'vitest';
import { compileGeneratedElementIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/compile.ts';
import {
  bundleTestIsland,
  useGeneratedElementBrowser,
  type SsrIslandWindow,
} from './testlib/generated-element-browser.ts';

const withPage = useGeneratedElementBrowser();

test('mount uses the projection registry through hostless children and later insertions', async () => {
  const tag = 'oe-gallery';
  const compiled = compileGeneratedElementIfAdmitted(
    `
    import { signal } from '@openelement/element';
    export const openElement = {root: 'shadow'};
    function Example() { return <x-sample />; }
    export default function Gallery() {
      const show = signal(false);
      return <section><Example /><button onClick={() => show.value = true}>More</button>
        {show.value && <x-sample />}</section>;
    }
  `,
    '/proj/app/components/gallery.tsx',
    { site: { tag, root: 'shadow' } },
  );
  expect(compiled).not.toBeNull();
  const { result, pageErrors } = await withPage(await bundleTestIsland(compiled!), (page) =>
    page.evaluate(async (tag) => {
      const { Element } = (window as unknown as SsrIslandWindow).__oeTestIsland;
      const checks = [];
      for (const registry of [
        customElements,
        new CustomElementRegistry(),
        new CustomElementRegistry(),
      ]) {
        class Sample extends HTMLElement {}
        registry.define('x-sample', Sample);
        registry.define(tag, class extends Element {});
        const host = document.createElement(tag, { customElementRegistry: registry });
        document.body.append(host);
        const root = host.shadowRoot!;
        const first = root.querySelector('x-sample');
        root.querySelector('button')!.click();
        await Promise.resolve();
        const samples = root.querySelectorAll('x-sample');
        checks.push(
          samples.length === 2 &&
            samples[0] === first &&
            [...samples].every((node) => node instanceof Sample),
        );
      }
      return checks;
    }, tag),
  );
  expect(pageErrors).toEqual([]);
  expect(result).toEqual([true, true, true]);
});

for (const [name, run] of [
  ['chromium', withPage],
  ['firefox', useGeneratedElementBrowser(firefox)],
  ['webkit', useGeneratedElementBrowser(webkit)],
] as const) {
  test(`${name} retains nested DSD through local claim or native fallback`, async () => {
    const tag = 'oe-panel';
    const compiled = compileGeneratedElementIfAdmitted(
      `export const openElement = {root:'shadow'};
       export default function Panel(){return <div><input/><x-sample>Readable</x-sample></div>}`,
      '/proj/app/components/panel.tsx',
      { site: { tag, root: 'shadow' } },
    );
    const { result, pageErrors } = await run(await bundleTestIsland(compiled!), async (page) => {
      const html = await page.evaluate(() => {
        const { ssrHost } = (window as unknown as SsrIslandWindow).__oeTestIsland;
        const expand = Object.assign(() => undefined, { scoped: true });
        return Reflect.apply(ssrHost, undefined, [{}, undefined, undefined, undefined, expand]);
      });
      await page.setContent(
        `<section><template shadowrootmode=open shadowrootcustomelementregistry>${html}</template></section>`.repeat(
          2,
        ),
      );
      return page.evaluate(
        ({ tag, scoped }) => {
          const { Element } = (window as unknown as SsrIslandWindow).__oeTestIsland;
          if (scoped) customElements.define('x-sample', class extends HTMLElement {});
          return [...document.querySelectorAll('section')].map((section) => {
            const outer = section.shadowRoot!;
            const host = outer.querySelector(tag)!;
            const root = host.shadowRoot!;
            const first = root.querySelector('x-sample')!;
            const input = root.querySelector('input')!;
            input.value = 'typed';
            const local = scoped ? new CustomElementRegistry() : null;
            class Sample extends HTMLElement {
              connectedCallback() {
                this.className = 'claimed';
              }
            }
            if (local) {
              local.define('x-sample', Sample);
              local.initialize(outer);
              local.define(tag, class extends Element {});
              local.upgrade(outer);
              if (root.customElementRegistry !== local || first.className !== 'claimed')
                return false;
            }
            section.remove();
            document.body.append(section);
            return (
              (local
                ? root.customElementRegistry === local && first instanceof Sample
                : !customElements.get(tag) &&
                  !customElements.get('x-sample') &&
                  first.textContent === 'Readable') &&
              root.querySelector('x-sample') === first &&
              root.querySelector('input') === input &&
              input.value === 'typed'
            );
          });
        },
        { tag, scoped: await nativeScopedDsd(page) },
      );
    });
    expect(pageErrors).toEqual([]);
    expect(result).toEqual([true, true]);
  });
}
