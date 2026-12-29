---
status: active
topic: Development and gate contract
summary: Canonical commands, generated surfaces, gate semantics and the diagnostics consumption contract.
---

# Shared development contract

Start with the [developer guide](../DEVELOPER.md). Human developers and agents
apply the same [design principles](architecture/design-principles.md#five-design-questions)
([设计原则](architecture/design-principles.zh.md#五个设计问题)). Before changing a
contract, identify its consumers and how to verify the affected behavior.

The documentation
check validates task names against the package manifests.

The tree's current release version is the one
[`docs/release/release-state.json`](release/release-state.json) records — its
`sourceVersion` / `activeTarget` pair is the single source of truth. Read the
source version from that ledger. The alpha.15 verification
pass (#1613, registry read-back `verifiedAt` 2026-10-19 recorded in the release ledger at the time) stands as history. The ledger
records the latest verified registry snapshot separately from the source
version. The published consumer index is
[llms.txt](https://openelement.org/llms.txt).

## Repository entry points

- The tracked root [AGENTS.md](../AGENTS.md) points to the shared [developer guide](../DEVELOPER.md). This contract details the commands and gates for everyone.
- The published consumer index [llms.txt](https://openelement.org/llms.txt) links to the consumer guides, deployment and API reference.
- Generated applications ship their own [starter AGENTS.md](../packages/create/templates/AGENTS.md.tmpl) covering the index, lifecycle commands, layout and server/client boundary rules.

The generated [architecture index](architecture/README.md) identifies the
document in force for each topic. It reads each governing document's
`status`, `topic` and `summary` from its front matter.

Contributor commands and gates run from a clean clone. Session notes and
handoffs stay in individual workspaces.

## The canonical task entry

Use pnpm to install dependencies. Run workspace scripts through `vp run`.
Run repository checks directly with Node from the repository root. The gate
coordinator accepts both forms and stops on the first failure.

- The executable package-qualified form is
  `vp run --no-cache --fail-if-no-match --filter <pkg> <task>`. `--filter`
  selects by the package's exact NAME — the `name` field in the package's
  `package.json`, never its directory path — and `--fail-if-no-match` turns a
  selector that matched nothing into a non-zero exit. `--no-cache` is part of
  the documented proof form: a gate or evidence command must run, not replay a
  cached accelerator entry.
- The `pkg#task` specifier form is not an executable selector. Under vp 1.0.0
  it exits 0 with no output when the package does not resolve, and
  `--fail-if-no-match` is inert on it because the flag belongs to `--filter`.
  `gate.ts` uses `pkg#task` as its INTERNAL step notation and rewrites each
  step to the fail-closed form above; that notation is legal only inside a
  `node tools/repo/gate.ts` step list, never in a `vp run` call.
- A bare `vp run <task>` dispatches against the root workspace package
  (`fmt`, `check`, `test`, `site:build`, ...).
- Workspace steps run with `--no-cache`. Tool paths run directly under Node.
- Install first: `pnpm install --frozen-lockfile`. The `vp` shim resolves at
  `node_modules/.bin/vp`; a missing shim fails closed with that diagnosis.
- Task names below are checked by `tools/repo/gate.test.ts` against the
  `scripts` of the root and workspace manifests.

### Developer commands

| Purpose | Command |
| --- | --- |
| Format (write) | `vp run fmt` |
| The pre-push check: fmt + lint + typecheck + markdown | `vp run check` |
| Regenerate every derived artifact | `vp run generate:all` |
| Selected Node files for local feedback | `pnpm exec vitest run "--project=!element-browser*" <paths>` (see below) |
| Build the site and run all Node projects | `vp run --no-cache test` |
| Element browser-mode fixtures and tests | `vp run --no-cache --fail-if-no-match --filter @openelement/element browser:test` |
| Source and packed gates | `vp run --no-cache verify:core` |
| Build the site and run the browser E2E gates | `vp run test:e2e` |
| One package's tests (canonical form) | `vp run --no-cache --fail-if-no-match --filter @openelement/element test` |
| Router tests | `vp run --no-cache --fail-if-no-match --filter @openelement/router test` |
| Compiler tests | `vp run --no-cache --fail-if-no-match --filter @openelement/compiler test` |
| UI / create / site tests | `vp run --no-cache --fail-if-no-match --filter @openelement/ui test` / `vp run --no-cache --fail-if-no-match --filter @openelement/create test` / `vp run --no-cache --fail-if-no-match --filter @openelement/www test` |
| Local full verification (check + test + gates) | `vp run verify` |
| Build the docs site into `www/dist-public` (mirrored to `www/dist`) | `vp run site:build` |
| Site verify build | `vp run site:verify` |
| Full release precheck (local writes + network; not read-only) | `vp run release:check` |
| Site app and Playwright typecheck | `vp run --no-cache --fail-if-no-match --filter @openelement/www typecheck` |
| Interface snapshot (check / write) | `node tools/repo/check-public-interface-snapshot.ts` / `node tools/repo/check-public-interface-snapshot.ts --write` |
| Workflow lint (after any `.github` touch) | `zizmor --offline .` |

For focused feedback, pass one or more exact repository-relative paths such as
`tools/repo/gate.test.ts` to
`pnpm exec vitest run "--project=!element-browser*" <paths>`; this is the same
Node selection as `vp run --no-cache test:node`, limited to those files, and
skips site generation and builds. Run `vp run site:build` before tests that
read built site artifacts; the www typecheck seeds its own Git-ignored ledger.
Use the site build and then the www test task for site tests. Node tests that
launch Playwright still need installed browsers. Element's browser-mode
project has its own task.
See [Development](../CONTRIBUTING.md#development) for test selection.

`release:check` runs the release checks and stages the packed gate's tarballs
once with the npm publish dry run.
The release gate checks the tracked UI outputs before the site build, then
checks the release ledger, Site display and boundary guards.
The command writes local artifacts and uses the network. Publication requires
separate authorization.

## Generated files — never hand-edit

| Generated surface | Repository state | Written only by | Checked by |
| --- | --- | --- | --- |
| `www/beta3/.openElement/beta3-ledger.ts` | **Git-ignored** (`.openElement/`); a local build input, never committed | `www/beta3/build.mjs` writes the measured ledger; `www/beta3/ensure-ledger.ts` seeds the empty ledger before `typecheck` and keeps any existing file | `www/beta3/tests/site.test.ts` compares the Home metrics against the emitted chunks, and the build requires the two measurement passes to agree |
| `www/beta3/.openElement/site-docs/**` and `www/beta3/.openElement/site-reference/**` | **Git-ignored** | `www/beta3/site-docs.ts` (Oros content adapter) and `www/beta3/reference.ts` generate article and reference route modules during dev and build | `www/beta3/tests/site.test.ts` checks generated pages, the reference index and internal links |
| `www/beta3/.openElement/site-metrics.json` | **Git-ignored** | `www/beta3/build.mjs` stores the first pass measurement for the second pass | the build driver fails when the two measurement passes differ |
| `www/content/releases.json` | **Tracked** | `node tools/release/generate-releases-catalog.ts` projects `docs/release/release-state.json` (also through registry sync) | `node tools/repo/check-release-consistency.ts` (in `pnpm run check` and the release gate) |
| `docs/release/public-interface-snapshot.json` | **Tracked** (committed) | `node tools/repo/check-public-interface-snapshot.ts --write` | `node tools/repo/check-public-interface-snapshot.ts` (in `gate:source` and CI) |
| `packages/ui/src/generated-manifest.json` | **Tracked** (committed) | `vp run --no-cache --fail-if-no-match --filter @openelement/ui generate:ui-manifest` | `@openelement/ui#ui-manifest:check` (in `gate:release`) |
| `packages/ui/custom-elements.json` | **Tracked** (committed) | `vp run --no-cache --fail-if-no-match --filter @openelement/ui generate:ui-cem` | `@openelement/ui#ui-cem:check` (in `gate:release`) |
| `www/dist/**` and `www/dist-public/**` | **Git-ignored** (build output; `.gitignore`: `dist/`, `dist-public/`) | `vp run site:build` builds into `www/beta3/dist*`, finalizes `dist-public`, and copies the finalized public tree to `www/dist-public` (the deployment tree) and its compatibility mirror `www/dist` | the site build (two-pass measurement assertion), `www` tests and the Playwright E2E gates |

Trackedness changes what a bad edit looks like, not whether the file is
generated. Editing a **tracked** surface either makes a paired `--check` fail
with a byte diff (when that check runs before any regeneration) or, if no such
check runs, leaves a reviewable repository diff. Editing a **Git-ignored**
surface is overwritten by the next generator run and leaves no repository diff
at all. Never hand-edit either class.

List new generators in the root `generate:all` script. The UI manifest must
precede CEM generation. The source and release gates compare the committed UI
manifest and CEM before anything can regenerate them.

## Gate semantics

A gate is a fail-closed sequence: steps run serially through
`tools/repo/gate.ts`, the first failure stops the run, the process exits 1,
and a fully green run prints the step count. CI is the verdict, not the
debugger — reconcile locally before pushing.

Run `node tools/repo/gate.ts --descriptor source --print` to inspect the ordered
steps. Substitute `release`, `verify` or `packed` for the other gates.

The source gate checks tracked inputs before any site build; the release gate
checks the tracked UI outputs, runs release consistency and builds the site
before its boundary and browser phases. The site build generates its own
content modules and measured ledger. Packed staging consumes the checked inputs
directly.
The packed Starter walkthrough owns lint, type checks, tests and the three-engine
browser run during release. The PR smoke job and headed Chrome job retain their own setup.

The root `gate:release` stages tarballs with `pack:dry-run`. The root
`release:check` uses `publish:npm:dry-run` for that step. Both run the same
artifact checks and consumers against the staged tarballs: the prepacked
artifact check (surface scan plus publint and attw), the packed starter smoke
with its three-engine Playwright suite, and the third-party Web Components
smoke. Full CI qualification runs the publish dry run, the prepacked artifact
check, the packed starter smoke and the Node 22.12 consumer proof in its `pack`
job. The Windows packed-consumer workflow runs the tools typecheck, lint and
tests, packs the candidate tarballs with `pack:dry-run`, runs the prepacked
artifact check and installs the tarballs into an isolated Node consumer for
the typecheck, Vite build, HTTP, Router CLI build and Create scaffold checks;
it installs no browser and does not run Chromium. The private
`@openelement/tools-repo#gate:release` task covers the preceding release checks.

The Beta 3 site builds through `node www/beta3/build.mjs`. Vite and Router
invoke the Oros content adapter (`www/beta3/site-docs.ts`) and the reference
adapter (`www/beta3/reference.ts`); the site head adapter adds the font
preload, and the adapters write the Pagefind index, sitemap and ledger. The
build measures its output in two passes and finalizes `dist-public` (inlined
DSD styles, measured ledger, sitemap, Pagefind assets). **`www/dist-public` is
the deployment tree for the official site.** `www/dist` is retained only as a
compatibility mirror of the finalized public tree; the raw pre-post-pass
`beta3/dist` tree is not a deployment artifact. Set the Cloudflare Pages
destination directory to `www/dist-public`; the discovery workflow accepts
`www/dist-public`, `www/dist` and `dist` while the setting moves. The root
`site:build` and `pages:build` tasks delegate to the www `build` task.

### Local verification and hosted qualification

- **Local verification** runs the source and packed gates through `verify:core`.
  The broader `verify` checks the tracked UI manifest and custom elements
  manifest before the root `test` builds the site. This preserves evidence of
  stale files that generation could overwrite. It runs all Node projects once,
  including Element and Router.
- **Base CI** on pull requests and main pushes runs `vp run check`,
  tracked UI output checks, site and tools typechecks, the interface snapshot
  and governance checks. The [workflow](../.github/workflows/autoflow-ci.yml)
  selects Element, Router, Oros, UI, Create, tools, Compiler and www tests, plus the
  web component interop fixture. It also runs the Element Chromium gate, site
  build and e2e, the Router light-probe cases on the shared `/sub/` build and
  packed starter checks.
- **Full qualification** adds multi-engine e2e (`e2e-full`: 3-engine site E2E,
  Element full browser matrix, fixture gates and Nitro proofs), bfcache and a
  fresh install. The Router static fixture runs its base-path and light-probe
  tests in one browser matrix. Dispatch AutoFlow CI with
  `full_qualification=true` and the candidate's `expected_sha`.
- **Release train** (`autoflow-release.yml`) is an explicit manual
  `workflow_dispatch`: `publish` runs the release gate (`vp run gate:release`)
  before packing and verifying with the npm publish dry run and uploading with
  OIDC trusted publishing; `repoint` only moves channel dist-tags on
  already-published versions. Local `vp run gate:release` runs the same release
  checks. No push, merge or CI success publishes anything; publication requires
  explicit authorization.
- **Oros release** (`oros-release.yml`) is a separate manual dispatch. Its
  `qualify` job builds, typechecks and tests Oros, stages the publishable
  archive with `oros/scripts/stage.js` (materializing `workspace:*`
  dependencies from the workspace manifests), then smoke-installs that tarball
  in a clean temporary project under Node 22.18.0 with `--engine-strict`:
  `npm exec --yes --package=node@22.18.0 -- node tools/release/smoke-oros-tarball.mjs "$archive"`.
  The smoke resolves `@openelement/element` from the registry, runs `oros init`
  and `oros build` through the installed CLI with `process.execPath`, asserts
  the generated pages, default-theme `oros-theme.css` and package exports, and
  fails clearly when the framework package is unpublished. Both `dry-run` and
  `publish` run `qualify`; `publish` still verifies the qualified bytes and
  publishes with OIDC after installing the pinned `npm@12.2.0` (the repository
  Node pin, 22.23.4, bundles npm 10.9.9, older than the npm 11.5
  trusted-publishing floor). Publish the framework dependency first;
  `--element-tarball` substitutes a local element candidate while the other
  dependencies still resolve from the registry.
- **Node compatibility floors** at release qualification: the repository's
  development Node comes from `.node-version`; qualification explicitly
  exercises each declared consumer floor. Oros declares `>=22.18` (its
  transitive `cosmiconfig` requires `^22.18 || >=24`), so the Oros smoke above
  runs on 22.18.0. The framework packages declare `>=22.12.0`, and
  `tools/release/verify-beta3-candidate.mjs --node22` runs the HTTP probe, Vite
  build, Router CLI build, Create scaffold and installed HTTP scaffolds'
  `typecheck`/`build`/`test` through
  `npm exec --yes --package=node@22.12.0`. The scaffold command asserts `node -v` is
  `v22.12.0` before running `npm run`; the verifier injects no Node options, so
  the product itself must load scaffolded TypeScript configs on bare Node
  22.12.0 (the scaffold's own `test` script keeps its explicit
  `--experimental-strip-types` flag).
- **Local hooks** in `.githooks/` are installed by `prepare`. Pre-commit checks
  the effective Git author and committer identities before running `fmt:check`
  and lint. Pre-push runs `fmt:check`, lint, Markdown lint, typecheck, pack
  dry-run and the pack surface check.

## Packed starter JavaScript budget

The packed starter budget checker and its one-off release measurements were
removed in the 2026-12-22 tooling reduction. The Site's own JavaScript and
island measurements remain in `www/beta3/site-metrics.ts` and are asserted in
`www/beta3/tests/site.test.ts`.

## Tracing why a page ships JavaScript

Start with a production build (`vp run --no-cache site:build` for the Site)
and inspect artifacts from that build. For a packed starter run
`vp run --no-cache --fail-if-no-match --filter @openelement/e2e-starter-smoke setup`.
The installed app is `<work-dir>/my-blog`. The work directory is
`STARTER_SMOKE_WORK_DIR` if set, otherwise read it from
`tests/e2e/starter-smoke/node_modules/.starter-smoke-work-dir`. Setup packs and
installs consumer dependencies. Inspect `my-blog/dist` for this build
([paths](../tests/e2e/starter-smoke/paths.ts),
[setup](../tests/e2e/starter-smoke/setup.ts)).

1. Find the route in `dist/island-manifests/page-*.json` (for example,
   `rg -l '"route": "/core/components"' www/dist-public/island-manifests`). Read each
   island's `tagName`, `chunkUrl` and `strategy`. Compare the actual route HTML,
   scripts and module preloads. The manifest projects the page's islands and
   `none` disables client activation. Also inspect authored scripts and
   document capabilities such as enhanced forms. For per-response decisions,
   follow `documentClientFacts` and `clientScriptDescriptors` in
   [app.ts](../packages/router/src/vite/internal/server-runtime/app.ts).
   Build-level admission lives in
   [entry-client-codegen.ts](../packages/router/src/vite/internal/ssg/entry-client-codegen.ts)
   and page projection and preload conditions in
   [island-manifest.ts](../packages/router/src/vite/internal/ssg/island-manifest.ts).
2. Open `dist/client/.vite/oe-browser-entry-graph.json` and check `status`.
   Match page chunk URLs to `islands[].chunkFile` and `activationChunkFile`.
   Follow chunk `imports`, `dynamicImports` and `implicitlyLoadedBefore` by file
   identity. Inspect each module's `id` and `renderedLength`. Zero means the
   module contributed no rendered bytes to that chunk. Dynamic edges identify
   possible fetches. The observer and schema live in
   [browser-entry-graph.ts](../packages/router/src/vite/internal/browser-entry-graph.ts)
   and [browser-entry-graph-artifact.ts](../packages/router/src/vite/internal/browser-entry-graph-artifact.ts).
3. Serve the produced HTML with the existing preview, or run `pnpm start` in
   the packed starter app. In a fresh browser context with cache disabled,
   capture the document, scripts and module preloads on cold navigation. Record
   idle/visible activation and the first relevant click separately. Match the
   requested URLs to the graph and inspect their static import closures. Record
   the interaction and timing for deferred and prefetched requests. For a
   payload total, gzip each actually fetched file once at level 9 and sum the
   results. `renderedLength` attributes uncompressed module contributions.
4. Use the browser capture to investigate the route's requests. The standalone
   browser-entry-graph checker was removed in the 2026-12-22 tooling reduction;
   the observer artifact from step 2 is report-only input. If the build fails,
   use the existing diagnostics flags below to inspect its structured report.

## Reading build failures: the diagnostics envelope (#1612)

One machine-readable JSON shape answers every build failure; it is owned by the
workspace-private Protocol package and inlined into `@openelement/element`,
which exports the public report types and builders (`DiagnosticEnvelope`,
`DiagnosticReport`, `diagnosticReport`, `compilerDiagnosticsToEnvelopes`,
`errorToEnvelope`, `serializeDiagnosticReport`). `@openelement/protocol` itself
is not published or installable in Beta 3.

- One diagnostic is a `DiagnosticEnvelope`: `code` (the producer's stable
  code — `OEC####` compiler diagnostics, `OE_SSG_*`, `OE_PRESET_*`),
  `severity` (`error` fails the build), `phase`, `message`, and when known
  `file` + 1-based `line`/`column` and a `hint`.
- The aggregate is a `DiagnosticReport`: `format` is the literal
  `openelement.diagnostics/1`, `ok` derives from the diagnostics (one
  `error` severity is enough to fail it), and `diagnostics` is the array.
- The build CLI carries it beside the unchanged human output:
  `openelement build --diagnostics=json` writes one JSON report line on
  stderr, and `openelement build --diagnostics-file=<path>` writes the same
  document to a file. A build with no diagnostics writes nothing on either
  channel; the flags never change the verdict or the exit code.
- Published consumers read the JSON emitted by those flags and check
  `format === 'openelement.diagnostics/1'` and `report.ok` themselves. The
  fail-closed `parseDiagnosticReport` helper lives in the workspace-private
  `@openelement/protocol/diagnostics` module and is not part of the published
  Beta 3 surface; inside the monorepo it rejects truncated JSON, a foreign
  format tag, or a structurally broken diagnostic. Keep severity and phase as
  open vocabulary — a future producer can add values — and preserve unknown
  fields and strings across a parse/serialize round trip.
- Producers map their already-structured records INTO the envelope
  (`compilerDiagnosticsToEnvelopes` in the compiler, the admission scan's
  coded warnings, `errorToEnvelope` for the `OpenElementError` dialect); the
  codes stay owned by their producers. The `/reference/errors` page on the
  Beta 3 docs site is generated from the public error-code exports of Element
  and Router by `www/beta3/reference.ts`; the old source-scanning catalog was
  retired with the Beta 2 site.

Use a fresh file path per CLI invocation. Consume the report when the file
exists and keep the CLI's exit status for the build result.

```sh
diagnostics_dir=$(mktemp -d)
openelement build --diagnostics-file="$diagnostics_dir/report.json"
```

Consumer parsing should stay open: `severity` and `phase` are strings from the
producer, so narrow them before indexing a closed lookup, and use `report.ok`
as the verdict because a future severity can explain a failing report. Import
the report type from the public `@openelement/element` root; do not import
`@openelement/protocol`.

```ts
import type { DiagnosticReport } from '@openelement/element';

const labels: Record<string, string> = {
  error: 'Error',
  warning: 'Warning',
  info: 'Info',
};

export function printDiagnostics(text: string): boolean {
  const report = JSON.parse(text) as DiagnosticReport;
  if (report.format !== 'openelement.diagnostics/1') {
    throw new Error('Unexpected diagnostics format');
  }
  for (const { severity, phase, code, message } of report.diagnostics) {
    console.error(`[${labels[severity] ?? severity} / ${phase}] ${code} ${message}`);
  }
  return report.ok;
}
```

## Branch and PR conventions

- PRs are English, technical only. Description carries the motivation, the
  acceptance evidence (commands + output summaries), and the ledger/issue
  references where applicable.
- Consolidation PR is the default merge strategy; every merge to the default
  branch stales the others (the up-to-date rotation door) — plan for it
  instead of fighting it in CI.
- CI green is necessary, not sufficient: merge authorization is a human
  owner decision per PR.
- CodeQL findings need their thread resolved before merge.
- Follow [the developer guide](../DEVELOPER.md) and
  [contribution guidelines](../CONTRIBUTING.md). This contract and its checkers
  are authoritative for the executable vp command forms.

## Ritual checklist (learned the hard way)

| Ritual | Command | Rule |
| --- | --- | --- |
| Interface snapshot | `node tools/repo/check-public-interface-snapshot.ts --write` | Run whenever public exports change; the check rides every PR. |
| e2e outline pins | (www e2e specs) | Adding H2 sections to outline-pinned docs requires updating the pins; prefer not adding H2 sections. |
| Workflow lint | `zizmor --offline .` | Required after touching anything under `.github` — workflows AND composite actions. |
| Cross-system seams | (register + test) | A seam change registers in `docs/architecture/seams.md` AND ships a consumer-form test (constitution P8, ADR-0163); a seam missing either does not pass the gate. |
| Shim inventory | `node tools/repo/check-seams.ts` | `docs/architecture/shim-inventory.md` is a hand-maintained registry with a mechanical reader: every row carries an existing tracked path, an owner, a status, and a non-empty retirement condition. The reader rides `gate:source`. |
| Publish dispatch | (GitHub Actions) | Requires the exact-SHA `full_qualification` dispatch green FIRST — the exact-SHA contract; a Base-only push run is not evidence. |
