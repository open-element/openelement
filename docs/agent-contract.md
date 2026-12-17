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
`sourceVersion` / `activeTarget` pair is the single source of truth, written
by the version-bump task. Read the source version from that ledger. The alpha.15 verification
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
- Discovery is canonical: the workspace list comes from
  `pnpm-workspace.yaml` and every task from its package's `scripts`
  (`tools/repo/workspace-tasks.ts`). Task names below are checked against
  those facts.

### Developer commands

| Purpose | Command |
| --- | --- |
| Format (write) | `vp run fmt` |
| The pre-push check: fmt + lint + typecheck + markdown | `vp run check` |
| Regenerate every derived artifact | `vp run generate:all` |
| Selected Node files for local feedback | `vp run --no-cache test:focus` followed by the paths described below |
| Build the site and run all Node projects | `vp run --no-cache test` |
| Element browser-mode fixtures and tests | `vp run --no-cache --fail-if-no-match --filter @openelement/element browser:test` |
| Source and packed gates | `vp run --no-cache verify:core` |
| Build the website and verify its production browser graph | `vp run test:p1` |
| One package's tests (canonical form) | `vp run --no-cache --fail-if-no-match --filter @openelement/element test` |
| Router tests | `vp run --no-cache --fail-if-no-match --filter @openelement/router test` |
| Compiler tests | `vp run --no-cache --fail-if-no-match --filter @openelement/compiler test` |
| UI / create / site tests | `vp run --no-cache --fail-if-no-match --filter @openelement/ui test` / `vp run --no-cache --fail-if-no-match --filter @openelement/create test` / `vp run --no-cache --fail-if-no-match --filter @openelement/www test` |
| Local full verification (check + test + gates) | `vp run verify` |
| Build the docs site into `www/dist` | `vp run site:build` |
| Site verification (links, tokens, content) | `vp run site:verify` |
| Full release precheck (local writes + network; not read-only) | `vp run release:check` |
| Site app and Playwright typecheck (after generation) | `vp run --no-cache --fail-if-no-match --filter @openelement/www typecheck` |
| Content dates (read-only validation) | `node tools/repo/check-content-dates.ts` |
| Interface snapshot (check / write) | `node tools/repo/check-public-interface-snapshot.ts` / `node tools/repo/check-public-interface-snapshot.ts --write` |
| Packed starter JS budget (after starter setup) | `node tools/release/reference-payload.ts` |
| Doc figures (measured-output gate) | `node tools/repo/check-doc-figures.ts` |
| Version bump (one knob, release line and workspace stamps) | `node tools/repo/version-bump.ts <version> [--write]` |
| Workflow lint (after any `.github` touch) | `zizmor --offline .` |

For focused feedback, append one or more exact repository-relative paths such as
`tools/repo/run-root-tests.test.ts` to `vp run --no-cache test:focus`.
An unknown path rejects the whole selection. This skips site generation and
builds. Run `vp run generate:all`
first for tools tests that consume generated content. Use the site build and
then the www test task for site tests. Node tests that launch Playwright still
need installed browsers. Element's browser-mode project has its own task.
See [Development](../CONTRIBUTING.md#development) for test selection.

`release:check` runs the release checks and stages the packed gate's tarballs
once with the npm publish dry run.
The release gate compares the tracked artifacts before general generation,
then checks the release ledger and Site display against live npm evidence.
The command writes local artifacts and uses the network. Publication requires
separate authorization.

## Generated files — never hand-edit

| Generated surface | Repository state | Written only by | Checked by |
| --- | --- | --- | --- |
| `www/app/data/_generated-*.ts` (guide and architecture data, nav, article routes, page code, quickstart) | **Git-ignored** (`.gitignore`: `www/app/data/_generated-*.ts`); a local build input, never committed | the site content task, auto-enrolled in `vp run generate:all` | the paired `--check` tasks (byte-identical compare), wired into `gate:release` |
| `www/app/routes/guide/*.tsx` | **Git-ignored** | Oros renders article route templates from the localized content | `oros content --check` and the route inventory tests |
| `www/app/routes/architecture/*.tsx` | **Git-ignored** | Oros renders article route templates from the localized content | `oros content --check` and the route inventory tests |
| `www/app/data/_generated-release-line.ts` | **Git-ignored** (same pattern) | Oros derives it from `www/content/releases.json` and the site version | `oros content --check` and the release copy tests |
| `www/app/data/_generated-reference.ts` | **Git-ignored** | The site content stage uses `tools/repo/generate-reference.ts` for workspace dev, build and content checks. | The isolated site receives fresh records before installing its dependencies. Site tests compare the rendered reference with the package inventory. |
| `www/content/releases.json` | **Tracked** | Registry sync records the public subset of the release ledger | The release copy tests compare the two records |
| `docs/release/public-interface-snapshot.json` | **Tracked** (committed) | `node tools/repo/check-public-interface-snapshot.ts --write` | `node tools/repo/check-public-interface-snapshot.ts` (in `gate:source` and CI) |
| `packages/ui/src/generated-manifest.json` | **Tracked** (committed) | `vp run --no-cache --fail-if-no-match --filter @openelement/ui generate:ui-manifest` | `@openelement/ui#ui-manifest:check` (in `gate:release`) |
| `packages/ui/custom-elements.json` | **Tracked** (committed) | `vp run --no-cache --fail-if-no-match --filter @openelement/ui generate:ui-cem` | `@openelement/ui#ui-cem:check` (in `gate:release`) |
| `www/public/theme-init.js` | **Tracked** (committed) | `node tools/repo/generate-theme-init.ts` (generated from `packages/ui/src/theme-contract.ts`) | `tools/repo/generate-theme-init.ts --check` (in `gate:source`, `gate:release`, the root `release:check` aggregate and PR CI, before site generation) |
| `www/dist/**` | **Git-ignored** (build output; `.gitignore`: `dist/`) | `vp run site:build` (redirect and sitemap emitters write into it) | the site build and consumer gates that read `dist` |

Trackedness changes what a bad edit looks like, not whether the file is
generated. Editing a **tracked** surface either makes a paired `--check` fail
with a byte diff (when that check runs before any regeneration) or, if no such
check runs, leaves a reviewable repository diff. Editing a **Git-ignored**
surface is overwritten by the next generator run and leaves no repository diff
at all. Never hand-edit either class.

The release gate also runs `tools/release/registry-drift-check.ts` to
compare the Site's version claims with the live npm registry.

List new generators in the root `generate:all` script. The UI manifest must
precede CEM generation. The release gate compares the committed manifest,
CEM and theme initializer before regeneration.

## Gate semantics

A gate is a fail-closed sequence: steps run serially through
`tools/repo/gate.ts`, the first failure stops the run, the process exits 1,
and a fully green run prints the step count. CI is the verdict, not the
debugger — reconcile locally before pushing.

Run `node tools/repo/gate.ts --descriptor source --print` to inspect the ordered
steps. Substitute `release`, `verify` or `packed` for the other gates.

The source and release gates check tracked inputs before generating site content.
Release uses the site build itself to generate the modules for the subsequent
content and type checks. Packed staging consumes the checked inputs directly.
The packed Starter walkthrough owns lint, type checks, tests and the three-engine
browser run during release. The PR smoke job and headed Chrome job retain their own setup.

The root `gate:release` stages tarballs with `pack:dry-run`. The root
`release:check` uses `publish:npm:dry-run` for that step. Both run the same
artifact checks and consumers against the staged tarballs. The stock component
ABI consumer still rejects missing or stale artifacts when run on its own.
It builds the candidate site and checks the error-page anchor for the diagnostic returned by
the stylesheet failure and repair. Full CI qualification and the Windows
gate run it in Chromium. The private
`@openelement/tools-repo#gate:release` task covers the preceding release checks.

The Site runs `oros build`. Oros writes content modules, invokes Router,
adds font preloads, search and the sitemap, then verifies the public snapshot. The root
`site:build` and `pages:build` tasks delegate to it. On Cloudflare Pages,
the verified snapshot occupies `www/dist` for the existing upload setting.

### Local verification and hosted qualification

- **Local verification** runs the source and packed gates through `verify:core`.
  The broader `verify` checks the tracked UI manifest, custom elements manifest
  and theme initializer before the root `test` builds the site. This preserves
  evidence of stale files that generation could overwrite. It runs all Node
  projects once, including Element and Router.
- **Base CI** on pull requests and main pushes runs `vp run check`,
  `vp run generate:all`, site and tools typechecks, the interface snapshot and
  governance checks. The [workflow](../.github/workflows/autoflow-ci.yml)
  selects Element, Router, UI, Create, tools, Compiler and www tests, plus the
  web component interop fixture. It also runs the Element Chromium gate, site
  build and e2e, the Router light-probe cases on the shared `/sub/` build and
  packed starter checks.
- **Full qualification** adds multi-engine e2e, bfcache, Node serving, the
  packed-consumer matrix and a fresh install. The Router static fixture runs
  its base-path and light-probe tests in one browser matrix. Dispatch AutoFlow
  CI with `full_qualification=true` and the candidate's `expected_sha`.
- **Release train** (`autoflow-release.yml`) reuses the website and Element browser suites,
  static, native and UI Router gates and Nitro typecheck, Node and Workers
  proofs and packed consumer checks from Full qualification on the same commit.
  Local `vp run gate:release`
  runs them all. Publication verifies the dry-run tarballs again before upload,
  then qualifies installed consumers against the registry.
- **Local hooks** in `.githooks/` are installed by `prepare`. Pre-commit checks
  the effective Git author and committer identities before running `fmt:check`
  and lint. Pre-push runs `fmt:check`, lint, Markdown lint, docs index, typecheck,
  the release dependency graph, pack dry-run, pack surface and export-files checks.

## Packed starter JavaScript budget

The release train measures the production build made by the packed starter
smoke setup (`vp run --no-cache --fail-if-no-match --filter @openelement/e2e-starter-smoke setup`).
The checker uses the starter home document, the home island manifest, the Vite
import graph, and the router's emitted module graph. It attributes deferred
imports to the page that can load them and counts each JavaScript file once
per reported closure. Cross-page prefetches, HTML and CSS are outside the
reference JavaScript budget.

- Shared runtime includes the client bootstrap and its dependencies, plus
  common imports of multiple active islands. It has a 13,437-byte gzip limit.
- Reference island is the starter's `my-counter` and its dependencies, after
  removing files already charged to shared runtime. It has a 2,000-byte gzip
  limit. The report also shows the island with its own dependency closure.
- Reference home includes the document's scripts and module preloads, both
  islands and their reachable dependencies. It has a 17,071-byte gzip limit.

The shared and home limits use the measured packed Alpha16 baseline at
`46ee1701804d41ca6e096416f263fb4e69475c3e`. The 13,045-byte shared runtime and
16,573-byte home each receive a one-sided runner allowance of 3% of the
measured bytes, rounded up and added once to set the fixed limit. The
allowance follows the [Site gzip figures precedent](../tools/repo/check-doc-figures.ts).

The checker uses Node zlib to compress each emitted response separately at
gzip level 9 and adds the results. It also reports raw and Brotli level 11 bytes, plus
bundler-reported module sizes for attribution. A missing input or an exceeded
limit fails the release. The official Site figures still use their eager
static-import closure and their existing tolerance.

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
   `rg -l '"route": "/guide/mdx"' www/dist/island-manifests`). Read each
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
4. Use the existing gate,
   `node tools/repo/check-browser-entry-graph.ts`.
   Append the graph JSON path from step 2 relative to the checkout before
   running it.
   Its verdict checks the documented graph boundary. Use the browser capture
   to investigate the route's requests. If the build fails, use the existing
   diagnostics flags below to inspect its structured report.

## Reading build failures: the diagnostics envelope (#1612)

One machine-readable JSON shape answers every build failure; it is owned by
`@openelement/protocol` (the `./diagnostics` subpath) and produced by every
coded failure surface.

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
- Consumers parse with `parseDiagnosticReport` from
  `@openelement/protocol/diagnostics`. It fails closed: truncated JSON, a
  foreign format tag, or a structurally broken diagnostic raises
  `DiagnosticReportParseError`. Pass `{ openVocabulary: true }` to read a
  `ParsedDiagnosticReport` with string-valued severity and phase. Either
  call preserves future strings, codes, and additional fields through a
  parse and serialize round trip. Use `report.ok` as the verdict because
  a future severity can explain a failing report.
- Producers map their already-structured records INTO the envelope
  (`compilerDiagnosticsToEnvelopes` in the compiler, the admission scan's
  coded warnings, `errorToEnvelope` for the `OpenElementError` dialect); the
  codes stay owned by their producers. The `/errors` page on the docs site
  derives compiler diagnostics and framework entries from source declarations.
  The page links to troubleshooting for internal tokens and codes without an entry.

Use a fresh file path per CLI invocation. Consume the report when the file
exists and keep the CLI's exit status for the build result.

```sh
diagnostics_dir=$(mktemp -d)
openelement build --diagnostics-file="$diagnostics_dir/report.json"
```

The one-argument TypeScript signature still returns `DiagnosticReport` for
existing source. It types severity and phase as the producer's closed unions
even though parsing preserves future values. An exhaustive lookup can fail
at runtime on such a value. When consuming CLI reports, pass
`{ openVocabulary: true }` and narrow the returned string before indexing a
lookup keyed by the producer severity union.

```ts
import { parseDiagnosticReport, type DiagnosticSeverity } from '@openelement/protocol/diagnostics';

const labels: Record<DiagnosticSeverity, string> = {
  error: 'Error',
  warning: 'Warning',
  info: 'Info',
};

export function printDiagnostics(text: string): boolean {
  const report = parseDiagnosticReport(text, { openVocabulary: true });
  for (const { severity, phase, code, message } of report.diagnostics) {
    const label =
      severity === 'error' || severity === 'warning' || severity === 'info'
        ? labels[severity]
        : severity;
    console.error(`[${label} / ${phase}] ${code} ${message}`);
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
| Content dates | `node tools/repo/check-content-dates.ts` | The manifest `www/lib/content-dates.json` is hand-edited inside the content commit itself; the check is read-only validation. |
| Doc figures | `node tools/repo/check-doc-figures.ts` | The measured-output numbers in the comparison docs must match a fresh `www/dist` measurement; re-baseline on >1% growth. |
| e2e outline pins | (www e2e specs) | Adding H2 sections to outline-pinned docs requires updating the pins; prefer not adding H2 sections. |
| Version bump | `node tools/repo/version-bump.ts <version> [--write]` | One knob: release-line points plus every matching workspace-member stamp (the dry run's `points:` line is authoritative); the admitted-train constant has ONE owner module (`tools/repo/check-release-state-machine.ts`) and the state-machine fixture imports it; see the internal release procedure (not published). |
| Workflow lint | `zizmor --offline .` | Required after touching anything under `.github` — workflows AND composite actions. |
| Cross-system seams | (register + test) | A seam change registers in `docs/architecture/seams.md` AND ships a consumer-form test (constitution P8, ADR-0163); a seam missing either does not pass the gate. |
| Shim inventory | `node tools/repo/check-seams.ts` | `docs/architecture/shim-inventory.md` is a hand-maintained registry with a mechanical reader: every row carries an existing tracked path, an owner, a status, and a non-empty retirement condition. The reader rides `gate:source`. |
| Doc claims | `node tools/repo/check-doc-claims.ts` | Every machine-checkable factual claim in the covered docs (versions, commands, subpaths, CI job counts, ADR and path references, locale parity, the meta-description budget) must agree with the file that owns the fact. Narrative prose is explicitly out of scope; exemptions live in the checker's allowlist and each needs a reason. |
| ADR index | `node tools/repo/docs-index.ts` | A record must be listed, its links resolvable, and a non-active record annotated `SUPERSEDED` / `RETIRED` / `EXECUTED`; the reader rides `gate:source`. |
| Publish dispatch | (GitHub Actions) | Requires the exact-SHA `full_qualification` dispatch green FIRST — the exact-SHA contract; a Base-only push run is not evidence. |
