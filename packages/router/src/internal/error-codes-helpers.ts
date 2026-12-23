/**
 * @openelement/router — error construction and diagnostics helpers
 * (extracted from error-codes.ts).
 *
 * The three coded-error factories (`validation` / `build` / `ssr` phases) and
 * the hostile-value-safe diagnostics used by the CLI, the dev server and the
 * generated-entry runtime. error-codes.ts re-exports them so the registry
 * keeps one authoritative import surface.
 */

import { OpenElementError } from '@openelement/protocol/errors';

/**
 * One authoring-contract failure: `OpenElementError` with the shared
 * `validation` phase and `error` severity, so callers classify by code and
 * never by message text.
 */
export function authoringError(code: string, message: string): OpenElementError {
  return new OpenElementError(message, {
    code,
    phase: 'validation',
    severity: 'error',
    recoverable: false,
  });
}

/**
 * One build-pipeline failure: `OpenElementError` with the shared `build`
 * phase and `error` severity, so a build admission check is catchable by
 * code exactly like the authoring surfaces. `cause` preserves the wrapped
 * underlying failure for diagnostics.
 */
export function buildError(
  code: string,
  message: string,
  options: { cause?: Error } = {},
): OpenElementError {
  return new OpenElementError(message, {
    code,
    phase: 'build',
    severity: 'error',
    recoverable: false,
    ...(options.cause ? { cause: options.cause } : {}),
  });
}

/**
 * One serve-runtime failure: `OpenElementError` with the shared `ssr` phase
 * and `error` severity, so a request-time (or generated-entry startup)
 * failure is catchable by code exactly like the authoring and build
 * surfaces. The message text is carried verbatim from the raising site —
 * the wire frames and the CLI keep matching on it.
 */
export function serveError(
  code: string,
  message: string,
  options: { cause?: Error } = {},
): OpenElementError {
  return new OpenElementError(message, {
    code,
    phase: 'ssr',
    severity: 'error',
    recoverable: false,
    ...(options.cause ? { cause: options.cause } : {}),
  });
}

/** The one marker a diagnostic emits when a thrown value has no safe text form. */
export const UNPRINTABLE_ERROR = '<unprintable error>';

/**
 * Describe an arbitrary thrown value for a diagnostic without ever throwing.
 *
 * An `Error` message is preferred (it is the producer's own text); a
 * null-prototype throwable or an object whose `toString` throws would make a
 * bare `String(value)` throw a SECOND time from inside the catch that is
 * reporting the first failure, so both the message read and the fallback
 * coercion are guarded. The last resort is {@linkcode UNPRINTABLE_ERROR} —
 * diagnostics must degrade, never break the stream or the CLI exit path.
 */
export function describeError(value: unknown): string {
  try {
    if (value instanceof Error) {
      const message: unknown = value.message;
      if (typeof message === 'string' && message !== '') return message;
    }
  } catch {
    // A hostile `message` getter (or a throwing Symbol.hasInstance) falls
    // through to the safe coercion below.
  }
  try {
    return String(value);
  } catch {
    return UNPRINTABLE_ERROR;
  }
}

/**
 * Coerce an arbitrary catch value to the `Error` a `cause` field accepts,
 * preserving the original value on `cause` and never invoking a hostile
 * `toString` without a guard.
 */
export function errorCause(value: unknown): Error {
  if (value instanceof Error) return value;
  return new Error(describeError(value), { cause: value });
}

/**
 * Whether a failed dynamic import means the dependency itself is not
 * installed (an absent optional peer for Native, or a broken install where
 * `hono` is missing).
 *
 * Node reports `ERR_MODULE_NOT_FOUND` for any unresolved specifier, including
 * a transitive dependency missing from an installed peer. Only a cause that
 * names the peer's own specifier in quotes is the "install this package"
 * condition; everything else is an installed-but-broken dependency
 * ({@linkcode AdapterErrorCode.HONO_LOAD_FAILED} and friends). The cause chain
 * is walked because ESM loaders and test runners may wrap the resolution
 * failure; a hostile `code`/`message`/`cause` accessor simply classifies as
 * not-missing.
 */
export function isMissingPeerError(cause: unknown, specifier: string): boolean {
  let current: unknown = cause;
  for (let depth = 0; depth < 8; depth += 1) {
    if (current === null || current === undefined) return false;
    let code: unknown;
    let message: unknown;
    try {
      const record = current as { code?: unknown; message?: unknown; cause?: unknown };
      code = record.code;
      message = record.message;
    } catch {
      return false;
    }
    if (code === 'ERR_MODULE_NOT_FOUND') {
      if (typeof message !== 'string') return true;
      return message.includes(`'${specifier}'`) || message.includes(`"${specifier}"`);
    }
    try {
      current = (current as { cause?: unknown }).cause;
    } catch {
      return false;
    }
  }
  return false;
}
