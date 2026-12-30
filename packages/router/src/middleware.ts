import { OpenElementError } from '@openelement/protocol/errors';

/**
 * WinterCG fetch middleware: `(request, next) => Response | Promise<Response>`.
 *
 * Contract rules (`composeMiddleware` and the built-ins below):
 * - **Order & short-circuit:** middleware run in array order, onion-style.
 *   A middleware that returns a response without calling `next()` stops the
 *   chain; downstream middleware and the terminal handler do not run.
 * - **Double `next()`:** calling a given middleware's `next` more than once
 *   rejects with `OpenElementError` (`code: 'OE_MIDDLEWARE_NEXT_TWICE'`).
 * - **Exceptions:** errors thrown or rejected by any middleware or terminal
 *   handler propagate unchanged to the caller (or host error boundary); they
 *   are never swallowed or converted into 200 responses.
 * - **Response headers:** the downstream `Response` flows back up so upstream
 *   middleware can edit it after `await next()`. Built-in header middleware
 *   edit mutable responses in place (preserving identity and body); when the
 *   header guard is immutable (e.g. `Response.redirect()` or a proxied
 *   `fetch()` answer) they return a wrapper `new Response(res.body, { status,
 *   statusText, headers })` carrying a mutable header copy. Opaque answers
 *   (`status === 0`, `Response.error()`) pass through unchanged. Unless stated
 *   otherwise, built-ins never overwrite a header already set by downstream.
 */
export type FetchMiddleware = (
  request: Request,
  next: () => Promise<Response>,
) => Response | Promise<Response>;

const isMiddlewareList = (value: unknown): value is readonly FetchMiddleware[] =>
  Array.isArray(value);

function codedError(code: string, message: string, phase: 'validation' | 'ssr'): OpenElementError {
  return new OpenElementError(message, { code, phase, severity: 'error', recoverable: false });
}

/** Compose middleware variadically or from an array, with an optional terminal handler. */
export function composeMiddleware(
  middlewares: readonly FetchMiddleware[],
  handler: (request: Request) => Response | Promise<Response>,
): (request: Request) => Promise<Response>;
export function composeMiddleware(middlewares: readonly FetchMiddleware[]): FetchMiddleware;
export function composeMiddleware(...middleware: readonly FetchMiddleware[]): FetchMiddleware;
export function composeMiddleware(
  first?: FetchMiddleware | readonly FetchMiddleware[],
  ...rest: readonly FetchMiddleware[]
): FetchMiddleware {
  const list: readonly FetchMiddleware[] = isMiddlewareList(first)
    ? first
    : first === undefined
      ? rest
      : [first, ...rest];
  const terminal =
    isMiddlewareList(first) && rest.length > 0
      ? (rest[0] as (request: Request) => Response | Promise<Response>)
      : undefined;
  return (request: Request, next?: () => Promise<Response>): Promise<Response> => {
    let last = -1;
    const dispatch = (index: number): Promise<Response> => {
      if (index <= last) {
        return Promise.reject(
          codedError('OE_MIDDLEWARE_NEXT_TWICE', 'Middleware called next() more than once', 'ssr'),
        );
      }
      last = index;
      return Promise.resolve().then(() => {
        if (index < list.length) {
          const current = list[index];
          return current(request, () => dispatch(index + 1));
        }
        if (terminal) return terminal(request);
        if (next) return next();
        throw codedError(
          'OE_MIDDLEWARE_MISSING_NEXT',
          'Middleware chain reached the end without a terminal handler or next()',
          'ssr',
        );
      });
    };
    return dispatch(0);
  };
}

function hasMutableHeaders(headers: Headers): boolean {
  try {
    headers.set('x-openelement-header-probe', '1');
    headers.delete('x-openelement-header-probe');
    return true;
  } catch {
    return false;
  }
}

function withHeaders(response: Response, update: (headers: Headers) => void): Response {
  // Opaque answers (status 0) cannot be rebuilt and cannot carry observable headers.
  if (response.status === 0) return response;
  if (hasMutableHeaders(response.headers)) {
    update(response.headers);
    return response;
  }
  const headers = new Headers(response.headers);
  update(headers);
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

function appendVary(headers: Headers, ...tokens: readonly string[]): void {
  const current = headers.get('Vary');
  if (current && current.split(',').some((token) => token.trim() === '*')) return;
  const seen = new Set<string>();
  const merged: string[] = [];
  for (const part of [...(current ? current.split(',') : []), ...tokens]) {
    const token = part.trim();
    if (!token) continue;
    const key = token.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(token);
  }
  if (merged.length) headers.set('Vary', merged.join(', '));
}

/** Options for the `cors` middleware. */
export interface CorsOptions {
  /** Allowed origins (`'*'` allowed only when `credentials` is false) or explicit origin strings. */
  readonly origins: readonly string[];
  readonly methods?: readonly string[];
  readonly headers?: readonly string[];
  readonly credentials?: boolean;
  readonly maxAge?: number;
}

function canonicalConfiguredOrigin(value: string): string {
  try {
    const url = new URL(value);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url.origin;
  } catch {
    // Non-URL entries (e.g. literal 'null') only match verbatim.
  }
  return value;
}

/**
 * CORS middleware:
 * - Explicit origins are echoed back in `Access-Control-Allow-Origin` only when
 *   the request `Origin` matches; unlisted origins run `next()` without CORS
 *   headers (browser blocks the read).
 * - `'*'` emits `Access-Control-Allow-Origin: *` without `credentials`;
 *   combining `credentials: true` with `'*'` throws `OpenElementError`
 *   (`OE_CORS_CREDENTIALS_WILDCARD`) at construction — credentialed CORS always
 *   echoes the concrete request origin instead.
 * - Preflight `OPTIONS` (with `Access-Control-Request-Method`) short-circuits:
 *   disallowed origins get 403, allowed origins get 204 with allow methods,
 *   configured allow headers, optional max-age and merged `Vary` tokens.
 *   Non-preflight `OPTIONS` delegates to `next()`.
 */
export function cors(options: CorsOptions): FetchMiddleware {
  if (options.credentials && options.origins.includes('*')) {
    throw codedError(
      'OE_CORS_CREDENTIALS_WILDCARD',
      'Credentialed CORS requires explicit origins and cannot use wildcard "*"',
      'validation',
    );
  }
  const wildcard = options.origins.includes('*');
  const allowedOrigins = new Set(
    options.origins.filter((value) => value !== '*').map(canonicalConfiguredOrigin),
  );
  const methods = (options.methods ?? ['GET', 'HEAD', 'POST'])
    .map((m) => m.toUpperCase())
    .join(', ');
  const allowHeaders = options.headers?.join(', ');

  return async (request, next) => {
    const origin = request.headers.get('origin');
    const allowed = origin !== null && (wildcard || allowedOrigins.has(origin));
    const preflight =
      request.method.toUpperCase() === 'OPTIONS' &&
      request.headers.has('access-control-request-method');
    if (preflight && !allowed) {
      return new Response('Forbidden', {
        status: 403,
        headers: { Vary: 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers' },
      });
    }
    const response = preflight ? new Response(null, { status: 204 }) : await next();
    if (!allowed || origin === null) return response;
    return withHeaders(response, (headers) => {
      headers.set('Access-Control-Allow-Origin', wildcard ? '*' : origin);
      if (!wildcard) appendVary(headers, 'Origin');
      if (options.credentials) headers.set('Access-Control-Allow-Credentials', 'true');
      if (preflight) {
        headers.set('Access-Control-Allow-Methods', methods);
        if (allowHeaders !== undefined) headers.set('Access-Control-Allow-Headers', allowHeaders);
        if (options.maxAge !== undefined) {
          headers.set('Access-Control-Max-Age', String(options.maxAge));
        }
        appendVary(headers, 'Access-Control-Request-Method', 'Access-Control-Request-Headers');
      }
    });
  };
}

/** A CSP directive value: one source expression or a list of them. */
export type CspDirectiveValue = string | readonly string[];
/** Map of CSP directive names to their values. */
export type CspDirectives = Readonly<Record<string, CspDirectiveValue>>;

/** Runtime CSP options shared by static and per-request policies. */
export interface CspRuntimeOptions {
  /** Nonce value or per-request nonce resolver; added to `script-src` when non-empty. */
  readonly nonce?: string | ((request: Request) => string | undefined);
  /** Emit `Content-Security-Policy-Report-Only` instead of `Content-Security-Policy`. */
  readonly reportOnly?: boolean;
  /** Replace an existing downstream header (default false: downstream wins). */
  readonly overwrite?: boolean;
}

/** Options for the `csp` middleware. */
export interface CspOptions extends CspRuntimeOptions {
  readonly policy: string | CspDirectives;
}

function serializeCspPolicy(policy: string | CspDirectives): string {
  if (typeof policy === 'string') return policy.trim();
  const directives: string[] = [];
  for (const [rawName, rawValue] of Object.entries(policy)) {
    const name = rawName.trim();
    if (!name || /[\s;]/.test(name)) {
      throw codedError(
        'OE_CSP_INVALID_DIRECTIVE',
        `Invalid CSP directive name: ${rawName}`,
        'validation',
      );
    }
    const value = Array.isArray(rawValue)
      ? rawValue
          .map((part) => part.trim())
          .filter(Boolean)
          .join(' ')
      : String(rawValue).trim();
    directives.push(value ? `${name} ${value}` : name);
  }
  return directives.join('; ');
}

function withCspNonce(policy: string, nonce: string | undefined): string {
  if (!nonce) return policy;
  if (nonce.length > 128 || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(nonce)) {
    throw codedError(
      'OE_CSP_INVALID_NONCE',
      'CSP nonce must be a base64/base64url token',
      'validation',
    );
  }
  const token = `'nonce-${nonce}'`;
  const parts = policy
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean);
  const index = parts.findIndex((part) => part.split(/\s+/)[0].toLowerCase() === 'script-src');
  if (index === -1) {
    parts.push(`script-src ${token}`);
  } else if (!parts[index].split(/\s+/).includes(token)) {
    parts[index] = `${parts[index]} ${token}`;
  }
  return parts.join('; ');
}

/** Set a Content Security Policy from a string or directive object, optionally with a nonce. */
export function csp(policy: string | CspDirectives, options?: CspRuntimeOptions): FetchMiddleware;
export function csp(options: CspOptions): FetchMiddleware;
export function csp(
  policyOrOptions: string | CspDirectives | CspOptions,
  runtimeOptions: CspRuntimeOptions = {},
): FetchMiddleware {
  const isOptionsObject =
    typeof policyOrOptions === 'object' && policyOrOptions !== null && 'policy' in policyOrOptions;
  const policyInput = isOptionsObject
    ? (policyOrOptions as CspOptions).policy
    : (policyOrOptions as string | CspDirectives);
  const options: CspRuntimeOptions = isOptionsObject
    ? (policyOrOptions as CspOptions)
    : runtimeOptions;
  const basePolicy = serializeCspPolicy(policyInput);
  const headerName = options.reportOnly
    ? 'Content-Security-Policy-Report-Only'
    : 'Content-Security-Policy';

  return async (request, next) => {
    const nonceValue = typeof options.nonce === 'function' ? options.nonce(request) : options.nonce;
    const value = withCspNonce(basePolicy, nonceValue);
    return withHeaders(await next(), (headers) => {
      if (!options.overwrite && headers.has(headerName)) return;
      headers.set(headerName, value);
    });
  };
}

/** Options for the `securityHeaders` middleware. */
export interface SecurityHeadersOptions {
  /** Override default values by header name; `false` disables a default header. Downstream headers always win. */
  readonly headers?: Readonly<Record<string, string | false>>;
}

const DEFAULT_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
};

/**
 * Baseline security headers. Downstream headers with the same name are never
 * overwritten; `options.headers` overrides a default value or disables one with `false`.
 */
export function securityHeaders(options: SecurityHeadersOptions = {}): FetchMiddleware {
  const entries: Array<readonly [string, string]> = [];
  for (const [name, value] of Object.entries({
    ...DEFAULT_SECURITY_HEADERS,
    ...options.headers,
  })) {
    if (value !== false) entries.push([name, value]);
  }
  return async (_request, next) =>
    withHeaders(await next(), (headers) => {
      for (const [name, value] of entries) {
        if (!headers.has(name)) headers.set(name, value);
      }
    });
}

/** Options for the `requestId` middleware. */
export interface RequestIdOptions {
  /** Request/response header carrying the id. Default `X-Request-Id`. */
  readonly headerName?: string;
  /** Maximum accepted inbound id length; longer ids regenerate. Default 128. */
  readonly maxLength?: number;
  /** Custom id generator when inbound id is missing or unsafe. */
  readonly generator?: (request: Request) => string;
}

const SAFE_REQUEST_ID = /^[A-Za-z0-9._-]+$/;

/**
 * Reuses a valid inbound id (`[A-Za-z0-9._-]`, at most `maxLength` characters)
 * or generates `crypto.randomUUID()`, exposes it to downstream handlers via the
 * request header when mutable, and sets the response header unless the
 * handler already set one.
 */
export function requestId(options: RequestIdOptions = {}): FetchMiddleware {
  const headerName = options.headerName ?? 'X-Request-Id';
  const maxLength = options.maxLength ?? 128;
  return async (request, next) => {
    const incoming = request.headers.get(headerName);
    const id =
      incoming !== null &&
      incoming.length > 0 &&
      incoming.length <= maxLength &&
      SAFE_REQUEST_ID.test(incoming)
        ? incoming
        : (options.generator?.(request) ?? globalThis.crypto.randomUUID());
    try {
      request.headers.set(headerName, id);
    } catch {
      // Immutable request headers: downstream still sees the response header.
    }
    return withHeaders(await next(), (headers) => {
      if (!headers.has(headerName)) headers.set(headerName, id);
    });
  };
}

/** One structured request log record emitted by the `logger` middleware. */
export interface RequestLog {
  readonly method: string;
  /** Pathname only — query strings, fragments, headers and bodies are never logged. */
  readonly url: string;
  readonly status: number;
  readonly durationMs: number;
}

/** Options for the `logger` middleware. */
export interface LoggerOptions {
  /** Structured log sink. Default prints `<method> <pathname> <status> <ms>ms` via `console.log`. */
  readonly write?: (entry: RequestLog) => void;
}

const defaultLogWrite = (entry: RequestLog): void => {
  console.log(`${entry.method} ${entry.url} ${entry.status} ${entry.durationMs.toFixed(1)}ms`);
};

/**
 * Measures handler duration with `performance.now()` and emits a structured
 * entry containing method, pathname-only URL, status and duration. Exceptions
 * from `next()` are logged with status 500 and rethrown unchanged.
 */
export function logger(options?: LoggerOptions | ((entry: RequestLog) => void)): FetchMiddleware {
  const write = typeof options === 'function' ? options : (options?.write ?? defaultLogWrite);
  return async (request, next) => {
    const start = performance.now();
    const pathname = new URL(request.url).pathname;
    try {
      const response = await next();
      write({
        method: request.method,
        url: pathname,
        status: response.status,
        durationMs: performance.now() - start,
      });
      return response;
    } catch (error) {
      write({
        method: request.method,
        url: pathname,
        status: 500,
        durationMs: performance.now() - start,
      });
      throw error;
    }
  };
}
