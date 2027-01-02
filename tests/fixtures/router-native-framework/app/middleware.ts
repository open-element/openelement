import type { Middleware } from '@openelement/router';
import { noteStore } from './store.ts';

function withHeader(response: Response, name: string, value: string): Response {
  if (response.status === 0) return response;
  try {
    response.headers.set(name, value);
    return response;
  } catch {
    const headers = new Headers(response.headers);
    headers.set(name, value);
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  }
}

/**
 * Expose the shared store counters on dynamic responses through the public
 * fetch-middleware contract: `x-action-count` on every dynamic response and
 * `x-note-count` on a successful note detail response.
 */
const noteStoreHeaders: Middleware = async (request, next) => {
  const response = await next();
  let result = withHeader(response, 'x-action-count', String(noteStore.actionCount()));
  const pathname = new URL(request.url).pathname;
  if (/^\/notes\/[^/]+$/.test(pathname) && response.status === 200) {
    result = withHeader(result, 'x-note-count', String(noteStore.count()));
  }
  return result;
};

export default noteStoreHeaders;
