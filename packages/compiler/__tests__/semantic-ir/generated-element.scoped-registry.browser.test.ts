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
    '/proj/app/islands/gallery.tsx',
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
