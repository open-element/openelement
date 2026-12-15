/**
 * island-lifecycle.ts - island preservation (data-open-preserve, islandIntact)
 * and the island scheduler re-observe hook for the morph client.
 * Split from enhance-client.ts (#908).
 */

interface IslandLifecycleDeps {
  /**
   * Island scheduler hook: re-observe client:visible islands after a morph
   * (a replaced island is a new element and gets a fresh observer, #562).
   */
  observeVisible: () => void;
}

export interface IslandLifecycle {
  islandIntact: (oldEl: Element, newEl: Element) => boolean;
  observeVisible: () => void;
}

export function isShadowRootTemplate(n: Node): boolean {
  return (
    n.nodeType === 1 &&
    (n as Element).tagName === 'TEMPLATE' &&
    (n as Element).hasAttribute('shadowrootmode')
  );
}

// #582: live roots have consumed their DSD templates and hydration can
// normalize whitespace. Apply the same comparison at every depth.
export function isProjected(node: Node): boolean {
  return !isShadowRootTemplate(node) && (node.nodeType !== 3 || (node as Text).data.trim() !== '');
}

function significantKids(el: Element): Node[] {
  const kids: Node[] = [];
  for (const child of el.childNodes) if (isProjected(child)) kids.push(child);
  return kids;
}

function sameNode(a: Node, b: Node): boolean {
  if (a.nodeType !== b.nodeType) return false;
  if (a.nodeType === 3) return (a as Text).data === (b as Text).data;
  return a.nodeType !== 1 || sameElement(a as Element, b as Element);
}

function sameElement(a: Element, b: Element): boolean {
  if (a.tagName !== b.tagName || a.attributes.length !== b.attributes.length) return false;
  for (const { name, value } of b.attributes) if (a.getAttribute(name) !== value) return false;
  const left = significantKids(a);
  const right = significantKids(b);
  return left.length === right.length && left.every((child, i) => sameNode(child, right[i]));
}

export function createIslandLifecycle({ observeVisible }: IslandLifecycleDeps): IslandLifecycle {
  return {
    observeVisible,
    islandIntact: (oldEl, newEl) => !!oldEl.shadowRoot && sameElement(oldEl, newEl),
  };
}
