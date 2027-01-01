---
title: 'Security'
lede: 'Default same-origin write protection, trusted proxies and explicit exemptions, the HTML trust boundary, and where CSP and security headers belong.'
---

## Default write protection

Page actions and every unsafe API route method use the same origin policy. Safe `GET`, `HEAD` and `OPTIONS` always pass. Whenever the policy is evaluated it validates `csrf.allowedOrigins` first (a malformed entry throws [`OE_CSRF_INVALID_ALLOWED_ORIGIN`](/errors/#OE_CSRF_INVALID_ALLOWED_ORIGIN) instead of silently weakening the rule), then applies these four steps to every other method in order:

1. If `Origin` is present, it must be a canonical `http` or `https` origin and match the request URL's origin or an explicitly trusted origin. `Origin: null`, opaque schemes, and origins carrying credentials or a path are rejected. An explicit trusted origin from `allowedOrigins` is accepted even when `Sec-Fetch-Site` says `cross-site`.
2. Without `Origin`, `Sec-Fetch-Site: cross-site` is rejected immediately.
3. With a `Referer`, its origin must be trusted and `Sec-Fetch-Site` must not be `same-site`, which blocks forged requests between sibling subdomains.
4. With neither `Origin` nor `Referer`, only `Sec-Fetch-Site: same-origin` is allowed. Command-line tools and token-only scripts that send no browser headers are rejected unless they send a trusted origin or a route is exempted.

A rejected native form submission receives a 403 text response; the JSON action channel (`x-openelement-action: true`) receives 403 `application/problem+json`; an explicit `createRouteMiddleware` route receives 403 `application/problem+json` (RFC 9457). The policy itself never reads `X-Forwarded-*` or `Forwarded`; only a deployment layer that explicitly declares a trusted proxy may normalize the request URL first.

Configure trusted origins in framework options: `openElement({ csrf: { allowedOrigins: ['https://partner.example'] } })`. Every entry must be a scheme, host and optional port with no path, query, fragment or credentials; `*`, `null`, non-http(s) schemes and paths fail with [`OE_CSRF_INVALID_ALLOWED_ORIGIN`](/errors/#OE_CSRF_INVALID_ALLOWED_ORIGIN) the first time the CSRF policy is evaluated (a write or API request, not at build time), rather than silently loosening the check. The error is fail-closed and names the invalid value.

`csrf: false` disables the floor for the application's generated writes; `OPEN_ELEMENT_DISABLE_CSRF=1` in the request env disables it for generated page actions and generated API routes only. Explicit `createRouteMiddleware` routes do not read the request env and need their own `csrf: false` exemption. Use either opt-out only when the application verifies credentials on every write entry itself. Framework options such as `csrf` live in the single `openElement({ ... })` call in `vite.config.ts`.

To exempt a single webhook, use an explicit HTTP entry built with `createRouteMiddleware` and set `csrf: false` on that record, letting the handler verify its own signature or token:

```ts
import { createRouteMiddleware } from '@openelement/router/http';

const routes = createRouteMiddleware([
  {
    path: '/webhooks/payment',
    csrf: false,
    handlers: {
      POST: async (request) => {
        if (!(await verifySignature(request))) return new Response('Forbidden', { status: 403 });
        return new Response(null, { status: 204 });
      },
    },
  },
]);
```

Precedence is the record's `csrf` first, then a `csrfForRoute` callback, then the middleware-level `options.csrf`, and finally the default policy. File-based `/api` routes have no per-route exemption field; turning the floor off for them means the global option above. A signed webhook therefore fits best in an explicit route or a separate entry. See [Deployment and runtimes](/guides/deployment/) for mounting explicit HTTP routes.

## Trusted origins, proxies and deployment

The CSRF decision compares the origin of the `Request` URL the server receives. When TLS ends at a reverse proxy, a Node server may see `http://` while the browser used `https://`. Deploying with `oe start` gives you two explicit switches:

```sh
OPEN_ELEMENT_PUBLIC_ORIGIN=https://app.example.com \
OPEN_ELEMENT_TRUST_PROXY=1 \
npm start
```

- `OPEN_ELEMENT_PUBLIC_ORIGIN` states the bare origin the browser actually uses (scheme, host and optional port only; path, query, fragment and credentials are rejected with a warning and ignored). It wins over every forwarded header.
- `OPEN_ELEMENT_TRUST_PROXY=1` asserts that only a controlled proxy can reach the port, which allows the Node bridge to trust RFC 7239 `Forwarded` (rightmost hop) and `X-Forwarded-Proto` / `X-Forwarded-Host`. Only the exact value `1` enables it; `0` disables it and other values are ignored with a warning. If `Forwarded` and `X-Forwarded-*` disagree, or a forwarded protocol/host is malformed, the bridge fails closed with 400 instead of guessing.

Never enable proxy trust on a directly exposed port, or clients can forge those headers. On Workers, containers or a custom host, construct the `Request` with the real public origin at the host boundary rather than parsing forwarding headers inside application middleware and handing that to the CSRF check.

A generated server also accepts `OPEN_ELEMENT_CSRF_ALLOWED_ORIGINS` as an array on the request env binding for origins added at deploy time. Treat it like the configured allowlist: exact canonical origins only; a malformed entry throws [`OE_CSRF_INVALID_ALLOWED_ORIGIN`](/errors/#OE_CSRF_INVALID_ALLOWED_ORIGIN).

## HTML, MDX and URL trust boundaries

Ordinary JSX text and attributes are escaped, so business data can be written directly. When you need to output HTML that has already been reviewed, the only channel is `trustedHtml()` plus an `innerHTML` sink carrying the literal `trustedHtml` marker:

```tsx
// app/components/reviewed-note.tsx
import type { TrustedHtml } from '@openelement/element';

export default function ReviewedNote(props: { body: TrustedHtml }) {
  return <section innerHTML={props.body} trustedHtml></section>;
}
```

The caller marks the value explicitly with `trustedHtml()` and passes it through a `TrustedHtml`-typed prop. A plain string or an `innerHTML` without the marker is rejected at compile time or render time; a forged `{ html: '…' }` object fails the runtime identity check ([`OE_UNTRUSTED_HTML_SINK`](/errors/#OE_UNTRUSTED_HTML_SINK)). `trustedHtml()` means "the caller reviewed this", not "this is sanitized": run user input, CMS rich text and third-party HTML through a reliable sanitizer at your own boundary before branding it. The brand does not survive JSON serialization, so re-evaluate content after it crosses a cache or process boundary.

Oros MDX is trusted content too: `.mdx` modules execute at build time with the privileges of the Node process, so enable MDX only when every author and imported module is trusted. Do not execute user submissions as MDX or Markdown modules. Page `head` accepts structured `lang`, `title`, `description`, `meta`, `canonical`, `alternates` and `structuredData` fields; `structuredData` must be plain JSON data, and `PageHead` has no raw `link` field. `dangerouslyHeadFragments` still allows only top-level `<meta>`, `<link>` and `<style>` fragments and rejects scripts (including JSON-LD script tags), event attributes and `meta refresh`; use the typed `structuredData` channel for JSON-LD. Site-wide structural head entries belong in `app/head.tsx` through its validated `{ meta }`, `{ link }` and `{ style }` records.

URLs also have two checks. Literal `javascript:` and `vbscript:` URLs are rejected at compile time; dynamically built `href`, `src` or `action` values are checked at the render boundary ([`OE_UNSAFE_URL_SINK`](/errors/#OE_UNSAFE_URL_SINK)). `redirect()` and 3xx redirect `Response`s allow only a root-relative path starting with a single `/` (not `//host` or `/\host`) or an absolute `http:`/`https:` URL; control characters and all other schemes (`javascript:`, `data:`, `file:`, `mailto:`, ...) are rejected. That still does not decide whether a business redirect is appropriate: validate `?next=` parameters and stored targets against an allowlist, or an open redirect remains.

## CSP and security headers

Request-time responses pass through built-in middleware. By default the app sets 11 baseline headers — `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-origin`, `Origin-Agent-Cluster: ?1`, `Referrer-Policy: no-referrer`, `Strict-Transport-Security: max-age=15552000; includeSubDomains`, `X-Content-Type-Options: nosniff`, `X-DNS-Prefetch-Control: off`, `X-Download-Options: noopen`, `X-Frame-Options: SAMEORIGIN`, `X-Permitted-Cross-Domain-Policies: none` and `X-XSS-Protection: 0` — and removes `X-Powered-By`. A header already set downstream is not overwritten. The switches live under `middleware` in `openElement()`: `securityHeaders: false` disables the baseline, `csp: { policy, nonce, reportOnly }` configures CSP, `corsOrigin` configures CORS, and `use` lists additional middleware modules.

To add a CSP or customize headers, compose the official middleware in `app/middleware.ts`; this file coexists with framework options in `vite.config.ts`:

```ts
// app/middleware.ts
import { csp, securityHeaders } from '@openelement/router/middleware';

export default [
  securityHeaders({ headers: { 'X-Frame-Options': 'SAMEORIGIN' } }),
  csp("default-src 'self'; script-src 'self'; style-src 'self'"),
];
```

`securityHeaders()` is a separate composable middleware with its own three defaults (`X-Content-Type-Options: nosniff`, `Referrer-Policy: strict-origin-when-cross-origin` and `X-Frame-Options: DENY`); it never overwrites an existing downstream header and accepts `false` to disable one. It does not replace the built-in baseline unless you install it. `csp()` accepts a string or a directive object, `reportOnly`, `overwrite` and a per-request `nonce` (a fixed token or a resolver function). `composeMiddleware`, `cors`, `requestId` and `logger` are also available from the same entry.

In production, `oe start` and `oe start --mode=preview` serve static GETs through the static-dispatch path before the request-time app, so static pages bypass `app/middleware.ts` and the built-in headers. Static GET/HEAD responses still carry `Content-Type`, `Cache-Control`, `X-Content-Type-Options: nosniff` and `Referrer-Policy: strict-origin-when-cross-origin`; the other nine baseline headers and CSP header are not applied. Do not treat `_layout.tsx` middleware as an authorization boundary for static pages or static-page POST actions: layout middleware wraps only request-time pages, while prebuilt static GETs bypass it and a static route's POST action does not inherit it. Put authentication in a dynamic route's loader/action or at the host. In dev, and on a server-first deployment that sends static-page GETs through the generated app, global `app/middleware.ts` and the built-in headers run around page handlers; route-level `middleware` exports remain rejected on static routes ([`OE-ROUTE-009`](/errors/#OE-ROUTE-009)).

A purely static deployment needs response headers at the host layer, such as a Cloudflare Pages or Netlify `_headers` file, or a shared nginx configuration. You can also have the build write `<meta http-equiv="Content-Security-Policy">` into static pages by setting `middleware.csp.policy` in `openElement()` in `vite.config.ts`. The `<meta>` form cannot carry `frame-ancestors`, `report-uri`, `report-to` or `sandbox`, so static output with those directives or with `reportOnly: true` fails with [`OE_SSG_CSP_META_UNSUPPORTED`](/errors/#OE_SSG_CSP_META_UNSUPPORTED). `nonce` only works on request-time responses; a static build emits a policy without a nonce and warns. For a static site, prefer full policy headers, including `frame-ancestors`, at the host. Compiled islands can keep DSD styles as external stylesheet links rather than inline `<style>`, so a strict `style-src 'self'` policy needs no inline-style allowance; see [DSD first-paint inlining](/guides/styling/#dsd-first-paint-inlining).
