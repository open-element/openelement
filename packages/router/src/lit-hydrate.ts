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

export {
  LitContextController,
  type LitContextControllerOptions,
  type LitReactiveController,
  type LitReactiveHost,
  type ObservableSignal,
} from './lit-context.ts';

function collectDeferred(root: ParentNode, selector: string, out: Element[]): void {
  const maybeEl = root as Partial<Element>;
  if (typeof maybeEl.matches === 'function' && maybeEl.matches(selector)) {
    out.push(root as Element);
  }
  for (const el of root.querySelectorAll(selector)) {
    out.push(el);
  }
  for (const el of root.querySelectorAll('*')) {
    if (el.shadowRoot) {
      collectDeferred(el.shadowRoot, selector, out);
    }
  }
}

function releaseSelector(selector: string, root?: ParentNode): number {
  const container = root ?? globalThis.document;
  if (!container) return 0;
  const targets: Element[] = [];
  collectDeferred(container, selector, targets);
  for (const el of targets) {
    el.removeAttribute('defer-hydration');
  }
  return targets.length;
}

/**
 * Remove `defer-hydration` from SSR-rendered instances of `tagName` inside `root`.
 */
export function hydrateLitElements(tagName: string, root?: ParentNode): number {
  return releaseSelector(`${tagName}[defer-hydration]`, root);
}

/**
 * Release multiple SSR-rendered Lit custom element tags for in-place hydration
 * in a single DOM + open shadow-root pass.
 */
export function hydrateLitTags(tagNames: readonly string[], root?: ParentNode): number {
  if (tagNames.length === 0) return 0;
  const selector = tagNames.map((tag) => `${tag}[defer-hydration]`).join(',');
  return releaseSelector(selector, root);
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
