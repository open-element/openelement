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
 * SCOPE OWNERSHIP (registered seam, S1-08): the mutable state is scoped to ONE
 * synchronous claim pass, not to the process. `recipe.ts`'s `project()` is the
 * only opener, and its `finally` is the only closer, so a throwing claim body
 * still ends the pass; the state is cleared when the outermost pass exits
 * (`claimPassDepth <= 0`), and outside a pass the depth is 0, the set is empty
 * and the last-element shortcut is null. Nothing outlives its pass: there is
 * no owner token to thread because the generated claim ABI calls these helpers
 * without one, and the pass is synchronous (no cross-pass interleaving). The
 * guard `__tests__/claim-namespace-pass-scope.test.ts` pins nested sharing, the
 * outermost-exit clear, stale-memo non-reuse and the throwing-claim close.
 *
 * @module ./claim-pass.ts
 */

let claimPassDepth = 0;
let verifiedHtmlElements: Set<Element> | null = null;
let lastVerifiedHtmlElement: Element | null = null;

const nestedClaimRegionErrors = new WeakSet<object>();

export function markNestedClaimRegionError(error: unknown): void {
  if (typeof error === 'object' && error !== null) nestedClaimRegionErrors.add(error);
}

export function isNestedClaimRegionError(error: unknown): boolean {
  return typeof error === 'object' && error !== null && nestedClaimRegionErrors.has(error);
}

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
