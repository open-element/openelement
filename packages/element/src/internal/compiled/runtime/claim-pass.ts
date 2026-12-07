/**
 * Active synchronous claim-pass HTML-ancestor memoization shared between
 * `recipe.ts` (lifecycle boundary) and `claim-invariants.ts` (element checks)
 * without coupling `recipe.ts` to the full claim-invariants / marker graph.
 *
 * Nested `claimRecipe` / `projectOwnGeneratedLeaf(..., false)` passes increment
 * `claimPassDepth` and share `verifiedHtmlElements`; standalone unit-test calls
 * (`claimPassDepth === 0`) run uncached so DOM mutations between assertions
 * never observe stale state.
 *
 * @module ./claim-pass.ts
 */

let claimPassDepth = 0;
let verifiedHtmlElements: Set<Element> | null = null;
let lastVerifiedHtmlElement: Element | null = null;

export function beginClaimNamespacePass(): void {
  claimPassDepth += 1;
}

export function endClaimNamespacePass(): void {
  claimPassDepth -= 1;
  if (claimPassDepth <= 0) {
    claimPassDepth = 0;
    verifiedHtmlElements?.clear();
    lastVerifiedHtmlElement = null;
  }
}

export function isClaimNamespacePassActive(): boolean {
  return claimPassDepth > 0;
}

export function isVerifiedHtmlElement(element: Element): boolean {
  return (
    element === lastVerifiedHtmlElement ||
    (verifiedHtmlElements !== null && verifiedHtmlElements.has(element))
  );
}

export function markVerifiedHtmlElement(element: Element): void {
  (verifiedHtmlElements ??= new Set()).add(element);
  lastVerifiedHtmlElement = element;
}

export function markVerifiedHtmlElementChain(elements: readonly Element[], head: Element): void {
  const set = (verifiedHtmlElements ??= new Set());
  for (let index = 0; index < elements.length; index += 1) {
    set.add(elements[index]!);
  }
  lastVerifiedHtmlElement = head;
}
