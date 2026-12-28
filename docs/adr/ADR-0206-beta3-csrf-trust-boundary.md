# ADR-0206: Beta 3 CSRF same-origin write policy and trusted proxy boundary

- Status: ACCEPTED
- Date: 2026-12-28

## Context

OpenElement applications accept browser form submissions and fetch calls that
carry ambient credentials (cookies, HTTP auth, network identity). Browsers do
not apply CORS preflight to ordinary HTML form posts, so an attacker page can
make the browser send a write request with the user's credentials. The
framework needs one fail-closed policy for those writes.

Beta 1/2 started with a floor on generated action POSTs only, accepted requests
with no `Origin` and no Fetch Metadata for compatibility, admitted some
`Origin: null` cases, and left custom API routes to the application. Beta 3
adds direct page actions, file-based `/api/*` routes and explicit HTTP routes
on the same WinterCG boundary. The old split leaves API writes unprotected and
its compatibility window is no longer acceptable as the default. Deployments
behind TLS-terminating proxies also need a declared way to reconstruct the
public origin without letting arbitrary clients forge forwarding headers.

## Decision

### One shared write policy

`packages/router/src/internal/router/csrf.ts` owns the decision
(`isCsrfAllowed`) and its RFC 9457 rejection (`csrfResponse`). Both write
surfaces use it:

- **Page actions** — the action runtime in
  `packages/router/src/vite/internal/server-runtime/action-runtime.ts` runs it
  before dispatching every non-safe page action request.
- **HTTP/API routes** — generated file API routes and explicit
  `createRouteMiddleware` records run it in
  `packages/router/src/internal/router/http-middleware.ts` after route and
  method resolution and before handlers run.

The safe methods `GET`, `HEAD` and `OPTIONS` (case-insensitive) always pass;
every other method is a write and needs the policy's evidence. Applications
must not put state-changing effects on safe methods.

### Decision order

1. `allowedOrigins` is validated first on every evaluation. Each entry must be
   a canonical `http`/`https` origin with no path, query, fragment or
   credentials. `*`, `null`, non-HTTP schemes and malformed values throw
   `OE_CSRF_INVALID_ALLOWED_ORIGIN`; invalid security configuration never
   silently degrades, even when the request method is safe.
2. The trusted set is the request URL's canonical `http`/`https` origin plus
   the validated `allowedOrigins`.
3. If `Origin` is present, it must parse as a bare canonical `http`/`https`
   origin in the trusted set. `Origin: null`, opaque origins, credentials,
   non-root paths, queries and fragments are rejected. An explicitly trusted
   allowed origin is admitted even when `Sec-Fetch-Site` is `cross-site`.
4. Without `Origin`, `Sec-Fetch-Site: cross-site` is rejected.
5. With a `Referer`, its origin must be in the trusted set and `Sec-Fetch-Site`
   must not be `same-site` (sibling subdomains are not same-origin).
6. With neither `Origin` nor `Referer`, only `Sec-Fetch-Site: same-origin` is
   accepted. Requests carrying neither `Origin`/`Referer` nor `same-origin`
   Fetch Metadata are rejected by default. Command-line tools and token-only
   scripts must send an explicitly trusted `Origin` or use a route exemption;
   they do not pass merely by omitting browser headers.

The policy never reads `X-Forwarded-*` or `Forwarded` itself.

### Configuration, exemptions and precedence

- Framework option: `openElement({ csrf: { allowedOrigins: [...] } })` supplies
  additional trusted origins for page actions and generated route policy.
  `csrf: false` disables the floor for the application's write entries.
- Request env: `OPEN_ELEMENT_CSRF_ALLOWED_ORIGINS` (an array on the request env
  binding) appends deploy-time trusted origins for generated actions and API
  routes. `OPEN_ELEMENT_DISABLE_CSRF=1` disables the floor for generated page
  actions and generated API routes and is intended only for test/dev
  environments; a value that reaches production silently removes the
  protection. Explicit `createRouteMiddleware` records do not read this request
  env and use their own `csrf: false` exemption.
- Explicit HTTP routes: `record.csrf` wins over `options.csrfForRoute(...)`,
  then `options.csrf`, then the default policy. A winning `false` exempts that
  route; the application must then verify its own credentials/signature. The
  generated router uses `csrfForRoute` for its API records.
- `middleware.corsOrigin` is a CORS allowlist, not a CSRF control. Routes or
  handlers that bypass `createRouteMiddleware` (a raw Hono/fetch handler, an
  application-owned Nitro route, a non-Router host) own their write protection
  unless they call the shared middleware/policy.

### Rejection channels

A rejected page action answers `403` plain text (`Forbidden`) on the native
form channel and `403 application/problem+json` on the fetch action channel
(`x-openelement-action: true`). A rejected HTTP/API route answers `403
application/problem+json` with `Cache-Control: no-store`. CSRF rejections are
checked before handlers run and must not be turned into HTML error pages on
the fetch channel.

### Trusted proxy and deployment boundary

`Request.url` is the only origin input. On `oe start`, two operator
declarations shape the Node bridge:

- `OPEN_ELEMENT_PUBLIC_ORIGIN` states the public origin the browser sees; it is
  used verbatim, and an unparseable value is warned about rather than silently
  replaced.
- Only the exact value `OPEN_ELEMENT_TRUST_PROXY=1` allows the Node bridge to
  trust `Forwarded` / `X-Forwarded-*` when forming that origin. Never enable
  it on a directly exposed port.

Workers, containers and custom hosts must construct the `Request` with the real
public origin at the trusted boundary; they must not forward untrusted
forwarding headers into an application middleware that then performs the CSRF
check. The policy does not infer trusted proxies from headers.

### Evidence

Policy and integration tests live in
`packages/router/__tests__/beta3-csrf.test.ts`,
`packages/router/__tests__/beta3-csrf-policy.test.ts`,
`packages/router/__tests__/server-runtime-action-runtime.test.ts`,
`packages/router/__tests__/production-route-ownership.test.ts` and the HTTP
app/middleware tests. The user-facing contract is
`www/beta3/content/guides/security.md`; the control index is
`docs/architecture/security-baseline-matrix.md`.

## Residual risks and exclusions

- `csrf: false`, a route `csrf: false` exemption and
  `OPEN_ELEMENT_DISABLE_CSRF=1` (generated page actions and generated API
  routes only; explicit `createRouteMiddleware` records need their own
  `csrf: false`) deliberately remove the check. Each exempted write must verify
  its own signature/token, and the env switch must not remain in production.
- Raw application-owned HTTP handlers outside Router's route middleware do not
  inherit this policy; they are application-owned trust boundaries.
- Safe methods are not protected. A state-changing `GET` is a design defect,
  not a CSRF bypass the policy attempts to guess.
- The policy authenticates the request origin, not the user or a session, and
  does not defend against XSS on the trusted origin, stolen bearer tokens, a
  compromised trusted partner origin, or a host that accepts an
  attacker-controlled `Host` header (DNS rebinding). Deployments must protect
  the trusted origin and configure the host boundary correctly.
- There is no framework session or per-request CSRF token channel. Cookie
  attributes, session transport and stateful anti-CSRF tokens belong to the
  authentication/provider layer.
- `Origin: null` is deliberately rejected and cannot be added through
  `allowedOrigins`; a sandboxed/opaque-origin client needs an explicit
  application-owned exemption and its own verification.
- Adding a broad origin to `allowedOrigins` or
  `OPEN_ELEMENT_CSRF_ALLOWED_ORIGINS` trusts every context on that origin; keep
  the list minimal and exact.

## Alternatives considered

- **Rely only on `SameSite` cookies.** Not every deployment uses cookies, and
  same-site is broader than same-origin; the framework cannot set the
  application's auth attributes.
- **Client-visible anti-CSRF token / double-submit cookie.** Requires a
  stateful token channel across native forms, static pages and fetch actions,
  and changes the author contract; the chosen policy is stateless and
  origin/header based.
- **Keep the Beta 2 compatibility allowance for missing `Origin` and Fetch
  Metadata.** Convenient for scripts, but admits browser-shaped requests that
  omit those headers and leaves API routes application-owned. Beta 3 chooses
  default-deny with explicit trusted origins or route exemptions.
- **Trust forwarding headers whenever present.** Lets clients forge the origin
  on directly exposed ports; proxy trust must be an explicit deployment
  declaration.

## Consequences

- Every non-safe page action and generated API route request needs a
  same-origin-or-trusted origin or Fetch Metadata evidence; browser same-origin
  submissions work without a token, and cross-origin partners must be listed.
- Scripts and non-browser clients need an explicit `Origin` or an application
  exemption; this is a deliberate behavior change from Beta 2.
- Behind TLS termination, `oe start` operators must set
  `OPEN_ELEMENT_PUBLIC_ORIGIN` (and `OPEN_ELEMENT_TRUST_PROXY=1` only behind a
  controlled proxy), or the host must supply the public-origin `Request`.
- Applications with explicit HTTP routes or non-Router hosts must use
  `createRouteMiddleware` or implement equivalent write protection themselves.
- The security documentation and baseline matrix must describe this shared
  policy, its opt-outs and its residual risks rather than the retired
  action-only floor.

## References

- [Beta 3 directory and routing specification](../spec/01-directory-and-routing.md)
- [Beta 3 locked specification](../architecture/beta3-spec.md)
- [Security and release engineering](../architecture/security-and-release-engineering.md)
- [Security baseline matrix](../architecture/security-baseline-matrix.md)
- [Beta 3 three-package topology](./ADR-0205-beta3-three-package-topology.md)
- [Document seam and submission tuple](./ADR-0153-beta2-2-document-seam-and-submission-tuple.md)
