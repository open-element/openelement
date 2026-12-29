/** Condition-marker claim assertions (kept out of the light-island runtime). */
import type { ClaimOrigin } from './claim-invariants.ts';
import { markerMismatch } from './claim-markers.ts';
import { parseWhenMarker } from './markers.ts';

/**
 * The condition anchor/end are fixed markers, not a scan. A missing, foreign or
 * swapped comment fails closed with the same internal leaf-claim identity. The
 * condition has no branch id: the branch identity is the client branch
 * template's structure, static attribute seed, values and slot ordinals, all
 * checked by the ordinary claim walk.
 */
export function isWhenEndMarker(node: Node | null | undefined): boolean {
  return (
    node != null && node.nodeType === 8 && parseWhenMarker((node as Comment).nodeValue) === 'end'
  );
}

export function assertWhenAnchor(
  node: Node | null | undefined,
  where: string,
  origin?: ClaimOrigin,
): void {
  if (node != null && node.nodeType === 8 && parseWhenMarker(node.nodeValue) === 'start') return;
  markerMismatch(node, 'condition anchor', where, origin);
}

export function assertWhenEndMarker(
  node: Node | null | undefined,
  where: string,
  origin?: ClaimOrigin,
): void {
  if (isWhenEndMarker(node)) return;
  markerMismatch(node, 'condition end', where, origin);
}
