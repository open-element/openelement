/** Optional DOM write helpers kept outside the forced shared runtime chunk. */
import type { LifetimeScope } from '../lifetime-scope.ts';
import { markerText, textSlotMarker } from './markers.ts';
import { leafClaimMismatch } from './claim-invariants.ts';
import { classValueOf } from './values.ts';

export function createStaticElement(
  tag: string,
  attributes: Readonly<Record<string, string>>,
): Element {
  const element = document.createElement(tag);
  for (const name in attributes) element.setAttribute(name, attributes[name]!);
  return element;
}

export function createTextSlot(ordinal: number): [Comment, Text, Comment] {
  return [
    document.createComment(markerText(textSlotMarker(ordinal))),
    document.createTextNode(''),
    document.createComment(markerText(textSlotMarker(ordinal, true))),
  ];
}

export function claimTake(cursor: { node: Node | null }, where: string): Node {
  const node = cursor.node;
  if (node == null) throw leafClaimMismatch(`missing node at ${where}`);
  cursor.node = node.nextSibling;
  return node;
}

export function setClass(element: Element, name: string, raw: unknown): void {
  const value = classValueOf(raw);
  if (value === '') {
    if (element.hasAttribute(name)) element.removeAttribute(name);
  } else if (element.getAttribute(name) !== value) {
    element.setAttribute(name, value);
  }
}

export function listen(
  scope: LifetimeScope,
  element: Element,
  type: string,
  handler: EventListener,
): void {
  element.addEventListener(type, handler);
  scope.add(() => element.removeEventListener(type, handler));
}
