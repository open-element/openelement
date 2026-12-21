import { render, html as serverHtml } from '@lit-labs/ssr';
import { collectResult } from '@lit-labs/ssr/lib/render-result.js';
import { html } from 'lit';
import { definePage } from '@openelement/router';
import { createPageHandler } from '@openelement/router/document';
import { createRouteMiddleware } from '@openelement/router/http';
import printUrl from './print.js?url';
import editorUrl from './client.js?url';
import { QuoteEditor, editorKey } from './editor.js';
import { defineQuote } from './define-quote.js';

defineQuote('quote-editor', QuoteEditor);
const price = 25;
const page = definePage(
  ({ quantity, submitted, reference }) => html`
    <a href="/">All prices</a>
    <h1>Notebook quote</h1>
    <p>Unit price: ${price}</p>
    <quote-editor price=${price} quantity=${quantity} reference=${reference}></quote-editor>
    ${
      submitted
        ? html`<p>Server result: ${price * quantity}</p>
            <a
              href=${'/print/' + quantity + (reference ? '?' + new URLSearchParams({ reference }) : '')}
              >Printable quote</a
            >`
        : ''
    }
  `,
  {
    renderIntent: { mode: 'dynamic' },
    head: () => ({ title: 'Notebook quote' }),
  },
);

function valid(value) {
  return ['1', '2', '3'].includes(value);
}

const layouts = [
  (child) => html`<main>${child}</main>`,
  (child) => html`<article>${child}</article>`,
];

async function documentHtml(view, head) {
  const document = serverHtml`<html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width,initial-scale=1" />
      <title>${head.title}</title>
      ${
        import.meta.env.DEV && head.clientScripts?.some(({ src }) => src === editorUrl)
          ? serverHtml`<meta name="quote-editor" content=${editorKey} />`
          : ''
      }
      <link rel="stylesheet" href="/style.css" />
      ${head.clientScripts?.map(({ src }) => serverHtml`<script type="module" src=${src}></script>`) ?? ''}
    </head>
    <body>${view}</body>
  </html>`;
  return '<!doctype html>' + (await collectResult(render(document)));
}

const list = createPageHandler(
  definePage(
    ({ quantities }) => html`
      <h1>Notebook prices</h1>
      <ul>
        ${quantities.map((quantity) => html`<li><a href=${'/edit?quantity=' + quantity}>${quantity} × ${price} = ${quantity * price}</a></li>`)}
      </ul>
      <a href="/edit">New quote</a>
    `,
    { head: { title: 'Notebook prices' } },
  ),
  {
    load: () => ({ quantities: [1, 2, 3] }),
    layouts,
    render: documentHtml,
  },
);

const edit = createPageHandler(page, {
  load(_, route) {
    const raw = route.searchParams.get('quantity');
    return {
      quantity: valid(raw) ? Number(raw) : 1,
      submitted: valid(raw),
      reference: referenceFrom(route.searchParams),
    };
  },
  layouts,
  client: editorUrl,
  render: documentHtml,
});

function referenceFrom(fields) {
  const value = fields.get('reference');
  return typeof value === 'string' ? value.trim().slice(0, 32) : '';
}

const printable = createPageHandler(
  definePage(
    ({ quantity, reference }) => html`
      <h1>Printable quote</h1>
      <p>${reference}</p>
      <p>Notebooks: ${quantity} × ${price} = ${quantity * price}</p>
      <button hidden data-print>Print</button>
      <a href="/">All prices</a>
    `,
    { renderIntent: { mode: 'dynamic' }, head: { title: 'Printable quote' } },
  ),
  {
    load(_, route) {
      const quantity = route.params.quantity;
      if (!valid(quantity)) return new Response('Quote not found', { status: 404 });
      return { quantity: Number(quantity), reference: referenceFrom(route.searchParams) };
    },
    layouts,
    client: printUrl,
    render: documentHtml,
  },
);

async function calculate(request) {
  const data = await request.formData();
  const quantity = data.get('quantity');
  const reference = referenceFrom(data);
  if (!valid(quantity)) {
    const retry = html`<main>
      <article>
        <h1>Check quantity</h1>
        <p role="alert">Choose a quantity from 1 to 3.</p>
        <quote-editor price=${price} quantity="1" reference=${reference}></quote-editor>
      </article>
    </main>`;
    return new Response(await documentHtml(retry, { title: 'Check quantity' }), {
      status: 422,
      headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
    });
  }
  const params = new URLSearchParams({ quantity });
  if (reference) params.set('reference', reference);
  return new Response(null, { status: 303, headers: { Location: '/edit?' + params } });
}

function cache(control) {
  return async (_request, _route, next) => {
    const response = await next();
    response.headers.set('Cache-Control', control);
    return response;
  };
}

const routes = createRouteMiddleware([
  { path: '/', handlers: { GET: [cache('public'), list] } },
  { path: '/print/:quantity', handlers: { GET: [cache('private, no-store'), printable] } },
  { path: '/edit', handlers: { GET: [cache('private, no-store'), edit], POST: calculate } },
]);
export default ({ req }) =>
  routes(req, () => Promise.resolve(new Response('Quote not found', { status: 404 })));
