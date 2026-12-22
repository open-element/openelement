---
status: active
topic: Design principles (P1–P8)
summary: The design constitution; every change is reviewed against it and amending it requires an ADR.
---

# Design principles

This document is the design constitution of OpenElement. It governs every
change to the framework's public contracts, runtime surface, build machinery and
the repository itself. It is maintained as a living document; amending it
requires an ADR.

The key words **must**, **should**, and **may** are to be interpreted as
normative requirements, recommendations, and permitted options.

The working rule is **comply or explain**. A change that deviates from a
principle is not forbidden, but the deviation must be named in the commit
message or ADR, citing the principle it trades against. An unnamed deviation
is a defect and is reverted.

## Scope: the whole repository

These principles govern the whole repository — package source (`packages/`),
tools (`tools/`), tests and fixtures, documentation (`docs/`, `www/content/`)
and workflows (`.github/workflows/`). They are not limited to the public runtime.
Tooling is subject to P1, P5, P6 and P8 as much as shipped code: a generic
capability goes upstream to an established tool first; custom code is kept only
for a project-specific gap and lands with a retirement condition. Release,
qualification and checking machinery follow the same rule.

Cross-runtime rule: runtime and shared code stays Web Standards and WinterCG
first (`fetch(Request): Response`, Web APIs). Node is confined to host adapters,
the CLI, build and repository tooling; a runtime feature must not be hard-wired
to Node. A Node-only helper needs an explicit adapter boundary, and every claimed
runtime is exercised on the public contract it shares.

## Preamble: why this framework exists

Per [The Extensible Web Manifesto][ewm], the standards process succeeds by
adding low-level capabilities to the platform and by explaining high-level
"magic" in terms of those primitives. Libraries and frameworks exist to
pioneer what the platform has not yet absorbed — and to be absorbed.

OpenElement takes that loop seriously. The framework is a **minimal delta on
top of web-standard APIs**: it supplies only what the web platform does not
(yet) provide, pays for it at build time wherever possible, and treats every
piece of itself as debt that must be deletable when the platform catches up.
Declarative Shadow DOM, CSS `@scope`, the Speculation Rules API, and View
Transitions are features this project adopted precisely because they let
framework code be deleted.

## Priority of constituencies

When principles conflict, decide in this order, adapted from the
[W3C TAG design principles][tag-dp]:

1. People using sites and apps built with OpenElement
2. Authors building with OpenElement
3. Implementors of OpenElement itself
4. Elegance of the implementation

A change that is convenient for the implementation but costs authors or users
loses. A change that is elegant internally but adds runtime surface to shipped
applications loses.

## Five design questions

Human developers and agents follow the same [developer guide](../../DEVELOPER.md)
and provide the same evidence. Start with the affected questions below, then
apply P1–P8 using the constituency order above to resolve conflicts. These questions describe design goals.
Only tested behavior supports a compatibility claim.
[Decision record](../adr/ADR-0192-design-review.md)

- **Runtime Agnostic (P3, P8).** Which host capabilities does the change need?
  Isolate them in adapters. Exercise the same public contract on each host
  claimed for that feature.
- **Web Standards First (P1, P5, P7).** Which native behavior can we reuse?
  Identify the gap, the closest precedent and when we can delete the workaround.
- **HTML First (P2, P4).** What content, links and controls arrive in the HTTP
  response before scripts run? Inspect the response itself.
- **Progressive Enhancement (P4).** Which tasks still work with scripts delayed,
  disabled or failing? Exercise the fallback and recovery for script-dependent tasks.
- **Agent First (P6, P8).** Can an agent discover the API, act on a diagnostic
  and verify a fix using published artifacts alone? Derive human and machine
  views from the same facts. Keep build tools out of the consumer's runtime.

For portable components, compare one instance with many instances of the same
component, then compare one package with many distinct packages in a consumer
build. Measure HTML and JavaScript separately, raw and compressed. Inspect
the module graph for duplicated helpers and styles, and the DOM for repeated
structure. Compression saves transfer bytes but leaves the DOM intact.

## P1 — Use the platform

The platform is the default implementation. The framework must not reimplement
what the web platform already provides, and what it provides to fill a gap is
debt with a retirement condition attached.

References: [The Extensible Web Manifesto][ewm];
[HTML Design Principles §3.5 Do Not Reinvent the Wheel][html-dp];
[open-webcomponent recommendations][open-wc].

In this repository: routing admission derives from WHATWG `URLPattern`; the
current native component boundary is custom elements with Declarative Shadow DOM
and light roots; ADR-0173 accepts stateful hostless internal composition with
explicit CE exports, not replacement of native interoperability; style scoping is CSS `@scope`; prefetching is the Speculation
Rules API; page transitions are View Transitions; the void-element set has one
canonical owner. Self-built regex routers, scoping runtimes, and metadata
extractors do not enter the tree.

Litmus: _Can the platform do this today, or is it on the standards track? If
yes, the framework writes nothing._

## P2 — Pay at compile time, not at runtime

Complexity is spent at build time. What ships must read as ordinary platform
code. Necessary runtime must be minimal, owned, tested and measured with generated
code in the full reachable page closure (ADR-0174); moving bytes is not a gain.

References: [W3C TAG Web Platform Design Principles][tag-dp];
[The Rule of Least Power][least-power];
[Svelte — Rethinking Reactivity][svelte].

In this repository: the compiler lowers admitted components to generated modules
that carry their own mount, claim, update/dispose and server-rendering code
(ADR-0174). The generated-element shell owns the element lifecycle; the browser
adopts server-rendered DOM through the platform parser (declarative Shadow DOM
for a shadow root), and the generated claim code binds to the adopted nodes.
Alpha17 retired the serialized Part Program, its generic executor and validator,
so the runtime surface is that shell plus a closed internal helper set, not a
generic interpreter. Necessary Signals, identity, events, region and cleanup
helpers remain permitted, with one owner, behavior proof and byte attribution.
No VDOM or runtime JSX fallback is introduced; unsupported authoring fails with
source-located diagnostics. Server IR need not be rewritten merely to match the
client. Stable helper/ABI/wire formats require consumer evidence before freeze.

Litmus: _Does this add build-time surface or runtime surface? Runtime surface
needs an ADR._

## P3 — The server contract is WinterTC

Every server boundary is `fetch(Request): Promise<Response>`. The server-side
API surface must stay within the [WinterTC Minimum Common Web Platform
API][wintertc] plus explicitly declared extensions. No runtime dialect reaches
user code: no `process.env`, no Node HTTP bridge, no Node-only framework context
and no framework-specific context object in the framework-neutral public
contracts. Node is confined to host adapters, the CLI, build and repository
tooling; shared and runtime code must not hard-wire to it.

Hono is a replaceable internal default engine behind this boundary, not part of
the OpenElement public contract. Public handlers, middleware, page loaders and
renderers keep the WinterCG `(request, ...) => Response` shape and OpenElement's
own `{ request, params, searchParams, url }` route context; outside the opt-in
`@openelement/router/hono` adapter subpath, no Hono `Context` or `Handler` type
appears in a public signature. `createPageHandler` returns a framework-neutral
handler, `@openelement/router/http` stays pure WinterCG middleware, and
`@openelement/router/hono` exposes the optional adapters for wrapping a Hono app
or mounting an OpenElement handler on a Hono route (those adapters return Hono
types by design). The generated Framework Mode runtime and the default explicit
HTTP path compose on Hono internally behind a thin WinterCG facade or handler
wrapper; the structural `.fetch` boundary leaves the engine replaceable without
changing the entry contract (see
[ADR-0152](../adr/ADR-0152-product-router-and-alpha-convergence.md)).

References: [WinterTC][wintertc] (normative, Ecma International).

In this repository: the canonical dispatch is
`dispatchRequest(request) => Promise<Response>`; fetch middleware is the
dialect-free WinterCG shape `(request, next) => Promise<Response>` composed at
the handler boundary; the dev server, the `start` CLI, the fixture server, and
the Nitro production entry run one handler. Hono 5 is a regular dependency and
the internal default composition/route engine for the generated server runtime
and the default explicit HTTP path, chosen as mature upstream over a self-built
framework. It sits behind the thin WinterCG boundary and the optional
`@openelement/router/hono` adapters; the public contract stays framework-neutral
so Hono can be swapped or removed.

Litmus: _Does it run unchanged on Node, Workers, and the Nitro mount?_

## P4 — HTML-first: HTTP fidelity and progressive enhancement

**HTML is the product; HTTP is its transport.** The first response is a complete
HTML document whose content, links and controls work before any script runs.
JavaScript enhances individual interactions in place and never becomes the
precondition for reading, navigating or submitting a form. HTTP semantics remain
faithful because they are the transport contract that makes the HTML journey
reliable.

HTTP semantics are never silently degraded. Forms work without JavaScript; GET
cache semantics are never weakened without an explicit decision; redirects,
status codes, and method semantics stay faithful. Security boundaries fail
closed.

References: [HTML Design Principles §3.2 Degrade Gracefully][html-dp];
[Remix documentation][remix].

In this repository: a page exporting an action may keep a static GET —
prerendered with static cache semantics — while its POST runs at request time
(ADR-0120 amendment); action POSTs answer 303 PRG redirects, 422 validation
re-renders, and RFC 9457 problem JSON for fetch callers; framework-generated
scripts carry the per-request CSP nonce so the browser's own security boundary
accepts them; SSG rejects nonces by design rather than emitting incorrect
static output. Managed pages stream or buffer complete usable HTML before
scripts run; an island enhances its existing host in place and preserves draft,
focus, selection and node identity.

Litmus: _Disable JavaScript, enable CSP, put a cache in front — does it still
hold?_

## P5 — Designed for deletion

Every layer must be deletable. Compatibility is restricted to deployment
boundaries. Every shim lands with a written retirement condition.
Extensibility is a property of formats, not of surface: a format ships with a
version number and self-describing clauses so that it can grow, while an
extension point for a feature nobody needs yet is surface with no owner.

Optional thin layers and adapters are no exception. Each names the
project-specific gap it fills, the upstream or platform capability that would
retire it, and the condition under which it is deleted rather than extended. A
thin WinterCG wrapper or adapter that exists only to bridge an internal default
engine — such as Hono — is removed when that engine is replaced or when the
platform or upstream makes the bridge unnecessary; it does not become a
permanent public abstraction.

**APPROVED TARGET (2026-11-03):** the public Class/Decorator authoring API is
retired, and **no compatibility adapter is built** for it (ADR-0173 fourth-pass
amendment). Native Custom Elements remain the public platform boundary; the
compiler may still emit an internal generated class where the platform requires
an element. **CURRENT FACT (Alpha17):** the class authoring path no longer ships;
the Alpha16 class-lane deletion removed the public Class/Decorator surface and
no adapter was built.

Retirement is evidence-gated: a replacement must cover the retiring capability
inventory — semantics, not just the API name — and a necessary capability is not
deferred to a later productization milestone.

**SUPERSEDED HISTORY (2026-11-03, D-O3):** an earlier revision of this section
carried a temporary author-migration exception — existing classes kept through
one adapter sharing the backend and Signals, not a second renderer, retired only
after capability coverage, real migration and release qualification, with no
fixed forced-rewrite version. The approved fourth pass supersedes that
exception; no adapter exists or is planned. See the
[fourth-pass amendment in ADR-0173](../adr/ADR-0173-component-execution-and-composition.md#superseding-amendment-2026-11-03-fourth-pass--approved).

References: [The Extensible Web Manifesto][ewm];
[Write code that is easy to delete, not easy to extend][tef].

In this repository: the Nitro mount is contained at the `dist/server` exit and
invisible to application code; string-splicing script injectors and
`Function.toString()` config serialization were deleted outright, not wrapped
in compatibility layers (Alpha permits breaking cleanup); the Class authoring
API retires without a compatibility adapter (ADR-0173); retired ADRs are
preserved in Git history rather than kept as parallel documentation.

Litmus: _If the platform shipped this tomorrow, what exactly do we delete, and
how many lines of application code change? No answer, no abstraction._

## P6 — Single source, no parallel mechanism

When the data already exists in a standard artifact — the module graph, the
type checker, the filesystem, a Playwright report, a packed tarball — the
repository must not grow a second source of truth beside it. No registries,
scanners, or hand-maintained copies of what a canonical mechanism already
knows. Unavoidable copies ship with a drift guard, and the guard is temporary
by intent. P8 extends this rule from copies to writers: a boundary with two
writers is a second source of truth in motion.

This principle is repo-internal case law, established during the Alpha.1
closure: diverged deny lists were the root cause of a real security gap; a
hardcoded file list let new files escape typechecking; an unbound sidecar made
E2E evidence forgeable.

In this repository: one protocol-level forbidden-sink predicate serves the
compiler, the client validator, and the server validator; the starter
typechecks its `app/` directory natively; E2E evidence recomputes from the raw
Playwright report bound by SHA-256 and candidate SHA.

Litmus: _Is this a second source of truth?_

## P7 — The four-question review gate

Any addition to the framework answers four questions in review. The first
three restate P1–P3; the fourth is institutionalized prior art.

1. Can the platform do this? (P1)
2. Can the cost be paid at compile time? (P2)
3. If it must be runtime, does it read as platform code and honor the server
   contract? (P3)
4. What is the nearest mature prior art, and is our difference deliberate?

For question four, the working prior-art register is:
[The Extensible Web Manifesto][ewm] lineage (Polymer → [Lit][open-wc]),
[Enhance][enhance] (HTML-first, standards-first), [Remix][remix] (HTTP
fidelity), [Astro's islands architecture][islands] (selective hydration),
[Svelte][svelte] (compiler-pays), [htmx essays][htmx] (locality of behavior),
[Hono][hono] (mature upstream HTTP framework kept behind the thin WinterCG
boundary as the replaceable internal default engine; its wrapper and adapters
are deleted when another `.fetch` engine proves a better default or when the
platform or upstream makes the bridge unnecessary),
[The Art of Unix Programming][taoup] (process discipline — small parts, text
channels, generation over hand-maintenance, fail loud), read through P5 and
Output discipline, and [WinterTC][wintertc] (server contract). A difference
from prior art that cannot be articulated is design drift and is sent back.
The same prior-art test governs repository tooling: an established upstream
tool is the default; custom code needs a project-specific gap and a retirement
condition.

## P8 — Seam single ownership

Every seam — a boundary where one system writes what another system reads —
names exactly one owner. What crosses a seam is derived from the owner's
truth, never maintained as a second copy. Every seam carries a standing
consumer-form test: a test written the way the downstream side consumes the
boundary, which fails when the two sides drift.

This principle is repo-internal case law, established after the alpha.9
post-release audit ([ADR-0163][adr-0163]): eight defects, every one rooted
at a boundary with ambiguous ownership — two style writers on one attribute,
two color truths, two build stages, template-versus-repository knowledge,
task-versus-root scope, two lifecycle handoffs. The first two clauses extend
P6 from sources of truth to writers of truth; the third is new
institutional surface.

In this repository: the seams registry ([seams.md][seams]) lists each live
seam with its owner, direction, crossing artifacts, and guard test. Where a
crossing artifact cannot yet be derived, the emergency form is a drift guard
over the copy with a written retirement condition (P5); the guard is
temporary by intent, as in P6.

Litmus: _Does this boundary have exactly one writer, and would its
consumer-form test catch a second?_

## Output discipline

A command's stdout is a data channel. When a tool has nothing surprising to
say it says nothing, so its output can be read by the next program without
being filtered first; a passing check prints one summary line and no more.

This scopes silence to output and forbids its misreading. Silence is never a
licence for a code path that quietly skips work, drops a diagnostic, or omits a
file from a generated artifact: those are failures of P4 (fail closed) and P8
(guard the seam), and they are reported. A check that fails names the path, the
line, and the expectation it did not meet.

Litmus: _Is the quiet part the output, or the work?_

## Accepted direction versus shipped capability

[ADR-0173](../adr/ADR-0173-component-execution-and-composition.md) and
[ADR-0174](../adr/ADR-0174-generated-code-runtime-and-compatibility.md) amend
P1/P2/P5 for the next architecture. Acceptance is not implementation evidence:
new component/codegen slices remain NOT RUN, names/types/ABI unfrozen. P6/P8
retain one backend, Signals engine and DOM owner; no parallel compatibility
mechanism or hand-maintained second truth is authorized.

## Platform catch-up review

Once per release cycle the maintainers list framework code that the platform
has newly made redundant and delete it. This review is how P1 and P5 stay
honest: the backlog is expected to shrink toward primitives, not grow toward a
meta-framework. Renderer forks and optional modes are re-measured against the
same ruler at each review and must justify their surface or be retired.

## References

- [The Extensible Web Manifesto (2013)][ewm]
- [W3C TAG — Web Platform Design Principles][tag-dp]
- [W3C — HTML Design Principles (2007)][html-dp]
- [W3C TAG — The Rule of Least Power (2006)][least-power]
- [WinterTC — Minimum Common Web Platform API][wintertc]
- [Remix documentation][remix]
- [Svelte — Rethinking Reactivity][svelte]
- [open-webcomponent recommendations][open-wc]
- [Enhance documentation][enhance]
- [Hono documentation][hono]
- [Jason Miller — Islands Architecture][islands]
- [htmx essays][htmx]
- [tef — Write code that is easy to delete][tef]
- [The Art of Unix Programming (2003)][taoup]

[adr-0163]: ../adr/ADR-0163-seam-single-ownership.md
[seams]: seams.md
[ewm]: https://github.com/extensibleweb/manifesto
[tag-dp]: https://w3ctag.github.io/design-principles/
[html-dp]: https://www.w3.org/TR/html-design-principles/
[least-power]: https://www.w3.org/2001/tag/doc/leastPower.html
[wintertc]: https://wintertc.org/
[remix]: https://remix.run/docs
[svelte]: https://svelte.dev/blog/svelte-3-rethinking-reactivity
[open-wc]: https://open-wc.org/
[enhance]: https://enhance.dev/docs/
[hono]: https://hono.dev/
[islands]: https://jasonformat.com/islands-architecture/
[htmx]: https://htmx.org/essays/
[tef]: https://programmingisterrible.com/post/139222674273/write-code-that-is-easy-to-delete-not-easy-to-extend
[taoup]: http://www.catb.org/esr/writings/taoup/html/
