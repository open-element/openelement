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
| `app/routes/404.tsx` | Dynamic 404 page for unmatched paths |
| `app/layout.tsx` | Optional root shell registered automatically as `app-layout` |

Static segments take precedence over parameters and parameters over catch-alls. Every page module default-exports its page component; a missing or near-miss default export fails with [`OE-ROUTE-001`](/errors/#OE-ROUTE-001). A page and an API route claiming the same path, or a `.tsx` and `.ts` file sharing a path, fail the build with [`OE-ROUTE-006`](/errors/#OE-ROUTE-006) instead of depending on filesystem order. Other underscore-prefixed files are private modules, not routes; historical names `_app`, `_404`, `_500` and `_middleware` fail with [`OE-MIGRATE-001`](/errors/#OE-MIGRATE-001) and name their replacements, and a historical `app/islands/` directory fails with [`OE-MIGRATE-002`](/errors/#OE-MIGRATE-002) (move components to `app/components/`). A `.ts` module in the route tree that exports HTTP methods (or has no default export) is treated as an API route, and one that exports no HTTP method fails with [`OE-ROUTE-003`](/errors/#OE-ROUTE-003); a `.tsx` module is a page.

## Static and request-time rendering

Routes are static by default: the build runs `loader` once, renders HTML and writes it to the output directory. Export `render = 'dynamic'` to recompute a page on every request:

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

Declare `render` locally in the route module (`export const render = 'dynamic'` or `'static'`). Re-exporting it from another module — including aliases such as `export { render as render } from './mode'` — fails the build with [`OE-ROUTE-010`](/errors/#OE-ROUTE-010) and a file location. Re-exporting `head` is supported; `export *` is not resolved as a `render` declaration.

A parameter route is static by default and must export `staticPaths()` returning an array of parameter objects, generating one page per entry. A missing `staticPaths` fails with [`OE-ROUTE-007`](/errors/#OE-ROUTE-007); duplicate parameter sets fail with [`OE-ROUTE-008`](/errors/#OE-ROUTE-008). If the parameter space cannot be enumerated at build time, export `render = 'dynamic'` and remove `staticPaths`; then `loader` runs for every GET.

A loader can `return redirect(...)` or `throw redirect(...)` and `throw notFound(...)` to short-circuit rendering. A GET loader returning a raw `301`/`302`/`303`/`307`/`308` `Response` also short-circuits after the same safe-`Location` check as `redirect()`; any other returned `Response` is passed through as loader data rather than short-circuited.

A static route may still export an `action`: GET is generated at build time and POST is handled at request time. The build therefore emits `dist/server/index.js` for such a hybrid page, and deploying only static files cannot process its form submission. A static page that exports `middleware` fails with [`OE-ROUTE-009`](/errors/#OE-ROUTE-009), because a hosted static file never enters the request chain.

## Loaders, actions and PageProps

`LoaderContext` (and `ActionContext`, which extends it) contains:

| Field | Type and meaning |
| --- | --- |
| `request` | The Web `Request`. |
| `url` | The public request `URL` (including a configured Vite `base`). |
| `params` | Matched route parameters, keyed by the bracket name. |
| `searchParams` | The request URL search parameters. |
| `env` | Host environment bindings passed to the fetch handler (for example Worker bindings); defaults to an empty object. |
| `platform` | Optional host execution context / platform object. |
| `locale` | The resolved locale for this render (the configured i18n locale, or `'en'` when none is configured). |
| `responseHeaders` | A mutable `Headers` channel merged into the final response. Set headers here instead of mutating a returned value. |

`ActionContext` additionally provides `formData: FormData`, the parsed submitted form body. `url` and `request.url` are the public request URLs, including a configured Vite `base`; route matching and `params` stay route-relative. For example, under `base: '/shop/'`, `/shop/items/42` matches `/items/:id` and the loader sees `url.pathname === '/shop/items/42'`.

```tsx
import type { LoaderContext } from '@openelement/router';

export function loader({ params, searchParams }: LoaderContext) {
  return { id: params.id, view: searchParams.get('view') ?? 'full' };
}
```

The page function reads four fields from `PageProps`: `data` from the loader, `actionData` from a failed action, `params` and `locale`. Generics are usually inferred with `PageProps<typeof loader>` or `PageProps<typeof loader, typeof action>`. The helper types `LoaderData<L>` and `ActionData<A>` extract those values: `LoaderData` removes any `Response` short-circuit from a loader's return type, and `ActionData` unwraps the payload of `fail(status, data)` (and unions the payloads of named actions). The root entry also re-exports the wire types `Loader`, `Action`, `ActionResult`, `ProblemDetails`, `ServerRouteContext` and `ServerRouteMetadata`.

A route may export `action` or `actions`, not both ([`OE-ROUTE-002`](/errors/#OE-ROUTE-002)). Named actions and forms are covered in [Forms](/guides/forms/).

## Layouts and head

`app/layout.tsx` is an optional root-shell convention: when present, it is registered automatically as the `app-layout` element, receives `currentPath` (as a property or attribute), and projects page content with `<slot>` when authored as an element layout, so navigation highlighting follows the current route. The showcase starter does not include `app/layout.tsx`; it instead uses a shared static `SiteShell` component imported by every page. Both the layout convention and a shared static shell are supported, and deleting `app/layout.tsx` falls back to the built-in document shell.

For an additional wrapper inside the page tree, place a `_layout.tsx` in a route directory; it default-exports a function receiving `children` as rendered HTML:

```tsx
// app/routes/posts/_layout.tsx
export default function PostsLayout({ children }: { children: string }) {
  return <section>{children}</section>;
}
```

A layout may export `middleware`; it is included only for request-time page handlers in its subtree (pages that export `render = 'dynamic'`), never for static pages served as files. When a layout throws, the parent `_error.tsx` handles it, not the boundary in the same directory.

Pages declare document metadata through `head`, either as a static object or as a function receiving the page context and returning the same `PageHead`:

```tsx
export const head = {
  title: 'About',
  description: 'About this site.',
  meta: [{ property: 'og:title', content: 'About' }],
};
```

A dynamic `head` function receives all seven fields of the page render context:

| Context field | Meaning |
| --- | --- |
| `params` | Matched route parameters. |
| `locale` | The resolved locale for the render. |
| `data` | Loader data, or `undefined` when no loader ran. |
| `actionData` | The failure payload from `fail(status, data)` on a 422 re-render, otherwise `undefined`. |
| `request` | The request `Request`, when rendering on request. |
| `route` | `{ path?: string; filePath?: string }` for the current route. |
| `meta` | Route metadata object supplied by the build. |

```tsx
import type { PageHead } from '@openelement/router';

export function head(context: {
  params: Record<string, string>;
  locale: string;
  data: { title: string } | undefined;
  actionData: unknown;
  request?: Request;
  route: { path?: string; filePath?: string };
  meta: Record<string, unknown>;
}): PageHead {
  return {
    title: context.data?.title ?? `Post ${context.params.id ?? ''}`,
    description: `Read this ${context.locale} article.`,
  };
}
```

`PageHead` fields:

| Field | Meaning |
| --- | --- |
| `lang` | BCP 47 document language for a page without configured i18n (for example `en` or `zh-CN`). Invalid tags fail head validation. |
| `title` | Document `<title>` text. |
| `description` | Document description metadata. |
| `meta` | An array of attribute records (`Record<string, string \| number \| boolean>`) emitted as `<meta>` entries. Attribute values are escaped. Route `meta` cannot set `http-equiv` values `refresh`, `content-security-policy`, `set-cookie` or `location`; use response headers or `redirect()` instead. |
| `canonical` | Canonical URL emitted as `<link rel="canonical" href="...">`. |
| `alternates` | An array of `{ href: string; hreflang?: string }` records emitted as `<link rel="alternate" hreflang="...">` entries in author order. |
| `structuredData` | An array of plain JSON-LD documents (`readonly Record<string, unknown>[]`). Each document is emitted as one `<script type="application/ld+json">` element. Only JSON data is accepted: functions, `undefined`, non-finite numbers, non-plain objects and cycles fail the render. |
| `dangerouslyHeadFragments` | An array of raw head fragment strings. Only top-level `<meta>`, `<link>` and `<style>` elements plus whitespace are allowed; scripts (including a well-formed `ld+json` string), event attributes and `meta refresh` are rejected. Prefer the structured fields above; `PageHead` has no `link` field. |

Site-wide structural head content belongs in `app/head.tsx`. The module default-exports an array of head entries — or a function returning one — where every entry carries exactly one of:

- `{ meta: { ... } }`: a `<meta>` element whose attribute values are strings.
- `{ link: { rel: '...', href: '...', ... } }`: a `<link>` element; `rel` and `href` are required, `href` is validated for safe URLs.
- `{ style: 'css text' }`: an inline `<style>` element with a non-empty CSS string (no scripts, `@import` or `javascript:` URLs).

The module is compiled into the app's module graph at build time, so it may import local helpers or `?inline` CSS, and must not use host APIs at runtime. Use `app/head.tsx` for structural content such as `{ meta: { name: 'color-scheme', content: 'light dark' } }`, preload hints, icons and feed links. Shared `title`, `description`, `lang`, `favicon`, `ogImage`, `stylesheets` and `scripts` belong in the `openElement({ head })` call in `vite.config.ts`; see [CLI, configuration and testing](/guides/cli-and-config/).

## API routes

A `.ts` file under `app/routes/api` is an API route. The simplest form default-exports a function returning a `Response`:

```ts
// app/routes/api/ping.ts
export default function ping() {
  return Response.json({ pong: true, route: '/api/ping' });
}
```

The default function receives one context object `{ request, params, env, platform }`. To handle methods separately, either export uppercase HTTP method functions (`GET`, `POST`, `PUT`, `PATCH`, `DELETE`, `HEAD`, `OPTIONS`) or default-export a method map `{ GET, POST }`. Each method handler receives `(request, { params, searchParams, url })` and may call the optional third `next` argument to delegate. `url` is the public request URL (including a configured Vite `base`), consistent with `request.url`, while matching keeps route-relative paths:

```ts
// app/routes/api/items/[id].ts
export default {
  GET: (_request: Request, { params }: { params: Record<string, string> }) =>
    Response.json({ id: params.id }),
  PUT: async (request: Request, { params }: { params: Record<string, string> }) =>
    Response.json({ id: params.id, updated: await request.json() }),
  DELETE: (_request: Request, { params }: { params: Record<string, string> }) =>
    new Response(null, { status: 204 }),
};
```

The named-export spelling works the same way:

```ts
// app/routes/api/items/index.ts
export function GET() {
  return Response.json({ items: [] });
}

export async function POST(request: Request) {
  const input = await request.json();
  return Response.json({ created: input }, { status: 201 });
}
```

A default function handles every HTTP method that reaches its path; the named or method-map forms dispatch per method. Unsupported methods return 405 with an `Allow` header, `HEAD` reuses `GET` and drops the body, and `OPTIONS` answers 204 with the allow list unless you declare an explicit `OPTIONS` handler. API writes use the same CSRF same-origin policy as page actions; see [Security](/guides/security/).

## Middleware and composed routes

Inside file routing there are two places for author middleware: global `app/middleware.ts`, and a `middleware` array exported by a route or `_layout.tsx`. Both use the WinterCG shape `(request, next) => Promise<Response>` and wrap in the order global, outer layout, inner layout, page, handler; returning a response without calling `next()` short-circuits. Route-level middleware is allowed only on request-time routes: a static page that exports `middleware` fails with [`OE-ROUTE-009`](/errors/#OE-ROUTE-009). Layout middleware follows the same effective rule: it only wraps request-time page handlers, so a subtree containing only static pages never runs it (and no error is raised for that layout).

```ts
// app/middleware.ts
import { securityHeaders } from '@openelement/router/middleware';

export default [securityHeaders()];
```

Outside file routing, `createRouteMiddleware` declares standard `Request`/`Response` routes in a plain fetch entry. It supports per-method handlers, 405 with `Allow`, HEAD/OPTIONS handling, per-record CSRF policy (`csrf: false` or a `CsrfOptions` object) and options `csrf`, `csrfForRoute`, `methodNotAllowed` and `deploymentBase`:

```ts
import { createRouteMiddleware } from '@openelement/router/http';

const routes = createRouteMiddleware([
  { path: '/quotes/:id', handlers: { GET: (_, { params }) => Response.json({ id: params.id }) } },
]);

export default (request: Request) =>
  routes(request, () => Promise.resolve(new Response(null, { status: 404 })));
```

This path does not use Router's file scan and fits explicit HTTP applications; a signed webhook can set `csrf: false` on its record and enforce its own credential check. `@openelement/router/middleware` also exports `composeMiddleware`, `cors`, `csp`, `securityHeaders`, `requestId` and `logger`, which compose in `app/middleware.ts`. See [Deployment and runtimes](/guides/deployment/) for explicit HTTP apps and [Security](/guides/security/) for CSRF exemptions.

## Error boundaries, 404 and redirects

`app/routes/**/_error.tsx` is the nearest error boundary. It default-exports a function receiving `ErrorBoundaryProps` (`{ status, error }`) and catches loader, action and render exceptions in its scope. The caught failure status is 500 for uncaught loader, action and render failures. Static builds use the same boundary, though a non-200 page still fails the build:

```tsx
// app/routes/_error.tsx
import type { ErrorBoundaryProps } from '@openelement/router';

export default function RouteError({ status }: ErrorBoundaryProps) {
  return <main><h1>Page unavailable ({status})</h1><p>Please try again later.</p></main>;
}
```

Boundaries match by directory; nested boundaries win over the root. When a layout throws, the parent boundary handles it; a throwing root layout or boundary falls back to the built-in 500 page. Missing or invalid `_error.tsx` defaults fail the build with [`OE-ROUTE-005`](/errors/#OE-ROUTE-005). `redirect()` and `notFound()` do not enter the boundary. On the JSON action channel (`x-openelement-action: true`), `fail()` answers with an `application/json` `{ type: 'failure', status, data }` body, while protocol errors (CSRF, unknown action, malformed body) and unhandled action errors answer `application/problem+json`; neither switches to an HTML error page.

When `app/routes/404.tsx` exists, unmatched paths render it with status 404; without the file, a built-in 404 page is used. The starter marks its 404 page dynamic so it renders at request time:

```tsx
// app/routes/404.tsx
export const head = { title: '404 — Page not found' };
export const render = 'dynamic';

export default function NotFoundPage() {
  return <main><h1>404</h1><p>No page matches this address.</p></main>;
}
```

`notFound(message)` throws a not-found signal that ends a request from a loader or action with a plain 404 status page showing the message; it does not enter `_error.tsx` and does not use a custom `404.tsx`.

## Response helpers

`@openelement/router` exports four response helpers used by loaders, actions and API handlers:

| Helper | Returns or throws | Behavior |
| --- | --- | --- |
| `redirect(location, status?)` | Returns a `Response` | Sets `Location` and an empty body. Status defaults to `302` and must be `301`, `302`, `303`, `307` or `308`. In a POST action every allowed 3xx becomes `303` (PRG). `location` must be a root-relative path starting with a single `/` (not `//host` or `/\host`) or an absolute `http`/`https` URL; control characters and other schemes are rejected. Both `return redirect(...)` and `throw redirect(...)` are supported. |
| `fail(status, data)` | Returns an `OpenElementActionFailure` | Expected-failure channel for actions: never thrown. `status` must be a 4xx (`400`–`499`), otherwise it throws `INVALID_FAIL_STATUS`. The page re-renders at that status and `data` becomes `actionData`; the JSON action channel receives `{ type: 'failure', status, data }`. |
| `notFound(message?)` | Throws `OpenElementNotFound` | Short-circuits a loader or action with a plain 404 status page showing `message` (default `Not Found`). It does not use `_error.tsx` or a custom `404.tsx`. |
| `json(data, init?)` | Returns a `Response` | Returns `Response.json(data, init)` with optional `ResponseInit` such as status or headers. Useful in API routes and custom handlers. |

```ts
import { fail, json, notFound, redirect } from '@openelement/router';

// In an action: validation failure or PRG redirect.
return fail(422, { error: 'Invalid quantity' });
return redirect('/items/42', 303);

// In a loader: short-circuit a missing record.
if (!record) notFound('Item not found');

// In an API route: a typed JSON response.
return json({ items: [] }, { status: 200 });
```

The library also exports the guards `isActionFailure`, `isOpenElementRedirect`, `isOpenElementNotFound` and the classifier `classifyActionResult` for hosts that inspect action outcomes themselves. When a redirect target comes from user input, validate it against your own allowlist; the helper checks target shape, not business intent.

## Inspecting routes and components

Run `oe explain <file-or-route> [--json]` to see whether a route or component is static or live, its generated tag, hydration strategy, driver and measured bytes. `oe doctor [--strict]` checks the project's configuration and health, and `oe cem` exports a Custom Elements Manifest for the live components. See [CLI, configuration and testing](/guides/cli-and-config/) for the full command reference, including the Beta 3 → Beta 4 migration (`oe migrate beta4`), and read the [FAQ](/guides/faq/) and [comparison](/guides/compare/) for the wider model.

For option signatures, see [Router API](/reference/router/); for forms and CSRF background, see [Forms](/guides/forms/) and [Security](/guides/security/).
