# Alpha20 qualification record

[Scope and checkpoints](../architecture/alpha20-plan.md). Local implementation
only. Publication and Beta entry remain closed. Requalify the combined tree
after each artifact change. No hosted qualification yet.

## Reproduction and first boundaries, 2026-12-15

Node 24.18.0, pnpm 12.8.1, npm 11.16.0. Recounted committed Git blobs using
the plan's rules. Alpha19 0b66c6841fd558c09f03f7d3f0816c408f1e8b3d has
422,588 lines. Upstream main 7f7f53384cc3dd92d2e56e5e59c1b4c80de86de5
has 422,480. A fresh main clone built 66 HTML files with
`pnpm exec vp run --no-cache site:build`. The package source delta between
these revisions is confined to Create's README.

The clean local integration checkout at
305c1b3caa88f7a1acb07564071d028588fee34d retained Alpha19 version stamps.
The following checks passed in the repository root on that revision.

- `pnpm exec vp run --no-cache check` passed seven steps, including zero
  oversized files among 1,825 checked.
- `node_modules/.bin/vp run --no-cache generate:all` ran nine tasks without
  tracked drift. `node_modules/.bin/vp run --no-cache --fail-if-no-match --filter @openelement/www check:content-dates` checked 23 bilingual articles.
- `pnpm exec vp run --no-cache --fail-if-no-match --filter @openelement/tools-release pack:dry-run`
  packed six packages. Router SHA-256 was
  `5eff7d6b6cc9cab7aa82324992ee486266fe16a2e6a64ecd7df3ac381688c05e`.
  `npm_config_prefer_offline=true node tools/release/consumer-packaged-router.ts`
  passed Route Mode without Element or Hono, Hono 4.13.16 and 5.0.0 with
  strict types and HTTP requests, and Framework Mode with Element.

The observations below include exploratory runs on intermediate trees.
They establish remaining work and carry no release verdict.

- **01** Published UI constructor probe failed on all six subpaths as
  predicted. Native registry construction and deferred DSD worked on
  Chromium 147 and WebKit 26.4. Firefox 148 rejected construction and did
  not defer. Root attachment and nested claim lookup now respect host scope.
  Next prove generated child creation, request-local SSR resolution, fallback,
  scoped activation and standalone UI exports in real consumers.
- **02** No cost reduction claimed. Capture instance and package scaling,
  both browser and server costs, before replacing delivery paths.
- **03** Published HEAD 405 exposed a body and left a custom stream open.
  Three tests failed before disposal was shared. Review prompted cancellation
  checks before and after Hono wrapping. The packer truncated peer unions
  and the adapter loaded Element for a Protocol error. Both paths now reuse
  their authoritative inputs. Remaining checks include independent hosts,
  generated entry, dev and navigation. Nested defaults and matching-key
  conditional aliases passed focused tests. Local early returns, mutation,
  differing shapes and the external syntax matrix remain open.
- **04** 2,039 files, 239,169 test and 183,462 other lines, 17,128,258 bytes.
  Total 422,631 (+151 vs main). Non-test packages/*/src grew by 30 lines.
  Fifteen shim rows remain. Removed the test-only Hono app type and peer
  range reconstruction. The new adapter matrix adds maintenance. All three
  reductions remain unproven. Repeat the four change exercises after integration.
- **05** External Core 1.4.1 and CLI 1.1.3 trial with Alpha19 Element produced
  three pages and a manual. The offline reader verified count(2) equals 3.
  Explicitly include both the index and record directory in npm files.
  Next qualify the workspace product, independent release selection, all
  manuals, starter and translated preview before replacing website writers.

The full browser, no-script, accessibility, performance, app, release and
independent combined-review matrices remain outstanding.

## Combined boundary checks, 2026-12-15

Local checkout f0702e4a0e7e7fd4e3278e138157f2eea6db7687 was clean before
and after the following sequence. The compiler suite created a transient
test directory during the run. Same tools as above, with
`NODE_OPTIONS=--max-old-space-size=6144` and `npm_config_prefer_offline=true`.

1. `pnpm exec vp run --no-cache check` and `pnpm exec vp run --no-cache generate:all`
   passed seven checks and nine generators.
2. `pnpm exec vp run --no-cache --fail-if-no-match --filter @openelement/tools-release TASK`
   passed in order for `pack:dry-run`, `consumer:packaged-ui`,
   `consumer:packaged-oros` and `consumer:packaged-router`. UI archive SHA-256
   `b1997827fc96c4d6682201e6097af6bb2f59bf6343c49faf9c1d7132b1e06120`.
   The UI consumer checked all six typed constructors and 39 declaration
   modules. Chromium 147.0.7727.15 and WebKit 26.4 preserved scoped DSD
   identity. WebKit needed explicit upgrade after late definition. Firefox
   148.0.2 retained readable fallback. All three passed no-script selection,
   copy success/denial with simulated clipboard, reconnect and Router dev
   signal checks. No React or scoped Router proof yet.
3. `pnpm exec vp run --no-cache site:build` passed on the existing website.
   Oros is still an external generator trial. No official adoption claimed.

Advisory runs on earlier or intermediate trees passed 2,282 Router, 622
Element and 2,152 compiler tests. Review exposed a parameter-default scope
collision and a direct let-spread regression. Both have regression tests.
Core metadata lost reference-image definitions, now diagnosed. Check source
inventory before migration.

The UI manifest no longer scans retired class/decorator sources (ADR-0173).
The compiler supplies the six declarations. Both artifact checks held with
identical output. Six class-only tests retired with the observed-attribute,
slot/part regex and synthetic description paths. Generated JSX slot/part
deduplication and parse-count tests remain, and a legacy module now fails.
The UI suite passed 100 tests after retirement. Total code is 422,665 lines
in 2,044 files (238,964 tests, 183,701 other, 17,128,228 bytes), +185 vs
main. The Oros workspace added 98 installed packages in this environment.
The independent release procedure, manuals, website and remaining product
work must be included in the next assessment.

### Through f4748822d · intermediate evidence

- 014e3dd6d passed the focused private mount checks (50 tests) and
  typechecks. Router transitions and concurrent scoped SSR remain open.
- 2ad5034e3 stages README tasks through Core before archive hashing. The six
  framework tarballs passed pack surface and artifact checks including
  publint and ATTW. Oros packed independently. After warming the npm cache,
  a fresh npm ci --offline --ignore-scripts installed all seven. Each
  agent-docs.json resolved to the installed identity and public imports.
  Index plus records ranged from 857 to 1,469 bytes per package. HTTP,
  Protocol and compiler recovery samples worked. Create scaffolded offline.
  Installing the demo dependencies allowed network before its two-page build.
  Blind retrieval, multiple installed versions and broader tasks remain open.
- 2e3fbe630 exercised installed UI in React 19.3.1 and Vite 8.1.6 on
  Chromium with simulated clipboard. Two writes, denial, keyed reconnect
  and module exclusion passed. Three engines passed the plain consumer.
- a737aeeda replaces inline diagrams with one static decorative asset.
  The six-row table remains readable. Provenance, theme and mobile
  Chromium no-script fixture checks passed.
- The packed Oros consumer tested a component reference edit, CLI with
  JSON and manual, and a standalone preview including both official
  theming guides. The final declaration and README edits require a repack.
  A separate source probe compared Oros outlines using the site's slug
  allocator to clean main HTML. All 466 H2/H3 IDs across 46 articles
  existed. Default slugs would change 69. Next integrate this policy,
  rerun production and verify route, search, accessibility and size parity.
  Full starter, independent release and official migration remain open.

Inventory at f4748822d is 423,156 lines across 2,047 files (239,044 tests,
184,112 other, 17,146,852 bytes), **+676 vs main**. Neither the reductions
nor combined acceptance have been demonstrated. No publication.
