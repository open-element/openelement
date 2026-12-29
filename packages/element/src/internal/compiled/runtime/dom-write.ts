/**
 * Compact DOM write primitives for production client bundles.
 *
 * The generated leaf code expands the same DOM write patterns once per dynamic
 * slot, attribute and event. Production bundles (`clientBundle: true`) route
 * those writes through these helpers instead, keeping the repeated boilerplate
 * in one shared chunk while preserving the exact claim/mount semantics:
 *
 * - `claimTextSlot` validates a text boundary pair and advances the cursor;
 * - `setTextSlot` lazily inserts or updates the slot's optional Text node
 *   under the projection scope's range-cleanup ownership;
 * - `claimStaticText` verifies one static text node;
 * - `syncAttr` / `writeAttr` / `setClass` perform the canonical coercions and
 *   claim compare-write / mount write rules;
 * - `listen` installs a listener and its scope-owned removal together;
 * - `createStaticElement` builds an element with its statically authored
 *   attributes in one call.
 */
import type { SignalLike } from '@openelement/protocol/signal';
import type { LifetimeScope } from '../lifetime-scope.ts';
import { bindSignalWrites } from './bindings.ts';
import { assertTextSlotMarker } from './claim-markers.ts';
import { leafClaimMismatch } from './claim-invariants.ts';
import { markerText, textSlotMarker } from './markers.ts';
import { attributeValueOf, classValueOf } from './values.ts';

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

export function claimTextSlot(
  cursor: { node: Node | null },
  ordinal: number,
  where: string,
): [Node, Text | null, Node] {
  const start = cursor.node!;
  assertTextSlotMarker(start, ordinal, false, `${where}/text-start`);
  let end = start.nextSibling;
  const text = end?.nodeType === 3 ? (end as Text) : null;
  if (text !== null) end = text.nextSibling;
  assertTextSlotMarker(end, ordinal, true, `${where}/text-end`);
  cursor.node = end!.nextSibling;
  return [start, text, end!];
}

export function claimTake(cursor: { node: Node | null }, where: string): Node {
  const node = cursor.node;
  if (node == null) throw leafClaimMismatch(`missing node at ${where}`);
  cursor.node = node.nextSibling;
  return node;
}

export function assertCursorEnd(cursor: { node: Node | null }, where: string): void {
  if (cursor.node !== null) throw leafClaimMismatch(`extra node at ${where}`);
}

export function setTextSlot(
  slot: Text | null,
  end: Node,
  scope: LifetimeScope,
  value: string,
): Text | null {
  if (slot === null) {
    if (value !== '') {
      const text = document.createTextNode(value);
      end.parentNode!.insertBefore(text, end);
      scope.addRangeCleanup(() => text.remove());
      return text;
    }
    return null;
  }
  if (slot.nodeValue !== value) slot.nodeValue = value;
  return slot;
}

export function claimStaticText(
  cursor: { node: Node | null },
  expected: string,
  where: string,
): Node {
  const node = cursor.node;
  if (node == null) throw leafClaimMismatch(`missing node at ${where}`);
  cursor.node = node.nextSibling;
  if (node.nodeType !== 3 || node.nodeValue !== expected) {
    throw leafClaimMismatch(`static text at ${where}`);
  }
  return node;
}

export function syncAttr(element: Element, name: string, raw: unknown): void {
  const value = attributeValueOf(raw);
  if (value === null) {
    if (element.hasAttribute(name)) element.removeAttribute(name);
  } else if (element.getAttribute(name) !== value) {
    element.setAttribute(name, value);
  }
}

export function writeAttr(element: Element, name: string, raw: unknown): void {
  const value = attributeValueOf(raw);
  if (value === null) element.removeAttribute(name);
  else element.setAttribute(name, value);
}

export function setClass(element: Element, name: string, raw: unknown): void {
  const value = classValueOf(raw);
  if (value === '') {
    if (element.hasAttribute(name)) element.removeAttribute(name);
  } else if (element.getAttribute(name) !== value) {
    element.setAttribute(name, value);
  }
}

interface PropBindingHost {
  readonly propDepsFor?: {
    select(fields: readonly string[] | null): readonly SignalLike[];
    bind(
      scope: LifetimeScope,
      sources: readonly SignalLike[],
      refresh: (value: unknown) => void,
    ): void;
  };
  readonly propDeps: readonly SignalLike[];
}

export function __oe_bindPropWrites(
  host: PropBindingHost,
  scope: LifetimeScope,
  fields: readonly string[] | null,
  refresh: (value: unknown) => void,
  orderedSources?: readonly (readonly [SignalLike, string] | null)[],
): void {
  const channel = host.propDepsFor;
  if (channel !== undefined) {
    const sources = fields === null ? host.propDeps : channel.select(fields);
    channel.bind(
      scope,
      orderedSources === undefined
        ? sources
        : [...sources, ...orderedSources.flatMap((source) => (source === null ? [] : [source[0]]))],
      refresh,
    );
    return;
  }
  for (const source of orderedSources ?? [null]) {
    if (source === null) {
      for (const propDep of host.propDeps) {
        bindSignalWrites(scope, propDep, 'props', refresh);
      }
    } else {
      bindSignalWrites(scope, source[0], source[1], refresh);
    }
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
