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
import { bindSignalWrites, runUntracked } from './bindings.ts';
import { assertTextSlotMarker } from './claim-markers.ts';
import { leafClaimMismatch } from './claim-invariants.ts';
import { RUNTIME_MESSAGES_ENABLED } from '@openelement/protocol/errors';
import { attributeValueOf, removeNodes } from './values.ts';

/**
 * Parse one compiler-constant HTML template once and return its detached
 * top-level nodes, every element in document order and every comment marker in
 * document order. CSP-safe: only `<template>.innerHTML` is used (never eval).
 */
export function mountTemplate(html: string): [Node[], Element[], Comment[]] {
  const template = document.createElement('template');
  template.innerHTML = html;
  const nodes = [...template.content.childNodes];
  const elements: Element[] = [];
  const comments: Comment[] = [];
  const walk = (parent: Node): void => {
    for (let node = parent.firstChild; node !== null; node = node.nextSibling) {
      if (node.nodeType === 1) {
        elements.push(node as Element);
        walk(node);
      } else if (node.nodeType === 8) {
        comments.push(node as Comment);
      }
    }
  };
  walk(template.content);
  return [nodes, elements, comments];
}

/**
 * Production condition controller shared by mount and claim refresh paths.
 * `test` returns the next arm value (1 for then, 2/0 for else), `build`
 * constructs the branch's node array under a fresh child scope. Keeping the
 * dispose/build/insert/cleanup transaction in one runtime helper keeps the
 * generated condition footprint small without changing branch ownership.
 */
export function createWhen(
  scope: LifetimeScope,
  end: Node,
  test: () => number,
  build: (owner: LifetimeScope, next: number) => Node[],
  active = -1,
  owner: LifetimeScope | null = null,
): (force?: boolean) => void {
  return (force?: boolean): void => {
    const next = test();
    if (!force && next === active) return;
    active = -1;
    owner?.dispose(true);
    const nextOwner = scope.child();
    let nodes: Node[];
    try {
      nodes = runUntracked(() => build(nextOwner, next));
    } catch (error) {
      nextOwner.dispose(true);
      throw error;
    }
    nextOwner.addRangeCleanup(() => removeNodes(nodes));
    const parent = end.parentNode;
    if (parent) {
      for (const child of nodes) parent.insertBefore(child, end);
    }
    owner = nextOwner;
    active = next;
  };
}

export function claimTextSlot(
  cursor: { node: Node | null },
  ordinal: number,
  where: string,
): [Node, Text | null, Node] {
  const start = cursor.node!;
  assertTextSlotMarker(
    start,
    ordinal,
    false,
    RUNTIME_MESSAGES_ENABLED ? `${where}/text-start` : where,
  );
  let end = start.nextSibling;
  const text = end?.nodeType === 3 ? (end as Text) : null;
  if (text !== null) end = text.nextSibling;
  assertTextSlotMarker(end, ordinal, true, RUNTIME_MESSAGES_ENABLED ? `${where}/text-end` : where);
  cursor.node = end!.nextSibling;
  return [start, text, end!];
}

/**
 * Claim one element position in the compact production claim walk for the
 * common HTML path. Foreign-namespace claims use `claimElementNs`.
 */
export function claimElement(
  cursor: { node: Node | null },
  tag: string,
  where: string,
  empty: boolean | number,
): Element {
  const node = cursor.node as Element | null;
  if (!node) {
    throw leafClaimMismatch(RUNTIME_MESSAGES_ENABLED ? `missing node at ${where}` : 'missing node');
  }
  cursor.node = node.nextSibling;
  if (node.nodeType !== 1 || ((node.localName || node.tagName) as string).toLowerCase() !== tag) {
    throw leafClaimMismatch(`expected element '${tag}' at ${where}`);
  }
  if (empty && node.firstChild !== null) {
    throw leafClaimMismatch(RUNTIME_MESSAGES_ENABLED ? `extra node at ${where}` : 'extra node');
  }
  return node;
}

export function assertCursorEnd(cursor: { node: Node | null }, where: string): void {
  if (cursor.node !== null) {
    throw leafClaimMismatch(RUNTIME_MESSAGES_ENABLED ? `extra node at ${where}` : 'extra node');
  }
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
  if (!node) {
    throw leafClaimMismatch(RUNTIME_MESSAGES_ENABLED ? `missing node at ${where}` : 'missing node');
  }
  cursor.node = node.nextSibling;
  if (node.nodeType !== 3 || node.nodeValue !== expected) {
    throw leafClaimMismatch(RUNTIME_MESSAGES_ENABLED ? `static text at ${where}` : 'static text');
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
