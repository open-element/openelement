// Keep marker parsing and key codecs out of the shared static claim path.
import { RUNTIME_MESSAGES_ENABLED } from '@openelement/protocol/errors';
import { leafClaimMismatch, type ClaimOrigin } from './claim-invariants.ts';
import { LIST_KEY_UNSUPPORTED } from './list-key.ts';
import { readEntryKeyToken } from './markers.ts';

// Keep diagnostic formatting off the successful claim path. Never echo comment data.
export function markerMismatch(
  node: Node | null | undefined,
  marker: string,
  where: string,
  origin?: ClaimOrigin,
  ordinal?: number,
): never {
  if (!RUNTIME_MESSAGES_ENABLED) throw leafClaimMismatch('marker mismatch', origin);
  if (node == null) throw leafClaimMismatch(`${marker} is missing at ${where}`, origin);
  if (node.nodeType !== 8) {
    throw leafClaimMismatch(`${marker} at ${where} is not a comment`, origin);
  }
  const suffix = ordinal === undefined ? '' : ` ordinal ${ordinal}`;
  throw leafClaimMismatch(`${marker} at ${where} does not match${suffix}`, origin);
}

/**
 * The generated dynamic-text claim consumes one expected boundary marker at the
 * current position. It is a one-position check, not a protocol interpreter:
 * there is no scan, no descriptor table and no recovery path.
 *
 * A missing/mistyped/foreign marker fails closed with the same internal
 * `OEIR_LEAF_CLAIM_MISMATCH` identity the rest of the leaf claim uses. The
 * comment's text is never echoed into the error: it may be arbitrary page
 * content and is not useful to the caller.
 */
export function assertTextSlotMarker(
  node: Node | null | undefined,
  ordinal: number,
  end: boolean,
  where: string,
  origin?: ClaimOrigin,
): void {
  if (
    node?.nodeType === 8 &&
    (node as Comment).nodeValue === `${end ? 'oe:/t:' : 'oe:t:'}${ordinal}`
  ) {
    return;
  }
  if (!RUNTIME_MESSAGES_ENABLED) throw leafClaimMismatch('marker mismatch', origin);
  markerMismatch(node, end ? 'text boundary end' : 'text boundary start', where, origin, ordinal);
}

/**
 * The condition anchor/end are fixed markers, not a scan. A missing, foreign or
 * swapped comment fails closed with the same internal leaf-claim identity. The
 * condition has no branch id: the branch identity is the client branch
 * template's structure, static attribute seed, values and slot ordinals, all
 * checked by the ordinary claim walk.
 */
export function isWhenEndMarker(node: Node | null | undefined): boolean {
  return node?.nodeType === 8 && (node as Comment).nodeValue === 'oe:/when';
}

function assertWhenMarker(
  node: Node | null | undefined,
  expected: string,
  where: string,
  origin?: ClaimOrigin,
): void {
  if (node?.nodeType === 8 && node.nodeValue === expected) return;
  if (!RUNTIME_MESSAGES_ENABLED) throw leafClaimMismatch('marker mismatch', origin);
  markerMismatch(
    node,
    expected === 'oe:when' ? 'condition anchor' : 'condition end',
    where,
    origin,
  );
}

export function assertWhenAnchor(
  node: Node | null | undefined,
  where: string,
  origin?: ClaimOrigin,
): void {
  assertWhenMarker(node, 'oe:when', where, origin);
}

export function assertWhenEndMarker(
  node: Node | null | undefined,
  where: string,
  origin?: ClaimOrigin,
): void {
  assertWhenMarker(node, 'oe:/when', where, origin);
}

/**
 * The list anchor/end are fixed markers checked at one position. No scan, no
 * ordinal, no per-entry end marker. A missing, foreign or swapped comment fails
 * closed with the internal leaf mismatch identity.
 *
 * This is a check of the parsed DOM only. A raw-byte truncation that the HTML
 * parser repairs into the same legal comment node (for example `<!--oe:/each`
 * at EOF) is structurally indistinguishable from the producer's document here;
 * original-byte/transport completeness belongs to the HTTP/build boundary and
 * is not claimed by this check. No document/root sentinel is added.
 */
export function assertEachAnchor(
  node: Node | null | undefined,
  where: string,
  origin?: ClaimOrigin,
): void {
  if (node != null && node.nodeType === 8 && node.nodeValue === 'oe:each') return;
  if (!RUNTIME_MESSAGES_ENABLED) throw leafClaimMismatch('marker mismatch', origin);
  markerMismatch(node, 'list anchor', where, origin);
}

export function assertEachEndMarker(
  node: Node | null | undefined,
  where: string,
  origin?: ClaimOrigin,
): void {
  if (isEachEndMarker(node)) return;
  if (!RUNTIME_MESSAGES_ENABLED) throw leafClaimMismatch('marker mismatch', origin);
  markerMismatch(node, 'list end', where, origin);
}

/** `true` exactly when the node is the list-level closing marker. */
export function isEachEndMarker(node: Node | null | undefined): boolean {
  return node?.nodeType === 8 && (node as Comment).nodeValue === 'oe:/each';
}

/**
 * Read one entry-key marker at the current position. The comment must parse as
 * `oe:k:<canonical token>`; the mount-only `u` payload is an explicit mismatch
 * (`unsupported entry key kind`), never silently adopted. The token is returned
 * as a string and never decoded.
 */
export function readEntryKeyMarker(
  node: Node | null | undefined,
  where: string,
  origin?: ClaimOrigin,
): string {
  const token = node?.nodeType === 8 ? readEntryKeyToken(node.nodeValue) : null;
  if (token === null) markerMismatch(node, 'entry key marker', where, origin);
  if (token === LIST_KEY_UNSUPPORTED) {
    throw leafClaimMismatch(`unsupported entry key kind at ${where}`, origin);
  }
  return token;
}

/**
 * Server/client entry-seed comparison: S1 unsupported client primitive, S2 wire
 * occurrence excess, S3 wire key absent on client. Reorders are matched by token.
 */
export function entrySeedMismatch(
  wireTokens: readonly string[],
  clientTokens: readonly (string | null)[],
): string | null {
  if (wireTokens.length <= clientTokens.length) {
    let prefixMatches = true;
    for (let index = 0; index < wireTokens.length; index += 1) {
      const wireToken = wireTokens[index];
      if (wireToken === null || wireToken !== clientTokens[index]) {
        prefixMatches = false;
        break;
      }
    }
    if (prefixMatches) {
      for (let index = wireTokens.length; index < clientTokens.length; index += 1) {
        if (clientTokens[index] === null) return 'client entry key is not a supported primitive';
      }
      return null;
    }
  }
  const clientCounts = new Map<string, number>();
  for (let index = 0; index < clientTokens.length; index += 1) {
    const token = clientTokens[index];
    if (token === null) return 'client entry key is not a supported primitive';
    clientCounts.set(token, (clientCounts.get(token) ?? 0) + 1);
  }
  const wireCounts = new Map<string, number>();
  for (let index = 0; index < wireTokens.length; index += 1) {
    const token = wireTokens[index]!;
    wireCounts.set(token, (wireCounts.get(token) ?? 0) + 1);
  }
  for (const [token, wireCount] of wireCounts) {
    const clientCount = clientCounts.get(token) ?? 0;
    if (clientCount === 0) return 'server entry key has no client item';
    if (wireCount > clientCount) {
      return `server entry key ${token} occurs ${wireCount} times, client has ${clientCount}`;
    }
  }
  return null;
}
