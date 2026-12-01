// Module split (ADR-0189): this module owns the authoring API's CONTROL-FLOW SIGNALS — redirect, not-found and the action-failure outcome — the values a loader/action throws or returns and the canonical predicates the server runtime classifies them with. They are one kernel-free vocabulary, so they live together; the boundary is unchanged: no Vite/build import.
/**
 * @openelement/router - authoring signals: redirect / not-found / action outcome
 *
 * Extracted from `authoring.ts` (1298 lines) by the Alpha18 size pass: the
 * authoring contract is unchanged, only its module boundary moved.
 */
import { ERROR_PREFIX } from '@openelement/element/authoring';
import { OpenElementError } from '@openelement/element/authoring';

const REDIRECT_STATUSES: ReadonlySet<number> = new Set([301, 302, 303, 307, 308]);

/** Redirect signal thrown from a loader/action to short-circuit rendering with an HTTP redirect. */
export class OpenElementRedirect extends OpenElementError {
  readonly location: string;
  readonly status: number;

  constructor(location: string | URL, status = 302) {
    // decision 0121 §3: only real redirect statuses — a non-3xx "redirect" is a
    // response the browser never follows, silently stranding the mutation.
    if (!REDIRECT_STATUSES.has(status)) {
      throw new OpenElementError(
        `${ERROR_PREFIX} redirect() status must be one of 301/302/303/307/308 (got ${status}). ` +
          'In the POST action context every 3xx is coerced to 303 (PRG).',
        { code: 'INVALID_REDIRECT_STATUS', phase: 'validation' },
      );
    }
    super(`Redirect to ${String(location)}`, {
      code: 'REDIRECT',
      severity: 'error',
      phase: 'navigation',
      recoverable: false,
      statusCode: status,
    });
    this.name = 'OpenElementRedirect';
    this.location = String(location);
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

/** Throw an {@linkcode OpenElementRedirect} for `location` (status must be a real 3xx). */
export function redirect(location: string | URL, status = 302): never {
  throw new OpenElementRedirect(location, status);
}

/** Throw an {@linkcode OpenElementNotFound} to render the 404 path. */
export function notFound(message = 'Not Found'): never {
  throw new OpenElementNotFound(message);
}

/** Type guard for {@linkcode OpenElementRedirect}, including its duck-typed cross-realm shape. */
export function isOpenElementRedirect(error: unknown): error is OpenElementRedirect {
  return (
    error instanceof OpenElementRedirect ||
    (typeof error === 'object' &&
      error !== null &&
      (error as { name?: unknown }).name === 'OpenElementRedirect' &&
      typeof (error as { location?: unknown }).location === 'string' &&
      typeof (error as { status?: unknown }).status === 'number' &&
      // decision 0121 (#583): the duck-typed branch honors the same whitelist —
      // a shaped object must not smuggle an arbitrary status into the
      // redirect channel.
      REDIRECT_STATUSES.has((error as { status: number }).status))
  );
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

/**
 * Expected-failure channel for actions (decision 0120): validation
 * failures RETURN `fail(status, data)` — never throw — so the server can
 * answer 422 with the form re-rendered and the submitted values echoed back.
 * Thrown values keep the exception channel (redirect/notFound/error page).
 */
export class OpenElementActionFailure<Data = unknown> {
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

/** Return a structured action failure with an HTTP status and typed data payload. */
export function fail<Data>(status: number, data: Data): OpenElementActionFailure<Data> {
  return new OpenElementActionFailure(status, data);
}

/** Type guard for {@linkcode OpenElementActionFailure}, including its duck-typed cross-realm shape. */
export function isActionFailure(error: unknown): error is OpenElementActionFailure {
  return (
    error instanceof OpenElementActionFailure ||
    (typeof error === 'object' &&
      error !== null &&
      (error as { name?: unknown }).name === 'OpenElementActionFailure' &&
      typeof (error as { status?: unknown }).status === 'number' &&
      'data' in (error as Record<string, unknown>))
  );
}

/**
 * The discriminated result an action returns: `success` carries the action's
 * data; `failure` carries an HTTP status and payload. See `ActionResult` for
 * the canonical classifier that produces it.
 */
export type ActionOutcome<Data = unknown> =
  | { kind: 'success'; data: Data }
  | { kind: 'failure'; status: number; data: unknown };

/**
 * Canonical application-level classification for an action return value.
 * Server and SPA executors project this result differently, but neither may
 * redefine validation failure or admit a raw Response as action data.
 */
export function classifyActionResult<Data>(result: Data): ActionOutcome<Data> {
  if (result instanceof Response) {
    throw new OpenElementError(
      `${ERROR_PREFIX} Actions must not return a Response object; return data, ` +
        'fail(status, data), or throw redirect().',
      { code: 'INVALID_ACTION_RESPONSE', phase: 'validation' },
    );
  }
  if (isActionFailure(result)) {
    return { kind: 'failure', status: result.status, data: result.data };
  }
  return { kind: 'success', data: result };
}
