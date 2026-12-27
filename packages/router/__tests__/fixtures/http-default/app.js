import { Hono } from 'hono';
import { attachPageDescriptor } from '@openelement/router/internal/page';
import { createPageHandler } from '@openelement/router/internal/document';
import { toHonoHandler } from '@openelement/router/hono';

const quotePage = attachPageDescriptor(
  ({ quantity }) => `<h1>Quote ${quantity}</h1><a href="/quote?quantity=3">Next quote</a>`,
  { head: { title: 'Notebook quote' } },
);

function renderDocument(view, document) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${document.title}</title></head><body>${view}</body></html>`;
}

const quote = createPageHandler(quotePage, {
  load(_, route) {
    const raw = route.searchParams.get('quantity');
    return { quantity: /^[1-9]\d?$/.test(raw ?? '') ? Number(raw) : 2 };
  },
  render: renderDocument,
});

const app = new Hono();
app.use('*', async (c, next) => {
  await next();
  c.header('x-quote-middleware', 'thin');
});
app.get('/quote', toHonoHandler(quote));
app.post('/quote', async (c) => {
  const data = await c.req.formData();
  if (data.get('quantity') !== '3') return c.text('Check quantity', 422);
  return c.redirect('/quote?quantity=3', 303);
});
app.get('/env', (c) => c.json({ marker: c.env?.MARKER ?? null }));
app.notFound((c) => c.text('Quote not found', 404));

export default app;
