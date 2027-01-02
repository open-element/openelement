import type { ReadonlySignal, WritableSignal } from '@openelement/protocol/signal';
import { OpenElementError } from '@openelement/protocol/errors';
import { moveBefore } from './dom.ts';
import {
  type Scope,
  batch,
  createScope,
  disposeScope,
  effect,
  onCleanup,
  runWithScope,
  signal,
  untrack,
} from './signal.ts';

const BLOCK_END = 'oe:b:end';
const BLOCK_START = 'oe:b:start';
const LIST_START = 'oe:l:start';
const LIST_END = 'oe:l:end';

function isStartMarker(data: string): boolean {
  return data === BLOCK_START || data === LIST_START;
}

function isEndMarker(data: string): boolean {
  return data === BLOCK_END || data === LIST_END;
}

function ensureEnd(anchor: Comment, hydrate: boolean): Comment {
  const parent = anchor.parentNode;
  if (!parent) {
    throw new OpenElementError('OE_ANCHOR_DETACHED', 'Block anchor is detached');
  }
  if (hydrate) {
    let node = anchor.nextSibling;
    let depth = 0;
    while (node) {
      if (node.nodeType === 8) {
        const data = (node as Comment).data;
        if (isStartMarker(data)) {
          depth++;
        } else if (isEndMarker(data)) {
          if (depth === 0) return node as Comment;
          depth--;
        }
      }
      node = node.nextSibling;
    }
  }
  const end = (anchor.ownerDocument ?? document).createComment(BLOCK_END);
  parent.insertBefore(end, anchor.nextSibling);
  return end;
}

function collectBetween(anchor: Comment, end: Comment): Node[] {
  const nodes: Node[] = [];
  let node = anchor.nextSibling;
  while (node && node !== end) {
    nodes.push(node);
    node = node.nextSibling;
  }
  return nodes;
}

function clearBetween(anchor: Comment, end: Comment): void {
  let node = anchor.nextSibling;
  while (node && node !== end) {
    const next = node.nextSibling;
    node.parentNode?.removeChild(node);
    node = next;
  }
}

/** Reactive conditional/branch rendering with per-branch cleanup scopes. */
export function blk(
  anchor: Comment,
  getter: () => (() => Node | DocumentFragment | null) | null,
  hydrate?: boolean,
): void {
  const end = ensureEnd(anchor, hydrate === true);
  let currentFn: (() => Node | DocumentFragment | null) | null = null;
  let currentScope: Scope | null = null;
  let first = true;

  const disposeBranch = (): void => {
    if (!currentScope) return;
    disposeScope(currentScope);
    currentScope = null;
  };
  onCleanup(() => disposeBranch());

  effect(() => {
    const nextFn = getter();
    if (!first && currentScope && nextFn === currentFn) return;
    const parent = anchor.parentNode;
    if (!parent) return;
    const initialHydrate = first && hydrate === true;
    first = false;
    const existing = initialHydrate ? collectBetween(anchor, end) : [];
    disposeBranch();
    if (!initialHydrate) clearBetween(anchor, end);
    currentFn = nextFn;
    if (!nextFn) {
      if (existing.length > 0) clearBetween(anchor, end);
      return;
    }
    const branch = createScope();
    currentScope = branch;
    const result = untrack(() => runWithScope(branch, nextFn));
    if (!result) {
      if (existing.length > 0) clearBetween(anchor, end);
      return;
    }
    if (initialHydrate) {
      if (existing.length > 0) {
        // Adopt existing SSR nodes as-is; if the factory returned one of them
        // it is already in place and its bindings stay live.
        if (result.parentNode !== parent) {
          clearBetween(anchor, end);
          parent.insertBefore(result, end);
        }
      } else {
        parent.insertBefore(result, end);
      }
      return;
    }
    parent.insertBefore(result, end);
  });
}

interface EachEntry<T> {
  readonly item: WritableSignal<T>;
  readonly index: WritableSignal<number>;
  readonly scope: Scope;
  readonly nodes: Node[];
}

/** Keyed reactive list reconciliation that preserves live node state via moveBefore. */
export function each<T>(
  anchor: Comment,
  listGetter: () => readonly T[],
  keyFn: (item: T, index: number) => string | number,
  renderItem: (item: ReadonlySignal<T>, index: ReadonlySignal<number>) => Node | DocumentFragment,
  hydrate?: boolean,
): void {
  const end = ensureEnd(anchor, hydrate === true);
  const entries = new Map<string | number, EachEntry<T>>();
  let first = true;
  onCleanup(() => {
    for (const entry of entries.values()) disposeScope(entry.scope);
    entries.clear();
  });

  effect(() => {
    const parent = anchor.parentNode;
    if (!parent) return;
    const list = listGetter();
    const initialHydrate = first && hydrate === true;
    first = false;
    const existing = initialHydrate ? collectBetween(anchor, end) : [];
    const nextEntries = new Map<string | number, EachEntry<T>>();
    const ordered: EachEntry<T>[] = [];
    const created: EachEntry<T>[] = [];
    try {
      for (let i = 0; i < list.length; i++) {
        const value = list[i]!;
        const key = untrack(() => keyFn(value, i));
        if (nextEntries.has(key)) {
          throw new OpenElementError('OE_EACH_DUPLICATE_KEY', 'Duplicate key in each()');
        }
        let entry = entries.get(key);
        if (entry) {
          const current = entry;
          batch(() => {
            current.item.value = value;
            current.index.value = i;
          });
        } else {
          const item = signal(value);
          const index = signal(i);
          const scope = createScope();
          const rendered = untrack(() => runWithScope(scope, () => renderItem(item, index)));
          const nodes: Node[] =
            rendered.nodeType === 11 ? [...(rendered as DocumentFragment).childNodes] : [rendered];
          entry = { item, index, scope, nodes };
          created.push(entry);
        }
        nextEntries.set(key, entry);
        ordered.push(entry);
      }
    } catch (error) {
      for (const entry of created) disposeScope(entry.scope);
      throw error;
    }

    for (const [key, entry] of entries) {
      if (nextEntries.has(key)) continue;
      for (const node of entry.nodes) {
        if (node.parentNode) node.parentNode.removeChild(node);
      }
      disposeScope(entry.scope);
      entries.delete(key);
    }

    if (initialHydrate && existing.length > 0) {
      const assigned = new Set<Node>();
      for (const entry of ordered) {
        for (const node of entry.nodes) assigned.add(node);
      }
      if (existing.some((node) => assigned.has(node))) {
        for (const node of existing) {
          if (!assigned.has(node)) node.parentNode?.removeChild(node);
        }
      } else {
        clearBetween(anchor, end);
      }
    }

    for (const [key, entry] of nextEntries) entries.set(key, entry);

    let cursor: Node | null = end;
    for (let i = ordered.length - 1; i >= 0; i--) {
      const entry = ordered[i]!;
      for (let j = entry.nodes.length - 1; j >= 0; j--) {
        const node = entry.nodes[j]!;
        if (node.parentNode !== parent) {
          parent.insertBefore(node, cursor);
        } else if (node.nextSibling !== cursor) {
          moveBefore(parent, node, cursor);
        }
        cursor = node;
      }
    }
  });
}
