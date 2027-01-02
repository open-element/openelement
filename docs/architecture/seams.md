---
status: active
topic: Cross-system seams (Clean-Slate Beta 4 registry)
summary: Clean-Slate Beta 4 seam registry read by tools/repo/check-seams.ts; retired Beta 3 seams remain recorded below with their exact names.
---

# Seams registry

[P8 of the design principles](./design-principles.md#p8--seam-single-ownership) requires every seam — a boundary where one system writes what another system reads — to name one owner, to derive what crosses it, and to carry a standing consumer-form test. The amendment is [ADR-0163](../adr/ADR-0163-seam-single-ownership.md); this file is the live Clean-Slate Beta 4 registry.

Adding or touching a seam means adding or updating its row and its guard test in the same change. Each Owner cell carries `ONE owner:` exactly once and names one existing repository path. Every seam that existed at the merge base and is no longer active is recorded once under Retired seams with its exact name and reason.

**Vaccine clause (KR-5):** every seam row states what the reader does when the artifact is missing or unreadable under the literal `Missing/unreadable behavior:` clause.

In `gate:source`, `tools/repo/check-seams.ts` checks the registry and the [shim inventory](./shim-inventory.md). Every seam row carries the literal `Missing/unreadable behavior:` clause, every guard path is Git-tracked, and the run prints the row summary.

| Seam | Owner | Direction | Crossing artifacts | Guard test |
| --- | --- | --- | --- | --- |
| Protocol wire and URL security | ONE owner: `packages/protocol/src/security.ts` defines the shared HTML escaping, URL-sink screening, blocked meta list and marked style-link serializer. | Compiler codegen, SSR serializers, Router head/form writers and client bindings → HTML attributes, text nodes, URLs and marked stylesheet links | The shared `VOID_TAGS`, `URL_SINK_ATTRIBUTES`, `BLOCKED_HTTP_EQUIV`, `STYLE_LINK_MARKER_ATTR`, `isUnsafeUrlValue`, `isSafeAttributeName`, `escapeHtml`, `escapeAttr` and `formatMarkedStyleLinkTag` rules. Missing/unreadable behavior: absent or undefined attribute values are omitted (ARIA booleans serialize as strings); unsafe attribute names, script-bearing URL schemes and unsafe stylesheet links fail closed with an OpenElementError and no raw fallback is emitted. | `packages/element/__tests__/protocol.test.ts` checks the constants, escaping, URL screening and marked style-link serializer. `packages/element/__tests__/ssr.test.ts` checks attribute/URL enforcement through SSR serialization. |
| Island wire attributes and prop seeds | ONE owner: `packages/protocol/src/island.ts` owns the island host attributes, hydration strategy vocabulary and prop-seed parser. | SSR host serializer and compiler call sites → browser island runtime host attributes and reactive props | The `SSR_LIGHT_ATTR`, `ACTIVATE_ATTR`, `MEDIA_ATTR` and `PROP_SEED_ATTR` spellings, the `HYDRATE_STRATEGIES` vocabulary, tag grammar validation and camel/kebab conversion helpers. Missing/unreadable behavior: an absent or malformed prop-seed attribute parses to an empty object with prototype-polluting keys stripped; unsupported hydration strategies fail validation instead of defaulting; absent media attributes use the plain host schedule. | `packages/element/__tests__/protocol.test.ts` checks the wire constants, tag grammar, conversions and prop-seed sanitization. `packages/compiler/__tests__/codegen-ssr.test.ts` checks call-site hydration attributes and reserved names. |
| Element signal engine | ONE owner: `packages/element/src/runtime/signal.ts` implements the reactive graph and scope lifecycle used by compiled bindings and public primitives. | Public signal, computed, effect, batch and untrack calls → dependency graph → compiled DOM bindings and cleanup scopes | Signal reads, computed caching, glitch-free batch notifications, effect dependency release and scope-owned disposals. Missing/unreadable behavior: a computed with no active subscribers stays lazy and recomputes on demand; an effect whose callback returns no cleanup has nothing to dispose; disposing a scope runs each cleanup once, and a throwing cleanup propagates while stopping further subscriptions. | `packages/element/__tests__/signal.test.ts` exercises diamonds, computed caching, dependency release, batching, untracking, subscriptions, scopes and effect cleanup. |
| Element DOM bindings and moveBefore | ONE owner: `packages/element/src/runtime/dom.ts` writes reactive text, attributes, events, refs and trusted HTML into existing DOM nodes. | Compiled client bindings → server-rendered or client-created DOM nodes | Template cloning, marked-style-link-skipping child walks, reactive text and attribute writes, event listener cleanup, ref handles, trusted HTML sinks and state-preserving node moves. Missing/unreadable behavior: child walks skip leading marked style links; an unsafe or absent URL-sink value removes the attribute; unbranded HTML throws OE_UNSAFE_HTML; when the platform lacks moveBefore the runtime falls back to insertBefore. | `packages/element/__tests__/runtime.browser.test.ts` checks hydration identity, bindings, styles, URL sinks, trusted HTML and moveBefore focus preservation. `packages/compiler/__tests__/compiled-runtime.browser.test.ts` checks compiled list reordering in Chromium. |
| Element host lifecycle and hydration | ONE owner: `packages/element/src/runtime/host.ts` defines the custom-element host, light/shadow root selection and lifecycle hooks. | Custom-element registration and attribute/connect events → island mount context, pre-upgrade queue replay and lifecycle scope | The `defineIsland` definition shape, observed attributes, prop seeding, light/DSD root adoption, style-link injection, pre-upgrade event replay, `onConnect`, `onDispose`, `onPropertyChange`, `useHost` and `emit` channels. Missing/unreadable behavior: repeated registration of an already-defined tag is a no-op; a missing mount scope makes lifecycle hooks inert; a missing shadow root is created open/closed as declared; existing marked style links prevent duplicate delivery; connectedMoveCallback preserves live state across moves. | `packages/element/__tests__/runtime.browser.test.ts` checks light/shadow hydration, pre-upgrade replay, property hooks, theme mirroring, reconnect and error hooks. `packages/router/__tests__/router-e2e.browser.test.ts` exercises hydrated and client-only islands through a built server. |
| Element control flow anchors | ONE owner: `packages/element/src/runtime/control.ts` owns reactive conditional branches and keyed list reconciliation. | Conditional and list signals → anchor comments, branch scopes and reconciled keyed DOM nodes | Branch end markers, per-branch cleanup scopes, keyed item signal/index state, hydration adoption and moveBefore ordering. Missing/unreadable behavior: a detached anchor throws OE_ANCHOR_DETACHED; duplicate keys throw OE_EACH_DUPLICATE_KEY; hydration without a matching end marker creates one instead of adopting unrelated nodes; removed entries dispose their scope and nodes. | `packages/element/__tests__/runtime.browser.test.ts` checks branch switching, hydration adoption, keyed reordering and focus preservation. `packages/compiler/__tests__/compiled-runtime.browser.test.ts` checks compiled conditionals and keyed lists. |
| Element WCCG context protocol | ONE owner: `packages/element/src/runtime/context.ts` implements typed context tokens, providers, consumers and the Lit reactive controller bridge. | Provider hosts and provider-announcement events → context-request bubbling across DOM and shadow roots → consumer signals | The `createContext`, `provideContext`, `useContext` and `attachContextProvider` APIs plus `context-request`/`context-provider` event shapes and `LitContextController`. Missing/unreadable behavior: an unprovided token yields its declared default value; a consumer ignores events with non-function callbacks; provider removal or consumer cleanup unsubscribes; a late provider announcement re-requests the current value while preserving the last delivered value when detached. | `packages/element/__tests__/runtime.browser.test.ts` checks synchronous, reactive, shadow-crossing, late-provider and Lit context flows. `packages/compiler/__tests__/compiled-runtime.browser.test.ts` checks compiled TSX context consumers. |
| Element FACE form internals | ONE owner: `packages/element/src/runtime/form.ts` wraps ElementInternals for form-associated islands. | Form-associated host input/change events and authored validity writes → ElementInternals value and validity state | The `useFormInternals` helper channels setFormValue, setValidity, checkValidity, reportValidity, validity, states and form. Missing/unreadable behavior: calling the helper outside a form-associated island throws OE_FORM_NOT_ASSOCIATED; a rejected validity flag produces a localized fallback message; the invalid custom state is only published after the control is touched. | `packages/element/__tests__/runtime.browser.test.ts` checks FACE value publication, validity messages and touched invalid state. |
| Element SSR rendering and streaming | ONE owner: `packages/element/src/ssr/index.ts` owns server rendering of intrinsic markup, island hosts, documents and streaming bodies. | Component SSR functions and trusted nodes → escaped HTML bytes and ReadableStream chunks | The `__h`, `__t`, `renderIslandHost`, `renderToString`, `renderToStream`, `wrapInDocument` and `documentStreamParts` serializers. Missing/unreadable behavior: missing optional attributes and null children serialize to nothing; unsafe tag names, attribute names, URL sinks and unbranded innerHTML fail closed with OpenElementError; async nodes in synchronous rendering throw instead of blocking; a rejected async node errors the stream controller. | `packages/element/__tests__/ssr.test.ts` checks escaping, URL sinks, island hosts, streaming order, async failures and document wrappers. |
| Compiler tag derivation and collisions | ONE owner: `packages/compiler/src/tag.ts` derives deterministic custom-element tags and detects duplicate claims. | Component file paths and explicit defineElement options → custom-element tag claim table | Kebab-case conversion, the canonical `oe-` prefix for names without a dash, index-file parent naming and collision diagnostics. Missing/unreadable behavior: a name that cannot form a valid dashed tag gains the `oe-` prefix; duplicate claims return an OEC9056 error naming both files and fail compilation; path separators are normalized before derivation. | `packages/compiler/__tests__/tag-and-liveness.test.ts` checks tag derivation, kebab conversion and OEC9056 collision diagnostics. |
| Compiler liveness and diagnostics | ONE owner: `packages/compiler/src/liveness.ts` analyzes authored TSX modules for liveness, roots, props, slots, CSS, events and diagnostics. | Authored TSX module sources and imports → analyzed component facts and fail-closed diagnostics | The `analyzeModule` result shape, live primitive classification, browser-DOM global scoping, prop type extraction, slot collection, CSS imports and diagnostic codes including OEC9043, OEC9051, OEC9052 and OEC9056. Missing/unreadable behavior: a module with no component throws OEC9001 at compile time; legacy openElement sidecars produce OEC9051; browser DOM globals outside client-only scopes produce OEC9043; malformed parse trees surface parse diagnostics rather than partial components. | `packages/compiler/__tests__/tag-and-liveness.test.ts` checks liveness primitives, static/server classification, shadowroot detection, sidecar refusal, OEC9043 scoping and prop/slot/CSS extraction. |
| Compiler client code generation | ONE owner: `packages/compiler/src/codegen-client.ts` lowers analyzed live components into `defineIsland` client modules and static stubs. | Analyzed component IR and styles → client module imports, cached templates, bindings and island definition options | The generated template table, `defineIsland` root/formAssociated/observedAttributes/styles options, walk/tx/at/on/ref/control bindings and zero-byte static stubs. Missing/unreadable behavior: static components emit only a marker stub with no registration or runtime code; unsupported JSX in a live component fails with a structured compiler diagnostic; when no explicit style resolver is supplied, imported CSS specifiers are passed through unchanged. | `packages/compiler/__tests__/compiled-runtime.browser.test.ts` executes compiled client output in Chromium. `packages/compiler/__tests__/compile-speed-and-size.test.ts` checks compiled bundle budgets. |
| Compiler SSR code generation | ONE owner: `packages/compiler/src/codegen-ssr.ts` generates server-side component and route modules with escaping and hydration metadata. | Analyzed component/server module and resolved imports → SSR functions, helper stubs and island host markup | The `generateServerModule` output, component call resolution, SSR primitive stubs, hydration-only placeholders, island tracking calls, marked style links and security matrix checks. Missing/unreadable behavior: unknown or dynamic hydrate strategies fail closed with OEC9054; unsafe static URL sinks and prototype-polluting prop keys fail at compile time; async text throws instead of serializing a promise; an unresolved relative import falls back to a local static call. | `packages/compiler/__tests__/codegen-ssr.test.ts` checks starter SSR output, call-site hydration, DSD roots, conditionals, lists, SSR security and stubs. |
| Router HTTP route middleware | ONE owner: `packages/router/src/http.ts` matches WinterCG requests to static, parameterized and wildcard route records. | Route records and WinterCG Request objects → matched method handler, delegated next or 405 response | The `createRouteMiddleware` matcher, URLPattern priority scoring, parameter decoding, automatic HEAD/OPTIONS behavior and Allow headers. Missing/unreadable behavior: an unmatched path delegates to the supplied next handler or a plain 404; a matched path without a method handler returns 405 with Allow; invalid method names, duplicate handlers and empty route tables throw during construction; malformed percent-encoding falls back to the raw parameter. | `packages/router/__tests__/http-middleware.test.ts` checks static/param/wildcard matching, HEAD/405/OPTIONS behavior and invalid route validation. |
| Router fetch middleware security | ONE owner: `packages/router/src/middleware.ts` implements CORS, CSRF, security headers and strict CSP middleware. | Request metadata and response headers → CORS preflight/reflection, CSRF rejection and security policy headers | The `createCorsMiddleware`, `csrf` and `isCsrfAllowed`, `securityHeaders` and `csp` middleware shapes plus RFC 9457 CSRF responses. Missing/unreadable behavior: an absent Origin receives no CORS grant; untrusted preflights return 403; cross-site or metadata-less mutating requests fail closed with a 403 problem response; invalid CORS origins, wildcard-plus-credentials, invalid CSP directives and malformed nonces throw OpenElementError; existing immutable headers are cloned before mutation. | `packages/router/__tests__/http-middleware.test.ts` checks CORS, CSRF, security headers, CSP serialization and the Hono bridge. |
| Router document serialization and Speculation Rules | ONE owner: `packages/router/src/document.ts` renders validated HTML documents synchronously and as streams. | Site head, app head, route head, stylesheets, scripts and body nodes → complete HTML bytes or ReadableStream chunks | The `renderDocument` and `renderDocumentStream` output, head meta/link/script/structured-data normalization, Speculation Rules generation, view-transition stylesheet and island loader descriptors. Missing/unreadable behavior: absent optional head fields render no tag; unsafe head URLs, blocked http-equiv values, invalid fragments and malformed structured data fail closed with UNSAFE_HEAD_INJECTION; a promise or async iterable body in synchronous rendering throws OE_ROUTER_RESPONSE_INVALID; streaming flushes the head before awaiting the body. | `packages/router/__tests__/document-and-streaming.test.ts` checks head merging, blocked meta, Speculation Rules, view transitions, structured scripts and streaming order. |
| Router runtime request handler | ONE owner: `packages/router/src/runtime/server.ts` turns a route and middleware manifest into a WinterCG fetch handler. | Manifest routes, API routes, layouts and middleware plus an incoming Request → SSR, action, API, redirect, error or streaming Response | The `createOpenElementHandler` handler, route priority matching, CSRF gating, action fail/redirect/raw Response outcomes, loader data, layout wrapping, per-request island/form tracking, ErrorBoundary fallback and error scrubbing. Missing/unreadable behavior: an unmatched path renders the 404 route when present or a plain 404 response; unsupported methods return 405 with Allow; a page route without a module returns 404; thrown loader or render errors render the route ErrorBoundary or a production-safe 500 without stack traces; missing island assets are skipped while rendered island tags still default to load activation. | `packages/router/__tests__/build-and-ssg.test.ts` checks built route manifests and API/static serving. `packages/router/__tests__/router-e2e.browser.test.ts` checks SSR, actions, forms, CSRF and 404 through HTTP. |
| Router Vite single-graph plugin | ONE owner: `packages/router/src/vite/index.ts` owns project discovery, client/SSR environments, static prerendering and dev middleware. | Project routes, islands and conventions plus Vite environments → client manifest, virtual entries, dist-public pages and dev server responses | The `openElement` plugin arrays, virtual server-entry/island-loader/form-enhance/theme/island modules, TSX transforms, `buildApp` orchestration, `finalizeBuild` output and dev request middleware. Missing/unreadable behavior: discovery error diagnostics stop the build before any output is emitted; a missing Vite client manifest entry skips that island asset record; a missing built server fetch export fails the build with an explicit error; dev asset requests delegate to Vite and unknown paths fall through to the app handler rather than fabricating output. | `packages/router/__tests__/build-and-ssg.test.ts` checks real client/SSR builds, prerendered HTML, CSS, manifests, virtual routes and ledger records. `packages/router/__tests__/cli-commands.test.ts` checks project discovery diagnostics through the CLI. |
| Router static server and built entry | ONE owner: `packages/router/src/cli/static-serve.ts` serves dist-public files and delegates dynamic paths to the built WinterCG entry. | dist-public static files, dist/server/entry.js or index.js and Node HTTP requests → static or dynamic HTTP responses | The `resolveStaticFile`, `serveStatic`, `createStaticServerHandler` and `startStaticServer` APIs, realpath containment checks, content-type lookup, HEAD handling and built-entry fallback loading. Missing/unreadable behavior: parent-directory or symlink escapes return 400/403; an unmatched static path returns null and falls through to the dynamic handler or a 404; a missing built server entry serves static files only; a failed file read returns null/404 and handler failures answer a generic 500 without leaking error text or stacks. | `packages/router/__tests__/build-and-ssg.test.ts` checks resolution, traversal/symlink blocking, static/dynamic composition and generated server output. `packages/router/__tests__/router-e2e.browser.test.ts` exercises the built static server end to end. |
| WWW shared site chrome and navigation | ONE owner: `www/site-html.tsx` renders the shared header, footer and documentation shell for generated site pages. | Site route props, locale, navigation items and page content → shared server-rendered chrome and links | The `SiteHeader` and `SiteFooter` components, locale alternate links, theme controls, search trigger and docs/home navigation composition. Missing/unreadable behavior: optional path and alternate props fall back to the locale home path through navigation helpers; missing required navigation or page props are not silently invented and fail the rendered-site tests instead. | `www/tests/site.test.ts` checks shared chrome, locale alternates, navigation, a11y links and theme/search controls in built pages. |
| WWW public security and cache headers | ONE owner: `www/public/_headers` declares the site hosting security policy and per-path cache rules. | Site public tree build → hosting edge headers for every published path and immutable asset class | The root security headers (CSP, nosniff, frame denial, referrer policy, permissions policy, HSTS), immutable cache rules for `/client/*` and `/assets/*`, brand/pagefind cache rules and the no-store `_redirects` rule. Missing/unreadable behavior: the build copies the public tree verbatim; an absent or incomplete headers file fails the deployment tests instead of shipping an unpinned edge policy. | `www/tests/deploy.test.ts` checks the shipped `_headers` directives and cache contracts. `www/tests/site.test.ts` checks the deployment links and asset policy. |
| WWW public redirects policy | ONE owner: `www/public/_redirects` declares the canonical legacy error-alias redirects. | Legacy `/reference/errors` alias URLs → host 301 redirects to canonical localized `/errors/` pages | Exactly four canonical 301 alias rules for English and Chinese slash spellings, with no stale guide or compiler aliases. Missing/unreadable behavior: the build copies the public file verbatim; an absent or drifted redirects file fails the deployment test rather than silently dropping redirects. | `www/tests/deploy.test.ts` checks the exact published redirect rules and absence of retired aliases. |
| WWW public API reference projection | ONE owner: `www/reference.ts` projects package declarations and error catalogs into the bilingual reference pages and searchable reference index. | Element, Router and protocol TypeScript declarations and public error-code exports → reference page data and built reference artifacts | The reference module resolver, exported symbol projection, error-guide anchors and `trimEdges` helper. Missing/unreadable behavior: an unreadable package export or missing reference module fails the site build; a missing documented error code or anchor fails the reference tests instead of publishing an incomplete guide. | `www/tests/reference.test.ts` checks error-guide single-sourcing and anchors. `www/tests/site.test.ts` checks the published reference artifacts and searchable pages. |

## Retired seams

- **Mount registry** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Public effect cleanup** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Browser fixture stylesheet delivery** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Tailwind document entry (alpha9 C2 #1505; externalized alpha15 S lane)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Generated exports in installed packages** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Tailwind class-candidate channel (alpha15 S lane)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Template ↔ repo hygiene knowledge** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Generated runtime probe build define** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Element sideEffects declaration** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Element runtime error-message strip (#1546)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Document client element base** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Client island bundle SSR strip** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **SSG View Transitions stylesheet** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Element-runtime shared chunk layout (#1544; B2 lazy surface; B2 gap (a) eager helper)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Document-scoped client entry** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Production document island catalogue** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Packed package constructor attribution** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Document bootstrap dependency preload** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Document-scoped form enhancement** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Island stylesheet asset (#1553, ADR-0164; #1558)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **DSD stylesheet handoff (#1553, ADR-0164; alpha15 S lane S5-C)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **CSS import compatibility (#1553, ADR-0164; #1558)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Dev host request delegation (alpha15 S lane, S-C1.3 follow-up)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Site counter measurement → Home and architecture** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Site document stylesheet** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Site font delivery (H lane; supersedes the #1554 CDN pins)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Reading-shell font preloads** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **External speculation rules** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Pagefind output filter (#1555)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Theme broadcast attribute on compiled hosts (#773 writer; hydration classification)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Release packs → packed artifact and consumer checks** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **SSG prerender dispatch marker (#1560)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Block-builders runtime specialization (#1548, ADR-0166)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Layout-convention compile-gate admission (alpha15 R batch 3)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Router lifecycle bin (#1633)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Tailwind source resolution (#1633; alpha15 S lane)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Error document: SSG emission ↔ static serve read (H lane, KR-7)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Package-island externalization (alpha.13 I1, KR-10a)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Package admission ↔ component delivery (alpha15 consolidation follow-up; corrects ADR-0167 §3)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Compiled-artifact style-edge adoption (alpha.13 I1, KR-10b)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **~~ErrorBoundary base-class admission (alpha.13 I2, KR-11)~~ **RETIRED (Alpha16, 2026-11-23)**** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **~~trustedHtml property default at SSR (alpha.13 I3, KR-12)~~ **RETIRED (Alpha16, 2026-11-23)**** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **~~Compiler-emitted lifecycle capture wrapper ↔ base-class `_captureError`~~ **RETIRED (Alpha16, 2026-11-25; commit `8d5058891`)**** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **SSR nested-serialization boundary capture (alpha.13 artifact honesty)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Style provider port (alpha15 stage 2B, ADR-0168)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Package component admission (alpha15 auto-admission ruling; ADR-0167 §3)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Error-reporting qualification: the scan-phase fatal report and the dev recovery reports (#1616)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Machine-readable diagnostics envelope (#1612)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Server function page lane (alpha15 server architecture; R1 compiler core, R2 route wiring; ADR-0169)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **JSX module admission and source identity** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Enhance-layer readiness announcement (alpha15 R3 lane; #1544/B2 follow-up)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Late-host activation give-up announcement (alpha15 T8 lane; KR-17, #1544/B2 follow-up)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Private artifact namespace: SSG emission ↔ static dispatch (alpha15 S-01; ADR-0171)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Request-time admission predicate (static dispatch ↔ generated server entry; #1215, Alpha19 R2-b)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Router public deployment payload (#1637, #1640, #1641, #1643; S5-01 lifecycle)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **SSG output record ↔ page pruning and publication** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Production island discovery and client delivery** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Per-page island manifests ↔ output invalidation and public payload** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Incremental Router build-output rewrites** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Request-time server manifest version stamp** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Publish manifest version, completeness and invocation ownership** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **SSG page render ownership split (S3-04)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Router's private Vite build trigger (Alpha19)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Browser module environments (#1618)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Client JavaScript payload closure (#1633 and #1653)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Public context release (`consumeContext` bridge disposal)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Dev module invalidation** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Dev-server close handoff (watch rescan queue ↔ Vite close)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Nested host slot content → static ranges** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Generated-leaf SSR artifact (M08-1a static, M08-1b dynamic, M08 input/void, M08 list)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Light-root slot-anchor projection (alpha16)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Generated-leaf claim diagnostic origin (M08-4)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Generated-element shell ↔ generated leaf module (M09-0)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Reactive props channel (ADR-0183 D-5 and 2026-12-02 amendment)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Generated-element shadow root and DSD claim parent (M09-shadow)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Generated Native Custom Element emitter ↔ shell ↔ client registration (M09-1a/M09-1b)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Island sidecar platform facts ↔ generated descriptor (M09-2a/D-props: D-root-source, D-delegatesFocus, property table)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Generated DSD host producer (M09-2a)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Generated-host SSR vertical (M11 direction slice, NOT an M11 or M11-3 exit; in-tree)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Generated constructor property-only rows → server host arguments** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Shadow-including claim ancestor walk (M09-2a, R7)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Fetch middleware chain (`middleware.use` / `app/middleware.ts` / route `export const middleware`)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Intrinsic event/ref installation on the generated leaf (M09-2c)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Property-only non-primitive retention on the generated element (M09-2d, plan §14)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Generated-element form association and value publication (M09-2d)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Native array map traversal → generated page output** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Mount-only generated region ownership** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Page imports in generated server entries** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Build-time page-kind classification (M11-1 / M01 C07; 2026-11-15 working tree)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Generated-element depth-1 nested instance ledger (16b-LC retained-child; 2026-11-15 working tree)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Author lifecycle intrinsics ↔ generated-element instance/connection scopes (16b-LC; 2026-11-15 working tree)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Author error boundary intrinsic ↔ generated-element capture points (16b-EB; 2026-11-18 working tree)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Author ref-handle intrinsic ↔ generated-element retained setup record (16b-REF; 2026-11-19 working tree)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Compiler-erased emit intrinsic ↔ generated-element host element record** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Typed props → inferred generated-element property rows** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Package component styles in generated Shadow DOM (#24, ADR-0186 D-5)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Generated-island style declaration ↔ existing router style plan (GH #1800; 2026-11-15 working tree)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Build-context style registry lifetime (RK-03 and RK-04)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Direct page descriptor renderIntent mode validation (function-page lowering; 2026-12-27)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Generated-leaf form-control SSR bytes (2026-11-24)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Controlled select → option lists (R01)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Generated input value claim (2026-11-25)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Generated light composition → public SSR renderer (2026-11-25)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Explicit function page rendering** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Explicit HTTP application build** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Optional Hono adapter** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **File API route selection and method dispatch (R01)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Node disconnect before response headers (R05)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **HEAD response body disposal (R02)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Installed dev runtime prebundle identity** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **html[data-theme] broadcast (pre-paint boot ↔ appearance controls)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Server→client property JSON seed channel (M09-2d D-18c; 2026-11-16)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Route→document stylesheet fact chain (light-root styled islands; 2026-11-16)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Dev page text edits** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Dev route rescan → route-derived facts (audit RK-06; 2026-12-08)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Client island entries and generatedLane build fact (M11-3; 2026-11-16)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Workspace-package island site admission (D1=A; 2026-11-16)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Dev declared-shadow-sheet service channel (dev server; 2026-11-16)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Document-services page floor (client entry → browser document)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Generated page roots in enhanced-form morphs** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Generated context owner tree (16b-CTX; 2026-11-19 working tree)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Page URL forms and styled 404** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Package export map → API reference** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Standalone generated-element module preamble → emitted module** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Imported props types → generated Element props** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Authored rest props → generated setup** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Authored parameter default → generated Element descriptor and live read site (A19-01; widens the former string preserve-absence row)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Conditional setup assignments → generated bindings** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Lexical component choice → generated JSX** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Router recipe graph identity → admission** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Compiler module facts → Router graph discovery** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Component package producer → Stock Router (ADR-0187)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Cross-entry URL → route identity (Alpha19 Router lane)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Source Map v3 document of generated modules** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Public error-code vocabulary** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Action request-body limit and buffered twin** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Conditional-arm grammar (return and slot positions)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Hostless component namespace** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Component-reference prop admission (mount and SSR)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Project-root anchor (RK-02/R2)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Installed package manifest content version → package admission and dev restart gate (RK-08)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Dev recipe-refresh window ↔ cached SSR evaluation failure (FLAKE-01)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Mount dispatcher module-evaluation registration (audit RK-12)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Error telemetry hook slot (audit RK-14)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Element SSR style configuration channel (audit DES-01)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Dev authored-CSS digest index lifetime (DES-03)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Generated host reconnect props snapshot → claim-time props and post-claim refresh (S1-07)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Claim-pass HTML-namespace memo scope (S1-08)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Pre-upgrade capture declared-island tag set page key (S1-09)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Starter version pins (S2-12)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Package identity by package.json scope → admission, style and dev pre-bundle decisions (DUP-09)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **TypeScript compiler API dependency → Router Native scanners (B2-01)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **PostCSS dependency → Router Native style passes (B2-02)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Deferred composing SSR shadow island style admission (B2-05)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Dev discovery before style hooks (DUP-10)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Build invocation exclusivity ↔ ambient NODE_ENV and exit diagnostics records (DES-04)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **URL-scheme character-reference decoding (V1-04)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Request-time HTML document encoding** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Channel header merge (S3-02)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Generated-element prop-seed wire name (S3-11)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Package-island generated-host resolution (V3-M3)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Output path to route derivation (S5-09)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Host theme attribute reconnect resync (S1-01)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Host-attribute pair → host tag markup serialization (S1-02)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Marked stylesheet link shape → delivery-prefix readers (S1-05)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Generated-leaf emission facts ↔ generated-element tail and recipe lane (S4-02/S4-03)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Component package source facts → published package manifest and staged tree (S4-04)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Island sidecar property-table vocabulary (S4-05)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **CI publish dry-run archive binding** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Vite client build manifest → client asset consumers (S5-04)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Request-time client asset module (S5-04)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Branded signal subscription ↔ @preact/signals-core delivery tracking (audit AUDIT-01 F1)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Site document token layer and media adaptation order (AUDIT-04)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Article collection URL map (AUDIT-04)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Site locale configuration (AUDIT-04)** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Site document chrome and responsive sidebar** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Site public asset caching and security headers** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Site public redirects policy** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Head style boundaries** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Route head pragma admission** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Structured head script attributes** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Island delivery strategies** — Retired. Replaced by the Clean-Slate Beta 4 engine.
- **Runtime error-code inventory → generated reference page** — Retired. Replaced by the Clean-Slate Beta 4 engine.
