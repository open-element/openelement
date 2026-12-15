import type { Page } from '@playwright/test';
import { nativeScopedDsd } from '../../../tools/lib/scoped-dsd-probe.ts';
import type { BrowserEvidence } from './corpus-schema.ts';

/** Run in the empty document before navigating to the application. */
export async function probeScopedRegistry(
  page: Page,
  tag: string,
): Promise<BrowserEvidence['scopedRegistry']> {
  const dsd = await nativeScopedDsd(page);
  const host = `<div><template shadowrootmode="open" shadowrootcustomelementregistry>
    <${tag}>Readable<input></${tag}></template></div>`;
  await page.setContent(`<!doctype html><body>${host}${host}`);
  return page.evaluate(
    ({ tag, dsd }) => {
      const roots = [...document.body.children].map((host) => host.shadowRoot!);
      const nodes = roots.map((root) => root.querySelector(tag)!);
      const inputs = nodes.map((node) => node.querySelector('input')!);
      inputs.forEach((input, i) => {
        input.value = String(i);
      });
      const checkContent = () => {
        for (const [i, root] of roots.entries()) {
          if (
            root.querySelector(tag) !== nodes[i] ||
            nodes[i].textContent !== 'Readable' ||
            nodes[i].querySelector('input') !== inputs[i] ||
            inputs[i].value !== String(i)
          )
            throw Error('Scoped registry lost readable content, child identity or input state');
        }
      };
      checkContent();
      let first: CustomElementRegistry;
      try {
        first = new CustomElementRegistry();
      } catch (error) {
        if (dsd || !(error instanceof TypeError)) throw error;
        if (customElements.get(tag)) throw Error('Fallback registered a global definition');
        return { creation: false, construction: false, dsdInitialization: false };
      }
      const scopes = [first, new CustomElementRegistry()];
      class Global extends HTMLElement {}
      // A browser without DSD deferral would immediately upgrade the readable fallback.
      if (dsd) customElements.define(tag, Global);
      const construction = scopes.map((scope, i) => {
        const root = roots[i];
        class Local extends HTMLElement {
          connectedCallback() {
            this.dispatchEvent(new CustomEvent(tag, { bubbles: true, composed: true, detail: i }));
          }
        }
        const events: number[] = [];
        if (dsd) {
          root.host.addEventListener(tag, (event) => events.push((event as CustomEvent).detail));
          const style = document.createElement('style');
          style.textContent = `${tag} { --scope: ${i}; }`;
          root.append(style);
          if (root.customElementRegistry !== null || nodes[i].constructor !== HTMLElement)
            throw Error('Deferred child upgraded globally');
          if (i === 1) scope.initialize(root);
        }
        scope.define(tag, Local);
        if (dsd) {
          if (i === 0) scope.initialize(root);
          // WebKit needs an explicit upgrade after a late definition.
          else scope.upgrade(root);
          for (const count of [1, 2]) {
            if (count === 2) {
              root.host.remove();
              document.body.append(root.host);
            }
            if (
              root.customElementRegistry !== scope ||
              nodes[i].constructor !== Local ||
              events.length !== count ||
              events.at(-1) !== i ||
              getComputedStyle(nodes[i]).getPropertyValue('--scope').trim() !== String(i)
            )
              throw Error(`Scope ${i} lost ownership on connection ${count}`);
          }
        }
        const created = document.createElement(tag, { customElementRegistry: scope });
        return created.constructor === Local;
      });
      checkContent();
      if (
        customElements.get(tag) !== (dsd ? Global : undefined) ||
        (dsd && document.createElement(tag).constructor !== Global)
      )
        throw Error('Scoped definition escaped into the global registry');
      if (construction[0] !== construction[1] || (dsd && !construction[0]))
        throw Error('Scoped creation ignored a registry');
      return { creation: true, construction: construction[0], dsdInitialization: dsd };
    },
    { tag, dsd },
  );
}
