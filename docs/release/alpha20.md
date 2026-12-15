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

### Through e325ea0f0 · article integration and release rehearsal

- cb4e4257d passed 2,157 compiler tests and typecheck. Alpha19 rejected
  ordinary local functions inside a guard or list callback. Explicit
  arguments now work across mount, claim, update and disposal. Review
  reproduced stale implicit prop and signal captures. They now fail with
  spans and parameter advice. Nested split scope collisions also fail closed.
- 8325f2a4b and 88e5fea9b moved the 46 guide and architecture documents to
  Oros. The prior HTML scanner, Marked renderer and fallback are gone.
  The old arbitrary HTML attribute tests belonged to that retired scanner.
  Raw input is rejected before serialization. Fenced adversarial attributes,
  reserved IDs, repeated headings, inline formatting, focus and unsafe URL
  checks now exercise the Markdown boundary instead. An initial build lost
  template braces to type annotations. Restoring delimiters fixed the
  counter and release text. Review also caught stale build state and labels
  computed before text substitution. Use one session per generation.
- On the intermediate production output all 466 heading labels and IDs,
  688 article link destinations and row counts in 34 tables matched main.
  Four of 250 code blocks retained one extra authored blank line in the
  two compiled-grammar guides. Total gzip HTML was 1,151,668 bytes across
  66 pages vs 1,152,554 on main. This includes unrelated chunk hash changes.
  In www run Playwright with e2e/playwright.config.ts and --retries=0.
  Public routes, i18n-locale, search and accessibility passed 321 tests
  on the configured projects with two workers. Chromium performance-budget
  passed five with one worker. The website suite passed 352 tests after
  sharing a single Core call per test fixture to avoid a timeout.
- 83734e93e rehearsed an isolated Oros patch and a coincident framework
  version offline. Missing notes fail. The framework rehearsal left Oros
  untouched. 19 focused checks passed. No publication or hosted workflow.
- e325ea0f0 removes gray-matter and the unused generic schema writer after
  comparing every frontmatter field in all 46 files with Core. Routes and
  navigation now read the generated articles. The generator dependency
  tests caught a transitive import back to the UI manifest. Splitting
  schema types from build inputs resolved it. 19 graph tests, site types,
  seven root checks, nine generators, production build and link check passed
  on the working tree with concurrent scoped changes. Repeat browser and
  packaged gates on the final revision.

Count at e325ea0f0 is 422,668 lines (238,983 tests and 183,685 other,
116,744 non-test package source), 2,050 files and 17,125,840 bytes.
Still **188 lines above main**, excluding pending scoped changes. Component
reference, diagnostics, blog, starter and search ownership, scope isolation,
release automation, frozen archive qualification and maintenance and
complexity evidence remain open. Firefox global conflicts and preserving
422 feedback during scoped morphs require special attention.

### Through 800315976 · scoped claims, search and Hono minimum

- 01bace7d8 and 39a8b6b43 route registry and renderer lookups through the
  owning host and initialize deferred declarative shadow trees before claim.
  Review identified ambiguous hosts and stale validation feedback during
  region morphs. The corrections passed 123 and 78 focused checks respectively,
  including three-engine probes. Native shadow owner authoring and unsupported
  browser conflicts still need combined evidence.
- 734f209bc shares tarball resolution across four consumers (14 checks).
  12bb05e52 unifies emit-state initialization while retaining fresh mutable
  state per phase. All 37 emitted fixtures including maps matched (966,884
  bytes), 248 tests and typecheck passed.
- 07d71881d indexes final HTML via Pagefind's in-memory API. Real bilingual
  fragment tests replace polling and staging implementation assertions.
  345 site tests and 75 search browser checks passed. 5f51c28e8 moved
  both blog locales to the shared collection. Production build, types and
  15 blog browser checks passed. The isolated Pagefind install initially
  missed its optional native binary offline. Warm that dependency explicitly.
- Full verification on 39a8b6b43 stopped at four failures (6,374 passed,
  two skipped). Starter Hono metadata, packed constructor declarations and
  stale shim evidence were corrected. 85 focused checks passed. A subsequent
  packed run passed 66 ABI cases and starter and browser probes but mixed
  the old dual peer archives with new Router assertions. Discard that result
  for qualification.
- The owner selected Hono >=5.0.0 for all direct dependencies, superseding
  the earlier dual range and bc0a50dd1. c00f1ae61 and 800315976 implement
  the minimum including npm manifest derivation. Old tagged-source fixtures
  still exercise historical contracts. Repacked on 800315976 and passed
  Router without Hono, exact 5.0.0 and open minimum installs, dev signal,
  UI and Oros consumers. Release stamps remain unchanged.

The owner clarified the line target in c00f1ae61. Count the existing product
scope against Alpha19, reporting the new Oros product separately. At
800315976 the gross total is 422,515 lines across 2,051 files (239,171
test, 183,344 other, 116,678 non-test package source, 17,122,933 bytes).
Oros contributes 520 lines. The remaining 421,995 are 593 below Alpha19
and 485 below main. Search and rendering moved into Oros and blog copy
moved to Markdown. Do not attribute those moves to eliminated maintenance.
Whole-system maintenance and complexity, independent review, installed-site
parity and final qualification remain open.

## Integration checkpoint through 150525db0

- bbc3fb149 and f1ac70fb7 delivered structured task indexes and shared
  API and diagnostic rendering. All 872 API, 18 compiler and 223 runtime
  heading IDs matched in each language. API fragments gained 691 and 718
  gzip bytes. Whole-page changes also include new entries and summaries.
- c575346a5 removed private website imports. An external build installed
  seven archives, emitted 66 HTML pages and checked 294 files. 27c4625c1
  adds scoped shadow islands. Firefox fallback preserves server markup.
- b631b9b3c and c69243116 reduced generated glue and repeated scans.
  Six archives needed 876 file reads instead of 2,252 in the probe.
  The same 73 diagnostics were reported on mutated fixtures.
- fb338e8fc and 63b501ade implement open minimum ranges including internal
  published dependencies. Three mixed installations passed with simulated
  later providers. TypeScript 7 lacks createSourceFile, so the compiler
  API uses the TypeScript 6 distribution alias. Oxc syntax parsing alone
  cannot replace Program and TypeChecker. A 98-input boundary probe found
  no classification differences and no speedup over preProcessFile.
- af8df043f and 150525db0 added eight bilingual self-hosted pages and a
  guarded independent OIDC workflow. npm authentication and first release
  remain outstanding. The first local design critique scored 33/40.
- At 150525db0 the 2,065 files total 423,765 lines (239,543 test, 184,222
  other, 116,850 non-test package source, 17,177,321 bytes). Excluding
  1,306 Oros lines leaves 422,459, down 129 from Alpha19 and 21 from main.
  Recheck after site integration. Shared code moved into Oros counts as
  relocation. Full verification, real applications, independent review
  and whole-system complexity and maintenance evidence remain open.

## Oros 0.1.0 candidate and the two sites

The isolated local verify run on 150525db0 completed all 22 steps. It
reported 6,390 tests passed and two skipped, 264 browser cases, 53 more
browser tests, packaged consumers and the website comparison. The external
component diagnostic still proves only 10/11 T0 cases. T1 and T2 did not
run. This evidence predates the following changes.

At 160cc5b43 npm and pnpm projects installed just the Oros archive as a
development dependency. Both generated HTML, Pagefind and a manual. Core
is a required peer installed by default by both tested managers. Disabling
automatic peer installation requires providing Core. Existing Doc Kit CLI
projects still compose the targets with JSON. The website no longer
declares Core or Pagefind. The six framework versions are unchanged.
This commit totals 424,167 lines over 2,071 files (239,543 test, 184,624
other, 116,850 non-test package source, 17,193,805 bytes). Oros accounts
for 1,788 lines, leaving 422,379, down 209 from Alpha19 and 101 from main.
Highlighting was moved and shared. Count the move separately from savings.

After that checkpoint the package and its site adopted the same responsive
reading layout, keyboard search dialog, code captions and copy controls.
The Oros site adds its mark, fonts and theme preference. The product
uses Pagefind's script location for nested search results. In a local
preview under /lib/ the old search returned /lib/lib/guide.html. The
corrected link /lib/guide.html#details returned 200. Review caught a
hidden focused result in short viewports, label mismatches and a low
contrast placeholder. Test the installed artifact with
`node tools/release/consumer-packaged-site.ts` after framework packing
and the website production build. Append `--registry-oros` to require
an actual registry download with the same version and SHA-512. The first
registry probe returned E404. Neither publication nor trusted publishing
has been confirmed. Starter watch and preview, release evidence on the
combined candidate and whole-system cost comparisons remain open.

## Reading and authoring checkpoint following 505699aa6

The Starlight-inspired shared theme retains the openElement font families
and mark. The final local Impeccable design critique was 40/40. The
technical audit was 20/20, including 32 axe scans without violations,
176 visible focus movements in landscape and 80 touch layouts. Nine
source detector findings concern the chosen Inter font or its parsing.
Six viewport scans were empty. These samples exclude physical phones,
screen readers and field data. Three Playwright engines checked both
languages, keyboard results, dismissal, restored focus and navigation
without scripts. The site guide gained more starter instructions later.

505699aa6 totaled 424,291 lines across 2,071 files, including 1,874 Oros
lines. The remaining 422,417 were 171 below Alpha19 and 63 below main.
The fresh clone passed seven checks and built production HTML. Verify
stopped at step 5 with 6,389 passed, one failed and two skipped. The
standalone index test needs an explicit content prefix. Restore that
option for standalone indexing, keeping co-located Pagefind URLs relative.
All 347 website tests passed after the change with the original test intact.

- A new npm library installed one archive and ran init, build, manual,
  preview and dev. Preview matched the built HTML byte for byte and a
  missing page returned 404. Chromium found the API section under both
  / and /lib/. Adding, breaking, correcting and deleting Markdown in dev
  gave a new route, error overlay, recovery and removal under both bases.
- An isolated website copy under the Router development server served
  the edited guide and recovered after invalid HTML. The two successful
  edits logged 55 page reload messages before conditional output writes
  and two afterwards. The new Vite plugin uses the existing server watcher.
  Configuration changes require restarting dev.
- Workspace 2d4c70d32352 installed local framework archives in isolation.
  Its 270 tests, typecheck, 25 migration digests and 13-page build passed.
  Local navigation, sign-in markup and notes persistence worked on all
  three engines. Four authenticated routes returned 500 without Supabase
  settings in both the Alpha19 control and candidate. Both exceed the app's
  120 KiB aggregate JS budget. Raw JS went from 141,201 to 143,065 bytes,
  gzip level 9 from 46,867 to 47,433. This is a regression to investigate.
  Match archive digests before attributing this result to a later commit.
