import { attachPageDescriptor } from '@openelement/router/internal/page';
import { createPageHandler } from '@openelement/router/internal/document';

const bytes = new TextEncoder();

// Render the two quotes independently. Only send a module after its entire host.
export function streamQuotes(native, lit, streamUrl, litUrl, onComplete) {
  const page = attachPageDescriptor(
    async ({ quantity, repeat, signal }) => ({
      quantity,
      repeat,
      first: await (repeat === 'lit' ? lit : native)(quantity, false, signal),
    }),
    {
      head: { title: 'Compare notebook quotes' },
    },
  );
  return createPageHandler(page, {
    load(request, { params }) {
      if (!/^[1-9]\d?$/.test(params.quantity))
        return new Response('Quote not found', { status: 404 });
      const value = new URL(request.url).searchParams.get('repeat');
      const repeat = value === null ? null : value === 'lit' ? 'lit' : 'native';
      request.signal.throwIfAborted();
      return { quantity: Number(params.quantity), repeat, signal: request.signal };
    },
    render({ quantity, first, repeat }, head, { request }) {
      if (request.method === 'HEAD') return null;
      const litFirst = repeat === 'lit';
      const stamp = first.key ? ` data-quote-template="${first.key}"` : '';
      const opening = `<!doctype html><html lang="en"${stamp}><meta charset="utf-8">
        <meta http-equiv="Content-Security-Policy" content="script-src 'self'"><title>${head.title}</title>
        <main><h1>Compare notebook quotes</h1><section aria-label="${litFirst ? 'Lit' : 'Native'} quote">${first.content}</section>
        <script src="/quote-stream.js" data-entry="${litFirst ? litUrl : streamUrl}"></script>`;
      // Keep the Request alive until cleanup. With only its signal retained,
      // Node 24 can lose upstream cancellation after garbage collection.
      let timer, wake, abort;
      const tail = new AbortController();
      function cancel(reason) {
        tail.abort(reason);
        clearTimeout(timer);
        wake?.();
        request.signal.removeEventListener('abort', abort);
      }
      return new ReadableStream(
        {
          start(controller) {
            request.signal.throwIfAborted();
            abort = () => {
              cancel(request.signal.reason);
              controller.error(request.signal.reason);
            };
            request.signal.addEventListener('abort', abort, { once: true });
            controller.enqueue(bytes.encode(opening));
          },
          async pull(controller) {
            // Simulate the second supplier only when a reader asks for the tail.
            await new Promise((resolve) => {
              wake = resolve;
              timer = setTimeout(resolve, 1500);
            });
            if (tail.signal.aborted) return;
            let closing;
            let success = false;
            try {
              if (repeat) {
                const { content, key } = await (litFirst ? lit : native)(
                  quantity,
                  true,
                  tail.signal,
                );
                if (litFirst && key !== first.key)
                  throw new Error('Quote changed during rendering');
                closing = `<section data-repeat aria-label="Second ${litFirst ? 'Lit' : 'Native'} quote">${content}</section>
                  <script async src="/quote-stream.js"></script>`;
              } else {
                const { content, key } = await lit(quantity, false, tail.signal);
                const stamp = key ? ` data-quote-template="${key}"` : '';
                closing = `<section aria-label="Lit quote"${stamp}>${content}</section>
                <script async type="module" src="${litUrl}"></script>`;
              }
              success = true;
            } catch {
              closing = `<p>Second quote unavailable. <a href="/${repeat ?? 'lit'}/${quantity}">Try again</a></p>`;
            }
            if (tail.signal.aborted) return;
            request.signal.removeEventListener('abort', abort);
            controller.enqueue(bytes.encode(closing + '</main></html>'));
            controller.close();
            if (success) onComplete?.(request);
          },
          cancel,
        },
        { highWaterMark: 0 },
      );
    },
  });
}
