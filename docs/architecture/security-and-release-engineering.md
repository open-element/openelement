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

## CSRF same-origin floor and its residual window

The generated action POST handler carries a fail-closed same-origin floor — the typed `runActionProtocol` in `packages/router/src/vite/internal/server-runtime/action-runtime.ts` (ADR-0160 rule (a): the generated entry imports the protocol and `entry-action-runtime.ts` emits only each route's wiring). It is wiring-pinned in `entry-renderer.test.ts`, behavior-pinned by `packages/router/__tests__/server-runtime-action-runtime.test.ts`, and covered by the dev, Nitro and built `oe start` HTTP cases in `packages/router/__tests__/production-route-ownership.test.ts`. The `oe start` cases run on the Router PR gate and exercise the default floor and the opt-out on the same sealed build. A request is rejected when `Sec-Fetch-Site` is `cross-site`; when `Origin` is present, not `null`, and does not match the request URL origin (loopback hostname aliases `localhost` / `127.0.0.1` / `[::1]` count as the same origin); or when `Sec-Fetch-Site` is `same-site` but `Origin` is missing or `null` — a forged header, since browsers send `Origin` on POST (#921). `Origin: null` with `Sec-Fetch-Site: same-origin` is a browser that suppressed the referrer (#938) and passes. `OPEN_ELEMENT_DISABLE_CSRF=1` on the request env binding (`c.env` / Nitro runtime env) opts the whole floor out per environment.

Clients that omit **both** `Origin` and Fetch Metadata are allowed — that is the compatibility trade-off the floor deliberately makes for non-browser callers (curl, health probes, scripted clients). The residual window is that a browser-shaped request can present the same headers. #1382 narrows it without closing it:

An `application/x-www-form-urlencoded` or `multipart/form-data` body is _browser-shaped_: those are content types a native form submission produces, and an enhanced (JS) submit sends the same bytes on the fetch channel (ADR-0153's submission tuple). When such a body arrives with no `Origin` and no Fetch Metadata **and** carries browser navigation evidence — `Upgrade-Insecure-Requests: 1`, or the `text/html` Accept every form navigation sends — the request is cross-site by construction and is rejected with the same 403 (and the same RFC 9457 problem document on the fetch channel) the other rules answer with. The evidence test is what keeps tooling working: a scripted client sends neither marker and is still allowed. An absent `Origin` no longer passes merely by looking like a browser.

What stays open, deliberately, after #1382:

- `Origin: null` without Fetch Metadata on a browser-shaped body still passes: `null` is an origin the browser _sent_, and refusing it would break the #938 no-referrer page the rule exists to admit. Closing this needs a session-bound token, not a header heuristic.
- A form `enctype="text/plain"` body is not browser-shaped by the content-type rule, so it is judged by `Origin` / Fetch Metadata alone. Browsers have sent `Origin` on cross-origin POSTs since CORS, so this is a narrow gap for a client that suppresses all of it at once.
- The floor guards generated action POSTs only. Custom API routes and ambient-authentication apps must apply their own check — the middleware recipe on the guide's Security page is the supported shape; `middleware.corsOrigin` is not a CSRF control.
- `OPEN_ELEMENT_DISABLE_CSRF=1` disables every rule above, including the #1382 one. Keep it to test/dev environments; a request-env value that survives to production silently removes the floor.
- The cost of the rule: a browser posting through an intermediary that strips `Origin` and Fetch Metadata while preserving the form navigation's `Accept` / `Upgrade-Insecure-Requests` markers is now rejected. That is fail-closed by intent — such an intermediary also erases the evidence the floor reads — and the env opt-out is the escape hatch.

Framework-owned session APIs are not in the current contract: session transport, cookie attributes (`HttpOnly`, `Secure`, `SameSite`, `__Host-` prefix) and any token channel belong to the provider recipe, which must apply the same-origin floor on top of its own state changes.
