/**
 * O5 redirect defense-in-depth:
 * - the public `isOpenElementRedirect` guard reads only own data descriptors
 *   (no accessor/Proxy-backed fields, no prototype spoofs);
 * - redirect `Response` values are consumed through one validated single-read
 *   snapshot, in generated GET/404/SSG handlers and the action runtime;
 * - `isSafeRedirectTarget` is an explicit allowlist: root-relative paths and
 *   absolute http(s) URLs only.
 */
import { runInNewContext } from 'node:vm';
import { expect, test } from 'vitest';
import {
  OpenElementRedirect,
  classifyActionResult,
  isOpenElementRedirect,
  redirect,
} from '../src/index.ts';
import {
  isSafeRedirectTarget,
  readOpenElementRedirect,
  readOpenElementRedirectResponse,
  redirectLocationFromResponse,
} from '../src/authoring-signals.ts';
import type { RouteEntry } from '@openelement/protocol/framework';
import { runActionProtocol } from '../src/vite/internal/server-runtime/action-runtime.ts';
import { createRequestScope } from '../src/vite/internal/server-runtime/wintercg.ts';
import { functionRoute, ROUTE_FILE, useFunctionPageHarness } from './function-page-testlib.ts';

const { writeTransformedRoute, loadRequestTimeHandler, loadSsgRenderRoute, loadNotFoundHandler } =
  useFunctionPageHarness(ROUTE_FILE);

/**
 * A Response subclass whose getters change on later reads. A consumer that
 * validates `location` on one read and then re-reads `status`/`headers` has a
 * TOCTOU window; a consumer that snapshots once sees only `/safe`/302. Header
 * reads 1 and 2 stay `/safe` so the pre-fix validator accepts and only the
 * re-read emits the hostile value.
 */
class StatefulRedirectResponse extends Response {
  statusReads = 0;
  headersReads = 0;
  alternateStatus = false;

  constructor(options: { body?: string; alternateStatus?: boolean } = {}) {
    super(options.body ?? null, {
      status: 302,
      headers: { Location: '/safe', 'X-Keep': 'yes', 'Set-Cookie': 'oe_session=abc; Path=/' },
    });
    this.alternateStatus = options.alternateStatus ?? false;
  }

  override get status(): number {
    this.statusReads += 1;
    if (this.alternateStatus && this.statusReads > 1) return 200;
    return 302;
  }

  override get headers(): Headers {
    this.headersReads += 1;
    if (this.headersReads <= 2) {
      return new Headers({
        Location: '/safe',
        'X-Keep': 'yes',
        'Set-Cookie': 'oe_session=abc; Path=/',
      });
    }
    return new Headers({ Location: '//evil.example/steal' });
  }
}

type ReadState = { status: number; headers: number };
const globalState = globalThis as { __oeResponseReads?: ReadState };

function setReadState(): void {
  globalState.__oeResponseReads = { status: 0, headers: 0 };
}

function clearReadState(): void {
  delete globalState.__oeResponseReads;
}

/** Source for a function page whose loader returns or throws a stateful Response. */
function statefulResponseSource(
  options: { throwResponse?: boolean; alternateStatus?: boolean } = {},
): string {
  const statusExpression = options.alternateStatus ? 'this.statusReads === 1 ? 302 : 200' : '302';
  return [
    'export const loader = async () => {',
    '  class ShiftyResponse extends Response {',
    '    statusReads = 0;',
    '    headersReads = 0;',
    '    constructor() {',
    "      super('redirect-body', { status: 302, headers: { Location: '/safe', 'X-Keep': 'yes', 'Set-Cookie': 'oe_session=abc; Path=/' } });",
    '      (globalThis as any).__oeResponseReads = { status: 0, headers: 0 };',
    '    }',
    '    get status() {',
    '      this.statusReads += 1;',
    '      (globalThis as any).__oeResponseReads.status = this.statusReads;',
    `      return ${statusExpression};`,
    '    }',
    '    get headers() {',
    '      this.headersReads += 1;',
    '      (globalThis as any).__oeResponseReads.headers = this.headersReads;',
    "      return this.headersReads <= 2 ? new Headers({ Location: '/safe', 'X-Keep': 'yes', 'Set-Cookie': 'oe_session=abc; Path=/' }) : new Headers({ Location: '//evil.example/steal' });",
    '    }',
    '  }',
    '  const response = new ShiftyResponse();',
    options.throwResponse ? '  throw response;' : '  return response;',
    '};',
    'export default function AboutPage() { return <main>never</main>; }',
  ].join('\n');
}

const missingRoute: RouteEntry = {
  path: '/404',
  filePath: 'missing.tsx',
  type: 'page',
  varName: 'pageMissing',
  pageDefinition: true,
  functionPage: 'AboutPage',
};

// ---------------------------------------------------------------------------
// 1. Public strict guard: own data descriptors only, including instanceof.
// ---------------------------------------------------------------------------

test('isOpenElementRedirect accepts real instances, plain subclasses and cross-realm own-data shapes', () => {
  expect(isOpenElementRedirect(new OpenElementRedirect('/login', 302))).toBe(true);

  class PlainSubclass extends OpenElementRedirect {}
  expect(isOpenElementRedirect(new PlainSubclass('/login', 303))).toBe(true);

  // A real cross-realm redirect shape is not `instanceof` the local class but
  // carries the same own data descriptor fields.
  const crossRealm = runInNewContext(
    "class OpenElementRedirect extends Error { constructor() { super('redirect'); this.name = 'OpenElementRedirect'; this.location = '/login'; this.status = 303; } } new OpenElementRedirect()",
  ) as unknown;
  expect(isOpenElementRedirect(crossRealm)).toBe(true);
  expect(
    isOpenElementRedirect({ name: 'OpenElementRedirect', location: '/login', status: 303 }),
  ).toBe(true);
});

test('isOpenElementRedirect rejects accessor-backed instances without invoking getters', () => {
  const instance = new OpenElementRedirect('/safe', 302);
  let reads = 0;
  Object.defineProperty(instance, 'location', {
    configurable: true,
    enumerable: true,
    get() {
      reads += 1;
      return '/safe';
    },
  });

  expect(isOpenElementRedirect(instance)).toBe(false);
  expect(reads).toBe(0);

  // The single-read snapshot helper still consumes the accessor exactly once.
  expect(readOpenElementRedirect(instance)).toEqual({ location: '/safe', status: 302 });
  expect(reads).toBe(1);
});

test('isOpenElementRedirect rejects subclass accessors, prototype fields and instanceof spoofs', () => {
  class OwnAccessorSubclass extends OpenElementRedirect {
    constructor() {
      super('/safe', 302);
      Object.defineProperty(this, 'location', {
        configurable: true,
        enumerable: true,
        get() {
          return '/safe';
        },
      });
    }
  }
  expect(isOpenElementRedirect(new OwnAccessorSubclass())).toBe(false);

  class EmptySubclass extends OpenElementRedirect {}
  const prototypeGetterInstance = new EmptySubclass('/safe', 302);
  delete (prototypeGetterInstance as { location?: unknown }).location;
  let prototypeReads = 0;
  Object.defineProperty(EmptySubclass.prototype, 'location', {
    configurable: true,
    get() {
      prototypeReads += 1;
      return '/safe';
    },
  });
  expect(isOpenElementRedirect(prototypeGetterInstance)).toBe(false);
  expect(prototypeReads).toBe(0);

  // `instanceof` spoof: same prototype and visible fields, but never
  // constructed by OpenElementRedirect.
  const spoof = Object.assign(Object.create(OpenElementRedirect.prototype) as object, {
    name: 'OpenElementRedirect',
    location: '/safe',
    status: 302,
  });
  expect(isOpenElementRedirect(spoof)).toBe(false);
});

test('isOpenElementRedirect rejects a Proxy-wrapped instance and malformed Proxies', () => {
  const target = new OpenElementRedirect('/safe', 302);
  let reads = 0;
  const proxy = new Proxy(target, {
    get(object, property, receiver) {
      if (property === 'location') {
        reads += 1;
        return reads === 1 ? '/safe' : '//evil.example/steal';
      }
      return Reflect.get(object, property, receiver);
    },
  });
  expect(isOpenElementRedirect(proxy)).toBe(false);
  expect(reads).toBe(0);

  const throwingDescriptors = new Proxy(
    { name: 'OpenElementRedirect', location: '/safe', status: 302 },
    {
      getOwnPropertyDescriptor() {
        throw new Error('hostile descriptor trap');
      },
    },
  );
  expect(isOpenElementRedirect(throwingDescriptors)).toBe(false);

  const accessed = new Proxy(
    {},
    {
      get() {
        throw new Error('hostile getter');
      },
    },
  );
  expect(isOpenElementRedirect(accessed)).toBe(false);

  const revoked = Proxy.revocable(
    { name: 'OpenElementRedirect', location: '/safe', status: 302 },
    {},
  );
  revoked.revoke();
  expect(isOpenElementRedirect(revoked.proxy)).toBe(false);

  // Duck objects with inherited/accessor fields are not plain own data.
  const inherited = Object.create({
    name: 'OpenElementRedirect',
    location: '/safe',
    status: 302,
  }) as unknown;
  expect(isOpenElementRedirect(inherited)).toBe(false);
  expect(
    isOpenElementRedirect({
      name: 'OpenElementRedirect',
      status: 302,
      get location() {
        return '/safe';
      },
    }),
  ).toBe(false);
});

test('isOpenElementRedirect rejects a Proxy over a plain own-data redirect shape', () => {
  const target = { name: 'OpenElementRedirect', location: '/safe', status: 302 };
  let reads = 0;
  const proxy = new Proxy(target, {
    get(object, property, receiver) {
      if (property === 'location') {
        reads += 1;
        return reads === 1 ? '/safe' : '//evil.example/steal';
      }
      return Reflect.get(object, property, receiver);
    },
  });
  expect(isOpenElementRedirect(proxy)).toBe(false);
  expect(reads).toBe(0);
});

// ---------------------------------------------------------------------------
// 2. Explicit redirect-target allowlist.
// ---------------------------------------------------------------------------

test('isSafeRedirectTarget allows root-relative paths and absolute http(s) URLs only', () => {
  const allowed = [
    '/',
    '/login',
    '/posts/1?x=1#top',
    '/%2f%2fevil',
    '/..//evil',
    '/ok#//evil',
    '/ok?u=//evil',
    '/ /evil',
    'http://example.com',
    'https://example.com/path?q=1#h',
    'HTTP://EXAMPLE.COM',
    'https://user:pass@example.com:8443/a',
    'https://[::1]/',
  ];
  for (const target of allowed) {
    expect(isSafeRedirectTarget(target), `allowed target ${JSON.stringify(target)}`).toBe(true);
  }

  const rejected = [
    '',
    ' ',
    ' /ok',
    '//evil',
    '///evil',
    '/\\evil',
    '\\\\evil',
    '\\/evil',
    '\\evil',
    '//',
    '\t/ok',
    '/ok\n',
    '/ok\u0000',
    '/ok\u007f',
    '//evil\t',
    'javascript:alert(1)',
    'JaVaScRiPt:x',
    'java\tscript:x',
    'vbscript:x',
    'data:text/html,x',
    'mailto:user@example.com',
    'tel:+1',
    'blob:https://example.com/x',
    'file:///etc/passwd',
    'ftp://example.com/x',
    'about:blank',
    'ws://example.com',
    'https:/\\evil.example',
    'http:evil.example',
    'https://',
    'https://exa mple.com',
    ' https://example.com',
    'javascript&colon;x',
    '&#106;avascript:x',
    'relative/path',
    '?next=/evil',
    '#hash',
  ];
  for (const target of rejected) {
    expect(isSafeRedirectTarget(target), `rejected target ${JSON.stringify(target)}`).toBe(false);
  }
});

test('redirect() and OpenElementRedirect enforce the same explicit allowlist', () => {
  expect(redirect('/login').headers.get('location')).toBe('/login');
  expect(redirect('https://example.com/next', 307).status).toBe(307);
  const absolute = new OpenElementRedirect('https://user:pass@example.com/next', 307);
  expect(absolute.status).toBe(307);

  for (const target of [
    'mailto:user@example.com',
    'tel:+1',
    'blob:https://example.com/x',
    'file:///etc/passwd',
    'ftp://example.com',
    'relative/path',
    '//evil.example',
    '/\\evil.example',
    'javascript:alert(1)',
  ]) {
    expect(() => redirect(target), `redirect ${target}`).toThrow(
      /root-relative path.*or an absolute http\(s\) URL/,
    );
    expect(() => new OpenElementRedirect(target), `OpenElementRedirect ${target}`).toThrow(
      /root-relative path.*or an absolute http\(s\) URL/,
    );
  }
});

// ---------------------------------------------------------------------------
// 3. Single-read redirect Response snapshot.
// ---------------------------------------------------------------------------

test('readOpenElementRedirectResponse snapshots status, headers and body exactly once', async () => {
  const response = new StatefulRedirectResponse({ body: 'redirect-body' });
  const read = readOpenElementRedirectResponse(response);
  expect(read.kind).toBe('redirect');
  if (read.kind !== 'redirect') return;

  expect(read.redirect.location).toBe('/safe');
  expect(read.redirect.status).toBe(302);
  expect(read.redirect.headers.get('location')).toBe('/safe');
  expect(read.redirect.headers.get('x-keep')).toBe('yes');
  expect(read.redirect.headers.get('set-cookie')).toContain('oe_session=abc');
  expect(read.redirect.body).toBeInstanceOf(ReadableStream);
  expect(response.statusReads).toBe(1);
  expect(response.headersReads).toBe(1);

  // Rebuilding from the snapshot never touches the source response again.
  const rebuilt = new Response(read.redirect.body, {
    status: read.redirect.status,
    statusText: read.redirect.statusText,
    headers: read.redirect.headers,
  });
  expect(rebuilt.status).toBe(302);
  expect(rebuilt.headers.get('location')).toBe('/safe');
  expect(rebuilt.headers.get('x-keep')).toBe('yes');
  expect(rebuilt.headers.get('set-cookie')).toContain('oe_session=abc');
  expect(await rebuilt.text()).toBe('redirect-body');
  expect(response.statusReads).toBe(1);
  expect(response.headersReads).toBe(1);
});

test('readOpenElementRedirectResponse keeps one status read for an alternating status getter', () => {
  const response = new StatefulRedirectResponse({ alternateStatus: true });
  const read = readOpenElementRedirectResponse(response);
  expect(read.kind).toBe('redirect');
  if (read.kind === 'redirect') {
    expect(read.redirect.status).toBe(302);
  }
  expect(response.statusReads).toBe(1);
  expect(response.headersReads).toBe(1);

  // Multi-value Set-Cookie headers survive the snapshot clone.
  const cookies = new Response(null, { status: 302, headers: { Location: '/safe' } });
  cookies.headers.append('Set-Cookie', 'a=1; Path=/');
  cookies.headers.append('Set-Cookie', 'b=2; Path=/');
  const cookieRead = readOpenElementRedirectResponse(cookies);
  expect(cookieRead.kind).toBe('redirect');
  if (cookieRead.kind === 'redirect') {
    expect(cookieRead.redirect.headers.getSetCookie()).toEqual(['a=1; Path=/', 'b=2; Path=/']);
  }
});

test('readOpenElementRedirectResponse reads a Proxy-backed Response once per field', () => {
  const target = new Response(null, {
    status: 302,
    headers: { Location: '/safe', 'X-Keep': 'yes' },
  });
  let statusReads = 0;
  let headersReads = 0;
  const proxy = new Proxy(target, {
    get(object, property) {
      if (property === 'status') {
        statusReads += 1;
        return 302;
      }
      if (property === 'headers') {
        headersReads += 1;
        return headersReads === 1
          ? new Headers({ Location: '/safe', 'X-Keep': 'yes' })
          : new Headers({ Location: '//evil.example/steal' });
      }
      // Response accessor getters require the Response itself as receiver.
      return Reflect.get(object, property, object);
    },
  });
  const read = readOpenElementRedirectResponse(proxy);
  expect(read.kind).toBe('redirect');
  if (read.kind === 'redirect') {
    expect(read.redirect.location).toBe('/safe');
    expect(read.redirect.status).toBe(302);
    expect(read.redirect.headers.get('location')).toBe('/safe');
    expect(read.redirect.headers.get('x-keep')).toBe('yes');
  }
  expect(statusReads).toBe(1);
  expect(headersReads).toBe(1);
});

test('readOpenElementRedirectResponse fails closed on unsafe, invalid and throwing responses', () => {
  expect(readOpenElementRedirectResponse(null)).toEqual({ kind: 'not-redirect' });
  expect(readOpenElementRedirectResponse('OpenElementRedirect')).toEqual({ kind: 'not-redirect' });
  expect(readOpenElementRedirectResponse(new Response(null, { status: 200 })).kind).toBe(
    'not-redirect',
  );
  for (const location of ['//evil.example', '/\\evil', 'mailto:x@y', 'javascript:alert(1)']) {
    const response = new Response(null, { status: 302, headers: { Location: location } });
    expect(readOpenElementRedirectResponse(response).kind, `unsafe Location ${location}`).toBe(
      'invalid-redirect',
    );
  }

  const throwingHeaders = {
    status: 302,
    headers: {
      get get() {
        throw new Error('hostile getter');
      },
    },
  };
  expect(readOpenElementRedirectResponse(throwingHeaders).kind).toBe('invalid-redirect');

  const revoked = Proxy.revocable(new Response(null, { status: 302 }), {});
  revoked.revoke();
  expect(readOpenElementRedirectResponse(revoked.proxy).kind).toBe('invalid-redirect');

  const duck = readOpenElementRedirectResponse({
    status: 303,
    headers: {
      get(name: string) {
        return name === 'location' ? '/safe' : null;
      },
    },
  });
  expect(duck.kind).toBe('redirect');
  if (duck.kind === 'redirect') {
    expect(duck.redirect.location).toBe('/safe');
    expect(duck.redirect.status).toBe(303);
    expect(duck.redirect.headers.get('location')).toBe('/safe');
  }
});

test('redirectLocationFromResponse delegates to the single-read snapshot', () => {
  const response = new StatefulRedirectResponse();
  expect(redirectLocationFromResponse(response)).toBe('/safe');
  expect(response.statusReads).toBe(1);
  expect(response.headersReads).toBe(1);
  expect(
    redirectLocationFromResponse(
      new Response(null, { status: 302, headers: { Location: 'mailto:x@y' } }),
    ),
  ).toBeUndefined();
});

test('classifyActionResult consumes the snapshot once and rejects other schemes', () => {
  const response = new StatefulRedirectResponse();
  expect(classifyActionResult(response)).toEqual({
    kind: 'redirect',
    status: 302,
    location: '/safe',
  });
  expect(response.statusReads).toBe(1);
  expect(response.headersReads).toBe(1);

  const unsafe = new Response(null, { status: 302, headers: { Location: 'mailto:x@y' } });
  expect(() => classifyActionResult(unsafe)).toThrow(/safe Location header/);
  const plain = new Response('not allowed', { status: 200 });
  expect(() => classifyActionResult(plain)).toThrow(/Actions must not return a Response/);
});

// ---------------------------------------------------------------------------
// 4. Action runtime.
// ---------------------------------------------------------------------------

function runAction(routeModule: unknown) {
  const scope = createRequestScope(
    new Request('https://pages.example.test/form', {
      method: 'POST',
      headers: {
        origin: 'https://pages.example.test',
        'content-type': 'application/x-www-form-urlencoded',
      },
      body: 'x=1',
    }),
  );
  return runActionProtocol(
    scope,
    routeModule,
    { env: {} },
    (title, message, status) => new Response(`${title}|${message}`, { status }),
    { isFetch: false },
  );
}

test('action runtime reads a thrown stateful Response redirect once and emits only the snapshot', async () => {
  const response = new StatefulRedirectResponse({ body: 'redirect-body' });
  const execution = await runAction({
    action: () => {
      throw response;
    },
  });
  expect(execution.response?.status).toBe(303);
  expect(execution.response?.headers.get('location')).toBe('/safe');
  expect(response.statusReads).toBe(1);
  expect(response.headersReads).toBe(1);
});

test('action runtime reads a returned stateful Response redirect once and emits only the snapshot', async () => {
  const response = new StatefulRedirectResponse();
  const execution = await runAction({ action: () => response });
  expect(execution.response?.status).toBe(303);
  expect(execution.response?.headers.get('location')).toBe('/safe');
  expect(response.statusReads).toBe(1);
  expect(response.headersReads).toBe(1);
});

test('action runtime refuses to emit an unsafe redirect Response', async () => {
  const unsafe = new Response(null, { status: 302, headers: { Location: 'mailto:x@y' } });
  await expect(
    runAction({
      action: () => {
        throw unsafe;
      },
    }),
  ).rejects.toBe(unsafe);
});

// ---------------------------------------------------------------------------
// 5. Generated handler / SSG / 404 paths with real codegen and runtime.
// ---------------------------------------------------------------------------

test('generated GET loader-return redirect uses the snapshot and preserves headers/cookies', async () => {
  const { file } = await writeTransformedRoute(statefulResponseSource());
  const run = await loadRequestTimeHandler(functionRoute, file);
  setReadState();
  try {
    const response = await run('/about');
    expect(response.status).toBe(302);
    expect(response.location).toBe('/safe');
    expect(response.html).toBe('redirect-body');
    expect(response.headers.get('x-keep')).toBe('yes');
    expect(response.headers.get('set-cookie')).toContain('oe_session=abc');
    expect(globalState.__oeResponseReads).toEqual({ status: 1, headers: 1 });
  } finally {
    clearReadState();
  }
});

test('generated GET loader-return keeps one read when the status getter alternates', async () => {
  const { file } = await writeTransformedRoute(statefulResponseSource({ alternateStatus: true }));
  const run = await loadRequestTimeHandler(functionRoute, file);
  setReadState();
  try {
    const response = await run('/about');
    expect(response.status).toBe(302);
    expect(response.location).toBe('/safe');
    expect(globalState.__oeResponseReads).toEqual({ status: 1, headers: 1 });
  } finally {
    clearReadState();
  }
});

test('generated GET thrown-Response redirect uses the snapshot and preserves headers/cookies', async () => {
  const { file } = await writeTransformedRoute(statefulResponseSource({ throwResponse: true }));
  const run = await loadRequestTimeHandler(functionRoute, file);
  setReadState();
  try {
    const response = await run('/about');
    expect(response.status).toBe(302);
    expect(response.location).toBe('/safe');
    expect(response.html).toBe('redirect-body');
    expect(response.headers.get('x-keep')).toBe('yes');
    expect(response.headers.get('set-cookie')).toContain('oe_session=abc');
    expect(globalState.__oeResponseReads).toEqual({ status: 1, headers: 1 });
  } finally {
    clearReadState();
  }
});

test('generated styled 404 loader-return and thrown redirects use the snapshot once', async () => {
  for (const throwResponse of [false, true]) {
    const { file } = await writeTransformedRoute(
      statefulResponseSource({ throwResponse }),
      '/proj/app/routes/missing.tsx',
    );
    const run = await loadNotFoundHandler(missingRoute, file);
    setReadState();
    try {
      const response = await run();
      expect(response.status, `throw=${String(throwResponse)}`).toBe(302);
      expect(response.location, `throw=${String(throwResponse)}`).toBe('/safe');
      expect(response.headers.get('set-cookie'), `throw=${String(throwResponse)}`).toContain(
        'oe_session=abc',
      );
      expect(globalState.__oeResponseReads, `throw=${String(throwResponse)}`).toEqual({
        status: 1,
        headers: 1,
      });
    } finally {
      clearReadState();
    }
  }
});

test('generated SSG renderRoute uses the snapshot once for loader-return and thrown redirects', async () => {
  for (const throwResponse of [false, true]) {
    const { file } = await writeTransformedRoute(statefulResponseSource({ throwResponse }));
    const renderRoute = await loadSsgRenderRoute(functionRoute, file);
    setReadState();
    try {
      const result = await renderRoute('/about');
      expect(result.status, `throw=${String(throwResponse)}`).toBe(302);
      expect(result.redirect, `throw=${String(throwResponse)}`).toEqual({
        location: '/safe',
        status: 302,
      });
      expect(globalState.__oeResponseReads, `throw=${String(throwResponse)}`).toEqual({
        status: 1,
        headers: 1,
      });
    } finally {
      clearReadState();
    }
  }
});

test('generated GET still passes a non-redirect loader Response through as loader data', async () => {
  const source = [
    "export const loader = async () => new Response('plain-response-body', { status: 200 });",
    'export default function AboutPage() { return <main>never</main>; }',
  ].join('\n');
  const { file } = await writeTransformedRoute(source);
  const run = await loadRequestTimeHandler(functionRoute, file);
  const response = await run('/about');
  expect(response.status).toBe(200);
  expect(response.html).toContain('never');
  expect(response.location).toBeNull();
});
