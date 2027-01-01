---
title: 'Deployment and runtimes'
lede: 'Ship the verified static snapshot, run request-time routes with oe start, or mount the WinterCG handler on edge and Hono hosts.'
---

## Build output and the publish contract

`oe build` writes two trees in the project directory:

- `dist/` is the build workspace. It holds Vite and SSR build artifacts, the private request-time server under `dist/server/` (when needed), and `publish-manifest.json`.
- `dist-public/` is the verified public snapshot produced from the build. It contains the HTML documents, client assets, `public/` files, error documents and any prerendered pages. This is the only directory you upload to a static host or CDN.

Do not publish `dist/`, `dist/server/`, `.openElement/` or `publish-manifest.json`. The request-time server entry lives at `dist/server/index.js` with its SSR bundle beside it; the framework treats `server` as a reserved top-level namespace and refuses static requests for it even if something places it in a public tree.

A purely static build (no dynamic render, no page action, no file API route) removes `dist/server/` from the output; the remaining tree is just the public snapshot. Any request-time page, page action or API route keeps `dist/server/index.js`, whose default export is a standard WinterCG fetch handler:

```ts
export default async function handler(
  request: Request,
  env?: Record<string, unknown>,
  platform?: unknown,
): Promise<Response>;
```

Before uploading public files, run:

```sh
npx oe publish --check
```

The command verifies that `dist-public/` matches the file inventory, sizes and SHA-256 digests recorded in `dist/publish-manifest.json`, and that the record is complete and owned by this project. A missing, stale, foreign or partial snapshot fails closed with a non-zero exit code; rebuild with `oe build` instead of uploading an unverified directory.

Before building, run `oe doctor` to check the Node floor, package alignment, conventions, optional peers and deprecated Beta 3 authoring forms; `oe build --diagnostics=json` writes one machine-readable diagnostics report for CI, and `oe explain <file-or-route>` explains a component's static/live verdict, generated tag, hydration strategy and measured closure bytes from the build ledger. Look up any diagnostic code in [Error codes](/errors/).

The build records the static cache policy in the publish manifest and serves the same values from `oe start` and static preview:

| File class | `Cache-Control` |
| --- | --- |
| Content-hashed client assets under `client/assets/` and `client/islands/` (plus the hashed view-transition stylesheet) | `public, max-age=31536000, immutable` |
| HTML documents and authored public files | `no-cache` |

When a CDN or reverse proxy fronts a static host, keep that split: long-lived immutable caching for hashed assets, revalidation for HTML and stable URLs. Upload new hashed assets before switching HTML and the server entry together so cached documents never reference missing or mismatched chunks.

## Static hosting (SSG)

For a site with only prerendered pages:

1. Run `oe build`.
2. Run `oe publish --check`.
3. Upload the contents of `dist-public/` to the static host (for example Cloudflare Pages, Netlify, GitHub Pages, an object-storage bucket with a CDN, or nginx).

Pretty URLs map to directory indexes (`about/index.html` for `/about/`), and the build emits `404.html` documents (including locale copies). Configure the host to serve the nearest `404.html` with status 404 for unmatched paths. Do not configure a single-page-app fallback to `index.html`: it masks missing pages with 200 responses and disagrees with the framework's 404 contract.

Pure static output does not pass through `app/middleware.ts` or the request-time built-in security headers. Configure response headers at the host layer: Cloudflare Pages and Netlify support `_headers` files, and nginx/Fastly/CDN rules work similarly. Include at least the full policy and header set you need, especially `Content-Security-Policy` with `frame-ancestors`, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, `Referrer-Policy` and frame protections.

You can also have the build write a `<meta http-equiv="Content-Security-Policy">` into prerendered HTML by setting `middleware.csp.policy` in `openElement()`. The meta form cannot enforce `frame-ancestors`, `report-uri`, `report-to` or `sandbox`, and `reportOnly` has no meta equivalent, so those configurations fail the build with [OE_SSG_CSP_META_UNSUPPORTED](/errors/#OE_SSG_CSP_META_UNSUPPORTED); `nonce` is ignored for static output and logs a warning. Prefer host response headers for purely static deployments; see [Security](/guides/security/) for the full CSP and header details.

For local verification of a pure static build, use:

```sh
npx oe start --mode=preview
```

Preview serves the verified `dist-public/` through the same static dispatch as production (pretty URLs, 404 document status, private `server` refusal), with local flags `--port <number>` (default `4173`), `--host [host]` (default `localhost`) and `--strictPort`. It refuses a build that contains `dist/server/index.js` and tells you to use `oe start`. Production `oe start` uses environment variables instead of those flags (see below).

## Node.js production with oe start

`npm start` runs `oe start` (alias of `openelement start`), the built-in Node production server. It requires Node.js 22.12 or newer and serves the already-built output; a build produced by the same toolchain is served without importing Vite at runtime, so Vite stays a dev/build dependency.

`oe start`:

- verifies `dist/` and its publish manifest, then serves `dist-public/` files for static GET/HEAD requests;
- loads `dist/server/index.js` when the build emitted a request-time entry and dispatches dynamic pages, form POSTs and file API routes to it;
- refuses a build without `dist/` (`Run oe build first`), keeps `dist/server/` private, and preserves the recorded `Cache-Control` policy;
- listens on `0.0.0.0` by default, suitable behind a container port map or reverse proxy.

Configuration is through the environment for `start` mode; it takes no `--port` or `--host` flags (passing them exits with status 2 and a hint):

| Variable | Default | Meaning |
| --- | --- | --- |
| `OPEN_ELEMENT_PORT` | `4173` (falls back to `PORT`) | TCP port to listen on. Invalid values fail before binding. |
| `OPEN_ELEMENT_HOST` | `0.0.0.0` | Bind hostname. Use `127.0.0.1` behind a local reverse proxy. |
| `OPEN_ELEMENT_PUBLIC_ORIGIN` | unset | The bare public origin the browser uses (`https://app.example.com`); validated strictly, malformed values warn and are ignored. Wins over forwarded headers. |
| `OPEN_ELEMENT_TRUST_PROXY` | unset | Only the exact value `1` enables trust of `Forwarded`, `X-Forwarded-Proto` and `X-Forwarded-Host`; `0` disables it and other values warn and are ignored. |

```sh
OPEN_ELEMENT_HOST=127.0.0.1 \
OPEN_ELEMENT_PORT=4173 \
OPEN_ELEMENT_PUBLIC_ORIGIN=https://app.example.com \
OPEN_ELEMENT_TRUST_PROXY=1 \
npm start
```

`--debug` prints the raw stack on startup failure; without it the CLI prints one actionable message and the cause chain. If the build's manifest says `middleware.corsOrigin` was never configured, `oe start` prints a warning because the generated built-in CORS middleware only reflects localhost origins by default. Configure `middleware.corsOrigin` (or a module via `middleware.corsOriginModule` inline) and rebuild for production cross-origin access.

For Node production, `oe start` is the supported server. If you must embed the built application in your own Node HTTP server, import the generated WinterCG handler and adapt it at your host boundary: the default export of `dist/server/index.js` accepts `(request, env?, platform?) => Promise<Response>`, and `dist/server/entry.js` exports `openElementHandler(request, { env, platform })`, which includes the configured `middleware.use` chain. Bridge your Node server's incoming requests to standard `Request` objects and the returned `Response` back to your HTTP response using your host library, and keep the public origin correct for the CSRF check (see [Security](/guides/security/)). The named `isRequestTimePath(pathname)` export on `dist/server/index.js` answers whether a pathname can belong to request-time handling, for hosts that split static and dynamic traffic before dispatch.

## WinterCG and edge runtimes

Every generated request-time entry and every explicit HTTP application exposes the same public boundary: a default export that accepts a standard `Request` and returns a `Response` (or `Promise<Response>`), with optional `env` and `platform` arguments:

```ts
export default function handler(
  request: Request,
  env?: Record<string, unknown>,
  platform?: unknown,
): Response | Promise<Response>;
```

On framework apps, `env` and `platform` reach loaders, actions and API route handlers through their context objects. On edge runtimes (Cloudflare Workers, Deno Deploy, Vercel Edge, Fastly Compute or a Bun/Node fetch server), deploy the built server entry together with its `dist-public/` static assets. The HTTP module `@openelement/router/http` installs a URLPattern polyfill boundary when the runtime lacks native `URLPattern`; runtimes with standard Fetch and URLPattern need no shim.

For applications built without file-based routing, use explicit HTTP mode with `httpApp` from `@openelement/router/vite/http`:

```ts
// vite.config.ts
import { httpApp } from '@openelement/router/vite/http';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    httpApp({
      server: 'server.ts',
      stylesheet: 'app/styles.css',
      prerender: ['/'],
    }),
  ],
});
```

`HttpAppOptions` fields:

| Option | Meaning |
| --- | --- |
| `server` | Required path (relative to the Vite root) of the module default-exporting the HTTP entry: a plain WinterCG handler `(request, env?, platform?) => Response`, or a framework app object with `.fetch`. The entry is kept out of the browser bundle and must live outside `publicDir`. |
| `client` | Optional browser entry, or an array of page modules referenced by SSR `?url` imports. A single string is served as `/client.js`; array entries are emitted as hashed files under `client/assets/`, and SSR `?url` imports resolve to those emitted URLs. |
| `stylesheet` | Optional CSS entry built to `/style.css`; link it from documents that need it, including documents without JavaScript. |
| `prerender` | Optional list of clean public HTML paths (for example `['/']`). Each is rendered through the built GET handler at build time and written as a static page; the handler must answer 200 HTML with `Cache-Control: public` and no other response headers besides `Content-Type` and `Cache-Control`. |

The explicit entry owns HTTP dispatch through `createRouteMiddleware` from `@openelement/router/http`:

```ts
// server.ts
import { createRouteMiddleware } from '@openelement/router/http';

const routes = createRouteMiddleware([
  {
    path: '/',
    handlers: {
      GET: () =>
        new Response('<!doctype html><title>Hello</title><h1>Hello from an HTTP entry</h1>', {
          headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public' },
        }),
    },
  },
  {
    path: '/api/hello',
    handlers: { GET: () => Response.json({ message: 'hello' }) },
  },
]);

export default function handler(
  request: Request,
  _env?: Record<string, unknown>,
  _platform?: unknown,
): Promise<Response> {
  return routes(
    request,
    async () =>
      new Response('Not found', {
        status: 404,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      }),
  );
}
```

The `--template=http` scaffold generates this shape (with `wintercg`, `hono` or `fetch` entry variants selected by `--http`). Its build writes `/` with prerendered HTML into `dist-public/` and the handler into `dist/server/index.js`, ready for `oe start` or an edge runtime. Unmatched paths fall through to the host's `next()`; matched routes handle 405/`Allow`, HEAD body disposal and CSRF policy themselves.

## Hono integration

Hono is a regular dependency of `@openelement/router` and the internal engine behind generated framework apps, but the public boundary remains WinterCG `Request`/`Response`. If your application imports `hono` directly, declare `hono` in the application's dependencies (the `--template=http --http=hono` scaffold does this; the default `wintercg` and `fetch` templates do not import Hono).

The `@openelement/router/hono` subpath exports three adapters and two types:

| Export | Signature | Use |
| --- | --- | --- |
| `toFetchHandler` | `(app: FetchApplication) => WinterCgHandler` | Turn a Hono app (or any object with `.fetch`) into the thin `(request, env?, platform?) => Promise<Response>` handler a default HTTP entry exports. |
| `toHonoHandler` | `(handler: HttpHandler) => Handler` | Mount a framework-neutral OpenElement `HttpHandler` on a Hono route; derives `c.req.raw`, `c.req.param()`, `url` and `searchParams` from Hono and preserves HEAD body disposal. |
| `createHonoAdapter` | `(handler: WinterCgHandler) => Promise<Hono>` | Wrap an existing WinterCG handler (`(request, env, platform) => Promise<Response>`) in a Hono app whose `app.all('*')` delegates every method and path, forwarding `env` and the host execution context. |
| `FetchApplication` | interface | A framework app exposing `fetch(request, env?, platform?)`. |
| `WinterCgHandler` | type | `(request: Request, env?: Record<string, unknown>, platform?: unknown) => Promise<Response>`. |

Export a Hono app through the plain fetch facade:

```ts
// server.ts
import { Hono } from 'hono';
import { toFetchHandler } from '@openelement/router/hono';

const app = new Hono();
app.get('/api/hello', (c) => c.json({ message: 'hello' }));
app.notFound((c) => c.text('Not found', 404));

export default toFetchHandler(app);
```

Mount an OpenElement-neutral route handler on Hono:

```ts
// server.ts
import { Hono } from 'hono';
import { toHonoHandler } from '@openelement/router/hono';
import type { HttpHandler } from '@openelement/router/http';

const status: HttpHandler = () => Response.json({ ok: true });

const app = new Hono();
app.get('/health', toHonoHandler(status));
export default toFetchHandler(app);
```

Wrap the generated framework handler in your own Hono app (for a build that emitted request-time output):

```ts
// hono-entry.ts
import { createHonoAdapter } from '@openelement/router/hono';
import { openElementHandler } from './dist/server/entry.js';

export default await createHonoAdapter((request, env, platform) =>
  openElementHandler(request, { env, platform }),
);
```

If `hono` cannot be resolved, the adapter throws a classifiable `OpenElementError` with code [OE_ADAPTER_HONO_MISSING](/errors/#OE_ADAPTER_HONO_MISSING) and a reinstall hint; a dependency that resolves but throws while loading reports [OE_ADAPTER_HONO_LOAD_FAILED](/errors/#OE_ADAPTER_HONO_LOAD_FAILED) instead. Both keep the original failure as `cause`.

## Caching, reverse proxies and deployment checklist

Use this checklist before exposing a production deployment:

- **Verify the snapshot:** run `oe doctor`, then `oe build` and `npx oe publish --check`; upload only `dist-public/` and deploy `dist/server/` privately when the app has request-time routes or actions.
- **Inspect and document components:** `oe explain <file-or-route>` confirms a component's static/live verdict, generated tag, root mode, hydration strategy and measured closure bytes; `oe cem --out custom-elements.json` emits a standard Custom Elements Manifest for the live components. Look up any diagnostic code in [Error codes](/errors/).
- **Preserve the cache split:** hashed `/client/assets/*` and `/client/islands/*` files are immutable for one year; HTML and stable public files are `no-cache`. Do not cache HTML with the same long TTL as hashed assets.
- **Deploy HTML and server together:** new HTML can reference new hashed chunks and the matching `dist/server/entry.js`; upload assets first, then switch documents and server, and keep the previous generation available for open tabs during the rollback window.
- **Terminate TLS at a trusted proxy:** set `OPEN_ELEMENT_HOST=127.0.0.1`, bind the proxy to the public interface, and configure `OPEN_ELEMENT_PUBLIC_ORIGIN` (preferred) or `OPEN_ELEMENT_TRUST_PROXY=1` only when the proxy is the sole path to the port. Never enable proxy trust on a directly reachable port.
- **Configure CORS and CSRF explicitly:** set `middleware.corsOrigin` (or `corsOriginModule`) for cross-origin browser API access so `oe start` does not warn and the built-in CORS middleware does not fall back to localhost-only reflection; configure `csrf.allowedOrigins` only for explicitly trusted partners.
- **Set security headers at the serving layer:** request-time responses get the 11 built-in headers and optional CSP; static files need host-level `_headers`/nginx rules, especially `Content-Security-Policy` with `frame-ancestors`, HSTS and frame protections.
- **Keep uploads and actions bounded:** page actions accept up to 10 MiB bodies and answer 413 beyond that; route larger uploads through API routes with explicit limits and streaming behavior.
- **Health checks and logs:** expose a lightweight static or API health path, monitor process output (the CLI prints actionable startup and request errors), and remember `--debug` for a startup stack trace when diagnosing a failed boot.
- **Error documents and 404s:** keep `404.html` handled as a 404 response, not as an SPA fallback; do not rewrite unknown paths to `index.html`.

See [Security](/guides/security/) for the origin-policy details, [CLI, configuration and testing](/guides/cli-and-config/) for every CLI flag and configuration option, [Lit and standalone interop](/guides/interop/) when Lit or standalone components are part of the deployment, [Compare with other frameworks](/guides/compare/) for architecture trade-offs, and the [FAQ](/guides/faq/) for common deployment questions.
