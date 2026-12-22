import { createRouteMiddleware } from '@openelement/router/http';
import { createServerClient, parseCookieHeader, serializeCookieHeader } from '@supabase/ssr';

const origin = 'http://127.0.0.1:41910';
const backend = 'http://127.0.0.1:54321';
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const redirect = () => new Response(null, { status: 303, headers: { location: '/' } });
const failure = () => new Response('Orders temporarily unavailable', { status: 503 });

function page(content, status = 200) {
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Notebook orders</title><link rel="stylesheet" href="/style.css">
    <main><h1>Notebook orders</h1>${content}</main></html>`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8' } },
  );
}

function login(status = 200) {
  return page(
    `${status === 401 ? '<p role="alert">Sign in again.</p>' : ''}
    <form method="post" action="/login">
    <label>Email<input type="email" autocomplete="username" name="email" required></label>
    <label>Password<input type="password" autocomplete="current-password" name="password" required></label>
    <button>Sign in</button></form>`,
    status,
  );
}

function order({ id, notebook_items }) {
  const quantity = notebook_items?.quantity;
  if (!uuid.test(id) || !Number.isInteger(quantity)) throw new Error('Invalid order');
  return `<article><h2>Order ${id}</h2><p>${quantity} notebooks · Total: ${quantity * 25}</p>
    <form action="/notes/${id}" method="post">
    <label>Private note<input name="note" maxlength="1000" required></label>
    <button>Attach note</button></form>
    <a href="/notes/${id}">Download note</a></article>`;
}

// All clients and all cookie mutations belong to this request.
async function handle(req, key, headers) {
  let replacedSession = false;
  function authFailure(error) {
    if ([400, 401, 403, 422].includes(error?.status)) return login(401);
    // A throttled refresh can queue only deletions. Keep the old cookie
    // for retry, but forward rotated credentials even if getUser then fails.
    if (!replacedSession) headers.delete('set-cookie');
    return failure();
  }
  // The SDK retries failed refreshes with exponential backoff, even after a
  // fetch abort. Limit each Worker request to one upstream refresh.
  let refreshAttempted = false;
  const db = createServerClient(backend, key, {
    global: {
      fetch(input, init) {
        const url = new URL(input instanceof Request ? input.url : input);
        if (
          url.pathname !== '/auth/v1/token' ||
          url.searchParams.get('grant_type') !== 'refresh_token'
        )
          return fetch(input, init);
        if (refreshAttempted)
          return Promise.resolve(
            Response.json({ message: 'Refresh limit reached' }, { status: 429 }),
          );
        refreshAttempted = true;
        const signals = [req.signal, AbortSignal.timeout(5000)];
        const signal = init?.signal ?? (input instanceof Request ? input.signal : null);
        if (signal) signals.push(signal);
        return fetch(input, { ...init, signal: AbortSignal.any(signals) });
      },
    },
    cookieOptions: { httpOnly: true, sameSite: 'lax', path: '/' },
    cookies: {
      getAll: () => parseCookieHeader(req.headers.get('cookie') ?? ''),
      setAll(cookies, extra) {
        replacedSession ||= cookies.some(({ value }) => value);
        for (const { name, value, options } of cookies)
          headers.append('set-cookie', serializeCookieHeader(name, value, options));
        for (const [name, value] of Object.entries(extra)) headers.set(name, value);
      },
    },
  });

  if (new URL(req.url).pathname === '/login' && req.method === 'POST') {
    const form = await req.formData();
    const { error } = await db.auth.signInWithPassword({
      email: form.get('email') ?? '',
      password: form.get('password') ?? '',
    });
    return error ? authFailure(error) : redirect();
  }
  const {
    data: { user },
    error,
  } = await db.auth.getUser();
  if (!user) {
    if (error?.name === 'AuthSessionMissingError') return login(req.method === 'GET' ? 200 : 401);
    return authFailure(error);
  }

  // The account field detects a form left open across sign-ins. Auth and
  // database policies still determine who owns the order.
  function orderForm(submission, amount) {
    if (!uuid.test(user.id)) throw Error('Invalid user ID');
    const fields = amount
      ? `<input type="hidden" name="amount" value="${amount}">
         <button>Retry order for ${amount} at 25 each</button>`
      : `<label>Notebooks at 25 each
         <input name="amount" type="number" min="1" max="5" value="1" required></label>
         <button>Place order</button>`;
    return `<form method="post" action="/orders">
      <input type="hidden" name="account" value="${user.id}">
      <input type="hidden" name="submission" value="${submission}">
      ${fields}</form>`;
  }
  async function list() {
    const { data, error } = await db
      .from('notebook_orders')
      .select('id,notebook_items!inner(quantity)')
      .order('created_at', { ascending: false })
      .limit(25);
    if (error) return failure();
    return page(`${orderForm(crypto.randomUUID())}
      <h2>Latest orders</h2>${data.map(order).join('') || '<p>No orders yet.</p>'}
      <form method="post" action="/logout"><button>Sign out</button></form>`);
  }
  async function place(request) {
    const form = await request.formData();
    const submission = form.get('submission');
    const conflict = () =>
      page(
        '<p role="alert">This form is out of date. <a href="/">Review your orders</a> before placing another.</p>',
        409,
      );
    if (!uuid.test(submission) || form.get('account') !== user.id) return conflict();
    const amount = form.get('amount');
    if (!/^[1-5]$/.test(amount)) return new Response('Choose 1 to 5', { status: 422 });
    const { data, error } = await db.rpc('place_notebook_order', {
      amount: Number(amount),
      submission,
    });
    if (error?.code === 'PT409') return conflict();
    if (error || !uuid.test(data))
      return page(
        `<p role="alert">Order unconfirmed. Retry this submission or <a href="/">review your orders</a>.</p>
        ${orderForm(submission, amount)}`,
        503,
      );
    return redirect();
  }
  async function note(request, { params }) {
    if (!uuid.test(params.id)) return new Response('Not found', { status: 404 });
    const bucket = db.storage.from('notebook-notes');
    const path = user.id + '/' + params.id + '/note.txt';
    function storageFailure(error) {
      // Keep missing and inaccessible objects indistinguishable.
      if (![400, 403, 404, 409].includes(error.status)) return failure();
      return request.method === 'POST'
        ? new Response('Cannot attach note', { status: 409 })
        : new Response('Note not found', { status: 404 });
    }
    if (request.method === 'POST') {
      const text = (await request.formData()).get('note')?.trim();
      if (!text || text.length > 1000) return new Response('Invalid note', { status: 422 });
      const { error } = await bucket.upload(path, text, {
        contentType: 'text/plain',
        upsert: false,
      });
      return error ? storageFailure(error) : redirect();
    }
    // Limit stalled local notes even if a proxy never reports a client disconnect.
    const signal = AbortSignal.any([request.signal, AbortSignal.timeout(5000)]);
    const { data, error } = await bucket.download(path, {}, { signal }).asStream();
    if (error) return storageFailure(error);
    return new Response(data.pipeThrough(new TransformStream(), { signal }), {
      headers: {
        // Serve the attachment as bytes so local gzip does not buffer small notes.
        'content-type': 'application/octet-stream',
        'content-disposition': 'attachment; filename="note.txt"',
      },
    });
  }
  const routes = createRouteMiddleware([
    { path: '/', handlers: { GET: list } },
    { path: '/orders', handlers: { POST: place } },
    { path: '/notes/:id', handlers: { GET: note, POST: note } },
    {
      path: '/logout',
      handlers: {
        POST: async () => {
          const { error } = await db.auth.signOut({ scope: 'local' });
          return error ? failure() : redirect();
        },
      },
    },
  ]);
  return routes(req, () => Promise.resolve(new Response('Not found', { status: 404 })));
}

export default async function orders(request, env) {
  const req = request;
  const url = new URL(req.url);
  const key = env?.SUPABASE_PUBLISHABLE_KEY;
  const configured =
    url.origin === origin &&
    env?.SUPABASE_URL === backend &&
    typeof key === 'string' &&
    key.startsWith('sb_publishable_');
  if (url.pathname === '/health')
    return new Response(configured ? 'Configured' : 'Missing local bindings', {
      status: configured ? 200 : 503,
    });
  if (!configured) return failure();
  if (req.method === 'POST') {
    if (req.headers.get('origin') !== origin) return new Response('Forbidden', { status: 403 });
    if (req.headers.get('content-type')?.split(';')[0] !== 'application/x-www-form-urlencoded')
      return new Response(null, { status: 415 });
    if (!req.headers.has('content-length') || Number(req.headers.get('content-length')) > 16384)
      return new Response(null, { status: 413 });
  }
  const headers = new Headers();
  let result;
  try {
    result = await handle(req, key, headers);
  } catch {
    result = failure();
  }
  result.headers.forEach((value, name) => headers.set(name, value));
  headers.set('cache-control', 'private, no-store');
  headers.set(
    'content-security-policy',
    "default-src 'none'; style-src 'self'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
  );
  headers.set('x-content-type-options', 'nosniff');
  return new Response(result.body, { status: result.status, headers });
}
