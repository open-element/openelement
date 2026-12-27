import { streamQuotes } from './stream.js';
import { unitPrice } from './price.js';
import { Hono } from 'hono';
import { attachPageDescriptor } from '@openelement/router/internal/page';
import { createPageHandler } from '@openelement/router/internal/document';
import { toFetchHandler, toHonoHandler } from '@openelement/router/hono';
import nativeUrl from './native.js?url';
import streamUrl from './stream-client.js?url';
import litUrl from './lit.js?url';
import mixedUrl from './client.js?url';

async function lit(quantity, pending, signal) {
  const { renderTotal } = await import('./lit-server.js');
  signal?.throwIfAborted();
  return renderTotal(quantity, pending);
}

async function native(quantity, pending = false, signal) {
  const { renderHost } = await import('./editor.js');
  signal?.throwIfAborted();
  const button =
    quantity < 99
      ? `<order-quantity${pending ? ' defer-hydration' : ''} quantity="${quantity}"><a href="/native/${quantity + 1}">Add one</a></order-quantity>`
      : '';
  return {
    content: renderHost(
      { order: { name: 'Total: ' + quantity * unitPrice } },
      button,
      pending ? [['defer-hydration', '']] : undefined,
    ),
  };
}

async function mixed(quantity) {
  const { renderHost } = await import('./editor.js');
  const { renderLines } = await import('./lit-server.js');
  const { content: lines, key } = await renderLines(quantity);
  return {
    key,
    content: renderHost(
      { order: { name: 'Draft ' + quantity } },
      '<div id="lines">' + lines + '</div><a id="reset" href="/1">Reset to one</a>',
    ),
  };
}

function quote(client, body) {
  const page = attachPageDescriptor(
    async ({ quantity }) => {
      try {
        return { quantity, ...(await body(quantity)) };
      } catch {
        return null;
      }
    },
    { head: { title: 'Notebook quote' } },
  );
  return createPageHandler(page, {
    client,
    load(_, { params }) {
      if (!/^[1-9]\d?$/.test(params.quantity)) return missing();
      return { quantity: Number(params.quantity) };
    },
    render(result, head) {
      if (!result)
        return '<!doctype html><title>Quote unavailable</title><p>Quote unavailable. Please try again.</p>';
      const { quantity, content, key } = result;
      const stamp = import.meta.env.DEV && key ? ` data-quote-template="${key}"` : '';
      // Connect during module loading so a second save can refresh a pending retry.
      const updates =
        import.meta.env.DEV && key
          ? '<script type="module" async src="/@vite/client"></script>'
          : '';
      return `<!doctype html><html lang="en"${stamp}><meta charset="utf-8">${updates}
      <title>${head.title}</title><h1>Notebook quote</h1>
      ${content}
      <nav><a data-prefix="/native/" href="/native/${quantity}">Native</a> <a data-prefix="/lit/" href="/lit/${quantity}">Lit</a>
      <a data-prefix="/" href="/${quantity}">Mixed</a> <a href="/4">Another quote</a></nav>
      ${body === mixed ? '<nav id="compare" aria-label="Compare quotes"><a href="/2?live">Compare 2</a> <a href="/4?live">Compare 4</a></nav>' : ''}
      <script type="module" src="${head.clientScripts[0].src}"></script></html>`;
    },
  });
}
function missing() {
  return new Response('Quote not found', { status: 404 });
}
// Only the public snapshot generator registers a callback for its own Request.
const completions = new WeakMap();
const compare = streamQuotes(native, lit, streamUrl, litUrl, (req) => completions.get(req)?.());
const app = new Hono();
// The ISR experiment passes an onComplete callback through env; a deployed
// request binding is unrelated. Nothing is registered for ordinary requests.
app.use('*', async (c, next) => {
  const onComplete = c.env?.onComplete;
  if (typeof onComplete === 'function') completions.set(c.req.raw, onComplete);
  await next();
});
app.get('/', (c) => c.redirect('/2'));
app.get('/stream/:quantity', toHonoHandler(compare));
app.get('/native/:quantity', toHonoHandler(quote(nativeUrl, native)));
app.get('/lit/:quantity', toHonoHandler(quote(litUrl, lit)));
app.get('/new', (c) => c.redirect('/1', 303));
app.get('/:quantity', toHonoHandler(quote(mixedUrl, mixed)));
app.notFound(() => missing());

export default toFetchHandler(app);
