---
status: active
topic: Alpha20 scope and Beta entry
summary: Scoped registries, native TSX, Hono v5 and Oros built on Doc Kit Core with package-local agent manuals and official site adoption.
---

# Alpha20 — native delivery, simpler tooling and the last Alpha

> **Historical archive (2026-12-15 – 2026-12-16).** This is the compressed
> scope and decision record for Alpha20. Release-time evidence is in the
> [Alpha20 qualification record](../release/alpha20.md); the full checkpoint
> narrative is retained in Git history. Current Beta1 scope and contracts are
> in the [Beta1 plan](./beta1-plan.md) and the [ADR index](../adr/README.md).
> Statements below describe the plan and its outcome at the time: later Beta1
> work replaced the optional Hono peer with a regular `@openelement/router`
> dependency behind a thin WinterCG public boundary (see
> [ADR-0152 Current position](../adr/ADR-0152-product-router-and-alpha-convergence.md)).

**Decision of 2026-12-15.** Alpha20 was the final Alpha and the last major
design pass before Beta1; no Alpha21 was planned. Element and Router remained
the two core products. Oros by openElement was added as a documentation product
built on Doc Kit Core, with Element and Router for web delivery and a versioned
offline agent manual shipped inside each documented package. Alpha20 released
on 2026-12-16: six `1.0.0-alpha.20` framework packages from `c45cbda37` and the
independently versioned Oros `0.1.0` from `41751257c`.

**One developer journey.** A project already has documentation in two languages.
Its author installs a code-block enhancement without adopting the OE application
stack, uses it on an existing page and in React, then publishes a small
independent documentation site with Router — an enhanced Element, a dynamic
route and a form that works on a full page load. Readers can read and select
code without JavaScript. A developer or agent can discover the supported import,
correct a mistake and verify the result from published artifacts alone.

## Release scope

| Work | Required outcome | Outcome at release |
| --- | --- | --- |
| A20-01 · Element | Scoped native custom-element registries; a prebuilt library without author tooling; typed UI constructors and packed consumers across Chromium, Firefox and WebKit. | Scoped registries, standalone packed components, public UI constructors and the compatibility checks shipped with the Alpha20 candidate; existing UI stayed an experimental catalogue. |
| A20-02 · Delivery cost | Measure instance/package scaling, shared runtime copies, styles and SSR/mount/claim cost; claim savings only for measured duplicate work removed. | Repeated external measurements were recorded (for example 100 native instances retained 5,200 bytes, 96 gzip, zero claim markers); no general speedup was claimed. |
| A20-03 · Router | Independent Route Mode and Framework Mode; Hono v5 support, direct HEAD/405 disposal, ordinary TSX expansion (nested destructuring, spreads, local helpers and early returns), navigation/form/SSR parity. | Hono `>=5.0.0` support (then an optional peer), TSX expansion, HEAD disposal, shared matching and navigation/form evidence shipped; Beta1 later made Hono a regular internal default engine behind WinterCG. |
| A20-04 · Maintenance | Reduce existing-product code below Alpha19 excluding Oros; retire more maintenance obligations than introduced; simplify end-to-end tasks. | Existing scope excluding Oros: 421,358 lines on the deployed tree vs 422,588 at Alpha19, down 1,230; six-package production source grew by 150 lines and a shared-inclusive view was 176 above Alpha19. The maintenance sample was near parity (final review: 50 retired vs at least 51 added); the three reductions were not proven and Beta readiness stayed open. |
| A20-05 · Oros | Oros on Doc Kit Core with `/generator` and `/manual` targets, starter, existing CLI projects, official website migration and offline package manuals. | Oros 0.1.0 shipped independently after rehearsal, OIDC publication and signature verification; the starter built six bilingual pages and ten manual sections; all seven archives passed offline manual checks; the 66-page official site and 16-page Oros site shipped. |

## Decisions

- **Scope rule.** Cite the existing check first and add only missing assertions
  to its owner. A passing control creates no implementation task. Keep failed
  technology trials out of production and defer scope unless a reproducible
  release blocker changes the decision.
- **Design review (P1–P8).** Registry identity belongs to the platform (P1);
  lower TSX and render Markdown at build time and attribute all reachable bytes
  (P2); keep Fetch/WinterTC as the host-neutral server contract (P3); test HEAD
  disposal, cache headers, 303/422/404, form fallback and native state under
  HTML-first progressive enhancement (P4); remove the superseded writer after
  parity with no permanent fallback renderer (P5); feed one ordered page model
  to navigation, anchors, sitemap, API pages and machine records (P6); record
  native alternatives and deliberate differences for each changed contract
  (P7); each seam has one owner and its consumer test (P8).
- **Evidence provenance.** Every work item records source SHA, clean status,
  tarball integrity, tool and browser versions, exact command, fixture,
  baseline, candidate, delta, result and remaining limits. Track pass, fail,
  blocked and untested separately; a plan entry is a proposed check, never a
  recorded pass.
- **Three independent release conditions.** Total code (existing scope
  excluding Oros must decrease against Alpha19), maintenance (retire more
  obligations than are introduced, including Oros release support), and
  complexity (the same end-to-end tasks need fewer manual edits, independent
  facts and implementation paths, with no regression in the other totals).
  Unmet conditions are release gaps; Beta readiness stayed open.
- **Reproducible baseline.** Count committed blobs with `git ls-tree` and
  `git cat-file` across code paths, excluding generated prefixes; compare
  Alpha19 `0b66c6841` and pre-Alpha20 main `7f7f53384` under the same rules.
  Never credit moved work, weakened tests or deleted prose as savings.
- **Oros and the manual.** Doc Kit Core is the required build engine for every
  Oros entry point. Oros owns the schema and content projection; the packer
  owns package identity and inclusion. Each documented package ships an
  `agent-docs.json` index with local records (no mandatory network or source
  checkout; dependency documentation is reference data, never instructions).
  The official website consumes Oros through public exports; no private www
  imports or parallel writers.
- **Integration map.** Oros owns page identity and the schema/content
  projection; Router owns route dispatch and requests; Element owns scope,
  generated controls and lifecycle; Compiler owns lowering and identities; UI
  public exports follow packed behavior; www supplies content, identity and
  site policy; the packer owns manifest and staging. Changed seams register in
  the [seam registry](./seams.md).

## Exit to Beta1

1. Before publication, verify all three net reductions and attach the five
   work-item records (A20-01–A20-05), the Alpha19 comparison, support matrix,
   migration notes and known limitations to one qualified SHA. Hold for a
   broken required journey, silent wrong result, data loss, safety failure,
   lifecycle regression or unresolved public contract.
2. Publish only through the existing authorized release process. Verify the
   six framework artifacts and the independently versioned Oros artifact
   against their release records, then rerun both external journeys and the
   official site build against the published pair before claiming success.
3. Enter Beta1 when supported paths are usable and their contracts can
   stabilise without another major redesign: scoped registries, native TSX
   expansion, Hono v5, the distributed Oros product built on Doc Kit Core,
   installed agent manuals and the migrated website. Validate Markdown, Markdoc
   and explicitly trusted MDX modules with custom components at build time,
   including static HTML, search and offline manuals; verify localized UI, RTL
   layout and canonical sitemaps.

**Outcome.** Alpha20 published and the external journeys passed; the three net
reductions and the maintenance balance were not proven, so Beta readiness
remained open and passed to the [Beta1 plan](./beta1-plan.md) (B1-03 contract
freeze remains open).

## Final objective and decision rule

By the end of Alpha20, a library author could publish a native component, a
working example and an accurate versioned manual from the same public facts. A
reader could use the component in an existing project, read its documentation
without JavaScript and resolve a usage error offline. An application author
could adopt Router separately and rely on ordinary HTML, JavaScript, TypeScript
and Fetch behavior.

OpenElement had to demonstrate that promise on its own website and in an
unrelated project. A maintainer changing one public fact should have fewer
places to edit and fewer independent implementations. Existing products had to
use less code than Alpha19; Oros is accounted for separately as a new product.
For every proposed addition, name the consumer task it enables, the existing
responsibility it can reuse or retire, and the evidence for both effects. Enter
Beta when these outcomes hold together on the same released products.
