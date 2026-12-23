import cloudbase from '@cloudbase/node-sdk';
import { createRouteMiddleware } from '@openelement/router/http';
import { randomUUID } from 'node:crypto';

// Replace these values together in the isolated preview build.
const target = {
  environment: 'preview-example',
  storage: 'cloud://preview-example.bucket-example',
  service: 'notebook-orders',
  region: 'ap-shanghai',
  origin: 'https://orders.example.invalid',
};

const redirect = (location = '/') => new Response(null, { status: 303, headers: { location } });
const missing = () => new Response('Not found', { status: 404 });
const unavailable = () => new Response('Orders unavailable', { status: 503 });
const invalid = () => new Response('Invalid order', { status: 422 });
const newId = () => randomUUID().replaceAll('-', '');
const idPattern = /^[a-f0-9]{32}$/;

function page(body, status = 200) {
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Notebook orders</title><link rel="stylesheet" href="/style.css">
  <main><h1>Notebook orders</h1>${body}</main></html>`,
    { status, headers: { 'content-type': 'text/html; charset=utf-8' } },
  );
}

function session(request, url, headers, send) {
  // Resume only read-only status checks. Never replay a purchase or start a download.
  const check = request.method === 'GET' ? url.pathname : url.searchParams.get('check');
  const receipt = /^\/(orders|submissions)\/[a-f0-9]{32}$/.test(check) ? check : '/';
  const query = receipt === '/' ? '' : '?check=' + receipt;
  const login = `<form method="post" action="/login${query}">
<label>Username<input name="username" autocomplete="username" required></label>
<label>Password<input type="password" name="password" autocomplete="current-password" required></label>
<button>Sign in</button></form>`;
  // Scope the selector as well as the tokens to one sign-in. A late
  // logout can then clear only the login it saw, and renewal cannot select one.
  const cookies = new Map();
  const devices = [];
  for (const pair of (request.headers.get('cookie') ?? '').split(';')) {
    const match = /^__Host-oe-((device|access|refresh)(?:-([a-f0-9]{32}))?)=(.*)$/.exec(
      pair.trim(),
    );
    if (!match) continue;
    const [, name, kind, id, value] = match;
    if (kind === 'device' && id && value === '1') devices.push(id);
    try {
      cookies.set(name, decodeURIComponent(value));
    } catch {
      cookies.set(name, '');
    }
  }
  // Concurrent sign-ins can leave two selectors. Never use cookie order
  // to choose which account receives an order.
  const selected = devices.length === 1 && !cookies.has('device') ? devices[0] : undefined;
  const access = selected && cookies.get('access-' + selected);
  const refresh = selected && cookies.get('refresh-' + selected);
  // An older build can expire both tokens without recognizing their selector.
  const device = access || refresh ? selected : undefined;
  for (const name of cookies.keys()) {
    if (!device || !name.endsWith('-' + device)) save(name, '');
  }
  function clearLogin() {
    if (!device) return;
    save('device-' + device, '');
    save('access-' + device, '');
    save('refresh-' + device, '');
  }
  let authDevice = device;
  function save(name, value) {
    headers.append(
      'set-cookie',
      '__Host-oe-' +
        name +
        '=' +
        encodeURIComponent(value) +
        '; Path=/; Secure; HttpOnly; SameSite=Lax' +
        (value ? '' : '; Max-Age=0'),
    );
  }
  const signal = AbortSignal.any([request.signal, AbortSignal.timeout(8000)]);
  async function auth(path, body, token, retryLookup = false) {
    signal.throwIfAborted();
    const response = await send(
      'https://' + target.environment + '.api.tcloudbasegateway.com/auth/v1/' + path,
      {
        method: body ? 'POST' : 'GET',
        redirect: 'error',
        signal,
        headers: {
          'content-type': 'application/json',
          'x-device-id': authDevice,
          ...(token ? { authorization: 'Bearer ' + token } : {}),
        },
        body: JSON.stringify(body),
      },
    );
    if (!response.ok || path === 'user/signout') await response.body?.cancel().catch(() => {});
    // A successful refresh invalidates the previous token. Only repeat
    // the read, once, within the original request's Auth deadline.
    if (
      retryLookup &&
      path === 'user/me' &&
      [502, 503, 504].includes(response.status) &&
      !response.headers.has('retry-after')
    )
      return auth(path, body, token);
    if ([400, 401, 403].includes(response.status)) return null;
    if (!response.ok) throw new Error('Auth unavailable');
    return path === 'user/signout' ? true : response.json();
  }
  async function establish(tokens, rotated = false) {
    if (!tokens?.access_token || !tokens.refresh_token) return page(login, 401);
    const user = await auth('user/me', undefined, tokens.access_token, rotated);
    if (!user?.sub || user.sub === 'service_account' || user.sub !== tokens.sub)
      return page(login, 401);
    if (!rotated) {
      clearLogin();
      save('device-' + authDevice, '1');
    }
    save('access-' + authDevice, tokens.access_token);
    save('refresh-' + authDevice, tokens.refresh_token);
    return redirect(receipt);
  }
  return {
    prompt() {
      const renew = refresh
        ? `<form method="post" action="/refresh${query}"><button>Renew session</button></form>`
        : '';
      const home = request.method === 'GET' && url.pathname === '/';
      return page(renew + login, home && !access && !refresh ? 200 : 401);
    },
    async login(request) {
      authDevice = newId();
      const form = await request.formData();
      return establish(
        await auth('signin', { username: form.get('username'), password: form.get('password') }),
      );
    },
    async refresh() {
      if (!refresh) return page(login, 401);
      const tokens = await auth('token', { grant_type: 'refresh_token', refresh_token: refresh });
      // A concurrent tab may have consumed this token. A new GET uses
      // the current cookie jar without replaying either POST.
      if (!tokens)
        return page(
          `<p>Could not renew this session. If you renewed in another tab, <a href="${receipt}">check your orders</a>. Otherwise, sign in again.</p>` +
            login,
          401,
        );
      try {
        return await establish(tokens, true);
      } catch {
        return page('<p>We could not verify your renewed session. Sign in again.</p>' + login, 503);
      }
    },
    async logout() {
      clearLogin();
      if (access && !(await auth('user/signout', {}, access))) return page(login, 401);
      return redirect();
    },
    async owner() {
      if (!access) return null;
      const user = await auth('user/me', undefined, access);
      return typeof user?.sub === 'string' &&
        /^[a-zA-Z0-9_-]{1,128}$/.test(user.sub) &&
        user.sub !== 'service_account'
        ? user.sub
        : null;
    },
  };
}

function connect(env) {
  return cloudbase.init({
    env: target.environment,
    region: target.region,
    secretId: env.CB_SECRET_ID,
    secretKey: env.CB_SECRET_KEY,
    sessionToken: env.CB_SESSION_TOKEN,
  });
}

export function createOrders(send = fetch, open = connect) {
  let app;
  return async (request, env) => {
    const req = request;
    const url = new URL(req.url);
    if (
      env.CB_ENV !== target.environment ||
      env.CB_SERVICE !== target.service ||
      env.CB_REGION !== target.region ||
      env.OPEN_ELEMENT_PUBLIC_ORIGIN !== target.origin ||
      url.origin !== target.origin ||
      env.CB_MODE !== 'document-v2' ||
      !env.CB_SECRET_ID ||
      !env.CB_SECRET_KEY ||
      !env.CB_SESSION_TOKEN
    )
      return unavailable();
    if (url.pathname === '/health' && req.method === 'GET') return new Response('Configured');
    if (req.method === 'POST') {
      if (req.headers.get('origin') !== target.origin)
        return new Response('Forbidden', { status: 403 });
      if (req.headers.get('content-type')?.split(';')[0] !== 'application/x-www-form-urlencoded')
        return new Response(null, { status: 415 });
      if (!req.headers.has('content-length') || Number(req.headers.get('content-length')) > 16384)
        return new Response(null, { status: 413 });
    }
    const headers = new Headers({
      'cache-control': 'private, no-store',
      'x-content-type-options': 'nosniff',
      'content-security-policy':
        "default-src 'none'; style-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
    });
    async function run() {
      const account = session(req, url, headers, send);
      if (req.method === 'POST') {
        if (url.pathname === '/login') return account.login(req);
        if (url.pathname === '/refresh') return account.refresh();
        if (url.pathname === '/logout') return account.logout();
      }
      const owner = await account.owner();
      if (!owner) return account.prompt();
      app ??= open(env);
      const collection = () => app.database().collection('notebook_orders');
      const submissions = () => app.database().collection('notebook_submissions');
      function receipt(row) {
        if (row.owner !== owner || !idPattern.test(row._id) || !Number.isInteger(row.quantity))
          throw new Error('Invalid row');
        return `<article><h2>Order ${row._id}</h2><p>Total: ${row.quantity * 25}</p>
        <a href="/notes/${row._id}">Download note</a></article>`;
      }
      async function list() {
        const { data } = await collection()
          .where({ owner })
          .orderBy('createdAt', 'desc')
          .limit(25)
          .get();
        const rows = data.map(receipt);
        const submission = newId();
        return page(`<form method="post" action="/orders">
        <input type="hidden" name="submission" value="${submission}">
        <input type="hidden" name="account" value="${owner}">
        <label>Notebooks at 25 each<input name="quantity" type="number" min="1" max="5" value="1" required></label>
        <label>Private note<input name="note" maxlength="1000" required></label><button>Place order</button></form>
        <p>Lost the reply? <a href="/submissions/${submission}">Check this submission</a> before placing another order.</p>
        ${rows.join('')}<form method="post" action="/logout"><button>Sign out</button></form>`);
      }
      async function place(request) {
        const form = await request.formData();
        const submission = form.get('submission');
        if (!idPattern.test(submission) || form.get('account') !== owner)
          return page(
            '<p>Order form expired. <a href="/">Check your orders</a> before trying again.</p>',
            409,
          );
        const quantity = form.get('quantity');
        const note = form.get('note')?.trim();
        if (
          !/^[1-5]$/.test(quantity) ||
          !note ||
          note.length > 1000 ||
          [...form.keys()].length !== 4
        )
          return invalid();
        const _id = newId();
        // Only a confirmed create may upload. Never use a form value as a file path.
        try {
          const result = await submissions().add({
            _id: submission,
            owner,
            orderId: _id,
            createdAt: Date.now(),
          });
          if (result.code || result.id !== submission) throw new Error('Submission not confirmed');
        } catch {
          return page(
            `<p>Order status unknown. Do not resubmit.</p>
            <a href="/submissions/${submission}">Check this submission</a>`,
            503,
          );
        }
        const cloudPath = 'notebook-notes/' + owner + '/' + _id + '.txt';
        const uncertain = () =>
          page(
            `<h2>Order unconfirmed</h2><p>Do not resubmit. Keep reference ${_id}.</p>
          <a href="/orders/${_id}">Check this order</a>`,
            503,
          );
        // A missing acknowledgement does not tell us whether the write committed.
        try {
          const { fileID } = await app.uploadFile({ cloudPath, fileContent: Buffer.from(note) });
          if (fileID !== target.storage + '/' + cloudPath) return uncertain();
          const result = await collection().add({
            _id,
            owner,
            quantity: Number(quantity),
            createdAt: Date.now(),
            fileID,
          });
          return result.id === _id ? redirect() : uncertain();
        } catch {
          return uncertain();
        }
      }
      async function lookup(_id, source = collection) {
        if (!idPattern.test(_id)) return;
        const { data } = await source().where({ _id, owner }).limit(1).get();
        const row = data[0];
        if (row?.owner === owner && row._id === _id) return row;
      }
      async function checkSubmission(request, { params }) {
        const record = await lookup(params.id, submissions);
        return status(record?.orderId);
      }
      async function status(id) {
        const row = await lookup(id);
        return row
          ? page(receipt(row) + '<a href="/">All orders</a>')
          : page(
              '<p>No matching order is visible yet. Check again before placing another order.</p>',
              404,
            );
      }
      async function download(request, { params }) {
        const _id = params.id;
        const row = await lookup(_id);
        if (row?.fileID !== target.storage + '/notebook-notes/' + owner + '/' + _id + '.txt')
          return missing();
        const { fileContent } = await app.downloadFile({ fileID: row.fileID });
        return Buffer.isBuffer(fileContent)
          ? new Response(fileContent, {
              headers: {
                'content-type': 'text/plain; charset=utf-8',
                'content-disposition': 'attachment; filename="note.txt"',
              },
            })
          : unavailable();
      }
      return createRouteMiddleware([
        { path: '/', handlers: { GET: list } },
        { path: '/orders', handlers: { POST: place } },
        { path: '/orders/:id', handlers: { GET: (_, { params }) => status(params.id) } },
        { path: '/submissions/:id', handlers: { GET: checkSubmission } },
        { path: '/notes/:id', handlers: { GET: download } },
      ])(req, missing);
    }
    let response;
    try {
      response = await run();
    } catch {
      response = unavailable();
    }
    response.headers.forEach((v, k) => headers.set(k, v));
    return new Response(response.body, { status: response.status, headers });
  };
}

export default createOrders();
