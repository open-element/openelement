/**
 * keyset-cursor.ts — the ONE keyset-pagination cursor codec (V2-M02).
 *
 * The Notes and Workspace-records lists used to carry two divergent codecs for
 * the same idea: a keyset position `[createdAt, id]` base64-encoded for a URL.
 * Notes emitted canonical URL-safe base64 (alphabet `-`/`_`, no padding) and
 * rejected non-canonical input; workspace-records emitted standard base64
 * (`+`/`/`/`=`), which is only URL-safe after URLSearchParams percent-encoding
 * and breaks the moment a cursor is copied raw. This module owns the envelope
 * (encode/decode of the two-element tuple); each list keeps its OWN payload
 * schema — a note id is a UUID string, a workspace-record id is a safe integer
 * — because that is domain validation, not codec policy.
 *
 * DECODE COMPATIBILITY: the canonical spelling is emitted, but both base64
 * alphabets are accepted on read, so a cursor minted by the previous
 * workspace-records encoder (standard base64) still decodes after deploy.
 *
 * Missing/unreadable behavior: a null/empty/malformed/non-base64/non-JSON
 * cursor decodes to `null`, and a tuple whose members do not match the caller's
 * payload schema is refused by the caller's own validator — a bad cursor
 * degrades to "first page", never to a 500 and never to a guessed position.
 */
export const KEYSET_CURSOR_MAX_LENGTH = 512;

/** The envelope's decoded members, before a caller's payload schema applies. */
export type KeysetCursorMembers = readonly [unknown, unknown];

/**
 * Encode one keyset position as canonical URL-safe base64 (base64url, no
 * padding) of its JSON tuple. The alphabet keeps the value unchanged when it
 * rides a query string, a link or a copied URL.
 */
export function encodeKeysetCursor(createdAt: string, id: string | number): string {
  return btoa(JSON.stringify([createdAt, id]))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replace(/=+$/u, '');
}

/**
 * Decode one cursor envelope: either base64 alphabet, JSON tuple of exactly two
 * members. Returns `null` for anything unreadable; the caller validates the
 * members against its own cursor schema.
 */
export function decodeKeysetCursor(value: string | null | undefined): KeysetCursorMembers | null {
  if (typeof value !== 'string' || value === '' || value.length > KEYSET_CURSOR_MAX_LENGTH) {
    return null;
  }
  try {
    const base64 = value.replaceAll('-', '+').replaceAll('_', '/');
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, '=');
    const parsed: unknown = JSON.parse(atob(padded));
    if (!Array.isArray(parsed) || parsed.length !== 2) return null;
    return [parsed[0], parsed[1]] as const;
  } catch {
    return null;
  }
}
