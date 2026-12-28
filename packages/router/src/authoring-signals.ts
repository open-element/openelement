/** Redirect and not-found signals, action failure results, and their classification predicates. */
import { ERROR_PREFIX, OpenElementError } from '@openelement/protocol/errors';
import { unsafeUrlSchemeAttribute } from '@openelement/protocol/stream-frame-policy';

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

/** HTTP redirect statuses accepted by `redirect()` and thrown redirect signals. */
export type RedirectStatus = 301 | 302 | 303 | 307 | 308;

/** Validated redirect target read once from a thrown redirect value. */
export interface OpenElementRedirectSnapshot {
  readonly location: string;
  readonly status: RedirectStatus;
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

function isProtocolRelativeTarget(target: string): boolean {
  const trimmed = target.trimStart();
  return trimmed.startsWith('\\') || /^[/\\]{2}/.test(trimmed);
}

/** True when `status` is one of the supported redirect statuses (301/302/303/307/308). */
export function isRedirectStatus(status: number): status is RedirectStatus {
  return REDIRECT_STATUSES.has(status);
}

/**
 * True when `location` is a safe HTTP `Location` target: no control characters,
 * no dangerous URL scheme (e.g. `javascript:`), and not protocol-relative
 * (`//host`, `/\host`, `\\host`) so it cannot become an open redirect to another
 * origin. Root-relative paths and absolute http(s) URLs are allowed.
 */
export function isSafeRedirectTarget(location: string): boolean {
  if (!location || hasControlChar(location)) return false;
  if (isProtocolRelativeTarget(location)) return false;
  return !unsafeUrlSchemeAttribute('href', location);
}

function assertRedirectStatus(status: number): void {
  if (!REDIRECT_STATUSES.has(status)) {
    throw new OpenElementError(
      `${ERROR_PREFIX} redirect() status must be one of 301/302/303/307/308 (got ${status}). ` +
        'In the POST action context every 3xx is coerced to 303 (PRG).',
      { code: 'INVALID_REDIRECT_STATUS', phase: 'validation' },
    );
  }
}

function assertRedirectLocation(target: string): void {
  if (!isSafeRedirectTarget(target)) {
    throw new OpenElementError(
      `${ERROR_PREFIX} redirect() location must not be empty, protocol-relative (//host), ` +
        'or contain control characters or dangerous URL schemes.',
      { code: 'INVALID_REDIRECT_LOCATION', phase: 'validation' },
    );
  }
}

/**
 * Extract the validated `Location` of a redirect `Response` (3xx whitelist plus
 * a safe, non-protocol-relative `Location` header). Returns `undefined` when the
 * value is not a Response carrying a valid safe redirect target.
 */
export function redirectLocationFromResponse(response: unknown): string | undefined {
  if (
    response === null ||
    typeof response !== 'object' ||
    typeof (response as { status?: unknown }).status !== 'number' ||
    typeof (response as { headers?: { get?: unknown } }).headers?.get !== 'function'
  ) {
    return undefined;
  }
  const status = (response as { status: number }).status;
  if (!REDIRECT_STATUSES.has(status)) return undefined;
  const location = (response as { headers: { get(name: string): string | null } }).headers.get(
    'location',
  );
  if (location === null || !isSafeRedirectTarget(location)) return undefined;
  return location;
}

/** Redirect signal thrown from a loader/action to short-circuit rendering with an HTTP redirect. */
export class OpenElementRedirect extends OpenElementError {
  readonly location: string;
  readonly status: number;

  constructor(location: string | URL, status = 302) {
    // decision 0121 §3: only real redirect statuses — a non-3xx "redirect" is a
    // response the browser never follows, silently stranding the mutation.
    assertRedirectStatus(status);
    const target = String(location);
    assertRedirectLocation(target);
    super(`Redirect to ${target}`, {
      code: 'REDIRECT',
      severity: 'error',
      phase: 'navigation',
      recoverable: false,
      statusCode: status,
    });
    this.name = 'OpenElementRedirect';
    this.location = target;
    this.status = status;
  }
}

/** Not-found signal thrown from a loader to render the route's 404 path. */
export class OpenElementNotFound extends OpenElementError {
  readonly status = 404;

  constructor(message = 'Not Found') {
    super(message, {
      code: 'NOT_FOUND',
      severity: 'error',
      phase: 'navigation',
      recoverable: false,
      statusCode: 404,
    });
    this.name = 'OpenElementNotFound';
  }
}

/**
 * Build a redirect `Response` (`Location` header set, empty body). Loaders keep
 * the given status; POST actions coerce every redirect to 303 (PRG). Both
 * `return redirect(...)` and `throw redirect(...)` are supported by loaders and
 * actions. Status must be a real 3xx and `location` must be safe.
 */
export function redirect(
  location: string | URL,
  status: 301 | 302 | 303 | 307 | 308 = 302,
): Response {
  assertRedirectStatus(status);
  const target = String(location);
  assertRedirectLocation(target);
  return new Response(null, { status, headers: { Location: target } });
}

/** Throw an {@linkcode OpenElementNotFound} to render the 404 path. */
export function notFound(message = 'Not Found'): never {
  throw new OpenElementNotFound(message);
}

/** Own data property read: accessors/prototypes are not trusted redirect shapes. */
function ownDataProperty(object: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor !== undefined && 'value' in descriptor ? descriptor.value : undefined;
}

/** Type guard for {@linkcode OpenElementRedirect}, including its duck-typed cross-realm shape. */
export function isOpenElementRedirect(error: unknown): error is OpenElementRedirect {
  if (typeof error !== 'object' || error === null) return false;
  const isInstance = error instanceof OpenElementRedirect;
  const name = isInstance ? (error as OpenElementRedirect).name : ownDataProperty(error, 'name');
  const location = isInstance
    ? (error as OpenElementRedirect).location
    : ownDataProperty(error, 'location');
  const status = isInstance
    ? (error as OpenElementRedirect).status
    : ownDataProperty(error, 'status');
  // Revalidate the current fields even for an instanceof match: the object's
  // writable `location` can be changed after construction. A duck-typed
  // cross-realm signal must be plain own data (no getter/proxy shape can
  // pass the guard and then hand the catch site a different Location).
  return (
    name === 'OpenElementRedirect' &&
    typeof location === 'string' &&
    isSafeRedirectTarget(location) &&
    typeof status === 'number' &&
    REDIRECT_STATUSES.has(status)
  );
}

/**
 * Read one validated redirect snapshot from a thrown value.
 *
 * Each field is read at most once, inside a guard that contains accessor or
 * Proxy throws. Unlike the public strict guard, an accessor-shaped value is
 * accepted when the snapshot itself validates: callers consume this
 * `{ location, status }` and never touch the original error again, so a value
 * whose fields change between reads cannot smuggle an unvalidated `Location`
 * into a response.
 */
export function readOpenElementRedirect(error: unknown): OpenElementRedirectSnapshot | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  try {
    const candidate = error as { name?: unknown; location?: unknown; status?: unknown };
    if (candidate.name !== 'OpenElementRedirect') return undefined;
    const location = candidate.location;
    const status = candidate.status;
    if (typeof location !== 'string' || !isSafeRedirectTarget(location)) return undefined;
    if (typeof status !== 'number' || !isRedirectStatus(status)) return undefined;
    return { location, status };
  } catch {
    return undefined;
  }
}

/** Type guard for {@linkcode OpenElementNotFound}, including its duck-typed cross-realm shape. */
export function isOpenElementNotFound(error: unknown): error is OpenElementNotFound {
  return (
    error instanceof OpenElementNotFound ||
    (typeof error === 'object' &&
      error !== null &&
      (error as { name?: unknown }).name === 'OpenElementNotFound' &&
      typeof (error as { status?: unknown }).status === 'number' &&
      (error as { status: number }).status === 404)
  );
}

/** Typed expected-failure result returned by `fail(status, data)`. */
export interface ActionFailure<T = unknown> {
  readonly __oeFailure: true;
  readonly status: number;
  readonly data: T;
}

/**
 * Expected-failure channel for actions (decision 0120): validation
 * failures RETURN `fail(status, data)` — never throw — so the server can
 * answer 4xx (422) with the form re-rendered and the submitted values echoed back.
 * Thrown values keep the exception channel (redirect/notFound/error page).
 */
export class OpenElementActionFailure<Data = unknown> implements ActionFailure<Data> {
  readonly __oeFailure = true as const;
  readonly name = 'OpenElementActionFailure';
  readonly status: number;
  readonly data: Data;

  constructor(status: number, data: Data) {
    if (status < 400 || status > 499) {
      throw new OpenElementError(
        `${ERROR_PREFIX} fail() status must be a 4xx code (got ${status}); ` +
          'validation failures are client errors, use 400/422.',
        { code: 'INVALID_FAIL_STATUS', phase: 'validation' },
      );
    }
    this.status = status;
    this.data = data;
  }
}

/** Return a structured action failure with an HTTP 4xx status and typed data payload. */
export function fail<Data>(status: number, data: Data): OpenElementActionFailure<Data> {
  return new OpenElementActionFailure(status, data);
}

/** Type guard for {@linkcode OpenElementActionFailure}, including its duck-typed cross-realm shape. */
export function isActionFailure(error: unknown): error is OpenElementActionFailure {
  if (typeof error !== 'object' || error === null) return false;
  const candidate = error as {
    __oeFailure?: unknown;
    name?: unknown;
    status?: unknown;
    data?: unknown;
  };
  if (candidate.__oeFailure === true) {
    return typeof candidate.status === 'number' && 'data' in candidate;
  }
  return (
    error instanceof OpenElementActionFailure ||
    (candidate.name === 'OpenElementActionFailure' &&
      typeof candidate.status === 'number' &&
      'data' in candidate)
  );
}

/**
 * The discriminated result an action returns: `success` carries the action's
 * data; `failure` carries an HTTP status and payload; `redirect` carries a
 * validated 3xx target. See `classifyActionResult` for the canonical classifier.
 */
export type ActionOutcome<Data = unknown> =
  | { kind: 'success'; data: Data }
  | { kind: 'failure'; status: number; data: unknown }
  | { kind: 'redirect'; status: number; location: string };

/**
 * Canonical application-level classification for an action return value.
 * Server and SPA executors project this result differently, but neither may
 * redefine validation failure or admit a non-redirect raw Response as action
 * data. `return redirect(...)` (a 3xx Response with a safe Location) classifies
 * as `redirect`; any other Response fails closed with `INVALID_ACTION_RESPONSE`.
 */
export function classifyActionResult<Data>(result: Data): ActionOutcome<Data> {
  if (result instanceof Response) {
    if (REDIRECT_STATUSES.has(result.status)) {
      const location = redirectLocationFromResponse(result);
      if (location === undefined) {
        throw new OpenElementError(
          `${ERROR_PREFIX} redirect Response must carry a safe Location header (no protocol-relative //host or dangerous scheme).`,
          { code: 'INVALID_REDIRECT_LOCATION', phase: 'validation' },
        );
      }
      return { kind: 'redirect', status: result.status, location };
    }
    throw new OpenElementError(
      `${ERROR_PREFIX} Actions must not return a Response object other than redirect(); return data, ` +
        'fail(status, data), return redirect(location, status), or throw redirect().',
      { code: 'INVALID_ACTION_RESPONSE', phase: 'validation' },
    );
  }
  if (isActionFailure(result)) {
    return { kind: 'failure', status: result.status, data: result.data };
  }
  return { kind: 'success', data: result };
}
