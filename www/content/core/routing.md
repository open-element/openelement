---
title: 'Routing'
lede: 'File paths define URLs and named exports define data and rendering: routes, loaders, actions, layouts, API endpoints and error boundaries.'
---

## File routes

Files under `app/routes` are routes. Square brackets in a path mark parameters, and files starting with an underscore have special roles:

| File | URL or role |
| --- | --- |
| `app/routes/index.tsx` | `/` |
| `app/routes/posts/[id].tsx` | `/posts/:id`; `params.id` is the path segment |
| `app/routes/docs/[...path].tsx` | `/docs/...`; `params.path` matches the rest of the path |
| `app/routes/api/ping.ts` | API route, described below |
| `app/routes/_layout.tsx` | Layout that wraps the subtree of its directory |
| `app/routes/**/_error.tsx` | Nearest error boundary |

Static segments take precedence over parameters and parameters over catch-alls. A page and an API route claiming the same path, or a `.tsx` and `.ts` file sharing a path, fail the build with `OE-ROUTE-006` instead of depending on filesystem order. Other underscore-prefixed files are private modules, not routes; historical names `_app`, `_404`, `_500` and `_middleware` fail with `OE-MIGRATE-001` and name their replacements.

## Static and request-time rendering

Routes are static by default: the build runs `loader` once, renders HTML and writes it to the output directory. Export `render = 'dynamic'` to recompute a page on every request:

Declare `render` locally in the route module (`export const render = 'dynamic'` or `'static'`). Re-exporting it from another module — including aliases such as `export { render as render } from './mode'` — fails the build with `OE-ROUTE-010` and a file location. Re-exporting `head` is still supported; `export *` is not resolved as a `render` declaration.

```tsx
// app/routes/posts/[id].tsx
import type { LoaderContext, PageProps } from '@openelement/router';
export function staticPaths() {
  return [{ id: 'one' }, { id: 'two' }];
}
export function loader({ params }: LoaderContext) {
  return { id: params.id, title: `Article ${params.id}` };
}
export default function Post({ data }: PageProps<typeof loader>) {
  return <main><h1>{data.title}</h1></main>;
}
```

A parameter route is static by default and must export `staticPaths()` returning an array of parameter objects, generating one page per entry. A missing `staticPaths` fails with `OE-ROUTE-007`; duplicate parameter sets fail with `OE-ROUTE-008`. If the parameter space cannot be enumerated at build time, export `render = 'dynamic'`, remove `staticPaths`, and `loader` runs for every GET. A loader can `return redirect(...)` or `throw redirect(...)` and `throw notFound(...)` to short-circuit rendering. A GET loader returning a raw `301`/`302`/`303`/`307`/`308` `Response` also short-circuits after the same safe-`Location` check as `redirect()`; any other returned `Response` is passed through as loader data rather than short-circuited. A static route may still export an `action`: GET is generated at build time and POST is handled at request time, so a form requires deploying `dist/server/` or another request-time entry.

## Loaders, actions and PageProps

The server route context contains `request`, `url`, `params`, `searchParams`, `env`, `platform`, `locale` and a writable `responseHeaders`; an action also receives `formData`. Import the common types from the Router root:

`url` and `request.url` are the public request URLs, including a configured Vite `base`; route matching and `params` stay route-relative. For example, under `base: '/shop/'`, `/shop/items/42` matches `/items/:id` and the loader sees `url.pathname === '/shop/items/42'`.

```tsx
import type { LoaderContext } from '@openelement/router';
export function loader({ params, searchParams }: LoaderContext) {
  return { id: params.id, view: searchParams.get('view') ?? 'full' };
}
```

The page function reads four fields from `PageProps`: `data` from the loader, `actionData` from a failed action, `params` and `locale`. Generics are usually inferred with `PageProps<typeof loader>` or `PageProps<typeof loader, typeof action>`. A route may export `action` or `actions`, not both (`OE-ROUTE-002`); named actions and forms are covered in [Forms](/guides/forms/).

## Layouts and head

`app/layout.tsx` is the shell shared by every page and is registered automatically. The starter writes it as an element with a `currentPath` property and a `<slot>` that projects page content, so navigation highlighting follows the current route. For an additional wrapper inside the page tree, place a `_layout.tsx` in a route directory; it default-exports a function receiving `children`:

```tsx
// app/routes/posts/_layout.tsx
export default function PostsLayout({ children }: { children: string }) {
  return <section>{children}</section>;
}
```

A layout may export `middleware`; it is included only for request-time page handlers in its subtree (pages that export `render = 'dynamic'`), never for static pages served as files. When a layout throws, the parent `_error.tsx` handles it, not the boundary in the same directory. Deleting `app/layout.tsx` is supported and the framework falls back to the built-in document shell.

Pages declare document metadata through `head`, either as a static object or as a function receiving the page context (`params`, `locale`, `data`, `actionData`, `request`, `route`, `meta`) and returning the same `PageHead`:

```tsx
export const head = {
  title: 'About', description: 'About this site.',
  meta: [{ property: 'og:title', content: 'About' }],
};
```

`PageHead` accepts `title`, `description`, `lang`, `canonical`, `alternates`, `meta` and `structuredData`. Site-wide structural entries belong in `app/head.tsx`, which default-exports an array of `{ meta }`, `{ link }` and `{ style }` records (or a function returning one); `title`, `description` and `favicon` can also live under `head` in `openelement.config.ts`. `structuredData` accepts plain JSON only, not HTML strings.

## API routes

A `.ts` file under `app/routes/api` is an API route. The simplest form default-exports a function returning a `Response`:

```ts
// app/routes/api/ping.ts
export default function ping() {
  return Response.json({ pong: true, route: '/api/ping' });
}
```

The default function receives `{ request, params, env, platform }`. To handle methods separately, export uppercase HTTP methods (for example `export function GET(request)`) or default-export a method map `{ GET, POST }`; each method receives `(request, { params, searchParams, url })`. `url` is the public request URL (including a configured Vite `base`), consistent with `request.url`, while matching keeps route-relative paths:

```ts
// app/routes/api/items/[id].ts
export default {
  GET: (_request: Request, { params }: { params: Record<string, string> }) =>
    Response.json({ id: params.id }),
};
```

Unsupported methods return 405 with `Allow`, `HEAD` reuses `GET` and drops the body, and `OPTIONS` returns the allow list. API writes use the same CSRF same-origin policy as page actions; see [Security](/guides/security/).

## Middleware and composed routes

Inside file routing there are two places for author middleware: global `app/middleware.ts`, and a `middleware` array exported by a route or `_layout.tsx`. Both use the WinterCG shape `(request, next) => Promise<Response>` and wrap in the order global, outer layout, inner layout, page, handler; returning a response without calling `next()` short-circuits. Route-level middleware is allowed only on request-time routes: a static page that exports `middleware` fails with `OE-ROUTE-009`, because a hosted static file never enters the request chain. Layout middleware follows the same effective rule: it only wraps request-time page handlers, so a subtree containing only static pages never runs it (and no error is raised for that layout).

```ts
// app/middleware.ts
import { securityHeaders } from '@openelement/router/middleware';
export default [securityHeaders()];
```

Outside file routing, `createRouteMiddleware` declares standard `Request`/`Response` routes in a plain fetch entry. It supports per-method handlers, 405 with `Allow`, and per-record CSRF policy:

```ts
import { createRouteMiddleware } from '@openelement/router/http';
const routes = createRouteMiddleware([
  { path: '/quotes/:id', handlers: { GET: (_, { params }) => Response.json({ id: params.id }) } },
]);
export default (request: Request) =>
  routes(request, () => Promise.resolve(new Response(null, { status: 404 })));
```

This path does not use Router's file scan and fits explicit HTTP applications; a signed webhook can set `csrf: false` on its record and enforce its own credential check. `@openelement/router/middleware` also exports `composeMiddleware`, `cors`, `csp`, `securityHeaders`, `requestId` and `logger`, which compose in `app/middleware.ts`.

## Error boundaries, 404 and redirects

`app/routes/**/_error.tsx` is the nearest error boundary. It default-exports a function receiving `{ status, error }` and catches loader, action and render exceptions in its scope; static builds use the same boundary, though a non-200 page still fails the build:

```tsx
// app/routes/_error.tsx
import type { ErrorBoundaryProps } from '@openelement/router';
export default function RouteError({ status }: ErrorBoundaryProps) {
  return <main><h1>Page unavailable ({status})</h1><p>Please try again later.</p></main>;
}
```

Boundaries match by directory; nested boundaries win over the root. `redirect()` and `notFound()` do not enter the boundary. On the JSON action channel (`x-openelement-action: true`), `fail()` answers with an `application/json` `{ type: 'failure', status, data }` body, while protocol errors (CSRF, unknown action, malformed body) and unhandled action errors answer `application/problem+json`; neither switches to an HTML error page. A throwing boundary or a failing root layout falls back to the built-in 500 page. When `app/routes/404.tsx` exists, unmatched paths render it with status 404; without the file, a built-in 404 page is used:

```tsx
// app/routes/404.tsx
export const head = { title: '404 — Page not found' };
export const render = 'dynamic';
export default function NotFoundPage() {
  return <main><h1>404</h1><p>No page matches this address.</p></main>;
}
```

`notFound(message)` ends a request from a loader or action with a plain 404 status page showing the message; it does not enter `_error.tsx` and does not use a custom `404.tsx`. `redirect(location, status)` can be returned or thrown, and only statuses 301, 302, 303, 307 and 308 are allowed; any 3xx from a POST action becomes 303. The target must be a root-relative path starting with a single `/` (not `//host` or `/\host`) or an absolute `http`/`https` URL; control characters and other URL schemes are rejected. When the target comes from user input, validate it in your own code to avoid an open redirect.

For option signatures, see [Router API](/reference/router/); for forms and CSRF background, see [Forms](/guides/forms/) and [Security](/guides/security/).
