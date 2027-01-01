export { LitContextController } from '@openelement/element/runtime';
export type { LitReactiveHost } from '@openelement/element/runtime';

/**
 * Release `defer-hydration` on Lit DSD hosts inside `root` (including open
 * shadow roots). When `tagNames` is omitted every deferred host is released.
 */
export function hydrateLitShadowRoot(
  root: ParentNode = document,
  tagNames?: readonly string[],
): number {
  const wanted = tagNames && tagNames.length > 0 ? new Set(tagNames) : null;
  let released = 0;
  const release = (element: Element): void => {
    if (!element.hasAttribute('defer-hydration')) return;
    if (wanted && !wanted.has(element.tagName.toLowerCase())) return;
    element.removeAttribute('defer-hydration');
    released += 1;
  };
  const stack: ParentNode[] = [root];
  if (typeof Element !== 'undefined' && root instanceof Element) release(root);
  if ('host' in root && root.host instanceof Element) release(root.host);
  while (stack.length > 0) {
    const current = stack.pop()!;
    for (const element of current.querySelectorAll('*')) {
      release(element);
      if (element.shadowRoot) stack.push(element.shadowRoot);
    }
  }
  return released;
}

/** Release deferred hydration for one Lit custom-element tag. */
export function hydrateLitElements(tagName: string, root: ParentNode = document): number {
  return hydrateLitShadowRoot(root, [tagName]);
}
