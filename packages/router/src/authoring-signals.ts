/** Redirect and not-found signals, action failure results, and their classification predicates. */
import { ERROR_PREFIX, OpenElementError } from '@openelement/protocol/errors';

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

/** True when `status` is one of the supported redirect statuses (301/302/303/307/308). */
export function isRedirectStatus(status: number): status is RedirectStatus {
  return REDIRECT_STATUSES.has(status);
}

/**
 * True when `location` is an allowlisted HTTP `Location` target: either a
 * root-relative path starting with exactly one `/` (not protocol-relative
 * `//host` and not backslash-escaped `/\host`) or an absolute `http(s)` URL.
 * Control characters, relative paths without a leading `/`, protocol-relative
 * targets and every other URL scheme (`javascript:`, `data:`, `file:`, `ftp:`,
 * `mailto:`, `tel:`, `blob:`, ...) are rejected. This validates the target
 * shape only; a business destination such as `?next=` still needs its own
 * allowlist.
 */
export function isSafeRedirectTarget(location: string): boolean {
  if (!location || hasControlChar(location)) return false;
  if (location.startsWith('/')) {
    return !location.startsWith('//') && !location.startsWith('/\\');
  }
  if (!/^https?:\/\//i.test(location)) return false;
  try {
    const url = new URL(location);
    return url.protocol === 'http:' || url.protocol === 'https:';
  } catch {
    return false;
  }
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
      `${ERROR_PREFIX} redirect() location must be a root-relative path starting with a single "/" ` +
        'or an absolute http(s) URL; protocol-relative targets (//host, /\\host), control characters ' +
        'and other URL schemes are not allowed.',
      { code: 'INVALID_REDIRECT_LOCATION', phase: 'validation' },
    );
  }
}

/** Validated redirect `Response` snapshot: every consumed field is read once. */
export interface OpenElementRedirectResponseSnapshot extends OpenElementRedirectSnapshot {
  /** Fresh headers clone with the validated `Location` forced in (cookies/other headers kept). */
  readonly headers: Headers;
  /** Status text captured on the same read (empty when absent or unreadable). */
  readonly statusText: string;
  /** Body captured on the same read (a stream or null) so rebuilding never re-reads the source. */
  readonly body: BodyInit | null;
}

/** Classification of a value read as a possible redirect `Response`. */
export type OpenElementRedirectResponseRead =
  | { readonly kind: 'redirect'; readonly redirect: OpenElementRedirectResponseSnapshot }
  | { readonly kind: 'invalid-redirect' }
  | { readonly kind: 'not-redirect' };

function snapshotRedirectHeaders(rawHeaders: unknown, location: string): Headers {
  let headers: Headers;
  try {
    headers = new Headers(rawHeaders as HeadersInit);
  } catch {
    // A duck-typed `{ get }` headers bag cannot be copied; keep only the one
    // validated Location header instead of re-reading the source response.
    headers = new Headers();
  }
  headers.set('Location', location);
  return headers;
}

/**
 * Read a possible redirect `Response` into one validated snapshot without
 * re-reading its fields.
 *
 * `status`, `headers`, `headers.get`, `statusText` and `body` are each read at
 * most once inside a guard that catches accessor/Proxy throws. A 3xx response
 * whose `Location` is missing or fails {@linkcode isSafeRedirectTarget} is
 * classified `invalid-redirect` so callers fail closed; a non-3xx value is
 * `not-redirect`. Unreadable `statusText`/`body` fields degrade to `''`/`null`
 * on the snapshot instead of re-reading the source. Consumers that build or
 * return a redirect must use the snapshot fields and never touch the original
 * response again.
 */
export function readOpenElementRedirectResponse(
  response: unknown,
): OpenElementRedirectResponseRead {
  if (response === null || typeof response !== 'object') return { kind: 'not-redirect' };
  try {
    const status = (response as { status?: unknown }).status;
    if (typeof status !== 'number') return { kind: 'not-redirect' };
    if (!REDIRECT_STATUSES.has(status)) return { kind: 'not-redirect' };
    const rawHeaders = (response as { headers?: unknown }).headers;
    if (rawHeaders === null || typeof rawHeaders !== 'object') {
      return { kind: 'invalid-redirect' };
    }
    const get = (rawHeaders as { get?: unknown }).get;
    if (typeof get !== 'function') return { kind: 'invalid-redirect' };
    const location = (get as (this: unknown, name: string) => unknown).call(rawHeaders, 'location');
    if (typeof location !== 'string' || !isSafeRedirectTarget(location)) {
      return { kind: 'invalid-redirect' };
    }
    let statusText = '';
    try {
      const rawStatusText = (response as { statusText?: unknown }).statusText;
      if (typeof rawStatusText === 'string') statusText = rawStatusText;
    } catch {
      statusText = '';
    }
    let body: BodyInit | null = null;
    try {
      const rawBody = (response as { body?: unknown }).body;
      if (rawBody !== undefined) body = rawBody as BodyInit | null;
    } catch {
      body = null;
    }
    return {
      kind: 'redirect',
      redirect: {
        location,
        status: status as RedirectStatus,
        statusText,
        headers: snapshotRedirectHeaders(rawHeaders, location),
        body,
      },
    };
  } catch {
    return { kind: 'invalid-redirect' };
  }
}

/**
 * Convenience wrapper returning only the validated `Location` from
 * {@linkcode readOpenElementRedirectResponse}. New consumers that emit a
 * redirect should use the full snapshot so status/headers are never re-read.
 */
export function redirectLocationFromResponse(response: unknown): string | undefined {
  const read = readOpenElementRedirectResponse(response);
  return read.kind === 'redirect' ? read.redirect.location : undefined;
}

/** Constructed local redirect instances, so a Proxy around one cannot impersonate it. */
const INTRINSIC_REDIRECTS = new WeakSet<object>();

/** Best-effort host Proxy detection: Node exposes it, web runtimes do not. */
const HOST_IS_PROXY: ((value: object) => boolean) | undefined = (() => {
  try {
    const host = globalThis as {
      process?: { getBuiltinModule?: (specifier: string) => unknown };
    };
    const util = host.process?.getBuiltinModule?.('node:util') as
      | { types?: { isProxy?: (value: object) => boolean } }
      | undefined;
    const isProxy = util?.types?.isProxy;
    return typeof isProxy === 'function' ? (value: object) => isProxy(value) : undefined;
  } catch {
    return undefined;
  }
})();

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
    INTRINSIC_REDIRECTS.add(this);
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
 * `location` must be a root-relative path starting with a single `/` or an
 * absolute `http(s)` URL (see {@linkcode isSafeRedirectTarget}).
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
  try {
    const descriptor = Object.getOwnPropertyDescriptor(object, key);
    return descriptor !== undefined && 'value' in descriptor ? descriptor.value : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Type guard for {@linkcode OpenElementRedirect}, including its duck-typed
 * cross-realm shape.
 *
 * Only own data descriptors are trusted on every branch (including
 * `instanceof`): an accessor-backed instance, a prototype-held field, a
 * Proxy-wrapped instance or an `instanceof` prototype spoof fails closed
 * without invoking getters. Constructed local instances are additionally
 * branded so a Proxy around a real instance cannot pass as its target, and
 * hosts that expose Proxy detection (Node) reject any Proxy outright. In hosts
 * without that detection, a Proxy that faithfully presents the same own data
 * descriptors as a plain object is indistinguishable from that data by
 * descriptor inspection alone, so consumers that must not observe drift between
 * validation and use should consume {@linkcode readOpenElementRedirect}'s
 * single-read snapshot rather than re-reading the guarded object's mutable
 * properties.
 */
export function isOpenElementRedirect(error: unknown): error is OpenElementRedirect {
  if (typeof error !== 'object' || error === null) return false;
  try {
    if (HOST_IS_PROXY?.(error) === true) return false;
    if (error instanceof OpenElementRedirect && !INTRINSIC_REDIRECTS.has(error)) return false;
    const name = ownDataProperty(error, 'name');
    const location = ownDataProperty(error, 'location');
    const status = ownDataProperty(error, 'status');
    // Revalidate the current own data fields even for an instanceof match: the
    // object's writable `location` can be changed after construction.
    return (
      name === 'OpenElementRedirect' &&
      typeof location === 'string' &&
      isSafeRedirectTarget(location) &&
      typeof status === 'number' &&
      REDIRECT_STATUSES.has(status)
    );
  } catch {
    return false;
  }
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
    const redirect = readOpenElementRedirectResponse(result);
    if (redirect.kind === 'redirect') {
      return {
        kind: 'redirect',
        status: redirect.redirect.status,
        location: redirect.redirect.location,
      };
    }
    if (redirect.kind === 'invalid-redirect') {
      throw new OpenElementError(
        `${ERROR_PREFIX} redirect Response must carry a safe Location header (root-relative path or absolute http(s) URL).`,
        { code: 'INVALID_REDIRECT_LOCATION', phase: 'validation' },
      );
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
