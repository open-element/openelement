# @openelement/router

Docs and guides: <https://openelement.org>.

Application authoring API and lifecycle tooling for openElement: pages,
routes, loaders, actions, islands, and the Vite/SSG build
pipeline (dev/build/start/preview) that ships Framework Mode applications.

The Route Mode subpaths (`@openelement/router/router`,
`@openelement/router/router/client`, `@openelement/router/http`) are host-free
at runtime. Route Mode pulls no
Vite, Nitro, Element, or Node host dependencies into its module graph.

The root authoring API, including `definePage`, `defineIslandConfig` and
route data types, works without Element or the openElement compiler.
Both packages are optional peers of the published Router.
Use `resolvePageDocument` from `@openelement/router/document` to resolve
the title, metadata, canonical links and locale before serialization.

See [Install](#install) for Native dependencies and upgrade instructions.

Use `@openelement/router/vite/http` to build a request-time HTTP application with an optional browser entry.

Host tooling lives behind explicit subpath exports (`./vite`, `./cli/build`,
`./cli/start`); Vite is an optional peer, so a Route Mode install does not pull
it. The lifecycle commands are bin subcommands rather than exports: the package
installs one dispatcher under two names — the long `openelement` and the short
`oe` — and it answers `dev`, `build` and `start`, where `preview` is not a
fourth command but `start --mode=preview` (static-only serve). `dev` is
bin-only: no application imports a dev server, so it deliberately has no
subpath. The `./nitro-mount`
deployment subpath instead expects the deploying application to install
`nitro` itself: declaring it as a peer would make npm auto-place
`nitro@3.0.0`, whose own `vite@^7` peer conflicts with the tooling's
`vite@>=8.1.7` requirement and breaks a bare `npm install`.

The `./vite` and `./cli/*` tooling subpaths run under Node at **build
time** — `openElement()` is invoked from the project's `vite.config.ts` and
the CLI subpaths run through `node`. The request-time output is
WinterCG-pure; deployment support is limited to the runtimes and Nitro
targets actually covered by the release qualification matrix (the Node and
Workers fixtures), not every runtime that can load ESM.

Author pages and islands as JSX or TSX function components. A server function
page exports its component and passes it to `definePage()` in the route
module. Use the exported name as the first argument. An inline function
inside `definePage(...)` has no generated server renderer. Router prerenders
this page by default.

```tsx
// app/routes/index.tsx
import { definePage } from '@openelement/router';

export function HomePage() {
  return (
    <main>
      <h1>Hello OpenElement</h1>
    </main>
  );
}

export default definePage(HomePage, { head: { title: 'Home' } });
```

For an interactive island, default-export its function and declare the tag,
root and behavior in an `openElement` sidecar made with `defineIslandConfig`.
An interactive page root can also use a compiled shadow component imported
from outside the route module. See [Routing and data](https://openelement.org/guide/routing-and-data/)
for both page forms.

Use the Vite facade from `@openelement/router/vite` in `vite.config.ts`:

```ts
import { openElement } from '@openelement/router/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [...openElement()],
});
```

`openElement()` scans routes and islands, generates virtual entries, builds
client island chunks, runs SSG, and writes post-processed HTML. Use
`packageIslands` in `openelement.config.ts` to list installed component
packages explicitly. For a leaner setup, use `openPipeline()` from the same
Vite subpath.

When a site configures a script for every document through `head.scripts`,
that script can add islands after the initial render. The production client
entry includes the lazy imports for all admitted islands once. Each island
keeps its activation strategy. With no global script, the Router selects
the catalogue for each response so unrelated islands can stay out of it.

Install `vite@>=8.1.7` as a dev dependency for the facade, dev and build.
Vite serves the application assets. Remaining requests run through the
generated fetch handler, including any configured middleware.

The generated server entry itself has no HTTP-framework dependency: it
composes on the internal WinterCG layer (#1560 — the request scope, the
`(request, next) => Response` middleware chain, and the 404/405 method
policy). `hono` is an optional peer: the one adapter,
`@openelement/router/hono` (`createHonoAdapter`), mounts the entry's
WinterCG handler inside a consumer's own Hono app and is the only module
that resolves it. With Hono 5 or later installed, the returned app exposes the peer’s typed `fetch` method.

## Mount a generated server in Hono

After `oe build`, import the named handler from the request-time bundle.
It runs the configured `middleware.use` chain and accepts a single context
object. Forward both Hono arguments into that object to preserve environment
bindings and the host execution context.

```js
import { createHonoAdapter } from '@openelement/router/hono';
import { openElementHandler } from './dist/server/entry.js';

export default await createHonoAdapter((request, env, platform) =>
  openElementHandler(request, { env, platform }),
);
```

The default export of `entry.js` is an app object. Calling its `.fetch`
directly bypasses the outer fetch middleware. Existing three-argument Fetch
handlers can be passed directly to `createHonoAdapter`.

## Lifecycle CLI

Generated applications build and serve through the `openelement` bin this
package ships (`build` and `start` subcommands), or through the equivalent
tooling subpaths `@openelement/router/cli/build` and
`@openelement/router/cli/start`:

```bash
openelement build          # production build (SSG + client)
openelement start          # serve the verified public directory and request-time routes
openelement publish --check # verify dist-public/ before uploading it
```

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
mount from the explicit subpath:

```ts
import { createOpenElementNitroHandler } from '@openelement/router/nitro-mount';
```

## Server runtime subpath

The generated server entries import their request-time runtime from
`@openelement/router/server-runtime`: the generated-app factory
(`createGeneratedApp` — the WinterCG app, the request-scope accessor, the
composed handler exports, and the page-render bindings), the built-in
middleware (request-id, logger, CORS, secure headers), the response-header
channel with its commitment gate, the CSP auto-nonce, the page SSR renderer
seam, the action POST protocol, and the streaming pump. The logic lives in typecheckable
modules instead of codegen template strings, so it is directly unit-testable.

Applications never import this subpath directly — the entries the Vite
pipeline generates do. It is exported for type-aware tooling and for hosts
that assemble the same server seams by hand.

## Route Mode subpaths

Route Mode is consumable without Element or a renderer through three
subpaths.

```ts
import { URLPatternRouter } from '@openelement/router/router'; // route records + matching
// Browser navigation entry (compiled matcher + router instance):
import { createRouter } from '@openelement/router/router/client';
// WinterCG fetch middleware for Route Mode, and its method policy:
import { createRouteMiddleware } from '@openelement/router/http';
```

Import `createRequestContext()` from the package root. It works with Router
alone. Native component applications also install Element and Compiler.

## Authoring API

```tsx
import { defineIslandConfig, definePage } from '@openelement/router';
```

- `definePage(PageComponent, { route?, head?, renderIntent?, props?, error? })`
  attaches the page descriptor to a page component (a default-exported function
  component beside its `defineIslandConfig` sidecar, or a server function page's
  own component). The component owns the render program; the descriptor carries
  metadata plus the optional `props`/`error` projectors (pure context → props
  mappings) — there is no render function field and no render-scope data hooks.
- `defineIslandConfig({ tag, root, properties, ssr, dsd, hydrate })` declares
  the component's element facts for compiler admission and adapter scanning: the
  custom-element tag, its root, the declared property table, and the optional
  island delivery policy.
- `fail(status, data)` / `redirect(location)` / `notFound(message)` implement
  the action protocol; `isActionFailure()` is the duck-typed guard.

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
run builds through the `openelement` bin (or the equivalent
`@openelement/router/cli/build` subpath), so the runtime import
surface stays free of host dependencies.

## Install

```bash
npm install @openelement/router
```

The package root and Route Mode work with this installation. Native
applications using `@openelement/router/vite` also need Element and the
compiler. The Starter supplies both. When upgrading an existing Native
application, add the compiler to your development dependencies before
running dev or build.

```bash
npm install @openelement/element
npm install --save-dev @openelement/compiler "vite@>=8.1.7 <9"
```

### Upgrading from Alpha 20

Update the Native compiler, Element, Router and any precompiled UI packages
together. Keep the lockfile and deployable output of the last working build.
Check `npm ls @openelement/compiler @openelement/element vite` in the build
environment, then rebuild the application. An HTTP-only Lit app can omit
Compiler and Element when it imports neither package.

Upload new immutable assets before switching the HTML and server together.
Keep the previous assets available to open tabs through the rollback window.
Alpha 20 HTML references a stable client entry and an inline catalogue.
The new HTML selects islands on a hashed module. Serving one generation's
HTML with a different generation's entry can leave controls inactive.
To roll back, restore the old HTML, server and matching stable files together.
Test a cold visit, a cached revisit and an interaction in a tab opened
before the switch. Verify the form still submits with scripts disabled.

Note that the `./vite` and `./cli/*` tooling subpaths are **build-time**
modules — run builds through the Node-hosted `openelement` bin
(`openelement build`) or the Vite CLI.
For qualified request-time deployment targets, see [Nitro deploy mount](#nitro-deploy-mount).

## Explicit HTTP application

Install Router and Vite. An application can use an existing template library
without the Native compiler, Element or Hono. In `vite.config.ts`, declare
the request handler and an optional browser module.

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

In `app/server.ts`, export the same handler used by the Nitro mount.
A complete Response can carry a redirect, multiple cookies or a streaming body.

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

export default ({ req }: { req: Request }) =>
  routes(req, () => Promise.resolve(new Response(null, { status: 404 })));
```

For HTML, pass a `definePage` function to `createPageHandler` from
`@openelement/router/document` and register its return value as GET. The
loader can return data or a complete Response. Templates travel through
layouts as values. Your renderer receives the final view, resolved document
and request context and returns the HTML body. Include a module script for
`/client.js` on pages that need it. Omit the client option for server-only
applications.

Link the optional stylesheet with `<link rel="stylesheet" href="/style.css">`.
Vite resolves relative images from the CSS file. HTTP builds default to
`assetsInlineLimit: 0` so even small images get separate URLs. CSS and server
`?url` imports share Vite's `build.assetsDir`, including an empty string for
the output root. The link works without a browser entry. Keep generated
entry and asset names out of the public directory.
In development the browser entry connects to Vite. CSS edits can update
in place. A module edit can reload the page and reset unsaved form data.
When rendering an HTML GET throws, a development error document keeps that
connection available for the next edit. Returned Responses pass through.

Run `oe dev` for development, then `oe build` and `oe start` for production.
This entry uses explicit HTTP routes and ordinary document navigation. It
does not scan Native route files. Keep server source out of the Vite public
directory. Publish only `dist-public` as static assets.

### Mounting below the origin root

Set Vite `base: '/shop/'` to serve the application at `/shop/`. With
`oe dev` and `oe start`, a request to `/shop/quotes?item=1` reaches the
handler as `/quotes?item=1`. Keep prerender paths application-relative.
Use `import.meta.env.BASE_URL + 'style.css'` for links and prefix your own
form actions and redirects the same way. Client `?url` imports already include
the base. When mounting the generated handler yourself, strip the prefix
once and serve the public directory at that prefix.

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
import { createPageHandler } from '@openelement/router/document';
import editUrl from './edit.ts?url';

const edit = createPageHandler(editPage, {
  client: editUrl,
  render: renderDocument,
});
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
`speculation: 'headers'` in `openelement.config.ts`. SSG writes a shared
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

Use a host with Request and Response. No Hono installation is needed.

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
- Entry: `@openelement/router/document`
- Symbols: `createPageHandler`, `ReadableStream`

Run this module with Node.js 24.2+ and Router installed. It needs no Vite
plugin or Native renderer.

```js
import { definePage } from '@openelement/router';
import { createPageHandler } from '@openelement/router/document';
const page = definePage(() => '<main><h1>Quotes</h1>', {});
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
const url = new URL('https://example.org/quotes');
const response = await get(new Request(url), { url, params: {} });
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
- Symbols: `fail`, `definePage`, `data-open-region`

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
