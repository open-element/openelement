/**
 * The list wire key codec: one supported primitive key -> one canonical token,
 * plus the canonical-token predicate the marker reader uses.
 *
 * A token is `<kind>:<payload>`: `s` is the lowercase UTF-8 hex of the string,
 * `n` is `String(value)` for a finite number (`-0` -> `0`), and `b` is `0`/`1`.
 * The `oe:k:` marker prefix belongs to the marker owner. Tokens are compared as
 * strings and never decoded back into a key; the predicate checks spelling only
 * — `n:` round-trips through `Number`/`String`, `s:` checks hex shape (not
 * UTF-8 well-formedness).
 *
 * The hex spelling itself is NOT defined here: `./utf8-hex.ts` owns it, because
 * the slot-anchor marker payload uses the same encoding. One alphabet, one
 * encoder, no second table to drift.
 *
 * An unsupported key fails with the internal coded error
 * `OEIR_LEAF_UNSUPPORTED_KEY`, deliberately absent from the public catalogue.
 *
 * @module ./list-key.ts
 */

import { frameworkError, RUNTIME_MESSAGES_ENABLED as verbose } from '@openelement/protocol/errors';
import { encodeAsciiHex, encodeUtf8Hex, isCanonicalUtf8HexFrom } from './utf8-hex.ts';

/** Internal identity of an unsupported list key; never a public runtime code. */
export const LEAF_UNSUPPORTED_KEY = 'OEIR_LEAF_UNSUPPORTED_KEY';

/**
 * The mount-only token payload for a key the encoder rejected. It is not a
 * canonical encode output: SSR never writes it and claim rejects it. The
 * constant lives here with the token alphabet so the writer and the reader do
 * not each own a copy.
 */
export const LIST_KEY_UNSUPPORTED = 'u';

function unsupported(): never {
  throw frameworkError(
    LEAF_UNSUPPORTED_KEY,
    verbose
      ? 'list key must be a string without lone surrogates, a finite number or a boolean'
      : LEAF_UNSUPPORTED_KEY,
    { phase: 'render' },
  );
}

/**
 * ES2024 `String.prototype.isWellFormed`; the package's `lib: ES2023` needs
 * this type-only cast. Node 24 / modern browsers provide the method.
 */
function isWellFormed(value: string): boolean {
  return (value as string & { isWellFormed(): boolean }).isWellFormed();
}

/** Encode one supported key. Unsupported values throw, never stringify. */
export function encodeListKey(value: unknown): string {
  const token = tryEncodeListKey(value);
  if (token === null) unsupported();
  return token;
}

/**
 * Mount-side non-throwing form. Only unsupported-key inputs return `null`
 * (the mount writes the `u` marker); no object coercion or `try`/`catch`
 * allocation occurs on supported or unsupported keys.
 */
export function tryEncodeListKey(value: unknown): string | null {
  if (typeof value === 'string') {
    const ascii = encodeAsciiHex(value, 's:');
    if (ascii !== null) return ascii;
    if (!isWellFormed(value)) return null;
    return `s:${encodeUtf8Hex(value)}`;
  }
  if (typeof value === 'number') {
    if (value === 0) return 'n:0';
    return Number.isFinite(value) ? `n:${value}` : null;
  }
  if (typeof value === 'boolean') return value ? 'b:1' : 'b:0';
  return null;
}

/** `true` exactly when payload is a finite double's `String()` spelling. */
function isCanonicalNumberPayload(payload: string): boolean {
  const value = Number(payload);
  return Number.isFinite(value) && String(value) === payload;
}

/**
 * Zero-allocation check for canonical safe integers in `n:<digits>` (`0`, or an
 * optional `-` followed by 1..15 ASCII digits with a non-zero leading digit).
 * Every such integer is exact in IEEE-754 float64 and `< 1e21`, so `String(n)`
 * is guaranteed byte-identical; `null` falls through to `Number`/`String`.
 */
function isFastCanonicalIntegerToken(token: string): boolean | null {
  if (token === 'n:0') return true;
  if (token === 'n:-0' || token.length <= 2) return false;
  const start = token.charCodeAt(2) === 45 ? 3 : 2;
  const digitCount = token.length - start;
  if (digitCount <= 0) return false;
  if (digitCount > 15) return null;
  const first = token.charCodeAt(start);
  if (first < 49 || first > 57) return null;
  for (let index = start + 1; index < token.length; index += 1) {
    const code = token.charCodeAt(index);
    if (code < 48 || code > 57) return null;
  }
  return true;
}

/**
 * `true` for a canonical token spelling. `n:` is exact: `String(Number(payload))`
 * for a finite number, so `-0` is `0` and unencodable payloads fail. `b:` is
 * exact. `s:` is only the even-length lowercase hex alphabet — the hex is not
 * decoded, so non-UTF-8 bytes pass, but a forged token still cannot equal a
 * client token because the claim compares strings.
 */
export function isCanonicalListKeyToken(token: unknown): boolean {
  if (typeof token !== 'string' || token.length < 2 || token.charCodeAt(1) !== 58) return false;
  const kind = token.charCodeAt(0);
  if (kind === 115) return isCanonicalUtf8HexFrom(token, 2);
  if (kind === 110) {
    const fast = isFastCanonicalIntegerToken(token);
    return fast ?? isCanonicalNumberPayload(token.slice(2));
  }
  return token === 'b:0' || token === 'b:1';
}
