/**
 * node:http ↔ fetch adapter for the router CLI (`src/cli/start.ts`) and Vite
 * dev server (`src/vite/dev-server.ts`), backed by UnJS `srvx/node`.
 *
 * `srvx/node` owns the mechanical Node `IncomingMessage` ↔ Web `Request` and
 * Web `Response` ↔ `ServerResponse` bridging (header arrays, multi `Set-Cookie`,
 * streaming with backpressure, and socket disconnect abort). This module keeps
 * only OpenElement's deployment origin policy (`publicOrigin` / `trustProxy`
 * with RFC 7239 `Forwarded` + `X-Forwarded-*` for the same-origin CSRF floor),
 * malformed-target 400 containment, HEAD/204/304 null-body cancellation, and
 * quiet disconnect error containment.
 */

import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { FastURL, NodeRequest, sendNodeResponse } from 'srvx/node';
import { parseBareOrigin } from './bare-origin.ts';

export { parseBareOrigin };

/** Standard fetch handler contract shared with the Nitro mount. */
export type FetchHandler = (request: Request) => Promise<Response>;

/**
 * How this bridge reconstructs the origin of the Request it hands the fetch
 * handler (used by the same-origin CSRF floor). Neither knob reads a header
 * unless the operator explicitly declared `trustProxy: true`.
 */
export interface RequestOriginPolicy {
  /** Public deployment origin (`https://example.test`); wins over every header. */
  readonly publicOrigin?: string;
  /** Trust `Forwarded` / `X-Forwarded-Proto` / `X-Forwarded-Host` from an operator proxy. */
  readonly trustProxy?: boolean;
}

function joinedHeaderValue(value: string | string[] | undefined): string | undefined {
  if (value === undefined) return undefined;
  return Array.isArray(value) ? value.join(', ') : value;
}

/** Rightmost comma-separated hop (proxies append their hop last). */
function lastHeaderValue(value: string | string[] | undefined): string | undefined {
  const raw = joinedHeaderValue(value);
  if (raw === undefined) return undefined;
  const parts = raw.split(',');
  const last = parts[parts.length - 1]?.trim();
  return last === undefined || last === '' ? undefined : last;
}

/** Split an RFC 7239 header on a delimiter, ignoring delimiters inside quoted strings. */
function splitOutsideQuotes(input: string, delimiter: ',' | ';'): string[] {
  const parts: string[] = [];
  let start = 0;
  let quoted = false;
  let escaped = false;
  for (let index = 0; index < input.length; index += 1) {
    const char = input[index]!;
    if (quoted) {
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') quoted = false;
      continue;
    }
    if (char === '"') {
      quoted = true;
      continue;
    }
    if (char === delimiter) {
      parts.push(input.slice(start, index));
      start = index + 1;
    }
  }
  if (quoted) throw new Error('Malformed Forwarded header');
  parts.push(input.slice(start));
  return parts;
}

function parseForwardedParameterValue(raw: string): string {
  if (raw === '') throw new Error('Malformed Forwarded header');
  if (raw[0] !== '"') {
    if (/[\s";,]/.test(raw)) throw new Error('Malformed Forwarded header');
    return raw;
  }
  let value = '';
  for (let index = 1; index < raw.length; index += 1) {
    const char = raw[index]!;
    if (char === '\\') {
      index += 1;
      if (index >= raw.length) throw new Error('Malformed Forwarded header');
      value += raw[index];
      continue;
    }
    if (char === '"') {
      if (raw.slice(index + 1).trim() !== '') throw new Error('Malformed Forwarded header');
      return value;
    }
    value += char;
  }
  throw new Error('Malformed Forwarded header');
}

/**
 * Parse the rightmost hop of an RFC 7239 `Forwarded` header. Proxies append
 * their hop to the right, so only the last forwarded-element is authoritative
 * when the operator declared a trusted proxy.
 */
function rightmostForwarded(
  value: string | string[] | undefined,
): { proto?: string; host?: string } | undefined {
  const raw = joinedHeaderValue(value);
  if (raw === undefined || raw.trim() === '') return undefined;
  const elements = splitOutsideQuotes(raw, ',');
  const element = elements[elements.length - 1]!.trim();
  if (element === '') throw new Error('Malformed Forwarded header');
  let proto: string | undefined;
  let host: string | undefined;
  for (const parameter of splitOutsideQuotes(element, ';')) {
    const trimmed = parameter.trim();
    if (trimmed === '') continue;
    const separator = trimmed.indexOf('=');
    if (separator <= 0) throw new Error('Malformed Forwarded header');
    const name = trimmed.slice(0, separator).trim().toLowerCase();
    const rawValue = trimmed.slice(separator + 1).trim();
    const parsed = parseForwardedParameterValue(rawValue);
    if (name === 'proto') proto = parsed;
    else if (name === 'host') host = parsed;
  }
  if (proto === undefined && host === undefined) return undefined;
  return {
    ...(proto === undefined ? {} : { proto }),
    ...(host === undefined ? {} : { host }),
  };
}

function canonicalAuthority(authority: string, scheme: 'http' | 'https'): string {
  const origin = parseBareOrigin(`${scheme}://${authority}`);
  return origin.slice(origin.indexOf('://') + 3);
}

/** Normalize and validate one forwarded protocol value independently of every other header. */
function parseForwardedProto(raw: string | undefined): 'http' | 'https' | undefined {
  if (raw === undefined) return undefined;
  const proto = raw.toLowerCase();
  if (proto !== 'http' && proto !== 'https') throw new Error('Invalid forwarded protocol');
  return proto;
}

/** Reconstruct the request origin under the declared policy. */
function requestOrigin(
  req: IncomingMessage,
  fallbackHost: string,
  policy: RequestOriginPolicy,
): string {
  if (policy.publicOrigin !== undefined) return parseBareOrigin(policy.publicOrigin);
  const host = req.headers.host ?? fallbackHost;
  if (policy.trustProxy !== true) return parseBareOrigin(`http://${host}`);

  const forwarded = rightmostForwarded(req.headers.forwarded);
  // Normalize and validate every non-empty proxy header unconditionally before
  // any conflict comparison or selection, so validation can never be skipped
  // by omitting a sibling header.
  const forwardedProto = parseForwardedProto(forwarded?.proto);
  const xForwardedProto = parseForwardedProto(lastHeaderValue(req.headers['x-forwarded-proto']));
  const proto = forwardedProto ?? xForwardedProto;
  const scheme = proto === 'https' ? 'https' : 'http';
  const xForwardedHostRaw = lastHeaderValue(req.headers['x-forwarded-host']);
  const fallbackAuthority = canonicalAuthority(host, scheme);
  const hasForwardedHost = forwarded?.host !== undefined;
  const hasXForwardedHost = xForwardedHostRaw !== undefined;
  const forwardedHost = canonicalAuthority(forwarded?.host ?? host, scheme);
  const xForwardedHost = canonicalAuthority(xForwardedHostRaw ?? host, scheme);

  // A proxy that only rewrites X-Forwarded-* leaves a client-supplied
  // Forwarded header in place. If the two disagree, fail closed instead of
  // trusting one of them.
  if (
    forwardedProto !== undefined &&
    xForwardedProto !== undefined &&
    forwardedProto !== xForwardedProto
  ) {
    throw new Error('Conflicting Forwarded and X-Forwarded-Proto headers');
  }
  if (hasForwardedHost && hasXForwardedHost && forwardedHost !== xForwardedHost) {
    throw new Error('Conflicting Forwarded and X-Forwarded-Host headers');
  }
  const authority = hasForwardedHost
    ? forwardedHost
    : hasXForwardedHost
      ? xForwardedHost
      : fallbackAuthority;
  return parseBareOrigin(`${scheme}://${authority}`);
}

/** Cancel any body stream carried on a wire-empty response without leaking rejections. */
function cancelBodyQuietly(response: Response): void {
  void response.body?.cancel().catch(() => {});
}

/**
 * Start an HTTP server on `hostname:port` dispatching to the fetch handler.
 * Listen failures surface on the returned Server's `'error'` event.
 */
export function serveFetch(
  options: {
    hostname: string;
    port: number;
    handler: FetchHandler;
  } & RequestOriginPolicy,
): Server {
  const fallbackHost = `${options.hostname}:${options.port}`;
  const policy: RequestOriginPolicy = {
    ...(options.publicOrigin === undefined ? {} : { publicOrigin: options.publicOrigin }),
    ...(options.trustProxy === undefined ? {} : { trustProxy: options.trustProxy }),
  };
  const server = createServer(fetchListener(options.handler, fallbackHost, policy));
  server.on('clientError', (_error, socket) => {
    if (socket.writable) socket.end('HTTP/1.1 400 Bad Request\r\n\r\n');
  });
  server.listen(options.port, options.hostname);
  return server;
}

/** Use the same streaming and abort handling on existing Node servers, including Vite. */
export interface FetchListenerOptions {
  /**
   * Override the request target used to construct the fetch Request. Vite's
   * base middleware strips the configured base from `req.url` before
   * application middleware; the native dev listener restores the public URL
   * through this hook, while explicit HTTP mode keeps Vite's stripped target.
   */
  readonly targetUrl?: (req: IncomingMessage) => string | undefined;
}

export function fetchListener(
  handler: FetchHandler,
  fallbackHost: string,
  policy: RequestOriginPolicy = {},
  options: FetchListenerOptions = {},
): (req: IncomingMessage, res: ServerResponse) => void {
  return (req: IncomingMessage, res: ServerResponse) => {
    void (async () => {
      let resolvedUrl: URL;
      try {
        const origin = requestOrigin(req, fallbackHost, policy);
        // RFC 9110 §7.1: `OPTIONS *` uses asterisk-form request-target.
        const target = req.url === '*' ? '/' : (options.targetUrl?.(req) ?? req.url ?? '/');
        if (!target.startsWith('/')) throw new Error('Invalid request target');
        resolvedUrl = new URL(`${origin}${target}`);
      } catch {
        res.statusCode = 400;
        res.end('Bad Request');
        return;
      }

      const request = new NodeRequest({ req, res }) as Request & {
        _url?: InstanceType<typeof FastURL>;
        _abortController?: AbortController;
      };
      request._url = new FastURL(resolvedUrl.href);
      // Arm srvx's AbortController eagerly before the handler runs, and also
      // wire torn-upload abort (`req.aborted` / incomplete `req` close) so a
      // handler awaiting work before `res` closes observes disconnect immediately.
      const signal = request.signal;
      const abortOnClientGone = () => {
        if (!signal.aborted && typeof request._abortController?.abort === 'function') {
          request._abortController.abort();
        }
      };
      const onReqClose = () => {
        if (!req.complete && !res.writableFinished) abortOnClientGone();
      };
      const detach = () => {
        req.off('aborted', abortOnClientGone);
        req.off('close', onReqClose);
        res.off('close', detach);
      };
      req.on('aborted', abortOnClientGone);
      req.on('close', onReqClose);
      res.on('close', detach);
      if (req.destroyed && !req.complete) abortOnClientGone();

      let response: Response;
      try {
        response = await handler(request);
      } catch (error) {
        if (signal.aborted && error === signal.reason) {
          if (!res.writableEnded && !res.destroyed) res.destroy();
          return;
        }
        console.error('[openElement HTTP] request dispatch failure:', error);
        response = new Response('Internal Server Error', { status: 500 });
      }

      if (signal.aborted) {
        cancelBodyQuietly(response);
        if (!res.writableEnded && !res.destroyed) res.destroy();
        return;
      }

      const method = req.method ?? 'GET';
      if (response.status === 0) {
        // Opaque answers (Response.error()) cannot be rebuilt with status 0.
        await sendNodeResponse(res, response);
        return;
      }
      if (method === 'HEAD' || response.status === 204 || response.status === 304) {
        cancelBodyQuietly(response);
        const headers = new Headers();
        response.headers.forEach((value, name) => {
          if (name !== 'set-cookie') headers.append(name, value);
        });
        for (const cookie of response.headers.getSetCookie()) headers.append('set-cookie', cookie);
        await sendNodeResponse(
          res,
          new Response(null, {
            status: response.status,
            statusText: response.statusText,
            headers,
          }),
        );
        return;
      }

      await sendNodeResponse(res, response);
    })().catch((error) => {
      console.error('[openElement HTTP] response write failure:', error);
      res.destroy();
    });
  };
}
