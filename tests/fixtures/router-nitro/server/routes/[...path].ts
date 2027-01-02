// @ts-expect-error The Router build emits the server entry as JavaScript without a declaration file.
import requestTimeEntry from '../../../router-request-time/dist/server/entry.js';

interface NitroRequestEvent {
  req: Request;
  context?: { params?: Record<string, string> };
  platform?: unknown;
}

type FetchHandler = (request: Request) => Promise<Response>;

type WorkerRequest = Request & {
  runtime?: {
    cloudflare?: {
      env?: {
        ASSETS?: { fetch(request: Request): Promise<Response> };
        REQUEST_TIME_PROOF_TOKEN?: string;
      };
    };
  };
};

const requestTimeHandler: FetchHandler =
  typeof requestTimeEntry === 'function'
    ? requestTimeEntry
    : typeof requestTimeEntry.fetch === 'function'
      ? requestTimeEntry.fetch
      : requestTimeEntry.default.fetch;

function streamTransportProof(request: Request): Response {
  const encoder = new TextEncoder();
  let sentShell = false;
  const stream = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (!sentShell && !request.signal.aborted) {
        controller.enqueue(
          encoder.encode('<main data-route="stream"><!--oe:p0--><!--oe:/p0--></main>'),
        );
        sentShell = true;
        return;
      }
      await new Promise((resolve) => setTimeout(resolve, 10));
      if (!request.signal.aborted) {
        controller.enqueue(
          encoder.encode(
            '<template data-oe-transport-proof>Loaded</template><noscript>Loaded</noscript>',
          ),
        );
      }
      controller.close();
    },
  });
  return new Response(stream, {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'cache-control': 'private, no-cache',
      'set-cookie': 'stream-proof=1; HttpOnly; SameSite=Lax',
    },
  });
}

function cachedProof(): Response {
  return new Response('<main data-route="cached">Host-cached route</main>', {
    headers: {
      'content-type': 'text/html; charset=utf-8',
      'x-open-element-cache-intent': 'host-cache; max-age=60',
    },
  });
}

export default function openElementNitroProofRoute(event: NitroRequestEvent): Promise<Response> {
  const request: WorkerRequest = event.req;
  const { pathname } = new URL(request.url);
  if (pathname === '/stream') return Promise.resolve(streamTransportProof(request));
  if (pathname === '/cached') return Promise.resolve(cachedProof());

  const cloudflareEnv = request.runtime?.cloudflare?.env;
  if (
    cloudflareEnv?.ASSETS &&
    pathname === '/guestbook' &&
    (request.method === 'GET' || request.method === 'HEAD')
  ) {
    return cloudflareEnv.ASSETS.fetch(request);
  }

  // Carry the Worker per-request binding token across Nitro's event boundary.
  // The node preset has no Cloudflare env, so it uses the fixture's fixed node
  // token; a Worker binding that is absent serializes as an empty token.
  const token =
    cloudflareEnv === undefined
      ? 'fixture-node-token'
      : typeof cloudflareEnv.REQUEST_TIME_PROOF_TOKEN === 'string'
        ? cloudflareEnv.REQUEST_TIME_PROOF_TOKEN
        : '';
  const forwarded = request.clone();
  forwarded.headers.set('x-proof-env-token', token);
  return requestTimeHandler(forwarded);
}
