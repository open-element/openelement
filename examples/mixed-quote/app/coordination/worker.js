import '@lit-labs/ssr/lib/install-global-dom-shim.js';
import { streamEncoding } from '../stream-encoding.js';
import { DurableObject } from 'cloudflare:workers';
import serve from '../dist/server/index.js';
import { acceptsQuote, publicQuote } from '../quote-snapshot.js';

const url = 'http://127.0.0.1:41927/stream/2';

function storage(kv) {
  // This object is the sole writer for its release and URL.
  let current;
  return () => ({
    read(previous) {
      if (!current) {
        const saved = kv.get('snapshot');
        current = saved
          ? { body: new Blob(saved.chunks, { type: saved.type }), time: saved.time }
          : previous;
      }
      return current;
    },
    publish(_, chunks, type, time) {
      kv.put('snapshot', { chunks, type, time });
      current = { body: new Blob(chunks, { type }), time };
    },
    invalidate() {
      kv.delete('snapshot');
      current = undefined;
    },
  });
}

export class Quote extends DurableObject {
  renders = 0;
  cache = publicQuote(
    (args) => {
      this.renders++;
      return serve(args);
    },
    url,
    {
      shareStreams: true,
      now: () => Number(this.env.TEST_TIME ?? Date.now()),
      storage: storage(this.ctx.storage.kv),
    },
  );

  async fetch(request) {
    const response = await this.cache.handle(request, (task) => this.ctx.waitUntil(task));
    response.headers.set('x-renders', String(this.renders));
    return response;
  }
}

export default {
  async fetch(req, env) {
    if (!acceptsQuote(req, url)) return streamEncoding(req, await serve({ req }));
    if (!env.RELEASE_ID) return new Response('Missing release', { status: 503 });
    const quote = env.QUOTES.getByName(JSON.stringify([env.RELEASE_ID, url]));
    // Forward cancellation even while the object is waiting for the first quote.
    const result = await quote.fetch(url, { signal: req.signal });
    return streamEncoding(req, new Response(result.body, result));
  },
};
