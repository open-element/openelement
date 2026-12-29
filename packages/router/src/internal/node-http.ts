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

function firstHeaderValue(value: string | string[] | undefined): string | undefined {
  const raw = Array.isArray(value) ? value[0] : value;
  const first = raw?.split(',')[0]?.trim();
  return first === undefined || first === '' ? undefined : first;
}

/** Reconstruct the request origin under the declared policy. */
function requestOrigin(
  req: IncomingMessage,
  fallbackHost: string,
  policy: RequestOriginPolicy,
): string {
  if (policy.publicOrigin !== undefined) return policy.publicOrigin.replace(/\/+$/, '');
  const host = req.headers.host ?? fallbackHost;
  if (policy.trustProxy !== true) return `http://${host}`;
  let forwardedProto: string | undefined;
  let forwardedHost: string | undefined;
  const forwarded = firstHeaderValue(req.headers.forwarded);
  if (forwarded !== undefined) {
    for (const parameter of forwarded.split(';')) {
      const [rawName, ...rest] = parameter.split('=');
      const name = rawName?.trim().toLowerCase();
      const value = rest.join('=').trim().replace(/^"|"$/g, '');
      if (name === 'proto') forwardedProto = value;
      if (name === 'host') forwardedHost = value;
    }
  }
  const proto = (
    forwardedProto ?? firstHeaderValue(req.headers['x-forwarded-proto'])
  )?.toLowerCase();
  const authority = forwardedHost || firstHeaderValue(req.headers['x-forwarded-host']) || host;
  const scheme = proto === 'https' ? 'https' : 'http';
  return `${scheme}://${authority}`;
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
