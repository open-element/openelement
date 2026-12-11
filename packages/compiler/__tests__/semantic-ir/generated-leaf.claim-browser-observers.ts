/** Browser-only observations that delegate to the real leaf runtime. */

import {
  bindSignalWrites as bind,
  claimRecipe as claim,
  claimStaticSiblingRange as claimRange,
  insertRecipe,
  signal,
} from '../../../element/src/internal/compiled/leaf-runtime.ts';
import {
  LifetimeScope,
  parentScopeOf,
} from '../../../element/src/internal/compiled/lifetime-scope.ts';
import { runtimeProbe } from '../../../element/src/internal/compiled/runtime/observability.ts';
import type { Recipe } from '../../../element/src/internal/compiled/runtime/recipe.ts';

export { insertRecipe, LifetimeScope, runtimeProbe, signal };

export const projections: ReturnType<typeof claim>[] = [];
export const ranges: ReturnType<typeof claimRange>[] = [];
const bindingsByOwner = new Map<LifetimeScope, number>();

export function bindSignalWrites(...args: Parameters<typeof bind>) {
  const unsubscribe = bind(...args);
  const [owner] = args;
  bindingsByOwner.set(owner, (bindingsByOwner.get(owner) ?? 0) + 1);
  return unsubscribe;
}

export function subscriptionsUnder(owner: LifetimeScope): number {
  let count = 0;
  for (const [scope, opened] of bindingsByOwner) {
    for (
      let current: LifetimeScope | undefined = scope;
      current;
      current = parentScopeOf(current)
    ) {
      if (current === owner) {
        count += opened;
        break;
      }
    }
  }
  return count;
}

export function claimRecipe<P>(
  owner: LifetimeScope,
  recipe: Recipe<P>,
  parent: Node,
  cursor?: Parameters<typeof claim>[3],
) {
  const projection = claim(owner, recipe, parent, cursor);
  projections.push(projection);
  return projection;
}

export function claimStaticSiblingRange(...args: Parameters<typeof claimRange>) {
  const range = claimRange(...args);
  ranges.push(range);
  return range;
}

export function resetObservations(): void {
  projections.length = 0;
  ranges.length = 0;
  bindingsByOwner.clear();
  runtimeProbe.reset();
}

export function observe<T>(host: Node, run: () => T) {
  const observer = new MutationObserver(() => {});
  observer.observe(host, { subtree: true, childList: true, characterData: true, attributes: true });
  try {
    const value = run();
    return { value, error: null, mutations: observer.takeRecords().map((record) => record.type) };
  } catch (error) {
    return {
      value: undefined,
      error: String((error as Error).message ?? error),
      mutations: observer.takeRecords().map((record) => record.type),
    };
  } finally {
    observer.disconnect();
  }
}

export function hostFor(bindings: object = {}, props: object = {}) {
  return { props, bindings, propsChanged: signal(0) };
}

export function mountThenBorrow(host: Element, make: (scope: LifetimeScope) => Recipe) {
  const scope = new LifetimeScope();
  const recipe = make(scope);
  const projection = insertRecipe(scope, recipe, host);
  projection.dispose(false);
  resetObservations();
  return { scope, recipe, nodes: projection.nodes };
}

export function sameNodes(before: readonly Node[], parent: Node): boolean {
  return (
    before.length === parent.childNodes.length &&
    before.every((node, index) => node === parent.childNodes[index])
  );
}

export function labels(parent: Node): string[] {
  return [...parent.childNodes].map((node) =>
    node.nodeType === 1
      ? (node as Element).localName
      : node.nodeType === 3
        ? JSON.stringify(node.nodeValue)
        : (node.nodeValue ?? ''),
  );
}

export function nestedMarkers(parent: Node): string[] {
  const walker = document.createTreeWalker(parent, NodeFilter.SHOW_COMMENT);
  const markers: string[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (node.parentNode !== parent && /^oe:\/?r:/u.test(node.nodeValue ?? '')) {
      markers.push(node.nodeValue!);
    }
  }
  return markers;
}
