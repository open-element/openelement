import { OpenElementError } from '@openelement/protocol/errors';

/** Browser-origin policy shared by page actions and HTTP route handlers. */
export interface CsrfOptions {
  /** Additional trusted, serialized HTTP(S) origins (no path, query, fragment or credentials). */
  readonly allowedOrigins?: readonly string[];
}

const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);
const INVALID_ORIGIN_CODE = 'OE_CSRF_INVALID_ALLOWED_ORIGIN';

function originOf(value: string, serialized: boolean): string | undefined {
  try {
    const url = new URL(value);
    if (
      (url.protocol !== 'http:' && url.protocol !== 'https:') ||
      url.origin === 'null' ||
      url.username ||
      url.password ||
      (serialized && (url.pathname !== '/' || url.search !== '' || url.hash !== ''))
    ) {
      return undefined;
    }
    return url.origin;
  } catch {
    return undefined;
  }
}

/**
 * Same-origin write policy (spec 01 CSRF), fail closed:
 *
 * 1. `options.allowedOrigins` is validated first (fail closed on bad config):
 *    an invalid entry (including `'*'`, `'null'`, non-http(s) schemes,
 *    credentials, or a non-root path, query or fragment) throws an
 *    `OpenElementError` with code `OE_CSRF_INVALID_ALLOWED_ORIGIN` — bad
 *    security configuration never silently degrades, even on safe methods.
 *    `trusted` is the request URL's canonical http(s) origin plus every
 *    validated `allowedOrigins` entry.
 * 2. Safe methods (`GET`, `HEAD`, `OPTIONS`, case-insensitive) are always allowed.
 * 3. `Origin` present: canonicalized origin (bare origin only; `null`, opaque
 *    schemes, credentials or extra path/query/hash are rejected) must belong to
 *    `trusted`. An explicit `allowedOrigins` match is allowed even when
 *    `Sec-Fetch-Site` is `cross-site`; an untrusted origin is always rejected.
 * 4. `Origin` absent:
 *    - `Sec-Fetch-Site: cross-site` -> reject.
 *    - `Referer` present -> reject when unparseable/non-http(s), when its origin
 *      is not in `trusted`, or when `Sec-Fetch-Site` is `same-site` (sibling
 *      subdomain CSRF); otherwise allow.
 *    - `Referer` absent -> allow only when `Sec-Fetch-Site` is `same-origin`.
 *      With neither `Origin`/`Referer` nor `same-origin` Fetch Metadata (both
 *      headers missing, `same-site`, `cross-site`, or `none` e.g. curl/bookmark),
 *      writes are rejected by default.
 *
 * Forwarded headers (`X-Forwarded-Host`, `X-Forwarded-Proto`, `Forwarded`) are
 * deliberately NEVER read here. Only the host adapter at an explicitly trusted
 * proxy boundary may normalize protocol/host/port and construct a `Request`
 * whose URL carries the public origin before calling this policy.
 */
export function isCsrfAllowed(request: Request, options: CsrfOptions = {}): boolean {
  const allowed = options.allowedOrigins ?? [];
  const extraOrigins: string[] = [];
  for (const value of allowed) {
    const origin = typeof value === 'string' ? originOf(value, true) : undefined;
    if (!origin) {
      throw new OpenElementError(
        `Invalid CSRF allowed origin: ${typeof value === 'string' ? value : String(value)}`,
        {
          code: INVALID_ORIGIN_CODE,
          phase: 'validation',
          severity: 'error',
          recoverable: false,
        },
      );
    }
    extraOrigins.push(origin);
  }

  if (SAFE_METHODS.has(request.method.toUpperCase())) return true;

  const target = originOf(request.url, false);
  if (!target) return false;
  const trusted = new Set<string>([target, ...extraOrigins]);

  const originHeader = request.headers.get('origin');
  const fetchSite = request.headers.get('sec-fetch-site')?.toLowerCase() ?? null;

  if (originHeader !== null) {
    const origin = originOf(originHeader, true);
    return origin !== undefined && trusted.has(origin);
  }

  if (fetchSite === 'cross-site') return false;

  const referer = request.headers.get('referer');
  if (referer !== null) {
    const refererOrigin = originOf(referer, false);
    return refererOrigin !== undefined && trusted.has(refererOrigin) && fetchSite !== 'same-site';
  }

  return fetchSite === 'same-origin';
}

/** RFC 9457 403 response used when HTTP route middleware rejects a write. */
export function csrfResponse(): Response {
  return new Response(
    JSON.stringify({
      type: 'about:blank',
      title: 'Forbidden',
      status: 403,
      detail: 'Cross-site request rejected',
    }),
    {
      status: 403,
      headers: {
        'Content-Type': 'application/problem+json',
        'Cache-Control': 'no-store',
      },
    },
  );
}
