/**
 * The canonical UTF-8 hex codec: one byte spelling shared by every marker
 * payload that carries a STRING (the list wire key token and the slot-anchor
 * name). Lowercase hex of the UTF-8 encoding; empty in, empty out.
 *
 * Why a codec at all: a marker lives inside an HTML comment, and a comment's
 * text cannot carry `-->`, `--!>` or `<!--` — a slot name authored as `-->`
 * would terminate the comment early and the anchor would stop being an anchor.
 * Hex is also the alphabet the list-key token already uses, so the vocabulary
 * keeps ONE payload encoding instead of growing a second escaping scheme.
 *
 * Decoding is deliberately total-or-null: a payload that is not canonical
 * lowercase even-length hex, or whose bytes are not well-formed UTF-8, is not a
 * value this codec wrote. Callers treat `null` as "foreign comment", never as
 * a fallback string — a marker reader that guessed would accept a marker
 * nobody wrote.
 *
 * @module ./utf8-hex.ts
 */

let utf8Encoder: TextEncoder | undefined;
// These are string payloads, so an initial U+FEFF belongs to the value.
let utf8Decoder: TextDecoder | undefined;
const HEX = '0123456789abcdef';

/**
 * Encode pure-ASCII `value` directly to `prefix + hex` with zero `TextEncoder`
 * or `Uint8Array` allocation; returns `null` when any UTF-16 code unit >= 0x80.
 */
export function encodeAsciiHex(value: string, prefix: string): string | null {
  let out = prefix;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code >= 0x80) return null;
    out += HEX[code >> 4]! + HEX[code & 15]!;
  }
  return out;
}

/** Encode one string as lowercase hex of its UTF-8 bytes. */
export function encodeUtf8Hex(value: string): string {
  const ascii = encodeAsciiHex(value, '');
  if (ascii !== null) return ascii;
  let hex = '';
  for (const byte of (utf8Encoder ??= new TextEncoder()).encode(value)) {
    hex += HEX[byte >> 4]! + HEX[byte & 15]!;
  }
  return hex;
}

/**
 * `true` when `value.slice(start)` has even length and consists solely of
 * lowercase ASCII hex digits (`0-9`, `a-f`), checked without slicing or RegExp.
 */
export function isCanonicalUtf8HexFrom(value: string, start: number): boolean {
  const length = value.length - start;
  if (length < 0 || (length & 1) !== 0) return false;
  for (let index = start; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    const isDigit = code >= 48 && code <= 57;
    const isLowerHex = code >= 97 && code <= 102;
    if (!isDigit && !isLowerHex) return false;
  }
  return true;
}

/**
 * `true` for the exact spelling `encodeUtf8Hex` produces: even-length lowercase
 * hex. The bytes are not decoded here, so a canonical *spelling* is not yet a
 * canonical *value* — use {@linkcode decodeUtf8Hex} for that.
 */
export function isCanonicalUtf8Hex(payload: string): boolean {
  return isCanonicalUtf8HexFrom(payload, 0);
}

/**
 * Decode a canonical payload back to its string. `null` when the payload is
 * not canonical spelling or its bytes are not well-formed UTF-8; the caller
 * refuses the marker instead of substituting a replacement character.
 */
export function decodeUtf8Hex(payload: string): string | null {
  if (!isCanonicalUtf8Hex(payload)) return null;
  const bytes = new Uint8Array(payload.length / 2);
  for (let index = 0; index < bytes.length; index += 1) {
    bytes[index] = Number.parseInt(payload.slice(index * 2, index * 2 + 2), 16);
  }
  try {
    return (utf8Decoder ??= new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })).decode(
      bytes,
    );
  } catch {
    return null;
  }
}
