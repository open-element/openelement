/**
 * Keyed-list minimal-move placement (each blocks).
 *
 * ONE placement owner for every emitted `each` sync: the compiler's
 * `__oe_eachSync` reconciliation tail calls this helper with the next entry
 * order, the parent, the list's fixed tail reference (the wire's end anchor,
 * or the first non-list sibling after the non-wire anchor) and the previous
 * order; the helper decides which nodes to touch and touches nothing else.
 *
 * The contract is MINIMAL MOVE, and it is measured, not asserted: the previous
 * backward walk (place every entry from the tail inward, moving any node not
 * already before the running reference) is minimal for adjacent edits but not
 * for a distant swap — swapping entries 1 and 998 of a 1000-entry list leaves
 * the displaced entry parked at its old slot, the reference chain breaks at
 * that slot, and the walk re-inserts every entry between it and the tail
 * (measured 2026-11-24: 1994 insertBefore calls, 997 of 1000 entries, the
 * stationary entry's subtree detached and its focus lost — the class lane
 * moved only the swapped pair).
 *
 * The fix is the longest-increasing-subsequence rule React and Vue use: an
 * entry whose old position is on the LIS of the new order's old positions is
 * already in correct relative DOM order and is NEVER touched (a focused
 * control inside it keeps focus); every other entry is placed before the
 * running reference, which after a distant swap is exactly the swapped pair.
 * Among equally long stable chains the selection prefers keeping the LATER
 * old position, so a two-entry reversal moves the head-side entry and keeps
 * the tail-side entry's nodes untouched — the backward walker's own
 * behaviour, measured before this helper existed, and the difference between
 * a focused control surviving a reversal and losing focus to a body.
 * The same-order case is zero operations, an append/prepend moves only the
 * new or displaced entries, and a stable entry whose nodes were detached from
 * the parent is still placed (the stability guard checks attachment, not
 * just order).
 *
 * The helper touches ONLY the objects it is given (no DOM globals, no
 * document access), so the counting-DOM suites measure it exactly like the
 * platform would execute it.
 *
 * @module ./each-reconcile.ts
 */

/** The least an `each` entry must carry for placement: its node block. */
export interface EachReconcileEntryView {
  /** Contiguous nodes, marker first; never empty for a real entry. */
  readonly nodes: ReadonlyArray<Node>;
}

/**
 * The stable positions: the new order's entries whose old positions form a
 * longest strictly-increasing chain. Unmatched entries (-1) never qualify: a
 * fresh entry must be placed regardless.
 *
 * Among equally long chains the selection prefers keeping the LATER old
 * position, so a two-entry reversal moves the entry that HEADED the list and
 * keeps the tail-side entry's nodes untouched (a focused control inside it
 * keeps focus — the backward walker's behaviour, measured before this
 * helper existed). Scan right to left so the best head for each chain length
 * is the largest old position. Equal heads replace one another, retaining
 * the first occurrence in next order. O(n log n) time, O(n) space.
 */
export function longestIncreasingStablePositions(ordered: ArrayLike<number>): Uint8Array {
  const heads: number[] = [];
  const successor = new Uint32Array(ordered.length);
  for (let index = ordered.length - 1; index >= 0; index -= 1) {
    const value = ordered[index]!;
    if (value < 0) continue;
    // A new smallest head extends the entire chain, common in mostly ordered lists.
    let high = heads.length;
    let low = high > 0 && ordered[heads[high - 1]!]! > value ? high : 0;
    while (low < high) {
      const middle = (low + high) >>> 1;
      if (ordered[heads[middle]!]! > value) low = middle + 1;
      else high = middle;
    }
    // Capture the shorter chain before its head can change.
    if (low > 0) successor[index] = heads[low - 1]!;
    heads[low] = index;
  }
  const stable = new Uint8Array(ordered.length);
  let index = heads.at(-1);
  if (index !== undefined) {
    for (let remaining = heads.length; remaining > 0; remaining -= 1) {
      stable[index] = 1;
      index = successor[index]!;
    }
  }
  return stable;
}

function isUnattachedEntry(entry: EachReconcileEntryView, parent: Node): boolean {
  const { nodes } = entry;
  if (nodes.length === 0) return false;
  for (let index = 0; index < nodes.length; index += 1) {
    if (nodes[index]!.parentNode === parent) return false;
  }
  return true;
}

/**
 * Place the next entry order into the parent with minimal node moves.
 *
 * Entries on the stable chain (LIS of matched old positions, and actually
 * attached) are untouched; every other entry is inserted before the running
 * reference from the tail inward. `parent === null` (the anchor detached) is
 * a no-op: the sync's callers own the detached case, and touching a detached
 * list would invent a placement the render never asked for.
 */
export function reconcileEachEntries(
  next: ReadonlyArray<EachReconcileEntryView>,
  parent: Node | null,
  tail: Node | null,
  previous: ReadonlyArray<EachReconcileEntryView>,
): void {
  if (parent === null || next.length === 0) return;
  if (next.length === previous.length) {
    let allIdenticalAndAttached = true;
    for (let index = 0; index < next.length; index += 1) {
      const entry = next[index]!;
      if (entry !== previous[index] || entry.nodes[0]?.parentNode !== parent) {
        allIdenticalAndAttached = false;
        break;
      }
    }
    // Only a complete pass over distinct entries can skip placement.
    if (allIdenticalAndAttached && new Set(next).size === next.length) return;
  }
  let stable: Uint8Array | undefined;
  if (previous.length > 0) {
    const oldPosition = new Map<EachReconcileEntryView, number>();
    for (let index = 0; index < previous.length; index += 1) {
      oldPosition.set(previous[index]!, index);
    }
    const ordered = new Int32Array(next.length);
    let matchedCount = 0;
    for (let index = 0; index < next.length; index += 1) {
      const oldIndex = oldPosition.get(next[index]!);
      if (oldIndex === undefined) {
        ordered[index] = -1;
      } else {
        ordered[index] = oldIndex;
        matchedCount += 1;
      }
    }
    if (matchedCount > 0) {
      stable = longestIncreasingStablePositions(ordered);
    }
  }
  const moveBefore = (parent as Partial<ParentNode>).moveBefore;
  let reference = tail;
  for (let index = next.length - 1; index >= 0; index -= 1) {
    const entry = next[index]!;
    const first = entry.nodes[0];
    // A stable entry is left exactly where it is: its relative DOM order is
    // already correct, so placing it again could only detach a focused or
    // animating subtree the platform was keeping alive.
    if (
      first !== undefined &&
      stable !== undefined &&
      stable[index] &&
      first.parentNode === parent
    ) {
      reference = first;
      continue;
    }
    if (isUnattachedEntry(entry, parent)) {
      let runStart = index;
      while (runStart > 0) {
        const prev = next[runStart - 1]!;
        const prevFirst = prev.nodes[0];
        if (
          prevFirst !== undefined &&
          stable !== undefined &&
          stable[runStart - 1] &&
          prevFirst.parentNode === parent
        ) {
          break;
        }
        if (!isUnattachedEntry(prev, parent)) break;
        runStart -= 1;
      }
      for (let cursor = runStart; cursor <= index; cursor += 1) {
        const runEntry = next[cursor]!;
        for (let nodeIndex = 0; nodeIndex < runEntry.nodes.length; nodeIndex += 1) {
          const node = runEntry.nodes[nodeIndex]!;
          const attached = node.parentNode === parent;
          if (!attached || node.nextSibling !== reference) {
            if (attached && typeof moveBefore === 'function')
              moveBefore.call(parent, node, reference);
            else parent.insertBefore(node, reference);
          }
        }
      }
      reference = next[runStart]!.nodes[0]!;
      index = runStart;
      continue;
    }
    for (let nodeIndex = entry.nodes.length - 1; nodeIndex >= 0; nodeIndex -= 1) {
      const node = entry.nodes[nodeIndex]!;
      const attached = node.parentNode === parent;
      if (!attached || node.nextSibling !== reference) {
        // An existing child shares the parent's tree. Fresh or displaced
        // nodes need insertion, which can cross trees.
        if (attached && typeof moveBefore === 'function') moveBefore.call(parent, node, reference);
        else parent.insertBefore(node, reference);
      }
      reference = node;
    }
  }
}
