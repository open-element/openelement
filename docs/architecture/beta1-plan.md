---
status: active
topic: Beta1 scope and acceptance
summary: HTML-first progressive enhancement for Beta1: scope, decisions, verification evidence and remaining acceptance.
---

# Beta1 implementation and acceptance

Start with a quote that a user can read, edit and submit as HTML without JavaScript. Enhance individual interactions without losing input or submitting twice. Verify the same journey through upgrades, failures and rollback.

Beta1 is **HTML-first progressive enhancement**. HTML is the product: reading, editing and form submission work without JavaScript, and individual interactions enhance in place without losing the draft, focus, selection or node identity. HTTP and fetch are the transport and server contract underneath that product, not the product identity — OpenElement is not "HTTP-first". Applications own rendering and serialization; Element and Compiler own components, generated controls and claim; Router supplies the explicit HTTP entry, the page helper, routing, streamed delivery and the build and release plumbing.

No package has a permanent claim on an implementation — Router included. Prefer the platform and established upstream tools, compare a direct integration with the OE path on the same application, and keep custom behavior only for a demonstrated gap with a named removal condition. Use Web standards and documented public APIs; keep existing Native, Lit and mixed applications working and preserve zero inline script and style output.

This is the maintainable Beta1 plan. Per-run local evidence — checkpoint digests, individual browser runs and the R17/FW/EL/FULL narratives — stays in Git history and PR #1926. The [Alpha20 exit conditions](./alpha20-plan.md#exit-to-beta1) stay open until evidenced.

## Provenance and status

**Status: not a frozen candidate and not a release acceptance.** Beta1 is integrated on PR #1926 (`codex/beta1-integration`). B1-03 (independent combined review and contract freeze) remains open; package versions stay `1.0.0-alpha.20`. Publication and API freeze are a separate step after required CI and full qualification on the candidate SHA.

| Role | Identity | What it establishes |
| --- | --- | --- |
| Base | `a23c1cec4ef49839a489455c1138b3e092f8af44` (`origin/main`) | Parent commit. |
| Integration candidate | `b548150741415d3e369aeae4c6729769e62bb45b` (PR #1926) | Committed review baseline; hosted checks were red (below); local `check` passed. |
| Follow-up fixes | `9891bca85d73f69ec6b30fc113a9e6c3b764e358` | Addresses the review findings in code, tests and docs; the full local verification below ran on this tree. |
| Follow-up fix | `87fc10d43529f247f8431943ccbd2b505054e5b2` | Changes only the ABI-matrix fixture; verified by the hosted CI of that commit. |
| Hono-first cleanup | `35672cfaa238a60f27e1f56c2d6b4ef3a6c715ad` | Adopts Hono as the default HTTP layer and prunes Beta1 tooling; hosted CI green on this commit (below); local `check`, `test:node`, `site:build` and Chromium site E2E were rerun (see Verification). |
| Thin-WinterCG and tools-reduction cleanup | PR #1926 commit(s) after `35672cfaa` (see `git log`; hosted result in PR checks) | Default explicit HTTP through a thin WinterCG handler over Hono with a framework-neutral page handler, aggressive tools reduction (47k → ~14.6k lines), repo-wide design principles and historical cleanup; local verification below, hosted checks on that head in PR checks. |
| Historical checkpoints | Local uncommitted trees from the investigation (for example `3bb98dd7c3c517ae954dfb6830eb973f5478dea2`, not a commit object) | Local implementation history only; cannot be tied to a commit or qualify a candidate. |

**Toolchain.** Node `v24.18.0`, pnpm `12.8.1`, Vite `8.1.7`; browser evidence names Chromium `147.0.7727.15`, Firefox `148.0.2` and WebKit `26.4`. Canonical commands are in [the agent contract](../agent-contract.md).

**Hosted CI on `87fc10d43` and `35672cfaa` (2026-12-22).** Required checks were green on both commits: AutoFlow CI run `51033160219` on `87fc10d43` and run `51064717214` on `35672cfaa` — `sha-guard`, `lint`, `test`, `e2e` and `pack`; CodeQL runs `51033160159` / `51064717314` and CodeQL - Code Quality runs `51033155936` / `51064713047`; Cloudflare Pages. The heavy qualification jobs were **skipped** on both: `e2e-full`, `bfcache`, `node-serve-smoke`, `packed-consumer-matrix` and `fresh-install` (the workflow at those commits still declared the last two; the later tools reduction removed them and keeps `e2e-full`, `bfcache` and `fresh-install` as dispatch-only heavy jobs). A green required-CI run is not full qualification, and no commit after `35672cfaa` has hosted evidence yet.

**Earlier review baseline `b54815074` (run `51012780975`, observed 2026-12-22 16:47 CST).** Required checks were not green: `lint` and `pack` passed; `test` failed in `packages/create/__tests__/starter-template.test.ts` (README exact-version pin); `e2e` failed in `www/e2e/registry-lookup.spec.ts` (stale `speculation` type assertion); CodeQL reported 10 alerts (5 high, 4 medium, 1 note); the heavy jobs were skipped. Those failures are fixed on the follow-up commits above.

## Beta1 scope and ownership

One quote and order workflow runs across published Alpha20, candidate Native, Lit and mixed pages, compared with plain HTML and Fetch and with an Astro + Lit external comparison. Measure packed consumers outside the workspace with no source aliases; track dependency trees, actual module loads, build work and browser output separately.

**Product boundary.** Element owns components, signals, generated controls, claim and styles; Compiler owns the Native compilation path; Router owns routing, the explicit HTTP entry, the request-time page helper, streamed delivery and build/start; UI owns form and theme controls; release tooling, examples, the website and installed manuals follow the same contracts. Native applications keep the Compiler path; generic HTTP and Lit applications can omit Element and Compiler and own their server and browser renderers.

| ID | Scope and ownership |
| --- | --- |
| B1-00 | Recheck the published framework + Oros pair, external journeys, manuals, installed website, localized RTL and canonical routes; recount maintenance and complexity separately. |
| B1-01 | Decide which platform, upstream or OE layer handles HTTP, routing, layouts, data, errors, assets and deployment; preserve renderer ownership, Native compiler isolation, the seam registry and file classification. |
| FW-01–FW-06 | HTTP/Lit apps without Element or Compiler (FW-01); complete Responses and managed pages/layouts without a new template language (FW-02); middleware, head, errors, redirects, cookies, HEAD, streams and cancellation on Node and Nitro (FW-03); Lit SSR, DSD, hydration, upgrade order and HMR recovery (FW-04); Native ↔ Lit embedding with one owner per DOM subtree (FW-05); clean-directory measurement of bytes, throughput, latency, memory and recovery (FW-06). |
| EL-01–EL-10 | Standalone packed components without Router (EL-01–EL-03); cross-origin embed and registration/version conflicts (EL-04–EL-05); standard attributes, forms, styles, focus and accessibility (EL-06); declarations, manifest, examples and installed manual (EL-07); removal/remount disposal and delivery bytes (EL-08–EL-09); upgrade and rollback in an existing host (EL-10). |
| FULL-01 | Supabase × Cloudflare × OE trial: Workers build, session refresh, row policies and storage isolation. |
| FULL-02 | CloudBase × OE trial: hosting, authentication, data permissions, file access and health checks. |
| B1-02 | Replay an edited Alpha20 application through upgrade and rollback; record exact host, browser, platform and package support and gaps. |
| B1-03 | Freeze contracts only after independent combined review; bind results to one candidate and artifact digests; separate local, published and hosted evidence. |

- Streaming SSR (FW-03a) and Streaming Islands (FW-04a) were added to Beta1 on 2026-12-20 under FW-03, FW-04 and FW-06; ISR is tracked under FW-03 with FW-04 and FW-06 and stays opt-in with host-owned storage. R17/R18 remain parser and interruption regressions.
- Both cloud trials use provider tools directly: no full-stack packages, shared cloud SDK or mandatory cloud dependencies. Unavailable credentials or unauthorized deployments are recorded as unverified.
- Local, published and hosted evidence stay separate; a local pass, a green required-CI run or a checkpoint digest cannot qualify a frozen candidate.

### B1-03 proposed API boundaries

These classifications guide the freeze review; promotion still needs independent consumer evidence and the applicable owner decision.

| Review category | Consumer contract |
| --- | --- |
| Stability candidates | Documented Router authoring, HTTP, Route Mode, document, Vite and host integrations; documented Element authoring, signals, HTML and styles; Router and Create commands and aliases — each checked with its stated peers. |
| Tooling | Compiler analysis, Vite and package production, Protocol records, Element build utilities, Router CLI modules and the generated server runtime; review host and artifact versions together. |
| Experimental | UI and its six component entries, Element lifecycle intrinsics and generated host capabilities; keep browser and upgrade evidence separate from a stable API promise ([ADR-0190](../adr/ADR-0190-generated-component-capabilities.md)). |
| Internal | Explicit `internal/` exports and generated SSR producers; applications use the documented component exports and each manifest's `ssrHostExport` for delivery. |
| Retired | The former Router Lit subpaths and renderer option stay retired; application-owned Lit uses the HTTP integration in [ADR-0152](../adr/ADR-0152-product-router-and-alpha-convergence.md). |

Compare installed export maps with the source snapshot and packed `agent-docs.json`; load Element CSS declarations through tsconfig `types`, check styles as assets and invoke Create through its installed binaries. Record missing or extra UI constructor/SSR-producer names against the component and delivery manifests before sign-off.

## Decisions

### HTML-first rendering and the explicit HTTP entry

- **Explicit HTTP entry.** `@openelement/router/vite/http` exports `httpApp({ server, client?, stylesheet?, prerender? })` — the one Vite plugin for an explicit HTTP application across `oe dev`, `oe build` and `oe start`; it does not scan Native route files or load the Compiler. The documented server default is a plain WinterCG handler `(request: Request, env?, platform?) => Response`; the default examples build `new Hono()` inside the module and export `toFetchHandler(app)` from `@openelement/router/hono`. A direct Hono app (or any `.fetch` framework) exported as the default is an accepted escape hatch; `httpApp` calls plain handlers and `.fetch` apps as `(request, env, platform)` — there is no event-object shape. The built `dist/server/index.js` default export stays the application's own default. Routing, rendering and serialization stay with the application.
- **Page helper.** `@openelement/router/document` exports `createPageHandler(page, options)` and `PageHandlerOptions<Data>`. It returns the framework-neutral WinterCG `HttpHandler` (`(request, route, next) => Response`): a Hono host registers it with `toHonoHandler(createPageHandler(...))`; loaders and renderers keep OpenElement's `{ request, params, searchParams, url }` context; outside the opt-in `@openelement/router/hono` adapter subpath, no Hono `Context` or `Handler` type appears in a public signature. It resolves one page through the shared server page projector: optional `load` data, `layouts` (outermost first) and `render`; a loader returning a complete `Response` bypasses page rendering. Otherwise `render(view, document, context)` serializes the final view and resolved head as an HTML document; client scripts are descriptors the renderer emits with its own escaping. Serialization and DOM adoption remain the application renderer's responsibility — no new template language and no revived framework Lit adapter. `@openelement/router/http` remains the optional thin pure-WinterCG middleware layer and imports no framework.
- **Dev and production parity.** Both use the declared server module and the project's Vite configuration, including a same-origin absolute `base`. `prerender` accepts clean public paths only and requires a complete 200 HTML `Response` with `Cache-Control: public` and no other headers; any other result fails the build. The dev guard protects only the declared server entry and `<outDir>/server` (including raw `@fs` and encoded spellings) while allowing application modules under `server/`; the static trailing-slash scan is linear.
- **Generated server runtime.** The WinterCG facade stays thin and the public boundary stays `fetch(Request): Response`: author contracts (`_middleware.ts`, `middleware.use`, API handlers as `(request, next) => Response` or `(ctx) => Response`) are unchanged, while Hono owns app composition, not-found and error handling (contained 500) and the built-in CORS, secure-headers, request-id and logger middleware as thin wrappers over upstream Hono packages. Page and API route records dispatch through the URLPattern catch-all (405/Allow, first-match order); HEAD is handled at the facade boundary with a GET clone and `disposeHeadResponse`. The facade's default export is a WinterCG handler with `.fetch(request, env?, platform?)`, not a raw Hono instance. The generated Native request-time entry (`dist/server/index.js`) default-exports the standard WinterCG fetch handler `(request, env?, platform?) => Response` — the same public boundary as explicit HTTP entries; Nitro routes call it as `serve(event.req, env, event.platform)`, and the generated handler prefers Workers bindings from `request.runtime?.cloudflare?.env` over the passed `env`. Protocol is the shared home for `escapeHtml`, `escapeAttr`, `DANGEROUS_KEYS`, `isDangerousKey`, `isValidTagName`, `normalizeSeparators`, `formatError`, `ProjectableCompilerDiagnostic` and `compilerDiagnosticsToEnvelopes`; Element keeps re-exports at existing paths. See [ADR-0202](../adr/ADR-0202-beta1-http-entry-and-shared-protocol.md).

### Speculation rules as shared files

`speculation: 'headers'` is accepted by the config file and SSG options. A root-hosted static build emits one shared `/speculation-rules.json` and the Pages `_headers` rule (`Speculation-Rules: "/speculation-rules.json"`) instead of an inline `<script type="speculationrules">`; `true` keeps inline emission and `false`/omission disables rules. The build reserves both filenames, requires at least one static page and a root `base`, and rejects missing, conflicting or changed generated rules. Other hosts send the equivalent header on HTML and serve the rules file as `application/speculationrules+json`.

The site uses `speculation: 'headers'`; external rules replace the earlier Oros HTML extraction and remove the inline exception from both site checks. A local Pages replay served the rules file and MIME type to Chromium and WebKit; Firefox followed ordinary navigation. Hosted response headers and speculative navigation remain unverified.

### Framework peers, Hono and the Vite floor

- **Optional framework peers.** Packaged `@openelement/router` lists `@openelement/element` and `@openelement/compiler` in `peerDependencies` with `peerDependenciesMeta.<name>.optional = true`, not as hard dependencies; they are the only optional peers and no Hono peer metadata remains. Generic HTTP and Lit applications install Protocol + Router (+ Vite) and never load Element or the Native compiler. The Native `/vite` path requires both peers and reports the missing-peer diagnostic when they are absent. The Create starter adds `@openelement/compiler` to its generated `devDependencies`; existing Native applications must add Compiler before upgrading.
- **Hono is the replaceable internal default engine.** `hono` `5.0.0` is a regular dependency of `@openelement/router`; Hono is not a public framework contract. The generated Framework Mode runtime and the default explicit-HTTP path use it internally behind the thin WinterCG boundary. `@openelement/router/hono` exposes the optional adapters: `toFetchHandler(app)` (Hono/`.fetch` app → thin WinterCG handler), `toHonoHandler(handler)` (OpenElement `HttpHandler` → Hono route handler) and `createHonoAdapter(handler)` (plain WinterCG handler → Hono app for a host router). Route Mode matching and the thin `@openelement/router/http` layer need no Hono code.
- **Built-in development listener.** `@hono/vite-dev-server` is removed from Router's dependencies, peers, starter templates, overrides and lockfile. The built-in listener (`packages/router/src/vite/dev-server.ts`) shares the Node `fetchListener` and streaming/abort handling; Vite's asset handling, base and HMR remain in front. Native uses the generated handler, the explicit HTTP entry uses the application handler. The dev-only `GeneratedApp.devFetch` field and generated `openElementDevFetch` export are removed; `handler` / `openElementHandler` is shared by dev, Node and Nitro.
- **Vite floor.** Router and Compiler require Vite `>=8.1.7` (previously `>=8.0.0`) as an optional peer; the workspace root and starter pin `8.1.7`, and the dependency check requires exactly one resolved `vite@8.1.7`. Older 8.0.x installations are unsupported because they reload the initial document. See [ADR-0203](../adr/ADR-0203-beta1-optional-framework-peers-and-vite-floor.md).

### Forms, claim and generated controls

- **Native form state** ([ADR-0201](../adr/ADR-0201-form-state.md)). Generated controls let the native input own its value. After claim, the controller adopts a pre-upgrade edit (`data-form-value`) by comparing the live input with its default and the reconciled model before event replay, without inventing an input event or recreating the control. Only an explicit reflecting `disabled` row writes the native attribute; effective disabled state comes from `formDisabledCallback` (including the fieldset first-legend exception) and is projected through `data-form-disabled` to an input or button, with a disabled link losing its destination under the URL guard. The `name` row reflects to the host attribute so property assignment reaches `FormData` as an authored attribute does. `applyDocumentTheme` writes only `data-theme`; the stylesheet maps it to `color-scheme`.
- **Claim invariants.** Controlled selects subscribe to option values and labels inside list templates; retained-root suffix tolerance reaches child-component claims and all claimed elements, not only listener-bearing ones; nested elements under `<option>` are refused with a source-located diagnostic because Firefox drops them from the parsed option; disabled re-projection survives branch replacement; the generated form setter uses the shared safe literal helper and named refresh identifiers.
- **Regression families.** R01–R18 remain the claim and form-state regression catalogue (select/textarea/direct-tbody/SVG parsing, capture and keyboard cancellation, fieldset disabled state, DSD partial morph, list and keyed identity, upgrade/script split, reconnect and reconnect race, history and subscription disposal). Focused package suites and three-engine browser tests exercise them; they are not re-narrated here.

### Styling and streamed delivery

- **Authored CSS.** Production client style edges compile through the selected engine's CSS plugins (for example Tailwind) and the resolved `css` config; nested builds get fresh plugin instances. Dev and production keep one structured stylesheet channel; emitted CSS and referenced assets are content-hashed and served immutable. The SSG View Transitions stylesheet follows the same public payload record; zero inline script and style output is preserved.
- **Streaming SSR and Islands.** A managed page can stream before slow data resolves: one head and status, HEAD parity, backpressure, cancellation, errors before and after commitment, and usable HTML without scripts; the buffered path and renderer ownership remain. A complete island activates while a later one is still pending: independent loading/failure in either order, same-tag upgrade safety, DSD/Native/Lit interoperability, one activation per host, preserved typing/focus/selection/list identity, retry after truncation and no-JS links. Cancellation propagates request- and body-owned signals to pending work; late writers after invalidation cannot publish; the production registration helper defers to the document bootstrap until the body catalogue arrives, so an interrupted page registers nothing.
- **ISR (opt-in, host-owned).** Complete snapshots publish atomically; a late refresh cannot undo an invalidation; retained bytes are bounded; success is confirmed per request and publication requires EOF; stale readers share one refresh; the default Worker shares completed snapshots only. Local Node, SQLite, Worker and Durable Object trials cover the example; hosted latency, sustained memory and production rollout remain open.

### Release, consumer and documentation changes

- **Release and consumer tooling.** The release chain is deliberately lean: `publish-npm` pack/publish dry-run, `check-package-artifacts` (surface scans plus publint/attw), `check-package-graph`, the existing packed-starter smoke and the repository doc/seam/example validators. The one-off packed consumer matrix, published-consumer qualification orchestration, architecture simulation harnesses and their custom checks were removed in the tools reduction; generic link/layout/dependency checks are left to upstream tooling.
- **Documentation and security.** [ADR-0202](../adr/ADR-0202-beta1-http-entry-and-shared-protocol.md) records the HTTP entry, page helper, speculation headers and shared Protocol exports; [ADR-0203](../adr/ADR-0203-beta1-optional-framework-peers-and-vite-floor.md) records the optional Element/Compiler peers, built-in dev listener and Vite floor; [ADR-0152](../adr/ADR-0152-product-router-and-alpha-convergence.md) carries a Current position — HTML-first, WinterCG public boundary, Hono as the replaceable internal default engine — with the earlier optional/hard/optional Hono layers marked superseded, and ADR-0193 is superseded; ADR-0201 is amended. The [design principles](./design-principles.md) scope the whole repository (packages, tools, tests, docs, workflows), make P4 HTML-first and keep P3 pure WinterCG; [router-and-server-runtime](./router-and-server-runtime.md) describes the HTTP/Hono layering. Website guides, the API reference and the public-interface snapshot follow the same contracts; `docs-index`, `check-doc-claims`, `check-seams` and markdownlint keep the architecture index and seam registry honest. New CodeQL findings were fixed in code (safe generated literals, linear trailing-slash scan, parser/DOM/fd-safe fixtures, minimal explicit env for consumer senders); the two pre-existing `tools/lib/node-command.ts` Windows shim-launcher alerts were dismissed as false positives with the rationale recorded on the alerts.

### B1-01 Router Compiler import review

The review behind the [ADR-0152 amendment](../adr/ADR-0152-product-router-and-alpha-convergence.md): the Native compiler remains required for the Native `/vite` path but is not loaded by generic HTTP/Lit applications. After scan reuse, a TypeScript AST walk found 47 Router imports from Compiler subpaths or the root in 44 files (down from 49 in 46); three files use only types and one names the package only in diagnostic strings.

- Keep erased types for package and graph analysis, and keep the missing-peer diagnostic without loading the peer.
- Load Native build phases on demand: build config, manifests, setup, SSG and plugin creation/identity/asset joins; project creation, scanner access, HMR, style extraction, class discovery and diagnostics; package resolution and runtime chunk attribution; generated module identity, recipe emission and server host classification; scan and admission checks. Removing the transform hook alone still creates the Native project in `vite/plugin.ts`, so the independent HTTP entry avoids that plugin entirely.
- Remove direct analysis imports and share one memoized scan pass (by resolved file, source and syntax kind); the Native plugin passes its project to discovery and the client/SSR plugins adopt it when free; a failed read drops the pending entry and a target that already owns another project refuses adoption. Browser chunk attribution uses package names at build time; shared diagnostic formatting moved to Protocol and the shared queue no longer eagerly depends on Native phases.
- Effect on an installed Native route: manifest-side direct reads, TSX parse and semantic analysis each fell from one to zero per island while scan hits rose; `dist` and `dist-public` stayed byte-identical. Reverting the scan changes restores the extra work and the mid-walk inconsistency without changing the public API.

## Verification

### Local verification (2026-12-22, `9891bca85`)

The first full local run was produced from `9891bca85d73f69ec6b30fc113a9e6c3b764e358` on the toolchain above. `87fc10d43` changes only the ABI-matrix fixture; it was verified by the focused ABI-matrix suite and hosted CI, not by a second full local run. The `35672cfaa` cleanup commit was rerun locally: `check` passed, `test:node` passed 633 files / 6,405 tests (2 skipped), `site:build` emitted 66 pages and the full Chromium site E2E passed 444 tests. The later thin-WinterCG and tools-reduction cleanup was also checked locally: `check`, `site:build` (66 pages), the full Chromium site E2E (444 passed), docs/interface checks and tools typecheck/lint were green; `test:node` ran 567 files / 5,649 tests with 5,647 passed and 2 skipped, while two timing-sensitive tests flaked under the long parallel run and passed individually (hosted CI on that head is the authority).

| Check | Command or suite | Result |
| --- | --- | --- |
| Source gate | `pnpm exec vp run --no-cache check` | PASS — fmt, lint, typecheck, markdown, public-docs, check-examples (6 steps) |
| Site build | `pnpm exec vp run --no-cache site:build` | 66 pages |
| Node suite | `pnpm exec vp run --no-cache test:node` | 633 files, 6,405 passed, 2 skipped on `35672cfaa` (6,400 at `9891bca85`); thin-WinterCG/tools tree: 567 files, 5,647 passed + 2 skipped, two timing-sensitive flakes passed individually |
| Tools reduction | `tools` source + tests | 65 files / 14,612 lines (from 201 files / 47,089); tools `tsc`/`oxlint`/`oxfmt`/`vitest` green; pack dry-run + package-graph + surface check green |
| HTTP entry | `packages/router/__tests__/http-app.test.ts` | 15/15 at `9891bca85`; 18/18 with the thin-WinterCG cleanup cases |
| Site E2E | full Chromium site E2E | 444 passed on both trees |
| Regression suites | Tailwind authored CSS, option dependencies, option-label three-engine parsing, disabled projection, release tooling | passed |
| ABI matrix | ABI-matrix fixture runner (removed in the later tools reduction; fixtures remain under `tests/fixtures/abi-matrix/`) | 47/47 at `87fc10d43` |
| Seams | `node tools/repo/check-seams.ts` | 204 rows / 204 explicit / 204 guarded (235 before the tools reduction; 31 retired) |

### Not verified

- CI-skipped heavy jobs on the recorded heads: `e2e-full`, `bfcache`, `node-serve-smoke`, `packed-consumer-matrix`, `fresh-install`. The later tools reduction removed `node-serve-smoke` and `packed-consumer-matrix`; `e2e-full`, `bfcache` and `fresh-install` remain dispatch-only heavy jobs and are still unverified on the candidate.
- Post-publish `--mode runtime` qualification against real packed and published artifacts; full packed/browser/runtime gates on a frozen candidate.
- Hosted response headers, hosted stream delivery and retention, speculative navigation through hosted headers, and the shared entry-map cost.
- Published upgrade/rollback, the published Oros pairing and hosted cloud application acceptance (FULL-01, FULL-02).
- Sustained memory and long-term heap behavior; local streaming/ISR trials cover bounded cases, not a hosted plateau.
- Independent verification of a frozen candidate and the B1-03 API contract freeze. The local full suite ran on `9891bca85`, `35672cfaa` and the later thin-WinterCG/tools cleanup; `87fc10d43` has focused and hosted evidence only.
- Third-party web-component T1 snapshot admission beyond the recorded probes and untested adapters; T2 qualified only the recorded Material button route.
- Page-function diagnostics close the build diagnostic; a direct request during a broken edit still returns a generic JSX 500.

## Remaining gaps and rollback notes

**Open gates.** B1-03 remains open: no frozen candidate, no public API freeze and no publication; versions stay `1.0.0-alpha.20`, and publication follows required CI plus full qualification on the candidate SHA. A current site + published framework pair cannot build because the published UI archive lacks the `./site-header.css` export added in `1063495b5`; the earlier site is a rollback reference, not a substitute for current site evidence. Third-party T1 snapshot admission and full snapshot qualification remain open (local probes deny the replayed Shoelace snapshot and retain T0). Full-qualification heavy jobs, hosted headers and stream delivery, sustained load, cloud credentials and hosted rollback remain unverified.

**Rollback notes.**

- **Package switch and reversal (B1-02).** Replaying the Native quote against published Alpha20 archives, local archives and a restored manifest/lockfile passed builds, typecheck, browser journeys and `npm ci` integrity checks. Removing the old transitive Compiler path makes a Native app fail with `OE_ADAPTER_NATIVE_PEER_MISSING` and the install hint; adding the matching Compiler devDependency restores build and typecheck. Roll back manifest fields, starter template/lockfile, dev listener and removed exports together; a mixed Router/Element/Compiler/Protocol version set is outside the published minimums in [ADR-0199](../adr/ADR-0199-published-minimums.md).
- **Application revision rollback.** The [mixed quote example](../../examples/mixed-quote/README.md) keeps per-call component registration factories so two revisions can be served from one process; separate Node processes behind one loopback origin passed the same switches. An older direct registration still conflicts with the new factory in the same registry, and this covers a local app revision change, not a hosted traffic switch or a published framework upgrade.
- **Asset retention.** A same-origin production rehearsal visited versions 0 → 1 → 2 → 1 → 0 → 2 with normal caching and preserved clicks while all three asset graphs stayed available; an old page cannot recover after its host deletes the assets it needs. A Node/SQLite replay kept the expected version across restarts without re-rendering. Local archive replays, revision switches and rollback rehearsals are not hosted or published qualification.
