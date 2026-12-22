# Alpha20 qualification record

> **Historical archive.** This is the Alpha20 qualification record
> (2026-12-15 – 2026-12-16), retained as release-time evidence. It is not the
> current HTTP/Hono position: later Beta 1 work replaced the optional Hono peer
> with a regular `@openelement/router` dependency and a thin WinterCG public
> boundary with Hono as the internal default engine (see
> [ADR-0152 Current position](../adr/ADR-0152-product-router-and-alpha-convergence.md),
> [ADR-0202](../adr/ADR-0202-beta1-http-entry-and-shared-protocol.md) and
> [ADR-0203](../adr/ADR-0203-beta1-optional-framework-peers-and-vite-floor.md)).
> Statements below describe the state at their dated checkpoint and are not
> updated; links and figures are kept as recorded.

[Scope and checkpoints](../architecture/alpha20-plan.md).
Alpha20 and Oros 0.1.0 shipped independently. Earlier entries describe
the state at each checkpoint. See [publication and follow-up](#publication-and-follow-up-2026-12-16)
for the release evidence, outstanding Beta criteria and unpublished fixes.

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
  tracked drift. `node tools/repo/check-content-dates.ts` checked 23 bilingual articles.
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

## Integrated rehearsal through 459a0ff48

At 1023fba10 a fresh clone passed all 22 local verify steps with 6,390
root tests passing and two skipped. Separately the full website matrix
had 1,319 passes and four failures with retries disabled. All engines
lost token colour without JavaScript. Firefox also timed out locating
Copy once. The optimizer's light and dark fallback variables resolved
in the wrong scope. cc376b858 declares the scheme on the root where
the tokens are defined. All 90 theme and control cases then passed.
The timeout did not repeat in that subset. A focused run cannot qualify
the whole candidate.

- **01** bb56e04a2 projects JS-only properties into both reference pages
  from the UI manifest. The built pages are checked against the CEM.
  See the property rehearsal below for independent installed evidence.
- **02** ca3e95b93 shares light DOM comparison between island retention
  and morphing. A fresh six-archive replay at 98f620c80 verified all
  installed bytes against the tarballs in Workspace 2d4c70d32352.
  The 270 tests, onboarding, live notes, preview and three-engine checks
  passed with local fixtures. Four routes returned 500 without Supabase
  on both versions. Aggregate client JS was 142,105 bytes, 47,226 gzip
  level 9. That saves 960 raw and 207 gzip over the previous run but
  costs 904 raw and 359 gzip over Alpha19. Both exceed 120 KiB.
- **03** 611997e33 rejects mutation through conditional object aliases.
  At 98f620c80, substitute published Alpha19 tarballs in the mixed
  consumer in place of simulated providers, retaining the common version
  stamp. Compiler plus Protocol passed without Element. Five UI builds
  passed with published Protocol, Compiler plus Element, UI, Router and
  finally all except UI. Each checked importer resolution, direct HTTP,
  compilation and generated host markup. This adds cross-implementation
  evidence. The open floor simulation separately checks version selection.
  Neither establishes compatibility with arbitrary future releases.
- **04** 98f620c80 projects the canonical section order directly instead of
  reconstructing and sorting it through a second order map. The generated
  navigation was byte identical. At 459a0ff48, 2,074 files total 424,482
  lines, 239,633 tests and 184,849 other, 17,207,998 bytes. Excluding
  2,051 Oros lines gives 422,431, down 157 from Alpha19 and 49 from main.
  Relocated highlighting, search and rendering still require maintenance.
  The arithmetic alone does not certify the three release conditions.
- **05** 9ac369c34 and d1cf912e2 validate output aliases including long s,
  retain foreign files, track search artifacts with the site's other
  outputs and watch custom Markdown roots. The installed consumer covers
  disabled search, script delivery, recovery and stale pages. At 98f620c80
  the independent npm dry run and offline self-build produced eight pages.
  Three-engine interaction checks passed. All 32 local axe samples returned
  zero violations. Incomplete contrast reviews remain manual. The registry
  still returned E404 for Oros 0.1.0 and npm whoami returned E401.

### Article change rehearsal

In separate clean clones of 7f7f53384 and d1cf912e2 rename recipe-theming
to recipe-tokens in both languages, remove the checklist heading, update
both incoming styling links, the canonical navigation list and the content
date key. Run the production site build. Both generated 66 pages, removed
the old route and heading, and produced the new links, sitemap entries and
Pagefind fragments. Neither tree contained an installed manual link to
the old route. The new external test initially repeated the old slug.
After 98f620c80 it locates the bilingual sample by the heading it tests.
The same renamed checkout passed the navigation check and the installed
Oros test, including the Chinese heading, language and URL assertions.

Count six hand-edited files in either version. The two locale renames,
two heading removals, two links and two mapping keys require eight edits
across four source paths (articles, inbound links, navigation and dates).
The generated route is reviewed separately. This task is neutral.

### Component property rehearsal

Change the English idle value of `open-code-block.copyLabel` from `Copy`
to `Copy text` in isolated exports. Keep the Chinese label `复制`, ignore
the HTML attribute and restore the new idle value after copy feedback.

| Maintenance measure | 7f7f53384 | bb56e04a2 |
| --- | ---: | ---: |
| Hand-edited files including tests | 5 | 3 |
| Literal sites including test expectations | 8 | 6 |
| Independently maintained production facts | 3 | 2 |
| Implementation paths requiring a production edit | 3 | 2 |

Both versions require the default in `packages/ui/src/open-code-block.tsx`
and the label the component recognizes for Chinese translation. On main,
`packages/ui/src/copy-feedback.ts` also hardcodes the reset label. The timer
now accepts the component's idle value. Its independent `Retry` test in
`packages/ui/__tests__/host-state.test.ts` checks argument propagation and
requires no edit. Four expected labels remain in
`www/e2e/ui-behaviour-matrix.spec.ts` (3) and
`www/e2e/packed-component-css.spec.ts` (1). Count test literals as hand
edits, separately from production paths. The initial and idle values
still require two edits. The new API projection and offline task are
added coverage and carry their own maintenance cost.

- Generate the API module before the edit, then check and regenerate
  the UI manifest, CEM and API in that order. Main accepted the old
  records. It omitted the property from the manifest and CEM and exposed
  the type without the literal default in the API. The candidate rejected
  each old record and accepted the regenerated files. The API diff changed
  only the default. Replacing the CEM member's new default with the old
  string failed the candidate check. Main rejected an inserted old member
  because it omitted the field entirely.
- Run each revision's `packPackage` for Protocol, Element and UI and install
  the archives into a fresh offline npm consumer. Both class descriptors
  emitted the new default and `attribute: null`. Strict TypeScript importing
  `OpenCodeBlockElement` from `@openelement/ui/open-code-block` and assigning
  `copyLabel` failed on main with TS2614 and passed on the candidate.
  Main lacked a structured manual. The candidate's version-matched
  `agent-docs.json` pointed to `agent-docs/ui/README.json`. Its example
  overrides the property and points to the CEM without repeating the default.
- Chromium, Firefox and WebKit loaded installed ESM with an import map and
  intercepted requests. Both revisions ignored a conflicting attribute,
  displayed the new default and Chinese translation, accepted a property
  override, copied via Enter with a simulated clipboard and restored the
  new default after `Copied!`. The candidate's installed example ran
  verbatim on a fresh page in each engine and displayed `Copy sample`.
  Six host-state unit tests passed per revision.
- Additional candidate checks passed on the modified fixture. The production
  website build and focused static reference test exposed
  `copyLabel: string = "Copy text"` as JS-only in English and Chinese,
  including both public HTML files. Five focused Chromium website tests
  passed with retries disabled, covering both languages, repeated feedback,
  reconnect and the server-rendered button with JavaScript disabled.
  These website tests were not run on main. Real clipboard access and
  full release acceptance were outside this rehearsal.

### Response and release change exercises

Compared isolated git archives of 7f7f53384 and 9ac369c34 with local dependency
links, Node 24.18.0 and npm 11.16.0. No publication. Counts cover hand-edited
product or release files, independent input facts and implementation paths.
The same external probe drove both trees. Regression test upkeep is separate.

- **Matched HEAD responses, 1/1/2 to 1/1/1.** Require body disposal and
  mark the finalized response with a temporary X-Head-Probe header to trace
  coverage. In both trees change only
  `packages/router/src/internal/router/http-middleware.ts`. On main,
  editing `disposeHeadResponse` reached the GET fallback and generated entry
  but missed both direct 405 exits. The default response and an async custom
  stream still exposed a body with zero cancellations. Hono 4.13.16 hid it
  without canceling the producer. A control run with Hono 5.0.0 on main
  reproduced that result outside its peer range. Fixing main also required
  changing dispatch in `createHttpRouteMiddleware`. The candidate already
  funnels both early returns and normal handler output through `finish`.
  Changing the one disposal helper reached all four cases, directly and
  through Hono 5.0.0. Each retained its status and Allow where applicable,
  with a null body and exactly one cancel before wrapping. Applying the
  candidate dispatch change to main produced the same results. Count one
  dispatch repair for both bypasses. The generated WinterCG boundary still
  guards responses outside matched routes. It already passed on main.
  Executed `renderEntry(buildEntryDescriptor(...))` for POST-only /item,
  using the repository SSR registry banner and style plugin, a local API
  module and DEV=false in Node. No Vite bundle or host deployment here.
  Durable checks include `router-http.test.ts` and
  `tools/release/consumer-packaged-router.ts`.
- **Framework bump, 0/1/1 on both.** In both archives run
  `node tools/repo/version-bump.ts 1.0.0-alpha.20` with `--dry-run`, then
  `--write`. Previews matched byte for byte. Both completed all nine
  generators and changed the same 15 pre-existing files by hash, comprising
  11 release points, three workspace stamps and the UI generated manifest.
  No manual version stamps. Newly generated ignored website data stayed out
  of the hand-edit count. The candidate left the rehearsed Oros 0.1.1
  manifest, notes and archive untouched. Framework release notes remain a
  separate manual obligation in both trees. The same-version exclusion in
  `tools/repo/version-bump.test.ts` was inspected separately.
- **Oros patch, new 2/2/3.** Choose 0.1.1 and author its notes. Two manual
  stamps repeat that one version in `oros/package.json` and
  `oros/CHANGELOG.md`. Hash comparison found no other pre-existing file
  changes. Ran `node tools/release/oros-dry-run.ts --dispatch` locally with
  OPERATION=dry-run, INPUT_VERSION=0.1.1 and a scratch GITHUB_OUTPUT.
  INPUT_TAG=beta failed, latest without notes failed, and latest with
  notes passed staging, manual and export checks and npm's offline receipt
  comparison. The channel is derived. Dispatch also requires an operation
  decision and a reviewed main SHA, with version and tag repeated for
  validation. Budget all three jobs in `.github/workflows/oros-release.yml`
  for qualification, protected publication and post-publication verification.
  Only local staging was executed here. The two clean consumers, CI evidence,
  trusted publisher permissions, protected upload and registry verification
  were inspected as workflow steps. Oros shares candidate reading, manual
  checks and tarball naming, while keeping its own stage and release policy.
  There was no baseline Oros release. Keep these costs in the combined total.

The same existing tasks total 9/13/10 on main and 8/12/8 here when
counting production files, independent input sites and implementation
paths. With the Oros patch the combined rehearsal totals 10/14/11.
Property-test edits are counted separately above. These are measured
change exercises, not the complete maintenance inventory.

### Property seed boundary

An independent packed Router application on 98f620c80 supplied rows at
indices 0 and 2. All three engines showed the two rows without scripts,
then failed on null.id during upgrade. JSON had replaced the hole with
null. A nested getter was also read three times during host rendering.
Both regressions failed focused tests before the change. 459a0ff48 uses
a single nested snapshot and rejects lossy arrays before emission under
ADR-0181 A5. Native in-memory sparse lists remain supported. Recheck the
packed application, generated hosts, SSR cost and the combined tree.

### Native TSX package retest at 459a0ff48

**The reproduced sparse-array hydration and getter regressions at 98f620c80 are closed for these cases.** Both builds and the npm control carry version 1.0.0-alpha.19. The Element tarball changed from SHA-256 669b6bdae66fc74034e91c7544fbc6f8ed813e25e13502bb94ab1f53d1573195 to ca0d834768063f5a6dccae6a64154ec5a22a12a3cc69a17f803f985af72dc46a. Compiler, Router and Protocol retained their hashes.

The same four island sources passed strict TypeScript 6.0.3 checks with library checking enabled. The npm Alpha19 production build rejected all four. The updated packed application typechecked and built with Vite 8.1.6. JS controls matched direct compiler-produced SSR results.

| Case | Published Alpha19 | 459a0ff48 |
| --- | --- | --- |
| Nested typed alias, computed default and rest | OEIR_GENERATED_ELEMENT_PROPS_TYPE_UNSUPPORTED at 3:57 | The default applies to undefined. Null and empty string stay distinct. Both the direct and host SSR producers read name, title and suffix once each in that order. |
| Conditional object through a local alias and a later attribute override | OEC9042 at 7:16 | One condition read, id one or two and title last. |
| Guard-local helper with an early return | OEC9041 at 4:18 | Explicit argument changes update the label and branch. Detached content stays unchanged, reconnect displays the new value. |
| Hoisted mapper helper capturing the ordinal | OEC9042 at 4:43 | Dense keyed reorder renders B:1 A:2. A later sparse client update renders a:1 z:3. |

Chromium, Firefox and WebKit each exercised fresh mount, direct claim and claim against Router HTML. All four sampled server nodes retained identity. Setup destructuring and the local spread alias remained snapshots. The production Router client updated the dense list, then skipped a sparse hole without losing the original index. Without scripts the production page showed both server-rendered rows in all engines.

ADR-0181 A5 applies to the JSON property seed. A separate route loader created rows at indices 0 and 2. Static typing accepted the route. The host renderer and the actual oe build both failed with OEIR_LEAF_UNSEEDABLE_PROPERTY, identifying rows and missing index 1, which JSON would replace with null. The application no longer ships the broken hydration case. Client-side sparse updates do not cross that JSON boundary.

The candidate rejected mutation through an alias (OEC9042 at 8:16), implicit reactive capture (OEC9041 at 5:4) and JSX in a parameter default (OEIR_LEAF_UNSUPPORTED_RECIPE at 3:31). This probe covers reduced examples, not gallery or starter provenance, dev HMR, debugger source mapping, all mutation patterns or a disposal leak audit.

In a Router app save each example separately under app/islands using the
tag as the file name. Render the matching custom element on a static page.
Diagnostic locations refer to these reduced fixtures before formatting.

```tsx
import {defineIslandConfig} from '@openelement/router'
export const openElement=defineIslandConfig({"tag":"proof-nested","root":"shadow","hydrate":"load","properties":{"data":{"attribute":false,"default":{"name":"Ada","suffix":"!"}}}})
export default function Proof({data: {name:alias, title=alias.toUpperCase(), ...rest}}: {data:{name:string;title?:string|null;suffix:string}}){
 return <p>{title ?? 'null'}:{rest.suffix}</p>
}
```

```tsx
import {defineIslandConfig} from '@openelement/router'
export const openElement=defineIslandConfig({"tag":"proof-spread","root":"shadow","hydrate":"load","properties":{"active":{"default":true}}})
export default function Proof(props:{active:boolean}){
 const base = { title:'first',id:'one' }
 const alias = base
 const attrs = props.active ? alias : { title:'other',id:'two' }
 return <p {...attrs} title="last">ok</p>
}
```

```tsx
import {defineIslandConfig} from '@openelement/router'
export const openElement=defineIslandConfig({"tag":"proof-branch","root":"shadow","hydrate":"load","properties":{"active":{"default":true},"label":{"default":"Ada"}}})
export default function Proof(props:{active:boolean;label:string}){
 if(props.active){
   function display(value:string){ if(value) return value; return 'empty' }
   return <p>{display(props.label)}</p>
 }
 return <p>off</p>
}
```

```tsx
import {defineIslandConfig} from '@openelement/router'
export const openElement=defineIslandConfig({"tag":"proof-list","root":"shadow","hydrate":"load","properties":{"rows":{"attribute":false,"default":[{"id":1,"label":"a"},{"id":2,"label":"b"}]}}})
export default function Proof(props:{rows:Array<{id:number;label:string}>}){
 return <ul>{props.rows.map((item,index)=>{
  const n=ordinal()
  function ordinal():number {if(index===0)return 1;return index+1}
  return <li key={item.id}>{item.label}:{n}</li>
 })}</ul>
}
```

### Relative time consumer trial at 98f620c80

Used the third-party-web-components route and its shadow page / wc-fixture
structure in a reduced /tmp app. Installed the candidate Protocol, Element,
Compiler and Router npm archives (still stamped 1.0.0-alpha.19) without
workspace aliases, Vite 8.1.6 and @github/relative-time-element 5.5.0.
Built four production SSG variants with buildApp. Playwright served the
output at /lab/third-party-wc/ under self-only script and style CSP.
Node 26.15.0, npm 11.16.0. Seven fresh documents per engine on Chromium
147.0.7727.15, Firefox 148.0.2 and WebKit 26.4.

- With scripting disabled, zero scripts requested. Both enclosing DSD hosts
  showed "15 December 2026, 07:00 UTC" as the foreign tag's light content.
  The foreign tag had no server shadow. After two simulated seconds, loading
  the /relative-time subpath defined nothing. The root default matched the
  class, registered that exact constructor and upgraded the same node.
  Focus stayed on Before. Tab reached After in Chromium and Firefox.
  WebKit used Alt+Tab, matching the unenhanced control. Chromium's native
  accessibility tree exposed the date before upgrade and "10 seconds ago"
  after it. This is static text, with no form or keyboard behavior to own.
- Instrumented the upstream update method and advanced the browser clock.
  Three round trips using the installed Router client in hash mode removed
  and reinserted the same host from onChange. Each absence had zero calls
  in 2.2 seconds. Each return produced three calls in 3.1 seconds, all
  on that connected host. Disconnect drops the observer entry. An already
  scheduled timer may still wake once. This tests Route Mode, not HTML morph.
- In isolated conflict documents the root import resolved and exported its
  own class even though a foreign constructor still owned the tag. The root
  catches NotSupportedError. Prefer the class-only import, define when
  vacant and diagnose an owner identity mismatch. This recipe warned once
  and left the incumbent intact. No wrapper or framework dependency.
- Across all emitted client JS files, summing gzip per file, the control
  was 64,622 bytes / 23,843 gzip in seven requests. The defining import
  added 24,188 / 7,670 and the guarded recipe 24,180 / 7,632. Both added
  one request, zero CSS bytes and no other assets. The separate two-import
  diagnostic build requested nine JS files, with one extra class chunk
  request in WebKit. Do not infer duplicate updates from that request.
  Retain the MIT license and copyright (c) 2014-2018 GitHub, Inc. when
  redistributing. The upstream package has no runtime dependencies. An
  upgrade changes one optional package pin and requires rechecking both
  exports, identity, cleanup and bundle cost. No local implementation removed.

### Delivery probes at 98f620c80

Compare the published Alpha19 and staged tarballs under identical Vite
8.1.6 builds. At 100 instances both static outputs were identical in size.
Native SSG was 5,631 bytes, 329 gzip, zero scripts and zero markers. The
unhydrated shadow component cost 17,631 / 450 with zero scripts but 400
markers. Those markers remain an open simplification target. The live
counter was 15,385 / 618 with 200 markers and two script elements. Gzip
of the four JS assets increased by 176 bytes. Gzip numbers use level 9,
compressed separately.

Six UI entries in one graph cost 29,107 to 29,334 gzip JS. Six isolated
builds cost 113,714 to 114,943. CSS grew from 7,462 to 7,762. The synthetic
ten-component case went from 10,037 to 10,228 unified, 94,320 to 96,238
isolated. Two nested copies of the candidate without Vite dedupe produced
two Element and signal implementations and 11,948 gzip versus one each
and 9,703 when hoisted. Both counters retained separate state.

Seven alternating repetitions under concurrent local tests, 1,500 warmup
and 20,000 timed instances per SSR cell. At 100 live counters median
thousands of instances per second fell from 523 (338–616) to 416 (227–560).
Retained heap after GC with 2,000 instances held was about 7.7 MB on both.
For 100 live counters Chromium claim was 4.7 (4.5–5.3) to 4.8 (4.2–5.4)
ms and mount 3.9 (3.6–4.2) to 3.9 (3.8–4.8) ms. No acceptance claim from
these noisy samples. The seed change requires another run.

### Optional catalogue trial — Copy Button

Keep `open-code-block`. An application already using Web Awesome can put
[`<wa-copy-button from="sample">`](https://webawesome.com/docs/components/copy-button/)
beside `<pre><code id="sample">one &lt; two</code></pre>` in the same root.
Import `@awesome.me/webawesome/dist/components/copy-button/copy-button.js`
at the consumer edge. No wrapper, core dependency, local deletion or
dialog replacement resulted. A future upgrade must recheck the four
registered tags, icon policy, theme variables and feedback behavior.

Use isolated `98f620c80` Protocol, Element and UI tarballs (UI SHA-256
`25dca2ecd5e20e4b925af8436b262ccaa174156329919101851d72a9115d2e81`)
and free `@awesome.me/webawesome@3.16.0`. Vite 8.1.6 production builds
targeted ES2022 under `/lab/`, without an OE plugin. Each row is a
standalone entry including shared runtimes. Bytes are raw / gzip level 9
per emitted file. The common Router test driver was 18,658 / 6,479
separately. CSS includes only the specified external sheets. Component
styles embedded in JavaScript count there.

| Entry | JS | CSS |
| --- | ---: | ---: |
| Packed OE named class and explicit registration | 56,717 / 18,601 | 0 |
| OE plus minimum size and ink via `::part(copy)` | 56,717 / 18,601 | 97 / 107 |
| Web Awesome individual import | 185,095 / 48,215 | 0 |
| With `dist/styles/themes/default.css` | 185,095 / 48,215 | 51,100 / 6,852 |
| Default theme plus ink mapping | 185,095 / 48,215 | 51,174 / 6,882 |
| With `dist/styles/webawesome.css` | 185,095 / 48,215 | 105,749 / 14,870 |

The WA graph included Lit 3.3.3, Lit HTML and Element, reactive-element,
Floating UI DOM 1.8.0 with core and utils, Shoelace Localize,
composed-offset-position and nanoid. It registered `wa-copy-button`,
`wa-popup`, `wa-tooltip` and `wa-icon`. OE included UI, Element, Protocol
and Preact Signals Core 1.15.0 and registered only `open-code-block`.
A pre-existing primary tag caused `NotSupportedError` without replacing
the constructor in both trials.

Chromium 147, Firefox 148 and WebKit 26.4 tested the packed consumer's
static sample in a form inside a declarative shadow root. It remained
visible and selectable without JavaScript. Delayed import retained the
same code node. Enter copied the exact text, Space exercised simulated
`NotAllowedError`, focus stayed on the button and no form submitted. After
two Route Mode round trips with the same section removed and reattached,
one activation made one more write, with no duplicate registrations.
Tab reached both controls in Chromium and Firefox. WebKit's default Tab
path skipped both, so its keyboard activation used explicit focus.

WA reported Copied and Error. The recipe set `tooltip="none"`, explicit
Copy, Copied! and Failed labels, and mapped `--wa-color-neutral-on-quiet`
to the same ink as OE in the containing shadow root. Both measured
`#123456`. Chromium showed a 3px solid focus outline with the theme and
none on bare WA. For default WA, Playwright initially omitted the name
until focus while Chromium's native accessibility tree reported Copy.
The recipe and OE both exposed Copy before focus.

Only local scripts and sheets were requested. Shadow sheet links could
request the same URL again on reconnect. Under `connect-src 'self'`
Chromium blocked three WA system icon SVG data fetches. The copy SVG
was empty even with the full sheet. Custom text in the three named
icon slots restored visible feedback but retained the blocked fetches.
A separate control allowing `data:` in `connect-src` rendered the icons
in all three engines. OE worked with the original policy in Chromium.
No production CSP was changed. Clipboard access was simulated. This
was a declarative shadow container, not a vendor SSR hydration test.

The pinned [Web Awesome Core license](https://webawesome.com/license/)
is MIT. Keep its Fonticons copyright and permission notice, embedded
[Font Awesome Free SVG attribution](https://fontawesome.com/license/free)
and dependency notices including Lit's BSD-3-Clause terms. OE and its
Signals dependency use MIT.

### Resume from the integrated candidate

At 98f620c80 the website production matrix passed 1,323 tests with two
workers and retries disabled, including the four previous failures.
The clean clone passed 6,398 root tests with two skipped and matched
all six interface snapshots. This evidence predates the property seed
fix. Repeat the complete verification and site browser run on the
combined commit. Keep the hosted checks, Oros registry replay, release
authorization, full maintenance inventory, performance and application
budgets open. No public release or production deployment occurred.

### Search recovery and integration checkpoint at 22592b721

The website browser run at 9f2e0754c passed 1,323 cases. The later
72654dd5a verification logged two 20-second nested light-host timeouts
while the site matrix was active. Repeat in isolation. Release checks
caught the orphan header task, the ESM boundary and outdated client
figures in succession. The sitemap now owns atomic header emission.
Oros ships ESM JavaScript and declarations under its package type.
The packaged eight-page self-build, offline manual test and Oros dry
run passed after that conversion. The generated UI export map includes
the theme contract. The production client at 28c73e125 measured 4,132
bytes and 1,999 with gzip -9. The ABI matrix passed separately.

The Hono example used a non-callable default export. Passing the named
handler directly also lost the request context. c07083f2f documents
the explicit three-argument bridge and exercises middleware, bindings
and execution context on a generated route. Four files passed 53 tests.
Earlier packed runtime trials at 72654dd5a covered Hono 5.0.0 and
5.0.3 on Node 24.18.0. A separate host covered client disconnects.
Repeat against fresh declarations.

Oros search now shows text excerpts with marked matches. The bilingual
site had no horizontal overflow across 216 browser, viewport and page
combinations. The Chromium axe sample had zero reported violations
in 32 states and 16 incomplete contrast checks. Manual palette checks
found minimum search text ratios of 5.70 in light and 6.68 in dark.
Independent review scored 39/40 when an index failure left no usable
topics. Block the Pagefind module, search for npm pack, press Enter,
then use Down twice and Enter. In both languages on all three engines
the dialog kept four topics, avoided unsolicited navigation and opened
the guide. The reviewed flows scored 40/40 after recovery. Physical
keyboards on mobile devices and live field performance remain untested.

Four site suites now share one axe scan and report path with unchanged
assertions and scopes. The code inventory counts 424,484 lines including
2,099 under Oros. The adjusted 422,385 is 203 below Alpha19 and 95 below
main. Charging back the 110 previously identified transferred lines
leaves a 93-line reduction against Alpha19. Further transfers and the
whole-system obligation count still need review. Re-run the full gates
on one commit before treating these separate observations as acceptance.

### Consolidation before the next clean run

At 2e99c03d6, six real Alpha19 mixed-provider installs passed after
the stale-archive guard rejected the pre-commit packs. Fresh installed
TSX examples passed strict checking, builds and Chromium claim paths,
including array identity, accessor counts, native map and coded rejection
of sparse JSON input. The isolated SaaS comparison passed 270 tests per
side and reproduced 141,201 to 142,105 raw and 46,867 to 47,226 gzip
bytes. Both versions still exceed the 120 KiB aggregate budget. Without
Supabase, notes, workspaces, upload and admin still return 500 on both.
The npm registry returned E404 for Oros and E401 for the current identity.
The OIDC workflow still needs a qualified main commit and trusted publisher.

Root verification at that SHA reported 6,401 passed, two skipped and one
failure. The real Vite watcher missed the second build when the fixture
changed during the initial buildStart. At 75b32f570 the test waits for
END before editing, checks both completions and rejects watcher errors.
Three consecutive focused runs passed all ten cases.

- The five website generators share unchanged-file handling and diagnostics
  for stale and missing outputs. A two-file exercise proved read-only drift
  rejection and stable modification times. Four site output steps now
  have one ordered descriptor for workspace and installed consumers.
- The link checker reads the original export and element records. Removing
  866 projected rows saved 162,680 generated bytes. For missing, every
  seventh missing and intact bilingual anchors, diagnostics numbered
  1,732, 248 and zero. Production site generation and seven checks passed.
- A 0.1.1 patch trial exposed six stale bilingual archive names. The
  self-build now reads the installed manual version. Both versions built
  eight pages and the stale Chinese command failed the consumer check.
  The dry run reads one archive for identity, integrity and content.
- The adjusted count is 422,342 of 424,444 lines, with 2,102 in Oros.
  That saves 246 against Alpha19 and 138 against main before transfers.
  The minimum transfer charge covers 57 lines of Markdown highlighting,
  28 of Pagefind indexing and 25 of code styles from www into Oros.
  The shared site policy, removed API projection and independent Oros
  release costs still need reconciliation in the final change exercises.

Next run verify, release checks and retry-free browser validation from
the combined revision. Prior green subsets are diagnostic evidence only.

### Hosted platform corrections after 62722b614

Local verify completed 22 steps and release:check completed all three
groups including 52 release steps, packed publication dry runs and the
installed site. The 664 root files passed 6,402 cases with two skips.
The site passed 348 unit cases and 1,323 browser cases without a retry.
Coverage passed. The size gate found zero files above the ceilings.
A repeat of the seven-round external measurements with the same archive
hashes used Node 26.15 and Chromium 147.0.7727.15. At 100 instances the
native path retained 5,200 bytes, 96 gzip and zero markers. Live SSR
medians were 691 and 698 thousand instances per second, Alpha19 then
candidate. The six-component unified timing was 7.7 and 7.8 ms.
Samples overlapped. No general speedup is claimed.

[Base CI](https://github.com/open-element/openelement/actions/runs/49493743904)
and [Full CI](https://github.com/open-element/openelement/actions/runs/49494884492)
exposed failures despite local success. Retain the failed runs.

- Linux WebKit reported no shadow registry. The Router and packed UI
  tests incorrectly assumed every WebKit port behaved like macOS.
  8960af65e probes the platform independently, pins native support on
  Chromium and macOS WebKit and checks readable fallback elsewhere.
  The compiler now also exercises Firefox. Three local files passed
  27 cases and the installed UI passed three engines and React.
- A history traversal can expose the destination URL while the old
  document is still live. 71d198272 waits for enhancement and load,
  checks the submit stayed in the same document and requires two new
  document identities on traversal. Three repetitions per engine passed.
- Hosted macOS stalled after resolving the dev signal locator. The
  packed test now checks, removes and reconnects the unique host in one
  page task. All twelve local cases passed with the existing deadline.
  Neither timeout has been conclusively reproduced on the hosted runner.

### Maintenance reconciliation at 71d198272

The existing exercises improved from 9/13/10 to 8/12/8. Including the
independent Oros patch still costs 10/14/11. The earlier patch exercise
missed six manual version stamps. Building the examples from the installed
version removes those edits. Keep qualification, protected publication
and registry replay in the combined comparison.

The following retirement groups supplement the first inventory. Count
a shared behavior once regardless of how many files used to repeat it.

| Retired work | Remaining owner and consumer proof |
| --- | --- |
| Separate WCAG scan and report policies | www/e2e/axe.ts, homepage and bilingual search and article suites |
| Independent module drift and write loops | syncModules, five generator checks and missing/stale output probe |
| Separate header pass over the partial publication | sitemap seal, installed site publication validation |
| Second HTML attribute scan and rewrite | Oros article tree, bilingual links and anchors |
| Handwritten content type projection | projectArticle return type, routes typecheck |
| Article route prop list copy | route generator spread, generated route tests |
| Second production archive inventory | artifact scanner, packed bad-member fixtures |
| Optional marked fallback in the old article loader | Doc Kit article pipeline, clean and incremental builds |
| Serialized API search projection | link checker over package and element data, 866 anchors per locale |

The thirteen earlier retirements cover the UI decorator scan, timer reset
literal, compiler initialization copies, repeated projection checks,
Hono mock and peer reconstruction, archive extraction, fixture inventory,
navigation parsing and sorting, blog projection, Pagefind staging and
process polling. The nineteen additions cover four scoped ownership
obligations, three TSX binding and capture rules, UI constructors, mixed
installs and ten Oros responsibilities (scaffold, watcher, output ownership,
self-site, manual schema, archive identity, renderer, qualification,
protected upload and postcheck). Count the public Router static finalizer
and the cross-port browser capability probe as additional obligations.
That sample gives 22 retired and 21 added. The small margin depends on
the independence of the old optional fallback. Keep the whole-system
verdict open for independent review. The two site builds now share their
output sequence. This avoids adding a duplicate workflow.

Inventory at 71d198272 is 2,075 files, 239,597 test lines and 184,893
other lines, 424,490 total and 17,209,599 bytes. The 116,851 non-test
package source lines are 192 above Alpha19. Removing 2,102 Oros lines
leaves 422,388, down 200 from Alpha19 and 92 from main. Adding back the
110 known transferred lines leaves 90 saved since Alpha19 and 18 added
since main. Repeat the full gates after these test-only corrections.

### Existing-scope reductions and browser follow-up at 243193170

At 0d58acc83 the PR base checks and CodeQL passed. The Linux packed UI
consumer passed. Full CI fixture job 152380300947 then timed out in
Firefox evaluating the active element after an error response. The
request-time fixture now waits for enhancement and claim, observes an
actual non-navigation POST returning 422 and checks focused controls with
Playwright. Two cases across three engines passed three repetitions each
without retries. Repeat hosted qualification on the combined revision.

#### Preserve the tests while reducing their maintenance

- 2ebbb1c6c removes 957 lines. The generated root and form suites share
  page setup and cleanup. Router history, enhanced forms, SSG, route
  scanning, registry restoration and UnoCSS retain separate inputs and
  cases. Eight focused files passed all 139 cases. An independent AST
  review confirmed the 22 compiler and 117 Router identities and checked
  parameterized negative assertions.
- One in-page probe now exercises the seven component checks for native,
  Lit, FAST and Stencil across child, application dependency, fresh and
  generated-host placements. Fresh construction still matches by tag
  after the captured start offset. The generated placement checks the
  composed event path to the document. Probe data and evidence share
  the corpus types. The fixture passed typecheck, twelve unit tests and
  qualification. Replaying the old browser verifier twice over the same
  output matched the new evidence on all engines after comparing only
  the two asynchronous definition-name lists as multisets. The actual
  constructor/connection order, node and state assertions were unchanged.
- 243193170 removes twelve more lines by replacing two shadow walks
  with assertions on the relevant controls. The replacement case checks
  the textarea and its caret as well as focus.

#### Transfer sensitivity and verdict

| Files | Test lines | Other | Total | Bytes | Existing scope excluding Oros |
| ---: | ---: | ---: | ---: | ---: | ---: |
| 2,075 | 238,628 | 184,893 | 423,521 | 17,175,135 | 421,419 |

Six-package non-test source is 116,851 lines (+192). This reduction
comes from eliminating duplicated work in the wider engineering scope.
The gross result includes 2,102 lines under Oros. Excluding them gives
1,169 fewer lines than Alpha19 and 1,061 fewer than pre-Alpha20 main.
The 23 changed YAML, JSON and TOML files account for 1,579 additions
and 179 deletions against Alpha19, including the lockfile (+1,084 net).
These configuration costs remain visible outside the code metric.

The earlier 110-line transfer floor omitted the reference and diagnostic
renderers. Charge **every line** of the following Oros modules against
existing scope, including new logic and declarations. This deliberately
overestimates the cost of transferred behavior.

| Earlier website responsibility | Charged Oros files | Lines |
| --- | --- | ---: |
| Markdown, article paths and content collection | core.js, generator.js, generator.d.ts, pages.js | 439 |
| Code highlighting and CSS | highlight.js, highlight.d.ts, highlight.css | 101 |
| API and error reference markup | reference.js, reference.d.ts | 295 |
| Pagefind and dev watcher | search.js, vite.js, vite.d.ts | 151 |

421,419 + 986 = 422,405. This leaves **183 fewer** than Alpha19 and
**75 fewer** than main. Even charging all 176 lines of the standalone
layout, which the website does not render, leaves seven fewer than
Alpha19 and 101 more than main. The Oros-only CLI, manual, staging,
standalone chrome and self-site remain new product work.

For maintenance, exclude the disputed unused marked path. Count the
retirement of the private text and attribute escaping pair as one.
The Element HTML helpers now supply that policy. A Chromium round trip
of package and export names with quotes, markup, ampersands and Greek
text preserved text and dataset values without creating markup. Count
the shared interop contract as one additional retirement and count
native form suppression under unsupported scopes separately from global
registration suppression. The sampled balance is 23 retired versus 22
added. Do not count the placement or browser repetitions separately.

The existing-task 9/13/10 to 8/12/8 comparison counts manually edited
production files, independent fact locations and implementation paths.
Counting individual edit sites instead gives 13 to 11 production edits.
The new Oros patch increases the combined totals to 10/14/11 under the
file convention. Its separate approvals and registry checks still apply.
The comparison is independent of the hosted and registry acceptance gates.

### Reproducible site highlighting after f2059d338

The local release gate stopped at step 10 of 52. Rebuilding the same
architecture article changed 28 bytes of span boundaries in the HTML
open-button example. The text was unchanged. Shiki stops tokenizing
a line after 500 ms by default. Advancing the clock 501 ms per read
reproduced lost classes in shared-highlighter.test.ts. Disabling that
cutoff only for repository-owned website snippets passed all three tests.
The standalone Oros renderer retains its limit for external input.
Requalify the updated commit, including unchanged-file checks.

The extra 12 lines bring the gross count to 423,533. After excluding
2,102 Oros lines and charging back 986 shared lines, the existing
scope is 422,417, down 171 from Alpha19 and 63 from pre-project main.
The standalone layout is new product work. Counting those additional
176 lines too would be five lines above Alpha19. This comparison relies
on the agreed new-product boundary.

### Installed Firefox lifecycle follow-up

[The macOS packed job](https://github.com/open-element/openelement/actions/runs/49497751051/job/152380301024)
also failed at the first visit's waitForFunction after displaying 75.
The f2059d338 hosted matrix passed both operating systems, but a local
trial stalled after the second Firefox navigation. Keep the evidence
of intermittency. The installed model now disconnects and reconnects
in a button handler, checking the detached value and node identity.
The repeat click loads a test module importing the actual observed
optimized URLs. Missing public, leaf or shell requests fail the check.
Vite 8.1.6 and 8.0.0, discovery on and off, passed all 12 browser cells
locally after these changes. Repeat on the integrated commit.

The probe adds 13 lines relative to 991de386a. The conservative existing
scope is 422,430 of 423,546 total, down 158 from Alpha19 and 50 from
the initial main. Counting the standalone layout too would instead
exceed Alpha19 by 18. Website tests passed 349 cases. The registry
still returned E401 for identity and E404 for Oros 0.1.0.

### Qualification of d004fb550 and external application replay

The same clean SHA passed 22 verify steps, all three release groups
(52 release steps, dry runs and consumers), 6,404 root cases with two
skipped, 349 website tests, coverage and 1,323 site browser cases.
[Base CI](https://github.com/open-element/openelement/actions/runs/49503092553)
and [CodeQL](https://github.com/open-element/openelement/actions/runs/49503092515)
passed. [Full CI attempt 1](https://github.com/open-element/openelement/actions/runs/49503132173/job/152398639663)
timed out on Firefox after locating the visible intent echo and before
submitting. All 60 local DX-02 cases passed across five repetitions with
zero retries. [Attempt 2](https://github.com/open-element/openelement/actions/runs/49503132173/job/152408924354)
reran only fixture-gates and passed all 126 native framework cases.
The cause remains unconfirmed. All 13 jobs finished green.

Workspace at 2d4c70d323521da83d261b3c116aacab686d1544 was rebuilt twice
from git archive, once with published Alpha19 and once with six staged
archives verified against both SHA-512 lockfile entries and installed
files. Both passed 270 tests. Follow the local cookie and API fixtures
in scripts/notes-live-browser.ts and scripts/workspace-onboarding-browser.ts
against the built server. Serve the assets from dist on the same origin.
In both builds all 12 role and route combinations returned no-store.
Anonymous requests to notes, workspaces and upload redirected to login.
Members and administrators received their seeded content. Only an
issuer-authorized administrator saw the admin page. Anonymous users and
a member with an untrusted role claim received 404. Missing provider
configuration still results in 500 in both builds.

Each browser opened all four authenticated routes at 390px with and
without scripting. All 48 cases across both builds passed, including
no script requests when disabled and a live notes subscription against
the local socket fixture when enabled. Sum the unique requested script
files at the visible content and subscription checkpoints, gzip -9 per
file. These are compressed artifact sizes, not wire measurements.

| Route | Alpha19 raw / gzip | Candidate raw / gzip |
| --- | --- | --- |
| Notes | 136963 / 44963 | 137867 / 45319 |
| Workspaces | 56528 / 20808 | 57131 / 20993 |
| Upload and admin, each | 10902 / 4952 | 10979 / 4982 |

The aggregate delta consists of 77 client entry bytes, 526 shared
runtime bytes and 301 enhancement bytes. The notes island itself
remained 73,019 bytes. Both builds exceed the unchanged 120 KiB
aggregate advisory budget. The two PostgreSQL 17.12 proofs in scripts
passed RLS, concurrent invitation redemption, attachment storage,
deletion and queue idempotency. Hosted Supabase remains unverified.

### Example installation follow-up

An unchanged Order editor copy failed npm install with ERESOLVE.
Published Alpha18 and Alpha19 Router accept Hono 4 only. An Alpha18
experiment without a direct Hono dependency also reloaded during claim.
The published compatibility copy now uses Alpha19 and its optional
development peers. npm selected Hono 4.13.27 indirectly. The separate
candidate uses Quote's Hono >=5.0.0 manifest and the same two development
overrides as the starter. Without the node-server override npm ls reported
an invalid Hono peer. With it, both candidate examples selected 5.0.3.
Repeat the two READMEs in empty directories and run npm ls hono, typecheck,
production and development browser checks. The published and candidate
Order editor and candidate Quote passed Chromium, Firefox and WebKit.
Standalone Vite's unmodified Alpha18 copy passed 0 to 1 in all three.
Repeat the unchanged copies after publication.

The packed signal probe now drops previous script URLs on main-frame
navigation before comparing the repeat visit. This adds three lines
to the code inventory. The example manifests add three net JSON lines.
The candidate override values remain a separate place to audit on
tooling upgrades. Requalify the combined SHA after these changes.

### Independent installed readers on 40c7f6c70

Three readers used only offline installs of the seven archives with
scripts disabled, Node 26.15.0, npm 11.16.0, Vite 8.1.6, Playwright
1.59.1 and TypeScript 6.0.3. The indexes report framework Alpha19
and Oros 0.1.0. Use a fresh directory, install all seven local archives
with npm install --offline --ignore-scripts, and run each trial from
its own child directory. No Hono package was present. These are staged
archives, not a post-publication trial.

| Reader | README bytes | Index + matched record bytes | Executed result |
| --- | --- | --- | --- |
| Element and UI | 13688 | 5828 | Chromium 147 retained readable text, upgraded, copied and selected local constructors |
| Router | 12259 | 2741 | POST 200, HEAD 405, Allow POST, null body, missing route 404 |
| Compiler | 4716 | 1992 | Unsafe spread reported OEC9042 at source, fixed code generated |
| Protocol | 6149 | 4028 | Strict NodeNext diagnostic import passed |
| Create and Oros | 13249 | 2904 | Two starter pages built and a separate installed library returned 12 after correcting its import |

Each count compares full installed README.md with agent-docs.json plus
the JSON file named by its task. The first reader also inspected the
9,395-byte UI CEM and used two subclasses from one build. The third
reader added 2,805 package manifest bytes and authored both sides of
the named import exercise. The starter needed its own installed dev
dependencies, including Tailwind's Vite plugin. The cache was populated.
Do not infer cold offline installation or universal discovery success.

Repacking Protocol in a temporary directory with a simulated later
version first failed the stale index check. Regenerating through
stageManual let two consumers resolve their own installed diagnostic
imports and one upgrade in place. Removing diagnostics, substituting
a stale version, unknown schema, path escapes or malformed records
failed verification. The nested install test covers changing entry names.

The readers found two stale caret statements in Create and missing
lookup details in Compiler and Oros. Move setup and export guidance
into the indexed section, correct the range and distinguish the thrown
error code from its diagnostics. Repeat with fresh archive hashes.
The code inventory is 423,549 lines. The 422,433 existing lines after
the shared charge are 155 below Alpha19 and 47 below pre-project main.

[Full CI on 40c7f6c70](https://github.com/open-element/openelement/actions/runs/49511335289/job/152426657767)
failed in Firefox. A separate HTTP client disconnected during the static
GET. The diagnostic run timed out setting a window property in a different
test. Assert the actual browser response against the static file, cache
policy and rendered marker. For a missing region, observe enhancement
readiness, a non-navigation 422 POST, a main document GET to the same URL,
status 200 and the new load event. The two revised tests passed 18 cases
across three engines and three runs without retries. The six additional
test lines bring gross and adjusted counts to 423,555 and 422,439.
Re-run full gates on this new revision. The prior results are diagnostic.

### Oros starter after 9dba73f40

[Full CI](https://github.com/open-element/openelement/actions/runs/49514546173)
passed all 13 jobs on 9dba73f40. Local verify passed 22 steps. These
results predate the new template.

The existing Create CLI now accepts `--template oros`. A bare app still
uses showcase. A separate read-only review found no default regression
and called for an actual npm invocation beyond the unpacked CLI test.
In a fresh directory with the first-party scope served from candidate
archives on loopback, run the following with Node 24 and npm 11.

```sh
npm create @openelement@latest my-docs -- --template oros
cd my-docs
npm ls --depth=0
npm run dev
```

The single direct dependency installed automatically. Editing the home
heading changed the served HTML. After stopping dev, both `npm run build`
and `npm run manual` passed. Preview served the edited page and the
manual indexed four sections. Repeating creation from the parent without
a name refused the occupied my-docs directory. The 66 Create tests passed.
The isolated Oros site build caught a broken installation anchor. Retaining
the original headings restored all eight pages. Repeat against public
tags only after both releases. The local registry does not prove public
availability. Requalify the combined candidate.

The implementation adds four counted lines net including tests and
templates. Of 423,559 lines, 422,443 remain after charging the shared
986 lines back to existing scope, 145 below Alpha19 and 37 below main.

### Documentation verification after 6d55a202d

[Hosted lint](https://github.com/open-element/openelement/actions/runs/49519007650/job/152453293673)
caught three claims in the new Create quickstart. The generated project
path must be relative to its own root. Collect versions and scripts from
both real template manifests using the existing manifest readers. The
59-file check now recognizes the Oros dependency floor and manual script.
This removes five net lines, bringing the total to 423,554 and existing
scope to 422,438 after the shared charge. Repeat full qualification on
the corrected commit. No public release or tag change has occurred.

### Bootstrapping review after d00ac0441

[Full CI](https://github.com/open-element/openelement/actions/runs/49521047244)
passed 13 jobs, plus Base and CodeQL, before these corrections. The local
suite reported 6,405 passing tests and two skipped. The two earlier CSS
startup timeouts and one 15-second website timeout warrant observation.
The focused CSS suite passed 16/16 with Playwright logging and the website
suite passed 349/349 on its own. Repeat on the combined candidate.

Three independent reviews found the following gaps.

- Create and init had diverged. Both now ship the same starter module.
  The loopback npm trial produced six pages, two search languages,
  highlighted API examples and ten manual sections from one dependency.
  Create passed 66 tests. The new guide backlink exposed the stale link
  before the case collision, so the packed test verifies both failures.
  Configure package exports before generating the manual. Both translations
  now follow that order. The Oros archive rebuilt its eight pages.
- The website and Oros used independent Shiki versions and construction
  paths. Oros now owns the renderer. The website supplies its grammar
  policy and deterministic time limit. All three highlighter tests and
  nine generators passed with no changed website data.
- A raw Hono HEAD handler leaked a stream even with routed responses
  already fixed. Both Hono 4.13.16 and 5.0.0 cancelled zero times before
  and once after the adapter change. Recheck the installed path.
- **Hold** for the first scoped root introduced by a POST 422. Chromium
  and WebKit followed the response with a GET that lost the errors for
  both full and matching-region submissions. Firefox kept the errors.
  Neither reissuing POST nor an unsafe cross-document root transfer is
  acceptable. The current-page guard alone cannot predict the next root.

At this checkpoint the inventory has 2,077 files and 17,175,836 bytes,
238,706 test lines and 184,875 other lines. Of 423,581 lines, deduct
2,140 Oros lines and charge back 1,000 shared website lines. This gives
422,441, 147 below Alpha19 and 39 below main. Even charging all 36 new
starter lines to Create yields 422,477. Reconcile the extra Quote
overrides and shared template distribution before accepting maintenance
savings. The protected main workflow and npm trust remain unverified.

### Trusted document formats and first scoped validation response

- The previous head 113651bcc passed hosted base CI, CodeQL and all 13
  jobs of qualification run 49524607781. These do not cover this change.
- The standalone archive rebuilt the eight Oros pages. The packaged site
  checked sitemap membership against every canonical URL and verified
  Arabic direction, regional fallback and label escaping. The packed
  library ran build and manual with Markdown, Markdoc, trusted MDX imports,
  TSX, nested components and expressions. Rejected disabled MDX and an
  unknown Markdoc tag. Fixed an extra heading in the Markdown footnote
  path found on the first consumer run. Keep Pagefind as the default
  search engine when enabled. No hosted search credentials are needed.
- The first scoped validation response failed four cases before the fix.
  The targeted Router rerun passed 59 tests across three engines. Verify
  the combined archive, CSP, site UI and full candidate independently.
- Inventory at tree 6bd0bdb67 totals 424,052 lines across 2,080 files.
  Subtract 2,394 Oros lines and charge back 1,070 shared website lines.
  The resulting 422,728 exceeds Alpha19 by 140. Further simplification,
  including the new build dependencies and their maintenance cost, remains
  open. Registry, trusted publishing and public site acceptance remain open.

### Review fixes and native test resource cleanup

- Independent review reproduced broken MDX relative resources, mismatched
  transformed text, duplicate layout IDs and missing component anchors.
  Use the existing Vite module runner in place of a separate esbuild and
  import resolver. The external npm archive passed the mixed document
  build and manual, including an imported TSX component, relative resource,
  GFM table, fragment links, Markdoc heading ID and collision rejection.
- A sibling scoped root could still force a GET after validation. A new
  slotted owner could also lose the original input. All three engine cases
  failed before the follow-up and the five focused files passed 67 tests
  afterwards. Retain the local registry guard.
- Playwright page disposal closed the page and owned context on this host.
  Replaced 162 identical finalizers at end of scope with await using.
  Reconstructing the old try/finally in memory and comparing TypeScript
  syntax trees found no other changes. All 299 tests in 39 files passed.
- Source tree a11158a88 has 423,406 lines, including 238,128 test lines.
  Deduct 2,392 Oros lines and add back 1,079 shared website lines plus
  36 starter lines to get 422,129, down 459 from Alpha19 and 351 from main.
  Even discounting 29 incidental lines of formatter changes this remains
  below both. Production sources in the six packages increased by 203
  lines. The full inventory grew by 818 lines including Oros. Refresh the
  maintenance inventory and rerun full qualification before promotion.

### Frozen installation after removing the second MDX bundler

a58cc031b passed the local pre-push hook, seven offline manual trials at
the package level, the npm create loopback replay and the two-distribution
SaaS replay with disposable PostgreSQL. CodeQL passed. Full run 49529778564
and base CI failed at installation. The lock still attached esbuild 0.28.2
to Vite as an optional peer after removing that dependency. Local installs
with ignored scripts missed ERR_PNPM_IGNORED_BUILDS. Resolve the current
manifests against the pre-change lock, keep the build allowlist unchanged
and use pnpm install --frozen-lockfile for candidate qualification. The
previous results do not establish acceptance for the new dependency tree.

### Ordinary shadow root control

A fresh local clone at a2b4d4c59 installed with the normal frozen pnpm
command and no lockfile diff. The preceding full unit run exposed a test
double missing HTMLTemplateElement.hasAttribute. Model the ordinary open
template on a registry-aware host and assert the exact attachShadow options.
The original isolated test failed before the change. All 72 cases in
runtime-edge-helpers, morph, enhance-client and scoped-owners passed after
it. Add three lines to the previous comparable inventory (422,132).

### Qualification at eaa3f4710 and follow-up consolidation

Local verify passed all 22 steps at eaa3f4710. It ran 6,415 tests with
two skipped, verified 294 public files and matched the installed site
against 66 workspace pages. Coverage passed with 86.49% lines, 80.31%
branches and 85.77% functions under packages/*/src. The optional foreign
component report still measures 10/11 T0 and no T1 or T2. CodeQL passed.
Base job 152495886607 failed the CSS HMR reload check by one millisecond
with four update messages. The separate full run passed that test job.
The follow-up checks actual document identity after both updates. A
deliberate reload failed the identity predicate on all three browsers.

The staged Oros package built eight pages. Chromium, Firefox and WebKit
ran 108 page loads across those pages and an Arabic sample with scripts
on/off and widths 360 and 1280. Thirty-four Chromium axe checks reported
no violations. Search and Escape focus restoration passed in all engines.
The local scoped registry also passed npm create with a fresh cache,
installation, collision refusal, editing, preview and ten manual sections.
This excludes physical devices, screen readers and public npm downloads.

The SaaS checkout at 2d4c70d32 passed both distributions, 48 browser route
checks, the role matrix and temporary PostgreSQL proofs. Aggregate scripts
grew from 141,201 to 143,039 raw bytes and 46,867 to 47,470 gzip bytes.
Both exceed the 120 KiB raw advisory budget. Hosted Supabase remains open.
The public Oros registry lookup returned E404. The local npm identity
returned E401. The site hostname did not resolve. GitHub showed protected
main and one required reviewer on the shared environment but no environment
branch restriction. Do not alter shared release protections implicitly.

Independent maintenance review added three retirements to the 23 recorded
earlier. Router shares sameElement between root and child comparisons
(runtime-edge-helpers and morph-replay-double-fire). Compiler list entry
admission and collection share one traversal (nested-list-claim and
function-frontend). Playwright owns the repeated cleanup described above.
Add at least eight obligations to the previous 22 for trusted MDX, Markdoc,
rendered IDs and manual projection, sitemap, language fallback, RTL, first
scoped validation transfer and Quote tooling overrides. This gives 26
retired against at least 30 added before the following work.

- Router uses buildError for config and head diagnostics and one registered
  style request lookup in dev and both builds. The seven targeted suites
  passed 119 tests, including drift checks for Quote, Router and Create.
- Oros reuses Core globParent for the watcher. Packed dev reloaded a TSX
  edit in a nested-base MDX page and recovered after invalid Markdown.
- Tree 137cce0fb has 423,420 lines. Excluding 2,392 Oros lines and charging
  back 1,116 shared lines yields 422,144, 444 below Alpha19 and 336 below
  main. Requalify the changed tree and review remaining maintenance costs.

### Qualification at 9eafbb282 and shared island probes

[Full CI](https://github.com/open-element/openelement/actions/runs/49535237543)
passed 13 jobs. [Base CI](https://github.com/open-element/openelement/actions/runs/49535251776)
and [CodeQL](https://github.com/open-element/openelement/actions/runs/49535251726)
passed on the same commit. Local verify passed 22 steps, including 6,416
tests with two skips and the 66-page installed-site comparison. Local
release:check failed in coverage. A 901-second idle sleep overlapped
timeouts of 901,915 and 901,493 ms in guard-locals and imported-props.
Both files passed all 50 cases with coverage on replay. The earlier
eaa3f4710 release check passed separately. Neither replaces a complete
release check on the next candidate.

The Oros archive built its eight pages. The initial Firefox search wait
expired during the interrupted run. At the same 12-second limit a replay
passed 108 browser checks and 34 Chromium axe scans. Offline readers,
version drift and single-package init passed. Two additional fresh npm
create attempts exceeded the 360-second observation window. The second
logged successful fetches for 228 of 230 external archives. Rolldown's
macOS binding and SWC HTML WASM were still outstanding. Keep a separate
cold-install result and distinguish locally served project tarballs from
public npm releases.

Independent review credits the previous diagnostic and style changes
with two retirements. Three more remove duplicated obligations here.

- The authored focus and properties fixtures use bundleSsrIsland through
  the shadow-authoring helper. Neither owns temporary modules or a Vite
  shell path. Both still run the compiled class and real SSR producers.
- Shadow authoring and event/ref share the attachShadow probe. Mutation
  observation remains specific to the shadow suites. No second credit
  for page disposal. Eleven browser suites passed 84 cases.
- Router's scanner and defineIslandConfig share explicit attribute
  screening and per-table channel ownership. Source readers still reject
  repeated property keys. Object.entries already supplies unique keys.
  Three suites passed 64 cases, including the reviewer-requested checks
  for the precise collision key and both accepted attribute mappings.

Tree 478dc6414 has 2,081 files and 423,328 lines (238,057 test lines,
185,271 other lines, 17,165,495 bytes). Production package sources remain
116,846 lines. After excluding 2,392 Oros lines and restoring 1,116 shared
lines the existing scope is 422,052, down 536 from Alpha19 and 428 from
main. Combined growth is 740. The maintenance sample is 31 retirements
against at least 30 additions. Audit outstanding obligations and repeat
qualification on the combined commit before deciding release readiness.

### Independent acceptance at a1f13b61f and review follow-up

Local verify completed all 22 steps. The installed site matched 66 pages
and verified 294 public files. Coverage passed with 6,417 tests and two
skips (packages 86.51% lines, 80.37% branches, 85.80% functions). The
[base workflow](https://github.com/open-element/openelement/actions/runs/49542132036)
and [CodeQL](https://github.com/open-element/openelement/actions/runs/49542131830)
passed. [Full qualification](https://github.com/open-element/openelement/actions/runs/49542166559)
recorded a Firefox timeout setting an empty target in continuation-regression.
The diagnostic trace run passed 126 tests and a local five-round repeat
passed 15 of 15 cases at the original timeout. The macOS job was cancelled
for hosted runner capacity. Local release checks were still running at
this checkpoint. Retain the failures and qualify the revised commit.

- The npm create journey took 7m12s with an empty cache and a separate
  900-second observation window. It used staged project tarballs over
  loopback and public dependencies. The 360-second trials above remain
  timeouts. All seven archive hashes and manual manifests matched.
- Two hosts including Node 24.18.0 passed 312 observations without Hono,
  with 5.0.0 and with 5.0.3. Five disconnects each cancelled once.
  Strict declarations, Vite dev and the documented context bridge passed.
  External TSX consumers passed fresh creation, claim, Router and built
  HTML with and without scripts on three engines. Sparse props failed
  explicitly as expected. Seven alternating SSR samples per version and
  the SSG replay retained zero scripts for native and static examples.
- SaaS 2d4c70d32 passed 270 tests per distribution, 48 browser routes,
  roles and disposable PostgreSQL. Script growth remained 1,838 bytes raw
  and 603 gzip. Hosted Supabase was outside that proof.

Independent review found a gap in the interop corpus and outdated
author guidance. The revised corpus passed its full local qualification.
See the [runtime capability matrix](../integrations/web-components-interop.md).
Both languages now identify Alpha20 preview syntax and scoped fallback.
The Oros guides distinguish registry installation from local preview and
the later Create template. The installed archive rebuilt all eight pages.
Exact published pairs, protected main qualification and trust setup remain
open. Recheck both sites and both external journeys after publication.

Tree f4c230b3c has 423,439 lines in 2,082 files (238,167 tests, 185,272
other lines, 17,170,504 bytes). Removing 2,392 Oros lines and charging back
1,116 shared lines leaves 422,163, down 425 from Alpha19 and 317 from main.
Combined growth is 851 lines. The added coverage measures three capabilities
within the existing interop harness. Review its ongoing cost with the whole
inventory before signing off on maintenance and complexity.

### Qualification at 69eb54a12 and mobile review

The [full run](https://github.com/open-element/openelement/actions/runs/49546371386)
passed all 13 jobs. Base CI, CodeQL, local verify (22 steps) and release:check
(three stages) passed on the same revision. There were 6,417 passing tests,
two skips, 1,323 website browser passes, eight self-hosted pages, 66 matched
website pages and 294 public files. The SaaS comparison still added 603 gzip
bytes. Neither the framework nor Oros was published.

Independent reader assessment scored 32/40. After the initial changes, a
second assessment scored 33/40 and found that the preview link still landed
on a future registry command. In f72d133a8 both first-install paths now start
with the archive instructions. Following the two localized examples in separate
empty consumers produced Counter with Reset and 计数器 with 重置. The packaged
site checks the first three commands. One shared validator now owns the base
directory rule at the CLI, layout and index boundaries.

The new mobile test exposed a WebKit scroll of 119 pixels during a locale
change. Offsetting content targets instead of the whole viewport kept the
shared section. The three-engine test passed three repeats. The revised guides
then passed the eight-page bootstrap and the three-engine navigation probe.
Across six widths on each engine five short API names occupied one line each.
Reassess the final guide, including the preview journey, before claiming a score.

### Maintenance audit and follow-up

The earlier 31 retirements versus at least 30 additions was incomplete.
Include registry preflight, the same-revision CI reuse policy, binding a publish
to the qualified archive, clipboard feedback, cross-language section links,
search ranking and pending query submission. This gives at least 37 additions.
The following changes remove three old implementations relative to Alpha19.

| Retired owner | Remaining owner | Consumer evidence |
| --- | --- | --- |
| Separate JSX development and production error builders | Element compile-lifecycle | Five factories reject execution with the same code, phase and guidance |
| GitHub evidence subprocess buffering | tools/lib/process and node-command | Live workflow list and detail for run 49546371386 agreed on 69eb54a12 |
| Duplicate npm and GitHub transport markers | release/network-failure | Both suites keep service-specific messages separate and refuse access failures |

Seven focused files passed 92 tests. Two Windows-only subprocess tests skipped
on macOS. Do not count the new base validator as retiring an Alpha19 owner.
The provisional inventory of 34 retirements remains short of the additions.
Reconcile the full register and repeat the change exercises before sign-off.

Tree 69a632610 contains 423,488 lines across 2,083 files and 17,173,154 bytes.
Tests account for 238,185 lines and other code for 185,303. The six packages
contain 116,838 non-test source lines, up 179. Exclude 2,427 Oros lines and
restore 1,121 shared lines to get 422,182, down 406 from Alpha19 and 298 from
main. Gross growth is 900 lines. Qualify the combined revision again.

### CodeQL follow-up and shared validation

On 9ec8704af local verify passed all 22 steps. The release suite passed
6,420 tests with two skips. A cold npm create trial timed out at 900 seconds
even though its installer eventually reported success. The registry log
recorded 768 seconds for the SWC WASM archive alone. Keep that timeout
distinct from cached and offline installs. The SaaS replay initially failed
to verify pnpm inside a network-denied sandbox. Selecting the installed
12.8.1 binary directly allowed offline verification without changing the lock.

On 09e287d16 [CodeQL](https://github.com/open-element/openelement/runs/152592461154)
reported no new alerts after four findings. Exclusive create preserved an
existing home through a failed initial build and retry. Content checks
covered mixed-case markup and highlighted commands. Router trims output
separators in one reverse scan. Thirty parser and Router tests, 349 website
tests, the eight-page Oros build, packaged Oros and both external SaaS
distributions passed. The latter used disposable PostgreSQL.

The reader follow-up prioritizes matching section titles, selects code
on clipboard refusal and separates preview instructions from future npm
commands. Reopening search now resets pending submission on open. Three
rounds in each browser resolved 安装 to the preview, npm pack to the manual
and selected only the requested command on clipboard failure.

| Duplicate work in Alpha19 | Remaining owner | Evidence for the combined tree |
| --- | --- | --- |
| Authoring and AST field lists | Router island-config fields and IslandConfig keys | Sidecar and scanner cases |
| Ordered tag validation and alias agreement | checkIslandTags and islandTagsConflict | Authoring and delivery suites |
| Export membership and value admission | checkIslandExports | Deferred membership and explicit tag tests |
| Media normalization and trigger pairing | Router island-media | Invalid queries and delivery tests |
| Import scan and internal package splitting | normalizeInternalDep in the existing specifier walk | Self and workspace subpaths |
| Independent release and bump subset matching | release-roster resolvePackageNames | Whitespace, scope, duplicates and ordering |
| Two recursive staging payload scans | hashFileTree inventory | Raw TypeScript, portable and malformed maps |

These seven candidate retirements bring the provisional sample to 41
against at least 37 additions. Count the staging inventory once. The two
payload checks remain independent. Verify actual archive prefixes and the
overall inventory before sign-off. Initial isolated declaration checking
caught a missing return type. After correction all seven check steps and
164 targeted tests passed.

Source tree 4c44e7863 has 423,530 lines across 2,084 files and 17,175,820
bytes, including 238,229 test lines and 185,301 other lines. Six-package
production code is 116,830 lines, up 171. Deduct 2,436 Oros lines and
restore 1,121 shared lines for 422,215 existing lines, down 373 against
Alpha19 and 265 against main. Total growth is 942. Repeat integrated local
and hosted checks and external consumer validation at the same revision.

### Independent maintenance and change review at 8bb6618b7

The independent review confirmed the preceding seven consolidations,
including the archive-root prefix in the payload projection. It also found
two earlier removals and six missed additions. The corrected sample has
43 retired responsibilities and at least 43 added. Keep this gate open.

| Owner and consumer | Change to the inventory |
| --- | --- |
| npm-release-verifier, registry reads | One shared waitForAttempt replaces duplicated delay arithmetic. Integrity reads add a separate 410-second retry schedule before tag writes. Ordinary reads still allow 110 seconds. |
| autoflow-release, framework publishers | RELEASE_NPM replaces independent tool version pins. |
| oros.js, readers | Count mobile heading tracking, browsing after an index failure, keyboard and IME focus handling, and safe match text display separately. |
| Element shell-prop-seed, SSR and claim | Nested accessors require a serialization snapshot while plain data retains its identity. |

Replayed the four maintenance tasks against 7f7f53384 and 8bb6618b7.
Use the production file, input and path convention above.

- Rename both theming articles and remove the checklist headings. Both
  builds produced the new English and Chinese pages, inbound links,
  navigation, sitemap and Pagefind entries without the old route. Six
  authored files, eight edits and four paths in each version.
- Change copyLabel. Including both negative assertions in the website
  page-structure test corrects the test-inclusive count to six files and
  ten edits versus four files and eight edits. Production facts and paths
  still drop from three to two. Installed components passed three engines
  with simulated clipboard writes. The changed website guards were
  inspected and edited in isolation but were not run in this exercise.
- Change HEAD cleanup. Across 32 cases, the generated handler and WinterCG
  boundary can each invoke the helper. The candidate cancels the body once.
  Direct and Hono 4 and 5 responses retained status and Allow. The exercise
  ran the generated entry in Node with a stub registry.
- Bump the framework. Both previews matched, writes touched the same 15
  files, and a second preview was empty. The Oros 0.1.1 rehearsal still
  needs two files and a separate dispatch with operation, reviewed SHA,
  version and tag. Only offline staging was exercised.

Existing production tasks remain 9/13/10 versus 8/12/8. Including Oros
gives 10/14/11 plus the dispatch inputs. The full-release complexity
reduction is unproven.

Local verify passed all 22 steps. A cold-cache npm create using staged
packages on loopback passed installation, collision handling, live edits,
build, offline manual and preview in 14m10s. Eight Oros site pages built
with a staged Oros and public dependencies. These checks do not establish
public availability. The first full hosted test job in run 49561483597
timed out after 60 seconds in Firefox with JavaScript disabled in
dev-authored-css.test.ts. GET / returned 200 in 1 ms. All four Firefox
cases passed three consecutive local runs. The cause remains unresolved.

### Preview setup and release checks after 07b736116

Local release:check at 8bb6618b7 completed all three steps, including
1,323 website browser tests. The hosted full run passed 12 of 13 jobs
on its first attempt. Only the failed test job was requested again.

At 07b736116 four checkers share checkerRootArg. Independent review
confirmed 24 comparisons including the first inline argument, relative
paths and the empty value. Count one retirement against Alpha19 and
main. The Alpha19 sample now has 44 retirements versus at least 43
additions. Main already included the shared npm wait, the npm tool
version and the extended integrity delay. Exclude them on both sides of
a main comparison. The inventory still needs full-release review.

The retry tests cover an archive first available after 300 seconds and
one at the final 410-second attempt. Both must verify before tag writes.
Six focused suites passed 125 tests. The local unit run passed 6,425
with two skips. The code inventory has 423,538 lines across 2,084 files
and 17,176,173 bytes, including 238,253 test lines. Restoring the shared
1,121 lines after excluding 2,436 Oros lines leaves 422,223, down 365
against Alpha19 and 257 against main. Gross growth is 950 lines.

The independent design read scored 37/40. The Chinese API identifier now
fits the desktop outline. Both reviewers reproduced missing root-relative
assets when opening the example via file URLs. The follow-up instructions
use the preview server and explain native disclosure without JavaScript.
On Node 24.18.0 the two Markdown samples built with both default and
alternate output. Chromium followed the section link with JavaScript on
and off in all eight combinations. The alternate build retained a marker
in dist. Repeat design and integrated acceptance on the combined revision.

### Integrated evidence at 6d5723303

Both local gates passed (22 verify steps and three release:check steps).
[Full CI](https://github.com/open-element/openelement/actions/runs/49568869834)
passed all 13 jobs on the first attempt. The local run included 6,425
unit passes with two skips, 1,323 website browser passes, 66 pages from
the packaged site and eight pages from the independent Oros archive.
The sampled English and Chinese setup and reading tasks scored 40/40
in independent Chromium review at 390 and 1280 pixels. Across Chromium,
Firefox and WebKit the separate reader matrix completed 108 checks and
34 axe scans without errors. Physical devices were not tested.

The external Router harness compared 36 cases without Hono and 60 each
with 5.0.0 and 5.0.3 on two hosts. The TSX harness covered
fresh mount, direct claim and Router claim on three engines. A sparse
JSON seed still failed with OEIR_LEAF_UNSEEDABLE_PROPERTY. The local
cold npm create exercise exceeded 900 seconds. The registry fetch for
TypeScript alone took 661 seconds. Retain this failure separately from
cached installs and any retry.

Read the installed UI package's customElements field and pass the
unmodified JSON to @wc-toolkit/cem-utilities 1.6.0. getAllComponents
returned six tags. getComponentPublicProperties exposed copyLabel as a
string field with default "Copy" and no corresponding attribute.
@api-viewer/docs 1.0.0-pre.10 displayed its own two definitions but
failed on this manifest in Chromium. Its reader recognizes declarations
then selects only custom-element-definition exports and dereferences
a null result. CEM 2.1.0 reserves those exports for actual global
definitions. UI leaves registration to the application. Do not invent
global registration to make a viewer list the classes.

### Maintenance review following 6d5723303

Correct the Alpha19 sample by counting three additional obligations.
The Oros CLI separately validates and serves static output in preview.
Site cleanup verifies content hashes while manual cleanup validates
index and task ownership. Count those as two behaviors. The Hono
adapter must also clean up HEAD bodies supplied by raw handlers that
bypass the generated router. Count that adapter boundary once, leaving
the shared cancellation algorithm out of the additions.

| Consolidation | Remaining owner | Preservation check |
| --- | --- | --- |
| Duplicate mount and claim checks for a caller's children recipe | children-channel emitChildrenRecipeGuard | Cross-module children and missing-recipe cases, unchanged SSR guard |
| Sixteen projections of source segments and expression placements | emission-text shiftGeneratedLines | Source Map v3 positions and generated module comparisons |
| Branch and list claim state, adoption and restoration | claim-cursor beginClaimChunk | List, condition, nested and module graph suites |

The first offset refactor spread the array into the helper incorrectly.
The comparison caught it before integration. After correction, 330
generated results matched by hash (6,117,931 serialized bytes, 330 maps,
3,373 placements). The focused 12 files passed 147 tests. Independent
review counts these three consolidations once each, giving 47 retired
versus at least 46 added. This is a sample, not a complete inventory.

The existing-task gate in A20-04 compares 9/13/10 with 8/12/8 and passes
on all three measures. The separate Oros task still brings the combined
workload to 10/14/11. Two facts (version and notes) require three manual
edits (manifest, version heading and body). Both dispatches submit the
reviewed SHA, version, tag and operation. Framework notes remain separate.
Keep the combined workload visible and leave overall sign-off open.

The Oros rehearsal previously accepted a blank version section followed
by older notes. A failing test reproduced this with 0.1.1. Both publishers
now share section parsing. GitHub selects the current heading and Oros
looks up its exact independent version. Neither may borrow another
version's notes. Do not credit this as an Alpha19 retirement.

The 6d5723303 site run measured 168 ms INP on /zh/guide/core-concepts
against 112 ms, crossing the advisory band under concurrent workers.
Full CI measured 64 ms. Replaying performance-budget.spec.ts alone
with one Chromium worker, no retries, PERF_STRICT=1 and PERF_RUNS=3
passed all five routes and measured 104 ms on that page.

Seven alternating rounds on Node 24.18.0, Vite 8.1.6 and Chromium 147
compared the published Alpha19 packages with staged 6d5723303.
All 896 sampled browser observations passed the harness assertions.
At 100 instances the native control stayed at 5,631 bytes (329 gzip)
with zero markers and scripts. Static component HTML stayed at 17,631
(450 gzip) with 400 markers and no script. Live output stayed at 15,385
(618 gzip). The unified ten-component JS sample grew 191 gzip bytes.
The six-component UI sample added 394 JS and 300 CSS gzip bytes. These
are fixture measurements. The next compiler archive needs its own run.

### Bun consumer check after 18794ae17

The owner requested Bun for the second server runtime. Keep Node 24.2+
as the consumer floor and Node with pnpm for repository tasks. The Bun
exercise runs the generated fetch entry and Hono bridge from packed npm
dependencies. It adds no consumer dependency or alternate build pipeline.

At 18794ae17, Node 24.18.0 and Bun 1.4.5 each passed 36 cases without
Hono, 60 with 5.0.0 and 60 with 5.0.3. Bun.serve on loopback exercised
the generated entry in all three installs and the Hono bridge in both
peer installs. All five client disconnects aborted the request and cancelled
the body once. The same harness checked HEAD, Allow, two Set-Cookie headers,
redirects, query and form values, error status and request context.
Check fresh archives again after the runtime cleanup.

At that revision the separate SaaS checkout at 2d4c70d32 passed both
distributions, 12 role cases and 24 browser routes per distribution,
plus disposable PostgreSQL policy and storage checks. The Oros reader
matrix passed 108 checks and 34 axe scans. An empty-cache create retry on
the preceding candidate passed in 24m 42s with staged packages. The first
900-second timeout remains recorded. Public registry verification is open.

### 2026-12-16 · Independent review of 9f4071774

At 9f4071774 the seven staged archives and offline readers passed. Both
server hosts repeated the 36/60/60 Router matrix and all five Bun disconnects
passed. The three browser engines covered standalone Vite, TSX fresh mount,
claim, Router and production HTML with and without scripts. Published and
staged Order Editor and staged Quote passed dev and start. Oros built eight
pages with registry dependencies, and passed 108 reader checks and 34 axe scans.

Both installs of SaaS 2d4c70d32 passed 270 tests. The Alpha19 Firefox
control initially timed out after five seconds waiting for the Notes realtime
subscription. The unchanged role, browser and disposable PostgreSQL checks
passed on replay. Two more Firefox passes on each distribution completed
eight routes each. The first timeout remains unexplained. The original
local verify and offline install exhausted disk space. After cleanup the
readers passed and the verify retry reached 6,428 passed and two skipped
unit tests. [Full CI](https://github.com/open-element/openelement/actions/runs/49581293086)
completed 12 of 13 jobs successfully. No hosted macOS runner acquired
the thirteenth job. No full qualification is claimed.

Independent maintenance review identified two more additions since Alpha19.
Published starter qualification selects the dependency prefix from the tag,
including historical caret templates. The React consumer in the packed UI
browser suite owns its dependency versions and production interop check.
The shared packedFileSpecs mapping replaces duplicate file URL generation
in the app, starter, Node serve, UI and pnpm override harnesses. Count
this once, separately from freshness and extraction. The shared consumer
tests and installed projects check those edges. This brings the previous
sample to 48 retired and at least 48 added.

Follow-up changes use the same file mapping for Vite signal and UnoCSS
consumers. The starter version module owns Hono and dev-server ranges for
the native, UnoCSS, signal and serve consumers. The separate Router floor
probe still installs exactly 5.0.0 and checks the published manifest.
Count the retirement of duplicate dev peer inputs once, pending review.
Include the cost of tracking TypeScript diagnostic categories in the packed
boundary check. Keep the overall maintenance assessment open.

The first boundary rule missed unresolved host reads and rejected local
classes and ordinary strings. Tests reproduced both errors. The replacement
checks JavaScript against standard libraries in isolation. Regressions cover
aliases, destructuring, global lookups, imports and compiler flags. Starter
head checks include file and syntax diagnostics. Repeat qualification on the
combined candidate before promotion.

Independent replay confirmed the host and missing-entry fixes. The computed
feature flag case failed first and now has the same result as a dotted
lookup. Six files passed 102 tests including the packed CLI. All six
prepacked artifacts passed the updated scanner. Native passed nine cells,
UnoCSS passed three engines and the Vite dev signal harness passed.
All nine generators and seven repository checks passed locally.

The follow-up adds 47 test lines and 31 other counted lines. The 2,084
files contain 423,583 lines and 17,175,869 bytes. Subtract 2,436 Oros lines
and restore 1,121 shared lines for 422,268, down 320 against Alpha19 and
212 against main. The six packages retain 116,809 production lines.
Recheck the archive hashes and rerun the combined gates on the next SHA.

### Integration and consumer installation review

[Full CI for 6aeb11c7b](https://github.com/open-element/openelement/actions/runs/49589544788)
passed all 13 jobs. Local verify had 6,431 unit passes and two skips.
One Firefox navigation timed out. The 15 focused repeats and the resumed
264-case browser run passed at the original timeout. The remaining verify
steps and all three release checks passed, including 1,323 website cases.

[Full CI for 4700dd4ed](https://github.com/open-element/openelement/actions/runs/49593487342)
passed all 13 jobs on attempt one. The bilingual documentation changes
preserved all seven archive digests. The two builds produced 64 official
site sitemap entries and eight Oros entries matching canonical URLs.
The official site had 192 reciprocal language links and excluded both
error pages. Oros keeps language alternates in HTML. The reader matrix
passed 108 checks and 34 axe scans.

Independent review found two further consolidations against Alpha19.

- Nine consumer files repeated the same npm policy in 13 commands.
  consumer-npm.ts owns the three flags. The offline manual test also
  consumes them and retains its offline and silent options.
- published-consumer-qualification.ts now has one installation
  sequence for production and runtime-only starters. Each still has
  its own directory, manifest, report label and dependency assertions.
  A simulated command replay matched the previous steps on success
  and on failure of either install.

Eight focused files passed 58 tests. A clean offline npm consumer
installed the published Element 1.0.0-alpha.19. Counting both removals
and the TypeScript diagnostic policy gives 50 retirements against at
least 49 additions, excluding the pending dev peer credit. The sample
supports a decrease but does not bound all additions.

The consumer change removes 27 net lines. The 2,085 files contain
238,307 test lines and 185,249 other lines, totaling 423,556 lines
and 17,175,818 bytes. Exclude 2,436 Oros lines and restore the 1,121
shared lines for 422,241, down 347 from Alpha19 and 239 from main.
The six packages retain 116,809 production lines. Qualify the changed
consumer harness on the integrated SHA before promotion.

### Oros rendering and navigation follow-up

The original site checks allowed a full document load for every chapter.
Doc Kit Core supplies metadata. Element server TSX now renders the shell,
site header and reference views. Router owns same-language chapter navigation
where Navigation API and URLPattern are available. Oros loads the generated
HTML and updates the article, outline and metadata. Cross-language links and
no-script visits use native navigation. Pagefind Component UI owns search.

The local archive built eight Oros pages. Chromium, Firefox and WebKit
preserved the sidebar node across navigation and history traversal. Search,
scroll reset and no-script navigation passed. The installed openElement
website matched all 66 workspace pages for routes, canonicals, alternates
and IDs. Two local packs had identical SHA-512 digests. The patch before
this note adds 433 net lines including tests and the lockfile. Requalify
the merged commit before the independent Oros release.

### Reader-site integration at a774f41f2

The [Alpha20 framework release](https://github.com/open-element/openelement/actions/runs/49614465056)
completed including the macOS consumer. PR 1909 fixed the npm archive path.
PR 1911 owns the Oros package changes. PR 1910 includes those changes for
testing and adds the bilingual site. Merge the package first. The documentation
preview is separate from production. It does not establish an npm publication.

The archive built 14 pages outside the workspace. Chromium, Firefox and
WebKit exercised same-document history, narrow search controls, both color
schemes, no results and recovery after a blocked Pagefind metadata request.
The tests restore the network and use the visible reload action before
searching again. The site provides that advice and action while Pagefind
owns the search dialog and results. The installed framework website matched
all 66 workspace pages. A separate starter using the deployment guide's
configuration produced six pages, two search languages and a sitemap under
the configured public URL prefix.

The first two independent reader reviews scored different snapshots 30/40
and 29/40. The latter included a network failure. The changes since then
add the slow-search recovery action, distinguish continuation lines in the
mobile command example and separate contributor material. Simulated phone
viewports do not establish physical mobile device support.

The plan's Git blob inventory at a774f41f2 has 2,089 files, 238,307 test
lines, 185,763 other lines and 17,189,470 bytes. The gross 424,070 lines
include 2,817 under oros/. Existing paths therefore total 421,253 lines,
1,335 below Alpha19 and 1,227 below pre-project main. Do not reuse the
earlier 1,121-line adjustment after the renderer migration. Charging all
shared modules listed above, including reference-view.tsx and starter.js,
now adds 1,377 lines. That conservative test gives 422,630, **42 above
Alpha19** and 150 above pre-project main. It charges new work within the
shared modules too. The stricter reduction claim remains unproven.

Still required for Oros are owner approval for PR 1911, green checks,
qualification and rehearsal on merged main, protected release approval,
registry installation and the production site deployment. Reconcile PR 1910
with the merged package before its final checks.

### Oros homepage and build stack

The package branch at `c94139d3c` adds a Markdown `layout: home` option.
The bilingual site now has 16 pages. The root pages introduce Oros and
link to the getting-started guides at `/start.html` and `/zh/start.html`.
The archive built both locales outside the workspace. The Vite and Tailwind
consumer boundaries are documented in [the release guide](oros.md).
A concurrent Doc Kit rehearsal exposed a race between file scans and temporary
volume probes. The package serializes those checks within one process.
The external library, offline manual and 32 concurrent probe checks passed.
Registry installation and production deployment still depend on publication.

### Oros release candidate on main 41751257c

PR #1911 passed CodeQL, lint, pack, test and E2E. The squash commit and
reviewed 066d42728 share Git tree d4f77ae7f6cf3dbba3d78b15c6e35b80dad4d406.
The [GitHub rehearsal](https://github.com/open-element/openelement/actions/runs/49647898472)
produced artifact 16931153096. Its archive matches the locally tested
0.1.0 package byte for byte.

```text
sha512-WuQKXij+Qd8HFHProGck+Gb3nJDCS3Ypu0OxjH1SABQaE61wyDxrHCjt5fvMBhCAENyeuexjTprqAPSHbUO5+w==
```

The reader site at cdb6ecb92 changes no package sources. Its clean archive
consumer built 16 bilingual pages. Chromium, Firefox and WebKit passed
search, keyboard focus, same-document chapter navigation, no-script links
and restoration of a query after reconnecting. The installed framework site
matched 66 pages and verified 294 public files. The independent Impeccable
review scored the tested flows 40/40 after a first-search network failure
was reproduced and fixed. Four browser views had no runtime findings.
The static detector separately flagged 31 palette, 9 Pagefind type-size
and 2 font choices. This score does not cover the release gates.

The plan inventory at cdb6ecb92 counts 2,089 files, 238,307 test lines,
186,050 other lines and 17,201,430 bytes. Subtracting the 3,005 Oros lines
from 424,357 leaves 421,352, down 1,236 from Alpha19 and 1,128 from
pre-project main. Adding back all 1,406 shared lines gives 422,758,
170 above Alpha19. The owner requested the product exclusion and deferred
further structural work. Do not claim a gross or shared-inclusive reduction.

Next verify the main push and full qualification on 41751257c, protected
publication, provenance, signature audit and both registry consumers before
merging the reader site. The rehearsal alone does not establish publication.

## Publication and follow-up, 2026-12-16

The [framework release](https://github.com/open-element/openelement/releases/tag/alpha.20)
published six packages at 1.0.0-alpha.20 from `c45cbda37`.
[Oros 0.1.0](https://github.com/open-element/openelement/releases/tag/oros-v0.1.0)
shipped independently from `41751257c` after the
[main checks](https://github.com/open-element/openelement/actions/runs/49647886931)
and [full qualification](https://github.com/open-element/openelement/actions/runs/49647892132)
passed. The macOS job passed after runner allocation retries.
The [rehearsal](https://github.com/open-element/openelement/actions/runs/49647898472),
[protected OIDC publication](https://github.com/open-element/openelement/actions/runs/49666613570)
and npm download produced identical Oros archives with the SHA-512 above.
Signature verification passed. Preserve the published versions.

The public starter built six bilingual pages and ten manual sections.
All seven installed archives passed offline manual checks. The reader site
merged at `ac1a54e90` after registry checks. Its
[main checks](https://github.com/open-element/openelement/actions/runs/49668086134)
passed. This revision changed documentation, site assets and tests after
qualification. The published pair built the 16-page Oros site and matched
66 openElement pages and 294 public files in an isolated installation.
Production used the npm archive for Oros and workspace sources for
openElement. Both sites served English and Chinese pages without scripts.

### Remaining engineering evidence

The deployed tree has 2,089 code files, 424,363 lines and 17,201,687 bytes.
Excluding 3,005 Oros lines leaves 421,358, down 1,230 from Alpha19 and
1,122 from pre-project main. Six-package production source grew by 150 lines.
Charging all 1,406 shared lines back puts the total 176 above Alpha19.

The earlier maintenance sample predates the renderer migration. Pagefind
took over ranking, pending submission and match rendering. Oros still
owns keyboard integration and error recovery. Count the staged TSX build,
theme compilation, chapter transitions, home layout and one-shot query
restoration separately. With these classifications the sample has 50
retirements and at least 51 additions. It cannot prove a net reduction.
The existing task comparison improved from 9/13/10 to 8/12/8. Including
the independent release task gives 10/14/11. Further restructuring was
deferred. Beta readiness remains open.

### Unpublished corrections

The production audit followed all 64 openElement and 16 Oros sitemap
entries to HTTP 200. The 224 language links were reciprocal. All 16 Oros
URLs redirected to paths without the file suffix while canonical metadata
still named the files. Commit `49024614e` opts the Oros site into clean
metadata and shares URL conversion with Router. Plain static hosting keeps
file URLs by default. Local sitemap entries, canonical links and 32 language
alternates matched the observed destinations.

A separate regression left a retried query on the initial chapter after
same-document navigation. Commit `033c664fc` reads the current canonical URL
when saving the query. The installed site passed the home and chapter
recovery exercises on Chromium, Firefox and WebKit. Chromium and Firefox
also followed a simulated 301. WebKit's interception API could not emit
that redirect, so its exercise reloaded the file URL.

On `033c664fc`, rerun `node tools/release/publish-npm.ts pack:dry-run`,
then `node tools/release/consumer-packaged-site.ts` and
`node tools/release/consumer-packaged-oros.ts` with `OROS_ARCHIVE` pointing
to the local staged archive for the last command. The offline npm publish
simulation needed an empty cache because the normal cache already contained
0.1.0. The two site checks passed again, including the 66-page comparison.
The external acme-counter 2.3.4 fixture produced translated HTML and an
offline manual. Local formatting, lint, tools typecheck and file-size checks
passed. The two fixes add 70 counted lines, including 56 in the consumer
harnesses. Excluding 3,019 Oros lines leaves 421,414 lines, down 1,174
from Alpha19. These local changes need separate qualification and a new
Oros version before distribution. They are absent from the deployed sites.
