export interface EachReconcileEntryView {
  /** Contiguous nodes, marker first; never empty for a real entry. */
  readonly nodes: ReadonlyArray<Node>;
}

/**
 * Mark a longest strictly increasing subsequence of old positions in O(n log n).
 * Skip new entries (-1). Scanning backwards favors later old positions on ties,
 * so reversing a pair keeps the old tail in place and preserves its focus.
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
 * Place keyed node blocks before the fixed tail with minimal moves. Leave the
 * attached stable subsequence untouched to preserve focus. Reinsert a stable
 * block if its first node is detached. A detached anchor (null parent) is a no-op.
 */
export function reconcileEachEntries(
  next: ReadonlyArray<EachReconcileEntryView>,
  parent: Node | null,
  tail: Node | null,
  previous: ReadonlyArray<EachReconcileEntryView>,
): void {
  if (parent === null || next.length === 0) return;
  const moveBefore = (parent as Partial<ParentNode>).moveBefore;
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
      if (typeof moveBefore !== 'function') {
        // insertBefore detaches the row and blurs its editor. Exclude old
        // positions crossing that row so every maximal chain contains it.
        const root = parent.getRootNode?.() as Document | ShadowRoot | undefined;
        let row: Node | null = root?.activeElement ?? null;
        while (row && row.parentNode !== parent) row = row.parentNode;
        if (row) {
          const pivot = next.findIndex((entry) => entry.nodes.includes(row));
          if (pivot >= 0 && ordered[pivot]! >= 0) {
            const old = ordered[pivot]!;
            for (let i = 0; i < ordered.length; i++) {
              if (i < pivot ? ordered[i]! > old : ordered[i]! < old) ordered[i] = -1;
            }
          }
        }
      }
      stable = longestIncreasingStablePositions(ordered);
    }
  }
  let reference = tail;
  for (let index = next.length - 1; index >= 0; index -= 1) {
    const entry = next[index]!;
    const first = entry.nodes[0];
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
