# @openelement/router

**HTML-first full-stack router for openElement: zero-JS static pages, island hydration, native forms with CSRF, WinterCG/Hono HTTP, and opt-in Lit DSD SSR.**

[![npm](https://img.shields.io/npm/v/%40openelement%2Frouter)](https://www.npmjs.com/package/@openelement/router) ![Node.js 22.12+](https://img.shields.io/badge/node-%3E%3D22.12-339933) ![MIT License](https://img.shields.io/badge/license-MIT-blue)

[Documentation](https://openelement.org/core/routing/) · [Why openElement](https://openelement.org/blog/why-build-a-new-web-components-framework/) · [Compare](https://openelement.org/guides/compare/) · [FAQ](https://openelement.org/guides/faq/) · [Styling and DSD](https://openelement.org/guides/styling/) · [Deployment](https://openelement.org/guides/deployment/) · [Error Guide](https://openelement.org/errors/) · [API Reference](https://openelement.org/reference/router/)

- **0 B first-paint framework JS**: static routes prerender to complete HTML; browser JavaScript loads only for declared islands and enhanced forms.
- **HTML-first native forms + `Form` enhancement + default CSRF**: plain `<form>` posts work with JavaScript disabled, while `Form`, `action`/`actions`, `fail` and `redirect` enhance them in place with same-origin CSRF protection on by default.
- **Zero-Vite production `oe start` + WinterCG `fetch`**: serve the verified build on Node.js without Vite at runtime, or deploy the standard `(request, env?, platform?) => Response` handler to Node, Cloudflare Workers, or any WinterCG host.
- **Opt-in Lit DSD lane at 0 B when unused**: `@openelement/router/lit` renders Lit and Web Awesome components into Declarative Shadow DOM only on routes that import it; non-Lit pages ship no Lit runtime.

## Choose your mode

| Mode | Subpaths | What it gives you |
| --- | --- | --- |
| **Framework Mode** | `@openelement/router`, `./vite`, `oe` / `openelement` CLI (`dev`, `build`, `start`, `explain`, `doctor`, `cem`, `migrate beta4`) | File-based routes, loaders, actions, per-page island hydration, Vite 8 `buildApp` SSG/SSR |
| **Explicit HTTP Mode** | `./http`, `./vite/http`, `./hono` | Standard WinterCG `(request, env?, platform?) => Response` handlers; Hono is a replaceable internal default |
| **Route Mode (host-free)** | `./client`, `./http`, `./middleware` | No Hono/Vite/Nitro/Node-only host imports in the runtime module graph; shared Protocol helpers are inlined in the Element runtime dependency (`./client` is Element-free) |
| **Lit T2 DSD SSR** | `./lit`, `./lit/hydrate` | Server-render Lit & Web Awesome components into Declarative Shadow DOM with optional external CSS (strict CSP); `lit` is an optional peer |

> **Boundary**: Element is a runtime dependency of Router — Router imports it for the Native renderer and the shared inlined Protocol helpers; there is no separate Compiler or Protocol package to install. Router works with plain HTML, Lit, Web Awesome, or any `.fetch` app. Build tooling (`./vite` and the `openelement` / `oe` bin) runs on Node.js 22.12+ and requires Vite `>=8.1.7` as an optional peer; production `oe start` serves built output without Vite. Request-time output is WinterCG-pure (verified on Node and Cloudflare Workers). `preview` is `start --mode=preview`; `dev` is bin-only. Install `nitro` directly in your app when using the internal Nitro mount.

The generated runtime ABI is intentionally **internal**, not author API:
`@openelement/router/internal/server-runtime`,
`@openelement/router/internal/document`,
`@openelement/router/internal/nitro-mount`, and
`@openelement/router/internal/page` serve generated entries, deployment hosts,
and tooling. Applications import only the author entries listed above.

## Quick start

Scaffold an app with [`@openelement/create`](https://www.npmjs.com/package/@openelement/create) and start the dev server:

```sh
npm create @openelement my-app
cd my-app
npm run dev
```

Author pages and islands as JSX or TSX function components. A route module
default-exports its page function and declares optional named exports
(`head`, `render`, `loader`, `action`, `actions`, `staticPaths`, `middleware`).
Router prerenders the page by default; set `export const render = 'dynamic'`
for a per-request page. There is no public page-definition factory — the build
lowers direct pages internally.

```tsx
// app/routes/index.tsx
export const head = { title: 'Home' };

export default function HomePage() {
  return (
    <main>
      <h1>Hello OpenElement</h1>
    </main>
  );
}
```

The page function receives `PageProps` (`data`, `actionData`, `params`,
`locale`). Components in `app/components` are plain TSX functions imported
directly into pages and rendered as JSX. The compiler classifies each component
at build time: static components erase to HTML (`0 B` JS), while live components
become native Custom Elements (Light DOM by default) and hydrate at the
call-site strategy — `hydrate="load"` is the default, with `idle`, `visible`
and `only` as overrides. Shadow DOM is opted into by returning a native
`<template shadowrootmode="open">` (or `"closed"`) root, styles use standard ESM
imports (`import './counter.css'`), and `useFormInternals()` associates a
component with its surrounding form:

```tsx
// app/components/counter.tsx
import { signal } from '@openelement/element';
import './counter.css';

export default function Counter({ start = 0 }: { start?: number }) {
  const count = signal(start);
  return (
    <button type="button" onClick={() => count.value++}>
      {count.value} clicks
    </button>
  );
}

// app/routes/index.tsx
import Counter from '../components/counter';

export default function HomePage() {
  return <Counter start={3} hydrate="visible" />;
}
```

See [Components](https://openelement.org/core/components/) and
[Routing](https://openelement.org/core/routing/) for pages, islands and
call-site hydration. `defineElement` is the Layer-2 escape hatch for publishable
component packages and explicit `tag` overrides, not something Router
applications need.

Use the Vite facade from `@openelement/router/vite` in `vite.config.ts` — one
`openElement({ ... })` call holds the plugin and every framework option:

```ts
import { openElement } from '@openelement/router/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    openElement({
      tailwind: { theme: ['app/styles/theme.css'] },
      head: { title: 'My App' },
    }),
  ],
});
```

`openElement()` scans routes and islands, generates virtual entries, builds
client island chunks, runs SSG, and writes post-processed HTML. Use
`packageIslands` in `openElement({ packageIslands: [...] })` to list installed
component packages explicitly, alongside every other framework option.

When a site configures a script for every document through `head.scripts`,
that script can add islands after the initial render. The production client
entry includes the lazy imports for all admitted islands once. Each island
keeps its activation strategy. With no global script, the Router selects
the catalogue for each response so unrelated islands can stay out of it.

Vite `>=8.1.7` is an optional peer of Router: the facade, dev, build and
TypeScript `vite.config.ts` loading use the project's Vite installation. The
build records whether `middleware.corsOrigin` was configured in
`publish-manifest.json`; `oe start` reads that manifest and serves the built
output without loading the Vite config or requiring Vite. Vite serves
the application assets during dev and build. Remaining requests run through
the generated fetch handler, including any configured middleware. A project
whose `vite.config.ts` imports `vite` directly (for example `defineConfig`)
keeps its own `vite` dev dependency; the Starter pins `8.1.7`.

The generated server entry composes on Hono, a regular dependency of Router,
behind a thin WinterCG facade. Generated code keeps the dialect-free author
contract (`middleware.use`, `app/middleware.ts` and route `export const middleware`
use `(request, next) => Promise<Response>`) and the request scope, 404/405 method policy and route
records; the built-in HTTP middleware (`cors`, `secureHeaders`, `requestId`,
`logger`, CSP) use upstream Hono implementations while keeping their names and
request-time semantics. Hono is an internal engine here, not part of the
public boundary; see [Explicit HTML routes](#explicit-html-routes) for the
thin WinterCG entry and the Hono adapter.

## Mount a generated server in Hono

After `oe build`, the default export of `dist/server/entry.js` is the generated
app facade: `app.fetch(request, env?, platform?)` runs the configured
`middleware.use` chain and the built-in middleware. A host that prefers to
mount a plain WinterCG handler inside its own Hono app can wrap the named
`openElementHandler` export; it accepts a single context object, so forward
both Hono arguments into that object to preserve environment bindings and the
host execution context.

```js
import { createHonoAdapter } from '@openelement/router/hono';
import { openElementHandler } from './dist/server/entry.js';

export default await createHonoAdapter((request, env, platform) =>
  openElementHandler(request, { env, platform }),
);
```

The default export is the generated `WinterCgApp` facade (with `.fetch`,
`.request`, `.routes`, `.use`, `.route`, `.notFound` and `.useHono`), not a raw
Hono instance; its `.fetch` runs the same chain. Existing three-argument Fetch
handlers can be passed directly to `createHonoAdapter`.

## Lifecycle CLI

Generated applications develop, build and serve through the `openelement` bin
this package ships. The lifecycle commands are bin-only; they are not exported
library subpaths. Tools that drive Router resolve the executable from this
package's manifest `bin` map and run it as a Node subprocess, as Oros does for
a Router application build or preview:

```bash
openelement dev                        # Vite dev server with SSR + HMR
openelement build                      # production build (SSG + client)
openelement start                      # serve the verified public directory and request-time routes
openelement publish --check            # verify dist-public/ before uploading it
openelement explain [target] [--json]  # static/live verdict, trigger, tag, root, driver, bytes
openelement doctor [--json] [--strict] # read-only project health and config checks
openelement cem [--out <path>] [--json]# Custom Elements Manifest for live components
openelement migrate beta4 [--dry-run] [--json] [paths...] # Beta 3 -> Beta 4 codemod
```

The Beta 4 diagnostics commands are non-interactive and support `--json`.
`oe explain` reports the static/live classification, trigger line, deterministic
generated tag, root mode, default hydration, attached styles, driver tier and
measured closure bytes (`openelement.explain/1`). `oe doctor` checks the Node
floor, installed package alignment, optional peers, Vite config conventions,
deprecated sidecars and scan diagnostics (`openelement.doctor/1`; `--strict`
fails on warnings). `oe cem` emits a standard Custom Elements Manifest (schema
`1.0.0`) for live components only. `oe migrate beta4` rewrites Beta 3 sidecars,
hand-written live tags and redundant `globalThis.` prefixes through the
TypeScript AST, idempotently; `--dry-run` prints unified diffs and `--json`
emits one `openelement.migrate/1` report with TODO markers when a semantic
cannot be encoded automatically.

The package declares a second bin, the short alias `oe`, pointing at the
same CLI entry — every command and flag answers identically under either
spelling, so `oe build`, `oe start`, and `oe version` behave exactly like
their `openelement` counterparts.

In a generated project the same commands are the package scripts
`pnpm build` and `pnpm start` (plus `pnpm dev` for the Vite dev server; a
static-only serve is `openelement start --mode=preview`, which refuses a
build that has a request-time server).

The build executes in a fixed phase order — the client bundle (Phase 2) runs
before the SSG render (Phase 3), because the SSG pages inject their client
assets from the Phase 2 build manifest (#1471):

```text
Phase 1: route, API, middleware, and island scan
Phase 2: client island entry and browser chunks
Phase 3: SSR bundle, static prerender over the app dispatch, HTML post-processing
```

## Nitro deploy mount

Nitro is the first-party production deployment target; the supported runtimes
and Nitro presets are the ones the release qualification matrix covers (the
Node and Workers fixtures), not every runtime that can load ESM. Import the
mount from the internal ABI subpath (not author API):

```ts
import { createOpenElementNitroHandler } from '@openelement/router/internal/nitro-mount';
```

## Internal runtime ABI subpaths

The generated server entries import their request-time runtime from
`@openelement/router/internal/server-runtime`: the generated-app factory
(`createGeneratedApp` — the WinterCG facade over Hono, the request-scope
accessor, the composed handler exports, and the page-render bindings), the
Hono-backed built-in middleware (request-id, logger, CORS, secure headers),
the response-header
channel with its commitment gate, the CSP auto-nonce, the page SSR renderer
seam, the action POST protocol, and the streaming pump. The logic lives in typecheckable
modules instead of codegen template strings, so it is directly unit-testable.

The generated Native request-time entry (`dist/server/index.js`) default-exports
the standard WinterCG fetch handler `(request, env?, platform?) => Response`,
the same public boundary as an explicit HTTP entry. Its Nitro route forwards
the request, host env and platform: `serve(event.req, env, event.platform)`.

Applications never import these internal subpaths directly — the entries the
Vite pipeline generates do. They are exported for type-aware tooling and for
hosts that assemble the same seams by hand. The full internal ABI is
`@openelement/router/internal/server-runtime`,
`@openelement/router/internal/document`,
`@openelement/router/internal/nitro-mount`, and
`@openelement/router/internal/page`; none is an author public entry.

## Route Mode subpaths

Route Mode is consumable without Element or a renderer through framework-neutral
subpaths.

```ts
import { URLPatternRouter, normalizeRoutePatternForURLPattern } from '@openelement/router/http'; // route records + matching
// Browser navigation and matching entry (no build tooling, Element, or polyfill side effects):
import { createRouter, matchRoute, compileRouteMatcher } from '@openelement/router/client';
// Optional thin WinterCG fetch middleware for Route Mode, and its method policy:
import { createRouteMiddleware } from '@openelement/router/http';
// WinterCG fetch middleware composition and built-in security headers/CORS/logging:
import { composeMiddleware, cors, csp, securityHeaders, requestId, logger } from '@openelement/router/middleware';
```

`@openelement/router/http` also exports `normalizeRoutePatternForURLPattern`
for translating the route dialect's `:name{regex}` segments to URLPattern
syntax. The former `./router` and `./router/client` aliases were removed:
`./http` owns route records and matching, and `./client` owns browser matching
and navigation.

## Lit T2 DSD SSR subpaths

Render Lit and Lit-based third-party component libraries (such as
`@awesome.me/webawesome`) to Declarative Shadow DOM on the server and hydrate
them lazily in the browser through two opt-in subpaths (`lit`, `@lit-labs/ssr`,
and `@lit-labs/ssr-client` stay optional peer dependencies):

```ts
// Server: preload element definitions once and emit DSD HTML (with optional
// externalStyleHref to replace inline <style> with <link rel="stylesheet">).
import { createLitSsrAdapter, renderLitSsr } from '@openelement/router/lit';

// Client island: install Lit DSD hydrate support before the component module,
// then release defer-hydration when the island activates.
import '@openelement/router/lit/hydrate';
import { hydrateLitElements } from '@openelement/router/lit/hydrate';
```

Import `createRequestContext()` from the package root. Router's runtime
dependency on Element supplies the inlined Protocol helpers, so no separate
Compiler or Protocol package is needed; Native component applications use
Element's carried compiler capability through `@openelement/element/vite`.

## Authoring API

```tsx
import type { ErrorBoundaryProps, PageProps } from '@openelement/router';
```

- Direct pages: default-export the page function and use named exports — `head`
  (a `PageHead` object or `({ locale }) => PageHead`), `render` (`'static'` |
  `'dynamic'`), `loader`, `action` or `actions`, `staticPaths`, and
  `middleware`. There is no public page-definition factory and no render-scope
  data hooks; the component reads `data`, `actionData`, `params` and `locale`
  from its `PageProps`.
- Error boundaries: `app/routes/**/_error.tsx` default-exports a function
  receiving `ErrorBoundaryProps` (`{ status, error }`). The nearest enclosing
  boundary catches loader, action, and render failures at status 500; app
  `redirect()`, `notFound()`, and the fetch JSON action channel pass through
  first. A throwing subdirectory `_layout.tsx` goes to the parent boundary, and
  a throwing root layout or boundary falls back to the built-in 500 page.
  Missing or invalid `_error.tsx` default exports report
  [OE-ROUTE-005](https://openelement.org/errors/#OE-ROUTE-005); missing
  `staticPaths` reports
  [OE-ROUTE-007](https://openelement.org/errors/#OE-ROUTE-007), and duplicate
  `staticPaths` params report
  [OE-ROUTE-008](https://openelement.org/errors/#OE-ROUTE-008).
- Components in `app/components` are zero-config TSX functions imported
  directly into pages (`import Counter from '../components/counter';
  <Counter start={3} hydrate="visible" />`). The compiler infers static
  (server HTML, `0 B` JS) vs live (native Custom Element) from source; live
  components default to Light DOM and call-site hydration `'load'` (or `'idle'`,
  `'visible'`, `'only'`). Opt into Shadow DOM with a native root
  `<template shadowrootmode="open">` (or `"closed"`), declare styles with ESM
  imports, and call `useFormInternals()` for form-associated components.
  Deterministic tags are recorded in the build ledger and surfaced by
  `oe explain`. `defineElement` from `@openelement/element` remains the Layer-2
  escape hatch for publishable component packages and explicit `tag` overrides
  only.
- The Beta 3 `openElement` sidecar object is **deprecated in Beta 4**
  and accepted with an `OEC9051` warning during the dual-track window until
  Beta 5 / 1.0 RC. The `IslandConfig` type exported from `@openelement/router`
  still describes legacy/package island metadata; run `oe migrate beta4` to
  rewrite TSX sidecars and see the
  [Beta 3 → Beta 4 migration guide](https://github.com/open-element/openelement/blob/main/docs/architecture/beta4-migration.md).
- `fail(status, data)` / `redirect(location)` / `notFound(message)` implement
  the action protocol; `isActionFailure()` is the duck-typed guard.
  `redirect()` targets are allowlisted to root-relative paths (single leading
  `/`, not `//host` or `/\host`) and absolute `http(s)` URLs; control
  characters and other schemes are rejected.

Route matching preserves declaration
order while compiling static segments into a trie; named parameters, optional
parameters, and wildcards remain supported.

## Route execution contexts

Server route modules use `LoaderContext<Env, Platform>` and
`ActionContext<Env, Platform>`. Both derive from `ServerRouteContext` and
receive `request`, `params`, `env`, `platform`, `responseHeaders`, and `route`;
actions additionally receive `formData`. `Env` accepts concrete Worker binding
interfaces, including Queue, KV, Service Binding, and Rate Limit objects. Write
response metadata only through `responseHeaders`, which the generated server
merges into its final `Response`.

The runtime primitive is the compiler-emitted Native Custom Element, whose runtime
surface lives in `@openelement/element`; application authors start from this package.

Build configuration is owned by this package's tooling subpaths; generated
projects import the `openElement()` facade from `@openelement/router/vite` and
run builds through the `openelement` bin (`openelement build` / `oe build`),
so the runtime import surface stays free of host dependencies.

## Install

```bash
npm install @openelement/router
```

The package root, explicit HTTP entries and Route Mode work with this
installation; Element is installed as Router's runtime dependency. Vite
`>=8.1.7` is an optional peer: dev and build consumers install Vite alongside
Router (the Starter pins it in `devDependencies` because its `vite.config.ts`
imports `vite` directly), while production serving of an existing build with
`oe start` needs no Vite. The compiler capability is carried by
`@openelement/element/vite` and `@openelement/element/package`; there is no
separate Compiler or Protocol package to install.

### Upgrading from Alpha 20

Update Element, Router and Vite together. Keep the lockfile and deployable
output of the last working build. Check `npm ls @openelement/element @openelement/router vite` in the build environment, then rebuild the
application. Route Mode and explicit HTTP entries do not load Vite, Hono or
Node-only host tooling; no separate Compiler or Protocol package is installed.

Upload new immutable assets before switching the HTML and server together.
Keep the previous assets available to open tabs through the rollback window.
Alpha 20 HTML references a stable client entry and an inline catalogue.
The new HTML selects islands on a hashed module. Serving one generation's
HTML with a different generation's entry can leave controls inactive.
To roll back, restore the old HTML, server and matching stable files together.
Test a cold visit, a cached revisit and an interaction in a tab opened
before the switch. Verify the form still submits with scripts disabled.

Note that the `./vite` subpath and the `openelement` / `oe` bin are
**build-time** surfaces — run builds through the Node-hosted `openelement` bin
(`openelement build`) or the Vite CLI.
For qualified request-time deployment targets, see [Nitro deploy mount](#nitro-deploy-mount).

## Explicit HTML routes

Use explicit routes for server-rendered HTML pages and forms that do not need
the Native compiler, Element or file-based route scanning. OpenElement is
HTML-first: the server returns complete documents and ordinary links and forms
work without JavaScript; browser modules add progressive enhancement. HTTP is
the transport for that entry, not the product identity.

The public boundary is pure WinterCG: an explicit application exports a thin
`(request, env?, platform?) => Response` handler. Hono is a replaceable
internal default engine for the documented examples; `@openelement/router/hono`
provides the two thin adapters that keep it out of the public contract:
`toFetchHandler(app)` wraps a Hono app as the default WinterCG handler and
`toHonoHandler(handler)` mounts a framework-neutral OpenElement handler on a
Hono route (only this opt-in `./hono` subpath exposes Hono's `Handler` type).
Exporting a Hono app (or any object with `.fetch`) directly as the
default is still supported as an escape hatch. Install Router and declare Hono
in the application's dependencies when it imports `hono` directly (Hono is
also a Router dependency; the direct declaration keeps pnpm's strict
`node_modules` resolution happy). Plain WinterCG handlers need no Hono. Vite
`>=8.1.7` is Router's optional peer for build and dev tooling; because this
section's `vite.config.ts` imports `vite` directly, an application that
type-checks or runs that file keeps `vite` in its own `devDependencies` (the
Starter pins it). Production `oe start` needs no Vite.

```bash
npm install @openelement/router hono
```

In `vite.config.ts`, declare the application module and an optional browser
module.

```ts
import { httpApp } from '@openelement/router/vite/http';

export default {
  plugins: [
    httpApp({
      server: 'app/server.ts',
      client: 'app/client.ts',
      stylesheet: 'app/quote.css',
      prerender: ['/quotes'],
    }),
  ],
};
```

In `app/server.ts`, build a Hono app internally and export
`toFetchHandler(app)`: the public default stays a plain WinterCG handler.
Routing, middleware, `notFound`, cache headers, redirects and streaming stay
Hono's own.

```ts
import { Hono } from 'hono';
import { toFetchHandler } from '@openelement/router/hono';

const app = new Hono();

app.use('*', async (c, next) => {
  await next();
  c.header('cache-control', 'no-store');
});

app.get('/quotes', (c) =>
  c.html('<a href="/quotes/42">Quote 42</a>', 200, { 'cache-control': 'public' }),
);
app.get('/quotes/:id', (c) => c.json({ id: c.req.param('id') }));
app.notFound((c) => c.text('Quote not found', 404));

export default toFetchHandler(app);
```

`httpApp` treats every function default export as that standard WinterCG
handler and calls it as `handler(request, env, platform)`. A framework app
object with `.fetch` (a Hono app exported directly, or any `.fetch` framework)
is accepted as an escape hatch and called as `app.fetch(request, env, platform)`.
`toFetchHandler(app)` forwards the same three arguments to the Hono app.
Environment and platform follow the host: development forwards `process.env`;
`oe start` forwards the process environment; prerender forwards the
`OPEN_ELEMENT_SSG_CONTEXT` marker; a Nitro route forwards `context.env` and
`context.platform`:

```ts
import { createOpenElementNitroHandler } from '@openelement/router/internal/nitro-mount';
import serve from '../../dist/server/index.js';

export default createOpenElementNitroHandler({
  handler: (req, context) => serve(req, context.env, context.platform),
});
```

The default export of the built `dist/server/index.js` is the application's
own default export — normally the thin WinterCG handler. Nitro and Node
serving call it as `serve(request, env, platform)`.

### HTML pages and forms

For managed page rendering, pass a page function with the internal page
descriptor from `@openelement/router/internal/page` to `createPageHandler`
from `@openelement/router/internal/document`. It returns the
framework-neutral `HttpHandler` `(request, route) => Response`: register it on
a plain WinterCG host (for example with `createRouteMiddleware`), or wrap it
with `toHonoHandler` for a Hono route. The loader can return data or a complete
`Response`. Templates travel through layouts as values; your renderer receives
the final view, resolved document and request context and returns the HTML
body.

`@openelement/router/internal/document` is an internal/transitional seam in Beta 4
rather than an author-facing entry point; it remains exported for the HTTP
page runtime and hosts that assemble the same seams.

```ts
import { Hono } from 'hono';
import { attachPageDescriptor } from '@openelement/router/internal/page';
import { createPageHandler } from '@openelement/router/internal/document';
import { toFetchHandler, toHonoHandler } from '@openelement/router/hono';
import editUrl from './edit.ts?url';
import { renderDocument } from './document.ts';

const editPage = attachPageDescriptor(
  (props: { quantity: number }) => String(props.quantity),
  { head: { title: 'Edit quote' } },
);

const edit = createPageHandler(editPage, {
  client: editUrl,
  load: (request, route) => ({ quantity: Number(route.searchParams.get('quantity') ?? 1) }),
  render: renderDocument,
});

const app = new Hono();
app.get('/edit', toHonoHandler(edit));
app.post('/edit', async (c) => {
  // Validate the form; return a 422 page or redirect with c.redirect().
});

export default toFetchHandler(app);
```

The loader keeps its `(request, route)` signature. A plain host supplies
`route` as `{ params, searchParams, url }`; `toHonoHandler` derives the same
context from Hono: `route.params` is `c.req.param()`, `route.searchParams` is
`new URL(c.req.url).searchParams`, and `route.url` is that URL. No Hono
context reaches the page handler or loader. Cache headers, auth checks and
other cross-cutting behavior belong in Hono middleware or `c.header`;
unmatched routes belong in `app.notFound`. Include a module script for
`/client.js` on pages that need it, and omit the `client` option for
server-only applications. Complete Responses returned by a loader bypass
rendering and serialization.

Link the optional stylesheet with `<link rel="stylesheet" href="/style.css">`.
Vite resolves relative images from the CSS file. HTTP builds default to
`assetsInlineLimit: 0` so even small images get separate URLs. CSS and server
`?url` imports share Vite's `build.assetsDir`, including an empty string for
the output root. The link works without a browser entry. Keep generated
entry and asset names out of the public directory.
In development the browser entry connects to Vite. CSS edits can update
in place. A module edit can reload the page and reset unsaved form data.
When a module fails to load or a plain handler throws during an HTML GET,
a development error document keeps that connection available for the next
edit. Hono apps choose their failure response through `app.onError`; Hono's
default error handler answers 500. Returned Responses pass through.

Run `oe dev` for development, then `oe build` and `oe start` for production.
This entry uses explicit routes and ordinary document navigation. It does not
scan Native route files. Keep server source out of the Vite public
directory. Publish only `dist-public` as static assets.

### The thin WinterCG layer and route middleware

The default public contract is a plain WinterCG handler, so an application can
skip Hono and any framework entirely: export `(request, env?, platform?) =>
Response` (or `(request) => Response` when it needs no bindings). For explicit
route records, `createRouteMiddleware` from `@openelement/router/http` is a
small pure-fetch middleware: it returns a `Response`, supports `next()`
chaining, answers 405 with `Allow`, and composes with any host. It is
independent from Hono, Vite, Node and Element, and an application may also
export any `.fetch` framework directly as the escape hatch.

```ts
import { createRouteMiddleware } from '@openelement/router/http';

const routes = createRouteMiddleware([
  { path: '/quotes', handlers: {
    GET: () => new Response('<a href="/quotes/42">Quote 42</a>', {
      headers: { 'Content-Type': 'text/html', 'Cache-Control': 'public' },
    }),
  } },
  { path: '/quotes/:id', handlers: {
    GET: (_, { params }) => Response.json({ id: params.id }),
  } },
]);

export default (request: Request) =>
  routes(request, () => Promise.resolve(new Response(null, { status: 404 })));
```

See `examples/cloudbase-orders` and `examples/worker-orders` for this form.
For the thin-WinterCG-over-Hono default see `examples/lit-quote` and
`examples/mixed-quote` (they use `toHonoHandler`/`toFetchHandler` while the
entry stays WinterCG).

### Mounting below the origin root

Set Vite `base: '/shop/'` to serve the application at `/shop/`.

In Native Framework Mode (`openElement()` file routes with `oe dev`, `build`
and `start`), the generated handler and loaders observe the public URL: a
request to `/shop/quotes?item=1` reaches middleware, page loaders and API
handlers with `request.url` and `context.url` unchanged while route matching
uses `/quotes`. Prerendered documents stay application-relative in the output
tree. `oe start` and `oe start --mode=preview` read the base recorded in the
build's publish manifest, so a pure-static build also serves `/shop/` and
`/shop/quotes` under the configured base.

In the explicit HTTP build (`httpApp`), Vite and the mount strip the base
before dispatch: a request to `/shop/quotes?item=1` reaches the handler as
`/quotes?item=1`. Keep prerender paths application-relative. Use
`import.meta.env.BASE_URL + 'style.css'` for links and prefix your own form
actions and redirects the same way. Client `?url` imports already include the
base. When mounting the generated explicit-HTTP handler yourself, strip the
prefix once and serve the public directory at that prefix.

The HTTP build runs application Vite plugins for the SSR build as well.
Scope browser-only plugins with Vite's `apply` hook. The adapter owns the
server input and output. Both environments use the application's `define`,
aliases, mode, environment directory and environment prefix.

### Browser modules per page

With `client: 'app/edit.ts'`, importing `./edit.ts?url` from a sibling
server module gives you `/client.js` in development and production.
To add a second entry, change the option to
`client: ['app/edit.ts', 'app/print.ts']`. Keep the same server import.
Vite provides TypeScript declarations for `?url` in `vite/client`.

```ts
import { Hono } from 'hono';
import { createPageHandler } from '@openelement/router/internal/document';
import { toHonoHandler } from '@openelement/router/hono';
import editUrl from './edit.ts?url';

const edit = createPageHandler(editPage, {
  client: editUrl,
  render: renderDocument,
});
const app = new Hono();
app.get('/edit', toHonoHandler(edit));
```

In array mode server imports of JS or TS modules with `?url` must name a
declared client entry. Use relative imports to reference the same files
declared relative to the project root. The URL points to a source module
in dev and a hashed file in production. Router supplies the module URL in
`document.clientScripts` to the page serializer. Render each descriptor
once with the template library's attribute escaping. Omit the page client
for pages with no script. Complete Responses bypass the serializer.

### Public HTTP pages

By default every HTTP page renders on request. List concrete public paths in
`prerender` to run anonymous GETs against the built handler in one fresh Node
worker per build. Use `/` or clean paths such as `/quotes` and `/quotes/books`.
Segments accept letters, numbers, hyphens, underscores and tildes. The build
writes `index.html` under each path. GET and HEAD can use these files. On
`oe start`, POST still reaches the application.

Only list content that is identical for everyone. The handler must return
200 with `Content-Type: text/html` (optionally `charset=utf-8`) and exactly
`Cache-Control: public`. Other headers, including Set-Cookie and Vary, fail
the build because a static file cannot preserve them. Static hosts set
their own cache policy. Keep personalized pages and query-dependent output
out of this list. A public header is the application's assertion about its
data. Router cannot detect personal information in HTML.

### Upgrading a site with islands

Production HTML references a hashed client entry. Use the URL in the
document or the emitted asset manifest. The fixed `/client/islands/client.js`
URL serves the development build.

Publish the new entry and its dependencies before switching HTML. Keep
the previous entry and its entire import graph available while readers
can still load that version, including during rollback. Configure retention at the
host and revalidate HTML on each visit.

### Static speculation rules

For a site served at the domain root on Cloudflare Pages, set
`speculation: 'headers'` in `openElement()` in `vite.config.ts`. SSG writes a shared
`/speculation-rules.json` and a Pages `_headers` file. Reserve both names
for the build. Deploy the verified public output with header processing
enabled. Other hosts need equivalent response headers for HTML
(`Speculation-Rules: "/speculation-rules.json"`) and the rules file
(`Content-Type: application/speculationrules+json`).

Ordinary links work without speculative loading. Omit the setting or use
`false` to turn it off. The existing `true` setting embeds rules in HTML.

## License

MIT

## Offline task — Diagnose a Fetch method mismatch

- Environment: `Fetch`
- Entry: `@openelement/router/http`
- Symbols: `createRouteMiddleware`

Use a host with Request and Response. This optional layer imports no Hono.

```js
import { createRouteMiddleware } from '@openelement/router/http';
const route = createRouteMiddleware([
  { path: '/submit', handlers: { POST: () => new Response('saved') } },
]);
const response = await route(new Request('https://example.org/submit', { method: 'HEAD' }),
  () => Promise.resolve(new Response(null, { status: 404 })));
console.log(response.status, response.headers.get('Allow'), response.body);
```

Expect 405, POST and null. A 404 indicates an unmatched path. Submit a POST
to the same URL and check for status 200 and the text `saved`.

The installed `./agent-docs.json` index links to this task for the exact package version.

## Offline task — Stream HTML from an HTTP page

- Environment: `Fetch`
- Entry: `@openelement/router/internal/document`
- Symbols: `createPageHandler`, `ReadableStream`

Run this module with Node.js 22.12+ and Router installed. It needs no Vite
plugin, Hono app or Native renderer: the page handler is framework-neutral and
the optional thin WinterCG route middleware hosts it.

```js
import { attachPageDescriptor } from '@openelement/router/internal/page';
import { createPageHandler } from '@openelement/router/internal/document';
import { createRouteMiddleware } from '@openelement/router/http';
const page = attachPageDescriptor(() => '<main><h1>Quotes</h1>');
const get = createPageHandler(page, {
  render(first) {
    const bytes = new TextEncoder();
    return new ReadableStream({
      start(controller) { controller.enqueue(bytes.encode(first)); },
      pull(controller) {
        controller.enqueue(bytes.encode('<p>Ready</p></main>'));
        controller.close();
      },
    });
  },
});
const routes = createRouteMiddleware([{ path: '/quotes', handlers: { GET: get } }]);
const response = await routes(new Request('https://example.org/quotes'), () =>
  Promise.resolve(new Response(null, { status: 404 })));
const reader = response.body.getReader();
const text = new TextDecoder();
console.log(text.decode((await reader.read()).value));
console.log(text.decode((await reader.read()).value));
```

Expect the heading first and the paragraph second at this reader. A proxy
can buffer the response. Decide redirects and status before streaming.
Use trusted HTML or escape data in your renderer. Forward request cancellation
to suppliers and release them in the stream's cancel callback.

For streaming islands, finish the host and its shadow template before loading
its external module. A registered tag can upgrade later hosts while parsing.
Keep a useful HTML link or form while the module loads. Test with scripts
disabled and with an edit before the second section arrives.

Incremental static regeneration (ISR) belongs to the application. Cache
only complete, successful, anonymous public representations. Bypass
personalized requests. Keep the last good snapshot if a later section fails.
The build's `prerender` list alone does not schedule regeneration.

## Offline task — Keep a form error in its own island

- Environment: `Browser`
- Entry: `@openelement/router`
- Symbols: `fail`, `data-open-region`

Give each repeated shadow host a unique, stable id. Put the form and its
error message inside the same named region in that shadow tree. Use
`method="post"` and `data-open-enhance` on the form. Return
`fail(422, { message: 'Check quantity' })` from the action and display
the message from `context.actionData` in the page props.

Submit the second of two forms. Expect one POST and an error only in the
second region. Check that the edited input still has its original value
and node identity. With JavaScript off, check the full HTML response.
If the browser navigates, verify that the response preserves the host
ancestry and region name. Duplicate host ids make the target ambiguous.
