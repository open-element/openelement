---
title: 'API Routes'
lede: 'API routes use platform request and response primitives. Keep route handlers explicit, typed, and close to the app boundary.'
order: 60
section: 'Core'
---

## Request boundary

Files under `api/` in the routes directory handle Web `Request` and `Response` objects. They run on the server and are never prerendered. In the local Alpha19 candidate, an API-only app needs no placeholder page. Its static page list is empty, so deploy the server entry to serve the endpoints.

## Handler shape

An API route default-exports either a function `(ctx) => Response` receiving `{ request, params, env, platform }` (once its path is selected, every method reaches the function), or method-keyed WinterCG handlers `{ GET: (request, context) => Response, ... }` — the `HttpRouteRecord` shape from `@openelement/router/http`, dispatched with 405/`Allow` semantics and a `context` of `{ params, searchParams, url }`. Keep input parsing, validation, and response serialization visible in the route.

**Alpha18 route precedence advisory.** When `api/new.ts` exports `{ GET: ... }` and `api/[id].ts` exports a function, `GET /api/new` can reach the dynamic function, and `POST /api/new` can return 200 instead of 405. Until a fixed release is available, use method objects for both overlapping routes and list the methods each route accepts. With both objects exposing only `GET`, Alpha18 returns the static response for `GET /api/new` and 405 with `Allow: GET, HEAD` for `POST /api/new`. This workaround changes the dynamic route's accepted methods, so explicitly include every method it needs. The correction is in the local Alpha19 candidate; it is not yet a published fix.

### app/routes/api/hello.ts

```ts
// Files under an api/ directory are API routes. Default-export a
// function (ctx) => Response (handles every method after path selection) or method-keyed
// WinterCG handlers (dispatched with 405/Allow semantics).
export default function hello(ctx: {
  request: Request;
  params: Record<string, string>;
  env: Record<string, string | undefined>;
  platform?: unknown;
}) {
  const url = new URL(ctx.request.url);
  return Response.json({ hello: url.searchParams.get('name') ?? 'world' });
}
```

### app/routes/api/items/[id].ts

```ts
// Method-keyed handlers: one entry per method; unsupported methods
// answer 405 with an Allow header. Handlers may also be arrays
// (onion chain, like HttpRouteRecord in @openelement/router/http).
export default {
  GET: (_request: Request, context: { params: Record<string, string> }) =>
    Response.json({ id: context.params.id }),
  POST: async (request: Request, context: { params: Record<string, string> }) =>
    Response.json({ id: context.params.id, saved: await request.json() }, { status: 201 }),
};
```

The same default-export contract applies at every depth: `app/routes/api/items/[id].ts` serves `/api/items/:id` with `params` populated from the path.

## See also

- [Routing and Data](/guide/routing-and-data) — the page-side contract these handlers sit beside.
- [Security](/guide/security) — CSRF, CORS and CSP defaults around custom routes.
- [Testing](/guide/testing) — calling handlers directly from `npm test`.
