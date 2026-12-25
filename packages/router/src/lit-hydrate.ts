/**
 * @openelement/router/lit/hydrate — Client-side Lit T2 DSD hydration helper.
 *
 * Import this module BEFORE any `LitElement` or Lit-based component library
 * (such as `@awesome.me/webawesome`) so `@lit-labs/ssr-client`'s hydrate
 * support patches `LitElement` prior to custom element registration.
 *
 * Pair with OpenElement's selective island hydration (`hydrate: 'visible' |
 * 'idle' | 'load'`): server-rendered hosts arrive with `defer-hydration` and
 * their Declarative Shadow DOM already painted; once the island chunk loads,
 * call `hydrateLitElements(tag)` (or `whenLitDefined(tag)`) to release them
 * for in-place hydration without rebuilding the shadow tree.
 */
import '@lit-labs/ssr-client/lit-element-hydrate-support.js';

function collectDeferred(root: ParentNode, selector: string, out: Element[]): void {
  for (const el of root.querySelectorAll(selector)) {
    out.push(el);
  }
  for (const el of root.querySelectorAll('*')) {
    if (el.shadowRoot) {
      collectDeferred(el.shadowRoot, selector, out);
    }
  }
}

/**
 * Remove `defer-hydration` from every SSR-rendered instance of `tagName` inside
 * `root` (including open shadow roots), allowing Lit to hydrate existing DSD in
 * place. Returns the number of elements released.
 */
export function hydrateLitElements(tagName: string, root?: ParentNode): number {
  const container = root ?? globalThis.document;
  if (!container) return 0;
  const targets: Element[] = [];
  collectDeferred(container, `${tagName}[defer-hydration]`, targets);
  for (const el of targets) {
    el.removeAttribute('defer-hydration');
  }
  return targets.length;
}

/**
 * Release multiple SSR-rendered Lit custom element tags for in-place hydration.
 */
export function hydrateLitTags(tagNames: readonly string[], root?: ParentNode): number {
  let count = 0;
  for (const tag of tagNames) {
    count += hydrateLitElements(tag, root);
  }
  return count;
}

/**
 * Wait until `tagName` is registered in `customElements`, then release all
 * `defer-hydration` instances inside `root`.
 */
export async function whenLitDefined(tagName: string, root?: ParentNode): Promise<number> {
  const registry = globalThis.customElements;
  if (!registry) return 0;
  if (!registry.get(tagName)) {
    await registry.whenDefined(tagName);
  }
  return hydrateLitElements(tagName, root);
}
