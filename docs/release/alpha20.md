# Alpha20 qualification record

> **Historical archive.** This is the compressed Alpha20 qualification record
> (2026-12-15 – 2026-12-16), retained as release-time evidence. The full
> per-checkpoint narrative, run links and superseded measurements are preserved
> in Git history. It is not the current HTTP/Hono position: later Beta1 work
> replaced the optional Hono peer with a regular `@openelement/router`
> dependency and a thin WinterCG public boundary with Hono as the internal
> default engine (see
> [ADR-0152 Current position](../adr/ADR-0152-product-router-and-alpha-convergence.md),
> [ADR-0202](../adr/ADR-0202-beta1-http-entry-and-shared-protocol.md) and
> [ADR-0203](../adr/ADR-0203-beta1-optional-framework-peers-and-vite-floor.md)).
> Statements below describe the state at their dated checkpoint and are not
> updated.

[Scope and decisions](../architecture/alpha20-plan.md).
Alpha20 and Oros 0.1.0 shipped independently on 2026-12-16.

## Release outcome, 2026-12-16

- The [framework release](https://github.com/open-element/openelement/releases/tag/alpha.20)
  published six packages at `1.0.0-alpha.20` from `c45cbda37`.
- [Oros 0.1.0](https://github.com/open-element/openelement/releases/tag/oros-v0.1.0)
  shipped independently from `41751257c` after the main checks and full
  qualification passed. The rehearsal, protected OIDC publication and npm
  download produced identical Oros archives with SHA-512
  `sha512-WuQKXij+Qd8HFHProGck+Gb3nJDCS3Ypu0OxjH1SABQaE61wyDxrHCjt5fvMBhCAENyeuexjTprqAPSHbUO5+w==`.
  Signature verification passed. The macOS job passed after runner allocation
  retries.
- The public starter built six bilingual pages and ten manual sections. All
  seven installed archives passed offline manual checks.
- The reader site merged at `ac1a54e90` after registry checks and passed its
  main checks. The published pair built the 16-page Oros site and matched 66
  openElement pages and 294 public files in an isolated installation.
  Production used the npm archive for Oros and workspace sources for
  openElement. Both sites served English and Chinese pages without scripts.

## What shipped

- **Element and UI.** Scoped custom-element registries, standalone packed
  components, public UI constructors for all six typed subpaths, React/Vite
  interop, DSD/claim identity and a three-engine browser matrix (Chromium,
  Firefox, WebKit). UI remained an experimental catalogue; the catalogue was
  frozen in favour of native controls and direct third-party recipes.
- **Router and TSX.** Hono `>=5.0.0` support (then an optional peer), direct
  HEAD/405 body disposal, shared route matching and navigation/form parity,
  and native TSX expansion: nested typed destructuring, intrinsic spreads
  through local aliases, and ordinary local helpers with early returns.
- **Oros and manuals.** Oros by openElement on Doc Kit Core with `/generator`
  and `/manual` targets; the starter, existing Doc Kit projects and the
  official website used one content pipeline. Each package shipped an
  `agent-docs.json` index with local, versioned records. Markdown, Markdoc and
  explicitly trusted MDX modules were validated at build time; Pagefind
  supplied search.
- **Website and docs.** The official website was rebuilt through Oros (66
  pages, 294 public files) with bilingual guides, RTL checks, canonicals,
  alternates and sitemaps. The external acme-counter 2.3.4 fixture produced
  translated HTML and an offline manual.
- **Security and validation.** CodeQL findings were fixed and rechecked;
  trusted document formats, scoped validation and the escaping/URL boundaries
  were exercised in packed consumers, and the built sites were checked with
  their CSP and security headers.
- **Qualification.** Across the recorded checkpoints, local `verify` completed
  22 steps (6,400+ root tests with two skips near release), `release:check`
  completed three groups including 52 release steps, packed publication dry
  runs and installed-site checks passed, and browser evidence covered
  Chromium 147, Firefox 148 and WebKit 26.4. Hosted CI failures were kept and
  fixed on later candidates.

## Cost and maintenance evidence

The deployed tree has 2,089 code files, 424,363 lines and 17,201,687 bytes.
Excluding 3,005 Oros lines leaves 421,358, down 1,230 from Alpha19 and 1,122
from pre-project main. Six-package production source grew by 150 lines.
Charging all 1,406 shared lines back puts the total 176 above Alpha19.

The earlier maintenance sample predates the renderer migration. Pagefind took
over ranking, pending submission and match rendering; Oros still owns keyboard
integration and error recovery. Count the staged TSX build, theme compilation,
chapter transitions, home layout and one-shot query restoration separately.
With these classifications the sample has 50 retirements and at least 51
additions, and cannot prove a net reduction. The existing-task comparison
improved from 9/13/10 to 8/12/8 manual edits, independent facts and
implementation paths; including the independent release task gives 10/14/11.
Further restructuring was deferred. Beta readiness remained open.

## Remaining engineering evidence

- The three net reductions (code, maintenance, complexity) were not proven, and
  the maintenance sample cannot establish a net reduction. Beta readiness
  remained open; further structural work was deferred.
- Registry installation and production deployment of the reader site depended
  on publication; after publication the 66-page and 294-file comparisons passed.
- Third-party component tiers T1 and T2 were not run in the recorded
  qualification (T0 measured 10/11 at the recorded checkpoints).
- A hosted macOS runner did not acquire one job, and two one-off Firefox
  timeouts (the Alpha19 SaaS control and one navigation) remained unexplained;
  replays passed.
- No general speedup is claimed from the delivery measurements (for example
  100 native instances retained 5,200 bytes, 96 gzip, zero claim markers).

## Unpublished corrections

The production audit followed all 64 openElement and 16 Oros sitemap entries
to HTTP 200. The 224 language links were reciprocal. All 16 Oros URLs
redirected to paths without the file suffix while canonical metadata still
named the files. Commit `49024614e` opts the Oros site into clean metadata and
shares URL conversion with Router; plain static hosting keeps file URLs by
default. Local sitemap entries, canonical links and 32 language alternates
matched the observed destinations.

A separate regression left a retried query on the initial chapter after
same-document navigation. Commit `033c664fc` reads the current canonical URL
when saving the query. The installed site passed the home and chapter recovery
exercises on Chromium, Firefox and WebKit; Chromium and Firefox also followed a
simulated 301, while WebKit's interception API could not emit that redirect and
its exercise reloaded the file URL.

On `033c664fc`, the local pack/site consumer checks were rerun (the offline npm
publish simulation needed an empty cache because the normal cache already held
0.1.0); the two site checks passed again including the 66-page comparison. The
external acme-counter 2.3.4 fixture produced translated HTML and an offline
manual. Local formatting, lint, tools typecheck and file-size checks passed.
The two fixes add 70 counted lines, including 56 in the consumer harnesses.
Excluding 3,019 Oros lines leaves 421,414 lines, down 1,174 from Alpha19.
These local changes need separate qualification and a new Oros version before
distribution; they are absent from the deployed sites.

## Archive note

Earlier checkpoints in this record covered reproduction and boundary checks,
the Oros 0.1.0 candidate and both sites, reading/authoring rehearsals, hosted
corrections, maintenance reconciliation, existing-scope reductions, trusted
document formats, CodeQL follow-up, the Bun consumer check and independent
review. Their detailed measurements, package digests, command transcripts and
run links were removed in the 2026-12-22 history compression and remain
available in Git history. The plan-level requirements and outcomes are in the
[Alpha20 scope and decisions](../architecture/alpha20-plan.md); current Beta1
scope and verification are in the [Beta1 plan](../architecture/beta1-plan.md).
