/**
 * `_error.tsx` end-to-end runtime contract through the real Vite pipeline:
 * dev request-time handlers, SSG/build static output, and the built
 * production server entry.
 *
 * Covers the spec 01 error-boundary rules:
 * - root `_error.tsx` catches loader, render and native action failures;
 * - nested directory `_error.tsx` wins for its subtree; siblings fall to root;
 * - a throwing subdirectory `_layout.tsx` goes to the parent `_error.tsx`;
 * - a throwing `_error.tsx` falls back to the built-in 500 page and logs;
 * - redirect/notFound and the fetch JSON action channel are not intercepted;
 * - the existing layout wrapping still wraps the error boundary page.
 */
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { build, createLogger, createServer } from 'vite';
import { afterAll, expect, test, vi } from 'vitest';
import { openElement } from '../src/vite/index.ts';

const ROOT_LABEL = 'data-root-layout';
const ROOT_ERROR = 'data-root-error';
const POSTS_LABEL = 'data-posts-layout';
const POSTS_ERROR = 'data-posts-error';
const ADMIN_LABEL = 'data-admin-layout';
const ADMIN_ERROR = 'data-admin-error';

const FILES: Record<string, string> = {
  'app/routes/_layout.tsx': `
export default function RootLayout({ children }: { children: string }) {
  return <div ${ROOT_LABEL}>{children}</div>;
}
`,
  'app/routes/_error.tsx': `
export default function RootError({ status, error }: { status: number; error: unknown }) {
  const message = error instanceof Error ? error.message : String(error);
  return <main ${ROOT_ERROR}>root-error:{status}:{message}</main>;
}
`,
  'app/routes/index.tsx': `
export default function Home() {
  return <main data-home>home page</main>;
}
`,
  'app/routes/boom.tsx': `
export const render = 'dynamic';
export const loader = async () => {
  throw new Error('root boom');
};
export default function Boom() {
  return <main data-boom>boom page</main>;
}
`,
  'app/routes/render-boom.tsx': `
export const render = 'dynamic';
export function explode(): never {
  throw new Error('render boom');
}
export default function RenderBoom() {
  const value = explode();
  return <main data-render-boom>{value}</main>;
}
`,
  'app/routes/action-boom.tsx': `
export const render = 'dynamic';
export const action = async () => {
  throw new Error('action boom');
};
export default function ActionBoom() {
  return <form method="post"><button type="submit">go</button></form>;
}
`,
  'app/routes/unstable.tsx': `
import { notFound, redirect } from '@openelement/router';
export const render = 'dynamic';
export const loader = (context: { request: Request }) => {
  const kind = new URL(context.request.url).searchParams.get('kind') ?? '404';
  if (kind === 'redirect') throw redirect('/');
  notFound('unstable gone');
};
export default function Unstable() {
  return <main data-unstable>unstable</main>;
}
`,
  'app/routes/posts/_layout.tsx': `
export default function PostsLayout({ children }: { children: string }) {
  return <section ${POSTS_LABEL}>{children}</section>;
}
`,
  'app/routes/posts/_error.tsx': `
export default function PostsError({ status, error }: { status: number; error: unknown }) {
  const message = error instanceof Error ? error.message : String(error);
  return <main ${POSTS_ERROR}>posts-error:{status}:{message}</main>;
}
`,
  'app/routes/posts/index.tsx': `
export const render = 'dynamic';
export const loader = async () => {
  throw new Error('posts boom');
};
export default function PostsIndex() {
  return <main data-posts>posts index</main>;
}
`,
  'app/routes/posts/good.tsx': `
export const render = 'dynamic';
export default function PostsGood() {
  return <main data-posts-good>posts good</main>;
}
`,
  'app/routes/sibling/index.tsx': `
export const render = 'dynamic';
export const loader = async () => {
  throw new Error('sibling boom');
};
export default function Sibling() {
  return <main data-sibling>sibling</main>;
}
`,
  'app/routes/admin/_layout.tsx': `
export default function AdminLayout({ children }: { children: string }) {
  const explode = (() => {
    throw new Error('admin layout boom');
  })();
  return <section ${ADMIN_LABEL}>{children}</section>;
}
`,
  'app/routes/admin/_error.tsx': `
export default function AdminError({ status, error }: { status: number; error: unknown }) {
  const message = error instanceof Error ? error.message : String(error);
  return <main ${ADMIN_ERROR}>admin-error:{status}:{message}</main>;
}
`,
  'app/routes/admin/index.tsx': `
export const render = 'dynamic';
export default function Admin() {
  return <main data-admin>admin</main>;
}
`,
  'app/routes/broken-error/_error.tsx': `
export default function BrokenError({ status, error }: { status: number; error: unknown }) {
  const explode = (() => {
    throw new Error('boundary boom');
  })();
  const message = String(error);
  return <main data-broken-error>broken:{status}:{message}</main>;
}
`,
  'app/routes/broken-error/index.tsx': `
export const render = 'dynamic';
export const loader = async () => {
  throw new Error('trigger broken');
};
export default function BrokenTrigger() {
  return <main data-broken-trigger>trigger</main>;
}
`,
  'app/routes/loader-redirect-safe.tsx': `
export const render = 'dynamic';
export const loader = async () => new Response(null, { status: 302, headers: { Location: '/safe-target' } });
export default function LoaderRedirectSafe() {
  return <main data-never>never</main>;
}
`,
  'app/routes/loader-redirect-unsafe.tsx': `
export const render = 'dynamic';
export const loader = async () => new Response(null, { status: 302, headers: { Location: '//evil.example/steal' } });
export default function LoaderRedirectUnsafe() {
  return <main data-never>never</main>;
}
`,
  'app/routes/loader-redirect-backslash.tsx': `
export const render = 'dynamic';
export const loader = async () => new Response(null, { status: 302, headers: { Location: '/\\\\evil.example/steal' } });
export default function LoaderRedirectBackslash() {
  return <main data-never>never</main>;
}
`,
  'app/routes/loader-throw-unsafe.tsx': `
export const render = 'dynamic';
export const loader = async () => {
  throw new Response(null, { status: 302, headers: { Location: '//evil.example/steal' } });
};
export default function LoaderThrowUnsafe() {
  return <main data-never>never</main>;
}
`,
  'app/routes/action-loader-unsafe.tsx': `
import { fail } from '@openelement/router';
export const render = 'dynamic';
export const loader = async () => new Response(null, { status: 302, headers: { Location: '//evil.example/steal' } });
export const action = async () => fail(422, { error: 'bad input' });
export default function ActionLoaderUnsafe() {
  return <form method="post"><button type="submit">go</button></form>;
}
`,
};

const tempRoots: string[] = [];
afterAll(async () => {
  for (const root of tempRoots.splice(0)) await rm(root, { recursive: true, force: true });
});

async function createProject(): Promise<string> {
  const parent = join(import.meta.dirname, '../../../www/.openElement');
  await mkdir(parent, { recursive: true });
  const root = await mkdtemp(join(parent, 'error-boundary-'));
  tempRoots.push(root);
  await writeFile(join(root, 'package.json'), '{"type":"module","private":true}');
  for (const [path, source] of Object.entries(FILES)) {
    const file = join(root, path);
    await mkdir(join(file, '..'), { recursive: true });
    await writeFile(file, source, 'utf8');
  }
  return root;
}

function configFor(root: string) {
  return {
    configFile: false as const,
    root,
    logLevel: 'silent' as const,
    customLogger: createLogger('error'),
    plugins: [openElement({ layout: false, tailwind: false })],
  };
}

test('_error.tsx catches route failures in dev and static build while skipping redirect/notFound', async () => {
  const root = await createProject();
  const config = configFor(root);
  let server: Awaited<ReturnType<typeof createServer>> | undefined;
  const errors: string[] = [];
  const errorSpy = vi.spyOn(console, 'error').mockImplementation((...args) => {
    errors.push(args.map((arg) => String(arg)).join(' '));
  });
  try {
    server = await createServer({ ...config, server: { port: 0, host: '127.0.0.1' } });
    await server.listen();
    const address = server.httpServer!.address();
    if (!address || typeof address === 'string') throw Error('Missing address');
    const base = 'http://127.0.0.1:' + address.port;
    const get = async (path: string) => {
      const response = await fetch(base + path, { redirect: 'manual' });
      return { status: response.status, headers: response.headers, html: await response.text() };
    };
    const post = async (path: string, headers: Record<string, string> = {}) => {
      const response = await fetch(base + path, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          origin: base,
          ...headers,
        },
        body: '',
        redirect: 'manual',
      });
      return { status: response.status, headers: response.headers, html: await response.text() };
    };

    // Healthy page still renders inside the root layout.
    const home = await get('/');
    expect(home.status, home.html.slice(0, 600)).toBe(200);
    expect(home.html).toContain(ROOT_LABEL);
    expect(home.html).toContain('data-home');

    // Root `_error.tsx` captures a loader failure and the root layout wraps it.
    const loaderBoom = await get('/boom');
    expect(loaderBoom.status).toBe(500);
    expect(loaderBoom.headers.get('cache-control')).toBe('no-store');
    expect(loaderBoom.html).toContain(ROOT_LABEL);
    expect(loaderBoom.html).toContain(ROOT_ERROR);
    expect(loaderBoom.html).toContain('root-error:500:root boom');
    expect(loaderBoom.html).not.toContain('data-boom');

    // Root `_error.tsx` captures a render-phase failure too.
    const renderBoom = await get('/render-boom');
    expect(renderBoom.status).toBe(500);
    expect(renderBoom.html).toContain(ROOT_ERROR);
    expect(renderBoom.html).toContain('root-error:500:render boom');
    expect(renderBoom.html).not.toContain('data-render-boom');

    // Nested `_error.tsx` wins for its subtree; its layouts still wrap it.
    const postsBoom = await get('/posts');
    expect(postsBoom.status).toBe(500);
    expect(postsBoom.html).toContain(ROOT_LABEL);
    expect(postsBoom.html).toContain(POSTS_LABEL);
    expect(postsBoom.html).toContain(POSTS_ERROR);
    expect(postsBoom.html).toContain('posts-error:500:posts boom');
    expect(postsBoom.html).not.toContain(ROOT_ERROR);
    expect(postsBoom.html).not.toContain('data-posts=""');

    const postsGood = await get('/posts/good');
    expect(postsGood.status, postsGood.html.slice(0, 600)).toBe(200);
    expect(postsGood.html).toContain(ROOT_LABEL);
    expect(postsGood.html).toContain(POSTS_LABEL);
    expect(postsGood.html).toContain('data-posts-good');

    // A sibling directory is not captured by another subtree's boundary.
    const sibling = await get('/sibling');
    expect(sibling.status).toBe(500);
    expect(sibling.html).toContain(ROOT_LABEL);
    expect(sibling.html).toContain(ROOT_ERROR);
    expect(sibling.html).toContain('root-error:500:sibling boom');
    expect(sibling.html).not.toContain(POSTS_ERROR);
    expect(sibling.html).not.toContain(POSTS_LABEL);

    // A throwing subdirectory `_layout.tsx` goes to the parent `_error.tsx`
    // (root); the failing layout is not re-applied, the root layout wraps.
    const admin = await get('/admin');
    expect(admin.status).toBe(500);
    expect(admin.html).toContain(ROOT_LABEL);
    expect(admin.html).toContain(ROOT_ERROR);
    expect(admin.html).toContain('root-error:500:admin layout boom');
    expect(admin.html).not.toContain(ADMIN_LABEL);
    // A boundary in the same directory as the failing layout is NOT the
    // parent boundary: the failure goes one level up to the root `_error`.
    expect(admin.html).not.toContain(ADMIN_ERROR);
    expect(admin.html).not.toContain('data-admin');

    // A throwing `_error.tsx` falls back to the built-in 500 page and logs
    // both the boundary failure and the original route failure.
    errors.length = 0;
    const broken = await get('/broken-error');
    expect(broken.status).toBe(500);
    expect(broken.html).toContain('<h1>500</h1>');
    expect(broken.html).not.toContain('data-broken-error');
    expect(errors.some((line) => line.includes('Error boundary failed for /broken-error'))).toBe(
      true,
    );
    expect(errors.some((line) => line.includes('boundary boom'))).toBe(true);
    expect(errors.some((line) => line.includes('Route render failed for /broken-error'))).toBe(
      true,
    );

    // Native action failures use the nearest boundary; the fetch JSON action
    // channel keeps `__actionErrorResponse` (problem+json, no boundary HTML).
    const nativeAction = await post('/action-boom');
    expect(nativeAction.status).toBe(500);
    expect(nativeAction.headers.get('content-type') ?? '').toContain('text/html');
    expect(nativeAction.html).toContain(ROOT_ERROR);
    expect(nativeAction.html).toContain('root-error:500:action boom');
    const fetchAction = await post('/action-boom', { 'x-openelement-action': 'true' });
    expect(fetchAction.status).toBe(500);
    expect(fetchAction.headers.get('content-type') ?? '').toContain('application/problem+json');
    expect(fetchAction.html).toContain('"status":500');
    expect(fetchAction.html).not.toContain(ROOT_ERROR);

    // redirect() and notFound() are not intercepted by `_error.tsx`.
    const redirectResponse = await get('/unstable?kind=redirect');
    expect(redirectResponse.status).toBe(302);
    expect(redirectResponse.headers.get('location')).toBe('/');
    expect(redirectResponse.html).not.toContain(ROOT_ERROR);
    const notFoundResponse = await get('/unstable?kind=404');
    expect(notFoundResponse.status).toBe(404);
    expect(notFoundResponse.html).toContain('unstable gone');
    expect(notFoundResponse.html).not.toContain(ROOT_ERROR);

    // 3xx Responses returned by a GET loader keep the author status only when
    // their Location passes the redirect() safety contract; protocol-relative
    // and backslash-escaped off-origin targets fail closed (500, no Location).
    const safeLoaderRedirect = await get('/loader-redirect-safe');
    expect(safeLoaderRedirect.status).toBe(302);
    expect(safeLoaderRedirect.headers.get('location')).toBe('/safe-target');
    for (const path of ['/loader-redirect-unsafe', '/loader-redirect-backslash']) {
      const unsafe = await get(path);
      expect(unsafe.status, path).toBe(500);
      expect(unsafe.headers.get('location'), path).toBeNull();
      expect(unsafe.html, path).not.toContain('evil.example');
    }
    const unsafeThrown = await get('/loader-throw-unsafe');
    expect(unsafeThrown.status).toBe(500);
    expect(unsafeThrown.headers.get('location')).toBeNull();
    expect(unsafeThrown.html).not.toContain('evil.example');

    // Native POST runs the loader after a failed action: an unsafe loader
    // redirect fails closed into the error boundary. The fetch action channel
    // answers the 422 failure before the loader runs, so it is unaffected and
    // keeps problem+json.
    const unsafeAction = await post('/action-loader-unsafe');
    expect(unsafeAction.status).toBe(500);
    expect(unsafeAction.headers.get('location')).toBeNull();
    expect(unsafeAction.html).toContain(ROOT_ERROR);
    const fetchActionOnLoaderRoute = await post('/action-loader-unsafe', {
      'x-openelement-action': 'true',
    });
    expect(fetchActionOnLoaderRoute.status).toBe(422);
    expect(fetchActionOnLoaderRoute.headers.get('content-type') ?? '').toContain(
      'application/json',
    );
    expect(fetchActionOnLoaderRoute.html).toContain('"type":"failure"');
    expect(fetchActionOnLoaderRoute.html).not.toContain(ROOT_ERROR);

    await server.close();
    server = undefined;

    // Production build: `/` prerenders through the same root layout; the
    // request-time routes build into the server entry.
    const ambientNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'production';
    try {
      await build({ ...config, mode: 'production' });
    } finally {
      if (ambientNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = ambientNodeEnv;
    }
    const homeHtml = await readFile(join(root, 'dist-public/index.html'), 'utf8');
    expect(homeHtml).toContain(ROOT_LABEL);
    expect(homeHtml).toContain('data-home');

    const builtServer = (await import(pathToFileURL(join(root, 'dist/server/index.js')).href)) as {
      openElementHandler?: (request: Request) => Promise<Response>;
      default?:
        | ((request: Request) => Promise<Response>)
        | { fetch?: (request: Request) => Promise<Response> };
    };
    const builtDefault = builtServer.default;
    const builtHandler =
      builtServer.openElementHandler ??
      (typeof builtDefault === 'function'
        ? builtDefault
        : typeof builtDefault?.fetch === 'function'
          ? (request: Request) => builtDefault.fetch!(request)
          : undefined);
    expect(typeof builtHandler).toBe('function');
    const call = async (path: string, init?: RequestInit) => {
      const response = await builtHandler!(new Request('http://localhost' + path, init));
      return { status: response.status, headers: response.headers, html: await response.text() };
    };
    // Built production server: root `_error.tsx` still renders the failure
    // and its label; a throwing boundary falls back to the production-minimal
    // 500 document without leaking internals.
    const builtBoom = await call('/boom');
    expect(builtBoom.status).toBe(500);
    expect(builtBoom.html).toContain(ROOT_LABEL);
    expect(builtBoom.html).toContain(ROOT_ERROR);
    expect(builtBoom.html).toContain('root-error:500:root boom');
    const builtBroken = await call('/broken-error');
    expect(builtBroken.status).toBe(500);
    expect(builtBroken.html).toContain('<h1>500 Internal Server Error</h1>');
    expect(builtBroken.html).not.toContain('trigger broken');
    expect(builtBroken.html).not.toContain('boundary boom');
    const builtAction = await call('/action-boom', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', origin: 'http://localhost' },
      body: '',
    });
    expect(builtAction.status).toBe(500);
    expect(builtAction.html).toContain(ROOT_ERROR);
    expect(builtAction.html).toContain('root-error:500:action boom');
    const builtSafeRedirect = await call('/loader-redirect-safe');
    expect(builtSafeRedirect.status).toBe(302);
    expect(builtSafeRedirect.headers.get('location')).toBe('/safe-target');
    const builtUnsafeRedirect = await call('/loader-redirect-unsafe');
    expect(builtUnsafeRedirect.status).toBe(500);
    expect(builtUnsafeRedirect.headers.get('location')).toBeNull();
  } finally {
    errorSpy.mockRestore();
    await server?.close();
  }
}, 180_000);
