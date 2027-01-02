/**
 * Global request middleware for the request-time fixture.
 *
 * Order (outermost first): nonce/cache + script nonce injection → fixture outer
 * layer → fixture inner layer → baseline security headers → strict CSP.
 */
import {
  csp,
  securityHeaders,
  type FetchMiddleware,
} from '@openelement/router/middleware';
import inner from './middleware/inner.ts';
import outer from './middleware/outer.ts';

const nonceByRequest = new WeakMap<Request, string>();

function createNonce(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  let out = '';
  for (const byte of bytes) out += byte.toString(16).padStart(2, '0');
  return out;
}

function nonceFor(request: Request): string {
  let nonce = nonceByRequest.get(request);
  if (nonce === undefined) {
    nonce = createNonce();
    nonceByRequest.set(request, nonce);
  }
  return nonce;
}

/** Insert the request nonce on every <script> opening tag in a text stream. */
function injectScriptNonces(response: Response, nonce: string): Response {
  const contentType = response.headers.get('content-type') ?? '';
  if (!response.body || !contentType.toLowerCase().includes('text/html')) return response;
  const headers = new Headers(response.headers);
  headers.delete('content-length');
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let carry = '';

  const rewrite = (text: string, final: boolean): string => {
    let out = '';
    let index = 0;
    const lower = text.toLowerCase();
    while (index < text.length) {
      const open = lower.indexOf('<script', index);
      if (open === -1) {
        const tail = text.slice(index);
        if (final) {
          out += tail;
          carry = '';
          return out;
        }
        let keep = 0;
        for (let len = Math.min(6, tail.length); len > 0; len--) {
          if ('<script'.startsWith(tail.slice(tail.length - len).toLowerCase())) {
            keep = len;
            break;
          }
        }
        out += tail.slice(0, tail.length - keep);
        carry = tail.slice(tail.length - keep);
        return out;
      }
      out += text.slice(index, open);
      const after = open + 7;
      const next = text[after];
      if (next !== undefined && !/[\s>]/.test(next)) {
        out += text.slice(open, after);
        index = after;
        continue;
      }
      const close = text.indexOf('>', after);
      if (close === -1) {
        if (final) {
          out += text.slice(open);
          carry = '';
          return out;
        }
        carry = text.slice(open);
        return out;
      }
      const tag = text.slice(open, close + 1);
      out += /\snonce\s*=/.test(tag)
        ? tag
        : `<script nonce="${nonce}"${text.slice(after, close + 1)}`;
      index = close + 1;
    }
    if (final) carry = '';
    return out;
  };

  const stream = new ReadableStream<Uint8Array>({
    async pull(controller): Promise<void> {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          const rest = carry + decoder.decode();
          carry = '';
          const finalOut = rest.length > 0 ? rewrite(rest, true) : '';
          if (finalOut.length > 0) controller.enqueue(encoder.encode(finalOut));
          controller.close();
          return;
        }
        const chunk = carry + decoder.decode(value, { stream: true });
        carry = '';
        const rewritten = rewrite(chunk, false);
        if (rewritten.length > 0) {
          controller.enqueue(encoder.encode(rewritten));
          return;
        }
      }
    },
    cancel(reason): Promise<void> {
      return reader.cancel(reason);
    },
  });
  return new Response(stream, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

/** Dynamic responses carry private/no-store cache semantics and a nonced body. */
const cacheAndNonce: FetchMiddleware = async (request, next) => {
  const nonce = nonceFor(request);
  const response = await next();
  const headers = new Headers(response.headers);
  if (!headers.has('cache-control')) {
    const method = request.method.toUpperCase();
    const html = (headers.get('content-type') ?? '').toLowerCase().includes('text/html');
    if (
      (method !== 'GET' && method !== 'HEAD') ||
      response.status >= 300
    ) {
      headers.set('cache-control', 'no-store');
    } else if (html) {
      headers.set('cache-control', 'private, no-cache');
    }
  }
  const wrapped = new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
  return injectScriptNonces(wrapped, nonce);
};

const cspPolicy = csp(
  {
    defaultSrc: "'self'",
    scriptSrc: "'strict-dynamic'",
    styleSrc: "'self' 'unsafe-inline'",
    imgSrc: "'self'",
    connectSrc: "'self'",
    objectSrc: "'none'",
    baseUri: "'self'",
    formAction: "'self'",
  },
  {
    nonce: (request) => nonceFor(request),
    allowUnsafeInline: true,
  },
);

export default [
  cacheAndNonce,
  outer,
  inner,
  securityHeaders(),
  cspPolicy,
];
