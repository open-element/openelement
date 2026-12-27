/**
 * Registry for `OpenElementAdapter.transformHead` hooks.
 *
 * Kept on `globalThis` under a well-known `Symbol.for` key so the Vite plugin
 * side and the rendered server bundle (externalized OR inlined by the SSR
 * bundler) observe the SAME ordered hook list in one Node process.
 */

import type { PageHead } from '../authoring-page.ts';

/** Context handed to `OpenElementAdapter.transformHead` on each page render. */
export interface RouteHeadContext {
  /** Matched route path (the route pattern for parameterized routes). */
  readonly path: string;
  readonly params: Readonly<Record<string, string>>;
  readonly locale: string;
}

export type AdapterHeadTransform = (head: PageHead, ctx: RouteHeadContext) => PageHead;

const REGISTRY_KEY = Symbol.for('openelement.router.adapterHeadTransforms');

interface HeadTransformRegistryHolder {
  [key: symbol]: readonly AdapterHeadTransform[] | undefined;
}

/** Replace the ordered list of adapter head transforms (empty disables them). */
export function setAdapterHeadTransforms(transforms: readonly AdapterHeadTransform[]): void {
  (globalThis as HeadTransformRegistryHolder)[REGISTRY_KEY] = Object.freeze([...transforms]);
}

/**
 * Register `transformHead` hooks from an already `orderAdapters`-ordered adapter
 * list. Kept structural so this module never imports the Vite `adapter.ts` layer
 * (root declaration boundary).
 */
export function setAdapterHeadTransformsFor(
  orderedAdapters: readonly {
    readonly transformHead?: (head: PageHead, ctx: RouteHeadContext) => PageHead;
  }[],
): void {
  setAdapterHeadTransforms(
    orderedAdapters
      .filter(
        (
          adapter,
        ): adapter is {
          readonly transformHead: (head: PageHead, ctx: RouteHeadContext) => PageHead;
        } => typeof adapter.transformHead === 'function',
      )
      .map((adapter) => (head, ctx) => adapter.transformHead(head, ctx)),
  );
}

/** Read the currently registered ordered adapter head transforms. */
export function getAdapterHeadTransforms(): readonly AdapterHeadTransform[] {
  return (globalThis as HeadTransformRegistryHolder)[REGISTRY_KEY] ?? [];
}

/** Chain `transformHead` hooks in `orderAdapters` order (chained output → next input). */
export function applyAdapterHeadTransforms(head: PageHead, ctx: RouteHeadContext): PageHead {
  let current = head;
  for (const transform of getAdapterHeadTransforms()) {
    current = transform(current, ctx);
  }
  return current;
}
