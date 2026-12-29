---
status: active
topic: Security and release engineering
summary: Delegated generic checks, the OpenElement-specific test layers and the release evidence rules.
---

# Security and release engineering

Generic checks are delegated directly to mature tools: gitleaks, CodeQL, dependency review, actionlint, zizmor, oxfmt formatting, oxlint linting, `tsc` typechecking, and Markdown lint. OpenElement-specific tests remain only for Element/Router semantics, package artifacts, browser/server graphs, and release state.

Executable specifications live in explicit fixtures, not in `tools/`. Source fixtures diagnose development regressions; release admission accepts only packed or published consumers installed outside the workspace. Test layers stay separate: vitest owns pure semantics and the Router’s Node HTTP contracts, vitest browser mode with the Playwright provider owns compiled Custom Element browser conformance — Chromium-only on the PR layer, the full Chromium/Firefox/WebKit matrix on the release train — and Playwright owns document/application E2E.

A release is bound to one exact candidate SHA on `main`: `dispatch-guard` requires `refs/heads/main` and checked-out `HEAD == github.sha`, `qualification-guard` requires a successful full qualification for that same SHA (an `autoflow-ci.yml` `workflow_dispatch` run whose nine full-qualification jobs all succeeded), `release-gate` runs the root `gate:release` on that checkout, and the `release` job packs and verifies the artifacts (digest-bound surface, publint/attw checks), publishes with npm Trusted Publishing/OIDC and provenance, and uploads a success receipt. Only a manual `workflow_dispatch` with an explicit `operation` and maintainer environment approval publishes; no push, merge or required-CI success does. `repoint` is environment-approved tag-only repair and does not require full-qualification evidence. The Beta1 tools reduction retired the same-SHA `ci-evidence` job, registry preflight/sync, `version-bump`, and automatic GitHub Release creation; [ADR-0204](../adr/ADR-0204-beta1-lean-release-and-qualification-trust.md) records the reduced trust model: the `qualification-guard`, the `check-release-consistency` guard in `pnpm check`/the release gate, the committed release ledger (`docs/release/release-state.json`) refreshed by the owner-run read-back (`tools/release/sync-registry-state.ts`, read-only npm dist-tag queries) with `www/content/releases.json` generated from it, and GitHub tag/Release as manual owner follow-ups, and partial failed publishes diagnosed from job logs rather than an artifact. Required CI, human review, the same-SHA full qualification, the release gate, Trusted Publishing/OIDC, package provenance and explicit maintainer approval establish release trust. Git tags preserve pre-1.0 source history; GitHub Releases begin with `1.0.0-alpha.1` and release tooling must work with no older Release objects.

## Evidence provenance

Record the full 40-character commit SHA, clean status, exact command including
project filters and exclusions, and pass/fail counts or the exact error.
Identify CI results by workflow run and job. For local results, name the
worktree and verify that `git status --porcelain` is empty, including
non-ignored untracked files. Any clean checkout at the cited SHA can reproduce
the result. Keep local and CI results separate.

Label incomplete records and results from dirty trees as advisory. A claim
about landed behavior also requires the cited commit to be on `origin/main`.
A scanner establishes facts about the artifact it inspected. Use an executable
consumer to establish behavior and the [release workflow](../../.github/workflows/autoflow-release.yml)
to qualify the candidate.

## Release evidence diagnostics

For PR CodeQL review, set `base_repo` to the upstream owner/name and `pr` to
the PR number. Query the base repository even for a PR from a fork. Review
each open alert and record its disposition.

```sh
gh api --method GET --paginate --slurp "repos/${base_repo}/code-scanning/alerts" \
  -f "ref=refs/pull/${pr}/merge" -f tool_name=CodeQL -F per_page=100
```

To inspect retained artifacts, set `run_id` to the verified Full run ID and
use the repository that owns that run as `run_repo`. Check the artifact names
and expiration status across the returned pages.

```sh
gh api --paginate --slurp "repos/${run_repo}/actions/runs/${run_id}/artifacts?per_page=100"
```

Keep failed API requests visible when recording diagnostics. With current
Site content generated, compare the release ledger and Site version claims with
live npm using read-only `npm view` queries; the former
`tools/release/registry-drift-check.ts` script was retired in the Beta1 tools
reduction.

## CSRF same-origin write policy

[ADR-0206](../adr/ADR-0206-beta3-csrf-trust-boundary.md) owns the Beta 3 write
policy. One shared decision in
`packages/router/src/internal/router/csrf.ts` (`isCsrfAllowed`, with RFC 9457
rejection `csrfResponse`) is called from two integration points:

- **Page actions** — `runActionProtocol` in
  `packages/router/src/vite/internal/server-runtime/action-runtime.ts` runs the
  policy before dispatching every non-safe action request.
- **HTTP/API routes** — `createHttpRouteMiddleware` in
  `packages/router/src/internal/router/http-middleware.ts` runs the policy after
  route and method resolution and before handlers execute. This covers generated
  file API routes and explicit `createRouteMiddleware` records.

Safe methods (`GET`, `HEAD`, `OPTIONS`, case-insensitive) pass. Every other
method is evaluated in this order:

1. `allowedOrigins` is validated first on every evaluation. Entries must be
   canonical `http`/`https` origins with no path, query, fragment or
   credentials; `*`, `null`, non-HTTP schemes and malformed values throw
   `OE_CSRF_INVALID_ALLOWED_ORIGIN` instead of silently degrading.
2. If `Origin` is present, it must canonicalize to a bare `http`/`https` origin
   in the trusted set (the request URL origin plus `allowedOrigins`).
   `Origin: null`, opaque origins, credentials, non-root paths, queries and
   fragments are rejected. An explicitly allowed origin is accepted even when
   `Sec-Fetch-Site` is `cross-site`.
3. Without `Origin`, `Sec-Fetch-Site: cross-site` is rejected.
4. With a `Referer`, its origin must be trusted and `Sec-Fetch-Site` must not be
   `same-site` (sibling subdomains are a different origin).
5. With neither `Origin` nor `Referer`, only `Sec-Fetch-Site: same-origin` is
   accepted. Requests with no browser evidence (for example a bare `curl` or
   token-only script) are rejected by default; send an explicitly trusted
   `Origin` or use a route/application exemption.

The policy never reads `X-Forwarded-*` or `Forwarded`. On `oe start`,
`OPEN_ELEMENT_PUBLIC_ORIGIN` states the public origin and only the exact value
`OPEN_ELEMENT_TRUST_PROXY=1` lets the Node bridge trust forwarding headers;
never enable proxy trust on a directly exposed port. Workers, containers and
custom hosts must construct the `Request` with the public origin at their
trusted boundary. Invalid `OPEN_ELEMENT_PUBLIC_ORIGIN` values are warned about
and used verbatim; other `OPEN_ELEMENT_TRUST_PROXY` values are warned about and
do not enable trust (`packages/router/src/cli/deployment-env.ts`).

Configuration and precedence:

- `openElement({ csrf: { allowedOrigins: [...] } })` adds trusted origins to the
  page-action and generated API policy. `csrf: false` disables the floor for
  the application's write entries.
- `OPEN_ELEMENT_CSRF_ALLOWED_ORIGINS` (an array on the request env binding)
  appends deploy-time trusted origins for generated actions and API routes.
  `OPEN_ELEMENT_DISABLE_CSRF=1` disables the floor for generated page actions
  and generated API routes; keep it to test/dev environments because a value
  that reaches production removes the protection. Explicit
  `createRouteMiddleware` records do not read this request env; exempt them
  with their own `csrf: false` policy.
- Explicit HTTP routes resolve `record.csrf` > `options.csrfForRoute(...)` >
  `options.csrf` > the default policy. A winning `false` exempts the route; that
  handler must verify its own credentials or signature. The generated router
  uses `csrfForRoute` for its API records.
- `middleware.corsOrigin` is a CORS allowlist, not a CSRF control.

A rejected page action answers `403` plain text (`Forbidden`) on the native
form channel and `403 application/problem+json` on the fetch action channel
(`x-openelement-action: true`). A rejected HTTP/API route answers
`403 application/problem+json` with `Cache-Control: no-store`. Rejection happens
before handlers run; the fetch channel never falls back to an HTML error page.

The policy is pinned by `packages/router/__tests__/beta3-csrf.test.ts`,
`beta3-csrf-policy.test.ts`, `server-runtime-action-runtime.test.ts` and
`production-route-ownership.test.ts`, plus the HTTP app/middleware tests. The
user-facing contract is `www/beta3/content/guides/security.md`.

What stays open or application-owned:

- `csrf: false`, a route-level exemption, and `OPEN_ELEMENT_DISABLE_CSRF=1`
  (generated page actions and generated API routes only) deliberately remove
  the check; exempted writes need their own verification.
- Raw handlers outside `createRouteMiddleware` (an application-owned Hono/fetch
  handler or Nitro route, or a non-Router host) do not inherit the policy.
- Safe methods are not protected; putting state changes on `GET` is an
  application defect.
- The floor authenticates request origin, not the user or a session. It does
  not prevent XSS on the trusted origin, stolen bearer tokens, a compromised
  trusted partner, or a host that accepts an attacker-controlled `Host` header
  (DNS rebinding). Framework-owned sessions, cookie attributes (`HttpOnly`,
  `Secure`, `SameSite`, `__Host-`), and per-request token channels are not part
  of the current contract.
- `Origin: null` is rejected and cannot be added through `allowedOrigins`; an
  opaque-origin client needs an application-owned exemption with its own
  verification.

## HTML, MDX and redirect trust boundaries

Ordinary JSX text, attributes and URL-valued attributes are escaped or checked
at the boundary: literal `javascript:`/`vbscript:` URLs are rejected at
compile time and dynamic `href`/`src`/`action` values are checked at render
time (`OE_UNSAFE_URL_SINK`, owned by the shared URL policy in
`packages/element/src/internal/compiled/runtime/values.ts`). Redirect targets
use an explicit allowlist: `redirect()` and 3xx redirect `Response`s accept only
a root-relative path starting with a single `/` (not `//host` or `/\host`) or
an absolute `http:`/`https:` URL, and reject control characters and every other
scheme (`packages/router/src/authoring-signals.ts`,
`isSafeRedirectTarget` / `readOpenElementRedirectResponse`). Generated route
handlers consume one validated single-read redirect `Response` snapshot, and
PRG `Location` construction rejects protocol-relative pathnames
(`safeRedirectLocation` in `packages/router/src/vite/internal/server-runtime/action-runtime.ts`). The framework does not decide
whether a business redirect target is authorized; applications validate
`?next=` and stored targets against an allowlist.

HTML is different from escaped values. The only dynamic HTML channel is the
explicit `trustedHtml()` brand from `packages/element/src/internal/core/security.ts`
plus an `innerHTML` sink carrying the literal `trustedHtml` marker (a compiler
diagnostic and runtime `OE_UNTRUSTED_HTML_SINK` reject plain strings and forged
`{ html }` objects). The brand is a `WeakSet` identity, not a sanitizer: it
means the caller reviewed the bytes. It does not survive JSON serialization, so
content crossing a cache or process boundary must be re-evaluated and sanitized
at the application's own boundary. Ordinary `innerHTML` remains rejected unless
it carries the marker and branded value.

Oros MDX is trusted build-time content (`mdx` defaults to off; enable it only
for trusted authors/imports), and `articleJsx` fails closed on dangerous
elements, attributes, URL schemes and CSS. It is not a general runtime
sanitizer for user submissions.

## Static response headers

The 11 baseline security headers (and CSP headers when configured) are applied
by request-time middleware
(`packages/router/src/vite/internal/server-runtime/middleware.ts`);
`securityHeaders()` in `@openelement/router/middleware` is a separate
composable middleware with its own three defaults and does not replace the
baseline. Static SSG responses take the static dispatch path and bypass that
middleware: `static-serve.ts` sends `content-type`, `cache-control`,
`X-Content-Type-Options: nosniff` and
`Referrer-Policy: strict-origin-when-cross-origin` — two of the 11 baseline
names — plus a policy-only `<meta http-equiv="Content-Security-Policy">` when
`middleware.csp.policy` is configured. The remaining nine baseline headers and
the CSP header are not sent by static dispatch; a pure-static 405 response
carries `Allow` plus the runtime's automatic `content-type`. A purely static deployment must send full response
headers at its host layer (for example the official site's `_headers` file or a
reverse proxy); the framework does not claim those static headers.
