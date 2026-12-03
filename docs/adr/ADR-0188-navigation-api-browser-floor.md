# ADR-0188: Navigation-API-only client-router transport and the browser floor

- Status: **ACCEPTED** (2026-11-30; A18-03 pilot P1. Owner ruling: the support
  floor for runtime fallbacks is "engines with the Navigation API"; this record is
  the governing documentation of that ruling and the decision carrier of the
  single-driver deletion.)
- Date: 2026-11-30
- Owner authorization: Alpha18 Round 7 delegation (2026-11-30) — "Owner approved
  the support floor: Navigation API is the qualified floor". The pilot scope
  (deletion + native-driver extension only, no new runtime, no public-API change,
  no payload increase, no behaviour change on the qualified engine matrix) was
  fixed by the Round 6 A18-03 audit (§3 P1) over lane A's inventory (§5 P1).
  This record creates no release, tag, publication or milestone claim.
- Amends: nothing. The retirement this record executes was already conditional
  in-tree: `packages/router/src/navigation/pushstate-fallback.ts` named "Safari
  and Firefox ship the Navigation API" as its retirement condition, and
  `navigation-api.ts` named itself the only driver once that lands. The record
  writes down that executed condition and the browser floor it implies;
  [ADR-0154](./ADR-0154-alpha-baseline-removals.md)'s native-`URLPattern`-only
  stance is cited as the precedent, not amended.
- Number: 0188. Renumbered from 0187 during the Round 7 landing rebase
  (landing bookkeeping only, decision unchanged): A18-04's component-package
  producer-entry record already claims 0187 on the integration branch.
- Related: [ADR-0154](./ADR-0154-alpha-baseline-removals.md) §1 and its
  2026-10-13 addendum (supported target: Node.js 24 plus the current
  Chromium/Firefox/WebKit engines; native `URLPattern` only);
  [ADR-0152](./ADR-0152-product-router-and-alpha-convergence.md) (platform/
  polyfill route-grammar ownership); [ADR-0163](./ADR-0163-seam-single-ownership.md)
  (seam single ownership); the shim inventory's executed-retirement row 29; the
  [router and server runtime](../architecture/router-and-server-runtime.md)
  document, which carries the floor sentence.

## Context

**1. One seam, two drivers.** The client router has two addressing modes —
history (pathname + search) and hash (URL fragment) — but until this record one
address-bar transport seam (`packages/router/src/navigation/adapter.ts`) with two
drivers: the Navigation-API driver (`navigation-api.ts`) and a History-API
fallback driver (`pushstate-fallback.ts`: `history.pushState`/`replaceState` with
`popstate`/`hashchange`) selected by `typeof navigation !== 'undefined'`. Hash
mode *forced* the fallback even on engines that ship the Navigation API, so the
rendering mode and the transport were coupled by an implementation accident.

**2. The fallback was already dead code on the qualified matrix.** All three
qualified engines take the native driver because the feature detect is always
true there; the repo's gating three-engine browser suite
(`packages/router/__tests__/router-browser.test.ts`) exercises only that path and
uses the global `navigation` directly — a missing API on a qualified engine would
have failed qualification before now. The fallback driver's own header already
declared its retirement condition met-in-waiting, and the Navigation-API header's
driver-unification note was stale prose.

**3. The platform surface was measured on exactly the qualified builds.** A18-03
lane A probed the three recorded engine builds (Chromium `147.0.7727.15`,
Firefox `148.0.2`, WebKit `26.4`):

| Capability | chromium | firefox | webkit | Evidence |
| --- | --- | --- | --- | --- |
| Navigation API (`window.navigation`, full `NavigateEvent`) | yes | yes | yes | lane A `nav-sanity.log`, `platform-probe2.json` |
| Hash-only `navigation.navigate('#…')` fires an interceptable `navigate` event (`hashChange: true`) | yes | yes | yes | lane A `platform-probe4.json` |
| `history.replaceState` fires a `replace` navigate event (path and hash-only fragment rewrite) | yes | yes | yes | A18-03 P1 round probe on the same three builds (host/build baseline recorded with lane A above) |
| API available on `file:` and insecure origins | yes | yes | yes | lane A `platform-probe3.json`, `platform-probe4.json` |

**4. No per-version browser floor existed.** The repo's recorded baseline is
"Node.js 24 plus the current Chromium/Firefox/WebKit engines" ([ADR-0154](./ADR-0154-alpha-baseline-removals.md)
addendum), and `URLPattern` is native-only under the same reading (ADR-0154 §1).
Removing a runtime fallback raises the effective floor, so the A18-03 audit
(§5, finding F-A6) required that the floor be written down in the governing docs
in the same change.

**5. Hash mode is the only observable transport move.** History-mode behaviour is
already the native path on the qualified matrix. Hash mode keeps its route
semantics (the fragment carries the route) while its commits move from
`history.pushState('#…')` to `navigation.navigate('#…')` and its browser-driven
announcements from `hashchange` to `navigate` events. That move is the one face a
three-engine row must pin.

## Decision

**D-1. One transport: the Navigation API, no fallback.** `createNavigationAdapter(mode)`
returns the Navigation-API driver for both router modes. `pushstate-fallback.ts`
is deleted together with the driver union, the `kind` discriminator, the
`typeof navigation` feature detect and the fallback-only branches in
`client-router.ts` (the synchronous commit half, the fallback restore half, the
`onBrowserNavigation` queue with its fail-open catch, the subscription ternary)
and in `navigation-state.ts` (the fallback-only `browser` ticket kind). An engine
without the API fails loudly at subscription/commit instead of silently degrading
to a second transport; no polyfill is added.

**D-2. Hash mode is the same driver with fragment addressing.** A router path
maps to `#<path>` on the way out; `navigate()` rides
`navigation.navigate('#…')`; `current()` and the driver's destination translation
read `location.hash` (an empty fragment addresses the root route `'/'`); the
guard-veto rewrite keeps its raw `history.replaceState(null, '', '#<path>')`
write. The driver owns that translation — callers never see the `#` prefix.

**D-3. Non-route fragments stay browser-owned.** In hash mode a browser-driven
destination whose fragment is a router path (`#/…`) or empty is a route commit;
any other fragment (an in-page `#anchor`) is left to the browser: native scroll
runs with no guard, no rematch and no `onChange`. History mode keeps its existing
fragment-only rule unchanged: a destination that only differs from the live URL
in the fragment stays browser-owned (native scroll).

**D-3 consequence: destination-document identity (Round 7 finding F-1).**
Hash-mode route classification is scoped to the current document, matching the
history-mode same-document rule: only a destination whose origin, pathname and
search equal the live document's (so only the fragment differs) can be a route
commit. A same-origin destination on another document — `/other` with its empty
fragment, or `/other#/a` with a route-shaped fragment — is a real document
navigation and stays browser-owned: no interception, no guard, no rematch, no
`onChange`. Without this rule the empty fragment of `/other` read as the root
route and `/other#/a` as route `/a`, and the router committed a cross-document
link as a same-document route change where base performed a real navigation.
The predicate lives in the driver (`NavigationAdapter.isRouteNavigation`) and is
pinned by unit rows and by a three-engine browser row.

**D-4. Guard-veto restore semantics are unchanged (#1036).** The router arms its
one-shot restore marker with the absolute href the driver computes for the
current path (`adapter.hrefFor`) and then performs the raw history rewrite
(`adapter.rewrite`). The platform announces that rewrite as a same-document
`replace` navigate event — measured on all three engines, including a hash-only
fragment rewrite — and the router intercepts it to supersede the vetoed
traverse without rematch/notify. The state machine stays the single owner of
latest-wins tickets, browser-landing dedup and the restore marker; guards, guard
redirects and disposal flows are untouched.

**D-5. The browser floor is "engines with the Navigation API".** This is the same
native-only stance [ADR-0154](./ADR-0154-alpha-baseline-removals.md) takes for
`URLPattern`, applied to the navigation transport: the qualified matrix
(Chromium/Firefox/WebKit builds above) all ship the API, and no per-version
minimum is claimed beyond the repo's "current engines" baseline. The floor is
recorded in the governing docs: this record, the
[router and server runtime](../architecture/router-and-server-runtime.md)
document, and the shim inventory's executed-retirement row 29.

**D-6. No public-API, payload or runtime change.** `RouterMode` and the
`@openelement/router/router/client` exports are unchanged; `navigation/*` stays
internal; the source change is a net deletion (one driver file, one driver union
and feature detect, and the fallback-only branches disappear; no new runtime, no
new dependency, no payload increase); the reference site does not use the client
router (it imports only `defineIslandConfig` from the package's SSR side), so
site payload is unaffected.

**D-7. What stays a product responsibility.** The Navigation API owns transport
(`navigate()`, interceptable `navigate` events, `finished`, abort signals); route
matching (native `URLPattern` via `RouteTable`), guards, redirect policy, the
latest-wins/dedup/restore state machine and the `RouterMode` semantics remain
framework-owned. This record migrates a transport seam; it does not move router
semantics onto the platform.

## Evidence

All commands were run in the A18-03 P1 worktree (`alpha18/platform`), rebased
onto integration HEAD `11d11e369` after the Round 7 verification; the original
P1 commit was cut from base `43ab2a58f`. The P1 commit carries this record and
the Round 7 follow-up commit carries the D-3 consequence, the F-1 fix, its tests
and the renumber to 0188.

| Gate | Result |
| --- | --- |
| `pnpm check` | PASS 5/5 (fmt, lint, typecheck, markdown lint, public-docs machine-path check) |
| `pnpm exec vitest run --project router` | PASS: 175 test files, 1900 tests on the rebased tree (the pre-rebase P1 run recorded 1897; the F-1 rows add the three new tests: two `client-router.test.ts` unit rows and the three-engine browser row) |
| three-engine browser suite — `packages/router/__tests__/router-browser.test.ts` (Playwright chromium/firefox/webkit: Chromium `147.0.7727.15`, Firefox `148.0.2`, WebKit `26.4`) | PASS 6/6: the four pre-existing rows unchanged (history Navigation API push/replace/traversal + stale guard; native POST/fragment/reload browser-owned; two View Transitions rows), the new hash-mode row, and the new cross-document row |
| new hash-mode row (D-2/D-3 pin) | PASS on all three engines: programmatic `#`-navigation commit, anchor-driven fragment-carried route commit with guard, back traversal commit — one HTML response for the whole document (no reload); a non-route fragment (`#section`) scrolls natively with `currentPath` unchanged and no guard/`onChange` |
| new cross-document row (D-3 consequence / F-1 pin) | PASS on all three engines: from a hash-mode document, `<a href="/other">` and `<a href="/other#/a">` each perform a real document load (exactly one additional HTML response per click, the `/other` DOM is live, no router on the destination document) with no guard and no `onChange` (sessionStorage markers absent); the same document's fragment-carried route commits remain intercepted |
| F-1 falsification | removing the destination-document check from `isRouteNavigation` turns the new `navigation-adapter.test.ts` row and the new three-engine cross-document row RED (chromium: the destination document is intercepted, `typeof window.router` is `object`); restoring it is GREEN |
| `@openelement/tools-repo#interface:snapshot` | public interface snapshot matches (6 packages) — unchanged |
| `@openelement/tools-repo#adr-index:check`, `#shims:check` (27 rows / 10 retired), `#docs-index:check` | PASS |
| `@openelement/tools-repo#generate:all` | 10 generator tasks ok; no tracked generated artifact changed |
| unit suites re-hosted on a fake `navigation` | `client-router.test.ts` (49 cases: the 47 re-hosted cases including the 23 browser-driven navigation cases, plus the two F-1 cross-document rows), `navigation-adapter.test.ts` (13 cases, including the F-1 destination-document rows), `navigation-state.test.ts`, `stream-navigation-state.test.ts` — PASS |

`reference-payload:check` was not run: it requires the
`tests/e2e/starter-smoke` packed-consumer scaffold (`starterSmokeAppDir` is
recorded by `setup`), which is not provisioned in this worktree. The payload claim
does not depend on it — the reference site's browser graph does not import the
client router (only `defineIslandConfig` from the SSR side), the interface
snapshot is unchanged and the package diff is deletion-only. Byte-level payload
stays a release-lane gate.

## Consequences

- The transport seam is one driver with one commit contract (await the platform's
  `finished`), one announcement class (`navigate` events) and one address-bar
  writer; the dual synchronous/asynchronous contract and its queue are gone.
- The effective browser floor is now explicit: engines with the Navigation API.
  An engine without it fails at router creation instead of silently running a
  different transport.
- Hash mode's transport moved onto the same driver. Its route semantics
  (fragment-carried route) are preserved and pinned by the three-engine rows;
  non-route fragments and destinations on another document are pinned as
  browser-owned (native scroll / real document load, no router change/guard) —
  the documented reading of "the fragment carries the route".
- The P5 shim registry records the executed retirement (row 29) instead of
  keeping a conditional row for a shim whose own written condition is met.
- A later engine-surface change (e.g. a Navigation API regression) now fails the
  three-engine row instead of degrading to a hidden fallback.

## Alternatives rejected

1. **Keep the History-API fallback for older engines.** It is already dead code on
   the qualified matrix, its own retirement condition is met, and keeping it
   preserves a second transport, a second announcement class and the
   synchronous-vs-asynchronous commit split purely for unqualified engines. The
   native-only precedent already exists for `URLPattern` (ADR-0154 §1).
2. **Delete only the history-mode fallback and leave hash mode on the History
   API.** This deletes less and keeps two transports and two announcement classes;
   A18-03 lane A §8 Q3 recommended the full unification, and the hash-only
   transport is exactly what the three-engine row now pins.
3. **Ship a Navigation-API polyfill.** That is a new runtime and payload for
   unqualified engines, against ADR-0154's baseline rule ("no compatibility
   layers, no superseded implementations").
4. **Intercept non-route fragments too.** That would swallow native in-page
   scrolling and change observable hash-mode behaviour for anchor links; the new
   row pins the opposite reading (browser-owned native scroll, no router change).

## What this record does not prove

- It claims no per-version minimum browser version; "current Chromium/Firefox/
  WebKit engines" remains the baseline reading, and engines *without* the API were
  not tested — their failure mode is fail-loud by construction, not a tested row.
- It is not a site/app end-to-end qualification: the reference site and the
  fixtures do not use the client router's transport, so the three-engine evidence
  is the router browser suite plus the unit suites.
- The destination-document rule (D-3 consequence) is sampled at two
  cross-document shapes (`/other`, `/other#/a`) from one base document on the
  three qualified engines; other cross-document forms (query-string change,
  server redirects, `location.assign`-style navigations) follow the same
  predicate but were not executed separately.
- It does not touch the deferred A18-03 candidates (P2 form submit interception,
  P0 retired streaming-channel client remnant) or any other audited mechanism;
  their dispositions are unchanged by this record.
