import { OpenElementError } from '@openelement/protocol/errors';

/** WinterCG fetch middleware signature. */
export type FetchMiddleware = (
  request: Request,
  next: () => Promise<Response>,
) => Response | Promise<Response>;

function hasMutableHeaders(headers: Headers): boolean {
  try {
    headers.set('x-openelement-probe', '1');
    headers.delete('x-openelement-probe');
    return true;
  } catch {
    return false;
  }
}

function withHeaders(response: Response, update: (headers: Headers) => void): Response {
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
  if (current?.split(',').some((token) => token.trim() === '*')) return;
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
  if (merged.length > 0) headers.set('Vary', merged.join(', '));
}

function hasControlChar(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) return true;
  }
  return false;
}

const DEFAULT_SECURITY_HEADERS: Readonly<Record<string, string>> = Object.freeze({
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
});

/** Options for {@link securityHeaders}. */
export interface SecurityHeadersOptions {
  headers?: Readonly<Record<string, string | false>>;
  permissionsPolicy?: string | false;
}

/**
 * Set baseline security headers on downstream responses.
 * Downstream headers with the same name are preserved unless overridden.
 */
export function securityHeaders(options: SecurityHeadersOptions = {}): FetchMiddleware {
  const merged: Record<string, string | false> = { ...DEFAULT_SECURITY_HEADERS };
  if (options.permissionsPolicy !== undefined) {
    merged['Permissions-Policy'] = options.permissionsPolicy;
  }
  for (const [name, value] of Object.entries(options.headers ?? {})) {
    merged[name] = value;
  }
  const entries: Array<readonly [string, string]> = [];
  for (const [name, value] of Object.entries(merged)) {
    if (value === false) continue;
    if (hasControlChar(name) || hasControlChar(value)) {
      throw new OpenElementError(
        'OE_ROUTER_INVALID_HEADER',
        `Invalid security header value for ${name}`,
        { reason: 'Header names and values must not contain control characters.' },
      );
    }
    entries.push([name, value]);
  }
  return async (_request, next) =>
    withHeaders(await next(), (headers) => {
      for (const [name, value] of entries) {
        if (!headers.has(name)) headers.set(name, value);
      }
    });
}

/** One CSP directive value or a list of source expressions. */
export type CspDirectiveValue = string | readonly string[];
/** CSP directive map (`default-src`, `script-src`, …). */
export type CspDirectives = Readonly<Record<string, CspDirectiveValue>>;

/** Options for {@link csp}. */
export interface CspOptions {
  reportOnly?: boolean;
  nonce?: string | ((request: Request) => string | undefined);
  allowUnsafeInline?: boolean;
  overwrite?: boolean;
}

function kebabDirective(name: string): string {
  return name
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .toLowerCase();
}

function sanitizeCspValue(value: string, allowUnsafeInline: boolean): string {
  if (hasControlChar(value)) {
    throw new OpenElementError('OE_CSP_INVALID_DIRECTIVE', 'CSP directive contains control chars', {
      reason: 'Header injection is refused.',
    });
  }
  if (value.includes(';')) {
    throw new OpenElementError('OE_CSP_INVALID_DIRECTIVE', 'CSP directive contains a semicolon', {
      reason: 'Directive boundaries are owned by the serializer.',
    });
  }
  if (allowUnsafeInline) return value;
  return value
    .split(/\s+/)
    .filter((part) => part.length > 0 && part.toLowerCase() !== "'unsafe-inline'")
    .join(' ');
}

function serializeCsp(directives: CspDirectives | string, allowUnsafeInline: boolean): string {
  if (typeof directives === 'string') {
    return directives
      .split(';')
      .map((part) => sanitizeCspValue(part.trim(), allowUnsafeInline))
      .filter((part) => part.length > 0)
      .join('; ');
  }
  const parts: string[] = [];
  for (const [rawName, rawValue] of Object.entries(directives)) {
    const name = kebabDirective(rawName);
    if (!/^[a-z][a-z0-9-]*$/.test(name)) {
      throw new OpenElementError('OE_CSP_INVALID_DIRECTIVE', `Invalid CSP directive: ${rawName}`, {
        reason: 'Directive names must be lowercase letters, digits, or hyphens.',
      });
    }
    const raw = Array.isArray(rawValue) ? rawValue.join(' ') : String(rawValue ?? '');
    const value = sanitizeCspValue(raw.trim(), allowUnsafeInline);
    parts.push(value.length > 0 ? `${name} ${value}` : name);
  }
  if (parts.length === 0) return "default-src 'self'";
  return parts.join('; ');
}

function addNonce(policy: string, nonce: string | undefined): string {
  if (!nonce) return policy;
  if (nonce.length > 128 || !/^[A-Za-z0-9+/_-]+={0,2}$/.test(nonce)) {
    throw new OpenElementError('OE_CSP_INVALID_NONCE', 'CSP nonce must be a base64 token', {
      reason: 'Nonce characters are restricted to the base64/base64url alphabet.',
    });
  }
  const token = `'nonce-${nonce}'`;
  const parts = policy
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean);
  const index = parts.findIndex((part) => part.split(/\s+/)[0]?.toLowerCase() === 'script-src');
  if (index === -1) {
    parts.push(`script-src ${token}`);
  } else if (!parts[index]!.split(/\s+/).includes(token)) {
    parts[index] = `${parts[index]} ${token}`;
  }
  return parts.join('; ');
}

/**
 * Build a strict Content-Security-Policy header middleware. `'unsafe-inline'`
 * is stripped unless `options.allowUnsafeInline` is explicitly set.
 */
export function csp(directives: CspDirectives | string, options: CspOptions = {}): FetchMiddleware {
  const basePolicy = serializeCsp(directives, options.allowUnsafeInline === true);
  const headerName = options.reportOnly
    ? 'Content-Security-Policy-Report-Only'
    : 'Content-Security-Policy';
  return async (request, next) => {
    const nonce = typeof options.nonce === 'function' ? options.nonce(request) : options.nonce;
    const value = addNonce(basePolicy, nonce);
    return withHeaders(await next(), (headers) => {
      if (!options.overwrite && headers.has(headerName)) return;
      headers.set(headerName, value);
    });
  };
}

/** Origin policy accepted by {@link createCorsMiddleware}. */
export interface CorsOptions {
  /** Allowed origin(s): `'*'`, one serialized origin, or a list. */
  origin?: '*' | string | readonly string[];
  /** Alias for `origin` when passing a list. */
  origins?: readonly string[];
  methods?: readonly string[];
  headers?: readonly string[];
  credentials?: boolean;
  maxAge?: number;
}

function canonicalOrigin(value: string): string | undefined {
  if (typeof value !== 'string' || hasControlChar(value)) return undefined;
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return undefined;
    if (url.origin === 'null' || url.username || url.password) return undefined;
    if (url.pathname !== '/' || url.search !== '' || url.hash !== '') return undefined;
    return url.origin;
  } catch {
    return undefined;
  }
}

function corsError(message: string): OpenElementError {
  return new OpenElementError('OE_ROUTER_CORS_INVALID', message, {
    reason: 'CORS configuration must list concrete http(s) origins.',
  });
}

/**
 * CORS middleware with fail-closed preflight handling:
 * - `{ origin: '*', credentials: true }` throws `OE_ROUTER_CORS_INVALID`.
 * - Untrusted preflights answer 403 with no `Access-Control-Allow-Origin`.
 * - Reflected origins always carry `Vary: Origin`.
 */
export function createCorsMiddleware(options: CorsOptions): FetchMiddleware {
  const sources: string[] = [];
  if (options.origin !== undefined) {
    if (typeof options.origin === 'string') sources.push(options.origin);
    else sources.push(...options.origin);
  }
  if (options.origins !== undefined) sources.push(...options.origins);
  if (sources.length === 0) {
    throw corsError('CORS requires at least one allowed origin.');
  }
  const wildcard = sources.includes('*');
  const explicit = new Set<string>();
  for (const source of sources) {
    if (source === '*') continue;
    const canonical = canonicalOrigin(source);
    if (!canonical) throw corsError(`Invalid CORS origin: ${JSON.stringify(source)}`);
    explicit.add(canonical);
  }
  if (wildcard && options.credentials === true) {
    throw new OpenElementError(
      'OE_ROUTER_CORS_INVALID',
      'Credentialed CORS cannot use wildcard origin "*".',
      { reason: 'Explicit origins are required when credentials are allowed.' },
    );
  }
  const methods = (options.methods ?? ['GET', 'HEAD', 'POST'])
    .map((method) => method.trim().toUpperCase())
    .filter((method) => method.length > 0);
  for (const method of methods) {
    if (!/^[A-Z]+$/.test(method)) {
      throw corsError(`Invalid CORS method: ${method}`);
    }
  }
  const allowedMethods = methods.join(', ');
  const configuredHeaders = options.headers?.join(', ');
  return async (request, next) => {
    const origin = request.headers.get('origin');
    const canonical = origin === null ? undefined : canonicalOrigin(origin);
    const allowed =
      origin !== null && (wildcard || (canonical !== undefined && explicit.has(canonical)));
    const preflight =
      request.method.toUpperCase() === 'OPTIONS' &&
      request.headers.has('access-control-request-method');
    if (preflight) {
      if (!allowed || origin === null) {
        return new Response('Forbidden', {
          status: 403,
          headers: {
            'Content-Type': 'text/plain; charset=utf-8',
            Vary: 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers',
          },
        });
      }
      const headers = new Headers({
        Vary: 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers',
      });
      if (wildcard && options.credentials !== true) headers.set('Access-Control-Allow-Origin', '*');
      else {
        headers.set('Access-Control-Allow-Origin', origin);
        appendVary(headers, 'Origin');
      }
      if (options.credentials === true) headers.set('Access-Control-Allow-Credentials', 'true');
      headers.set('Access-Control-Allow-Methods', allowedMethods);
      const requestedHeaders = request.headers.get('access-control-request-headers');
      const allowHeaders = configuredHeaders ?? requestedHeaders ?? null;
      if (allowHeaders) headers.set('Access-Control-Allow-Headers', allowHeaders);
      if (options.maxAge !== undefined)
        headers.set('Access-Control-Max-Age', String(options.maxAge));
      return new Response(null, { status: 204, headers });
    }
    const response = await next();
    if (!allowed || origin === null) {
      if (!wildcard) {
        return withHeaders(response, (headers) => appendVary(headers, 'Origin'));
      }
      return response;
    }
    return withHeaders(response, (headers) => {
      if (wildcard && options.credentials !== true) {
        headers.set('Access-Control-Allow-Origin', '*');
      } else {
        headers.set('Access-Control-Allow-Origin', origin);
        appendVary(headers, 'Origin');
      }
      if (options.credentials === true) headers.set('Access-Control-Allow-Credentials', 'true');
    });
  };
}

/** Alias for {@link createCorsMiddleware}. */
export function cors(options: CorsOptions): FetchMiddleware {
  return createCorsMiddleware(options);
}

/** Options for {@link csrf} and {@link isCsrfAllowed}. */
export interface CsrfOptions {
  /** Additional trusted serialized http(s) origins. */
  allowedOrigins?: readonly string[];
}

const SAFE_METHODS: ReadonlySet<string> = new Set(['GET', 'HEAD', 'OPTIONS', 'TRACE']);

function validateAllowedOrigins(options: CsrfOptions): Set<string> {
  const trusted = new Set<string>();
  for (const value of options.allowedOrigins ?? []) {
    const canonical = canonicalOrigin(value);
    if (!canonical) {
      throw new OpenElementError(
        'OE_CSRF_INVALID_ALLOWED_ORIGIN',
        `Invalid CSRF allowed origin: ${JSON.stringify(value)}`,
        { reason: 'Allowed origins must be serialized http(s) origins.' },
      );
    }
    trusted.add(canonical);
  }
  return trusted;
}

/**
 * Same-origin write policy used by CSRF middleware and page actions.
 * Safe methods are allowed; mutating methods require a trusted `Origin`,
 * same-origin `Sec-Fetch-Site`, or a trusted `Referer`.
 */
export function isCsrfAllowed(request: Request, options: CsrfOptions = {}): boolean {
  const extra = validateAllowedOrigins(options);
  if (SAFE_METHODS.has(request.method.toUpperCase())) return true;
  let targetOrigin: string | undefined;
  try {
    const url = new URL(request.url);
    if (url.protocol === 'http:' || url.protocol === 'https:') targetOrigin = url.origin;
  } catch {
    targetOrigin = undefined;
  }
  if (!targetOrigin || targetOrigin === 'null') return false;
  const trusted = new Set<string>([targetOrigin, ...extra]);

  const originHeader = request.headers.get('origin');
  if (originHeader !== null) {
    const origin = canonicalOrigin(originHeader);
    return origin !== undefined && trusted.has(origin);
  }
  const fetchSite = request.headers.get('sec-fetch-site')?.toLowerCase();
  if (fetchSite === 'cross-site' || fetchSite === 'same-site') return false;
  const referer = request.headers.get('referer');
  if (referer !== null) {
    try {
      const url = new URL(referer);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
      return trusted.has(url.origin);
    } catch {
      return false;
    }
  }
  return fetchSite === 'same-origin';
}

/** RFC 9457 403 response for rejected cross-site writes. */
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

/** Verify `Origin` / `Sec-Fetch-Site` on mutating requests, failing closed. */
export function csrf(options: CsrfOptions = {}): FetchMiddleware {
  validateAllowedOrigins(options);
  return (request, next) => {
    if (SAFE_METHODS.has(request.method.toUpperCase())) return next();
    if (!isCsrfAllowed(request, options)) return csrfResponse();
    return next();
  };
}
