# ADR-0204: Lean release and qualification trust for Beta1

- Status: ACCEPTED
- Date: 2026-12-23

## Context

The Beta1 tools reduction retired the same-SHA `ci-evidence` job, the packed
consumer matrix, registry sync, `version-bump` and the documentation-claim
checks. That kept the release chain small, but it also removed the machinery
that tied a publish to a successful full qualification run and the machinery
that kept duplicated version stamps consistent. A design-principles review on
2026-12-23 found the gap: full qualification is dispatch-only and its result
was not checked by the release workflow, and the version/ledger copies had no
single guard. The Beta1 release prep itself exposed the second gap (two
remaining alpha assumptions had to be fixed by hand).

This ADR records the minimum trust model for Beta1 and the tradeoffs accepted
with it. It does not restore the retired tooling.

## Decision — same-SHA full qualification is required to publish

`autoflow-release.yml` gains a `qualification-guard` job beside
`dispatch-guard` and `release-gate`; it runs only for `operation=publish` and
needs `actions: read` in addition to `contents: read`. The guard runs
`tools/release/qualification-evidence.ts` for the dispatch SHA (using the
preinstalled `gh api --paginate --slurp` CLI) and fails
closed unless GitHub reports an `autoflow-ci.yml` `workflow_dispatch` run whose
head is exactly that 40-character SHA, whose run conclusion is `success`, and
whose full-qualification job instances — the canonical
`REQUIRED_QUALIFICATION_JOBS` list in `tools/release/qualification-evidence.ts`,
kept in contract with `autoflow-ci.yml` by the tool's static workflow test —
all concluded `success`. A failed job rerun to success in the same run is
accepted because the run and job conclusions are then `success`; cancelled,
failed, skipped or API-error cases are refused. The `release` job needs
`qualification-guard` and requires
its result to be `success`. Evidence is keyed to the candidate SHA, not to a
branch: a PR-head qualification does not qualify a different merge/main SHA.
The exact-main-SHA requirement is unchanged.

`repoint` remains an environment-approved, tag-only repair path: it moves
channel dist-tags on already-published versions, publishes nothing and needs
no qualification evidence. The `autoflow-ci.yml` full-qualification job set is
unchanged; no extra CI job is created.

## Decision — one version-stamp and generated-catalog guard

`tools/repo/check-release-consistency.ts` is part of `pnpm check` and the
release gate. It derives `sourceVersion` from `docs/release/release-state.json`
and fails with an actionable list when any version stamp drifts:

- the six published package versions, `packages/create/src/version.ts`,
  `www/package.json`, `tools/repo/package.json`, `tools/release/package.json`
  and `packages/ui/src/generated-manifest.json`;
- the `README.md`/`README.zh.md` source-preview lines and the top
  `CHANGELOG.md` heading;
- `activeTarget` and `maturity` in the release state.

`www/content/releases.json` is a generated projection of release-state:
`tools/release/generate-releases-catalog.ts` writes it, and `pnpm run
generate:all` runs that before the site content. This checker requires the
tracked catalog to be byte-identical to the projection, so the catalog is never
a second hand-maintained ledger; a hand edit fails `pnpm check` and the release
gate. `www/tools/release-line.ts` and the `www` release-copy tests remain the
consumer-side validation of the generated data at site build. The check does
not bump versions or update the ledger. The manual release-prep checklist in
`CONTRIBUTING.md` remains the procedure; the check makes stamp drift fail
instead of becoming site/test surprises.

## Accepted tradeoffs and revisit conditions

- **Hono is a regular Router dependency.** The public boundary is WinterCG and
  `@openelement/router/http` is Hono-free, but the generated default runtime
  always composes on Hono, so pure-fetch consumers still install it. Revisit an
  optional/subpath split if install weight or pure-fetch demand becomes a
  problem.
- **The HTTP starter is a third `create` template.** It is one shared template
  with three `server.ts` entries (`wintercg`, `hono`, `fetch`), not three
  templates. Revisit folding it into the existing starter if the duplicated
  page/render/CSS maintenance grows.
- **Documentation history checks are retired.** Links and claims are maintained
  by hand with markdownlint; a minimal claims/link check should return if drift
  recurs.
- **Remaining custom tooling stays for Beta1.** `node-command.ts` still covers
  a cross-platform process gap that could go to an upstream runner, and publish
  verification overlaps publint/attw in places. Each retained tool is kept for
  a project-specific gap; no line-count target is enforced.
- **Post-publish bookkeeping stays manual.** The release workflow publishes npm
  tarballs and uploads a success receipt only; there is no CI registry sync.
  After publish, the owner runs
  `node tools/release/sync-registry-state.ts --write` (read-only
  `npm view <pkg> dist-tags --json` read-back; `--check` reports per-package
  drift without writing) to refresh only the ledger's
  registry blocks, `registry.verifiedAt` and `latestPrerelease` (preserving
  `sourceVersion`/`activeTarget`/`maturity`) and regenerate
  `www/content/releases.json` via the exported catalog generator, then runs
  `pnpm run generate:all` for the remaining site content (never hand-edit the
  catalog). Creating the GitHub Release/tag remains a manual follow-up.
- **Known residual limitations.** Rare Firefox `page.evaluate` stalls in
  `fixture-gates` browser tests (60s) were observed in the document-scope
  combobox test (once on 2026-12-22) and the `router-native-framework`
  enhance-guards plain-links test (once on 2026-12-23, `markWindow`). They were
  not reproducible in 300+ local iterations or repeated Firefox runs; the
  full-qualification rerun passed and no product error was observed. They stay
  tracked as a Firefox/Playwright or upgrade-path flake (owner: fixture/e2e,
  Firefox lane), not silently waived. A partial publish failure is diagnosed
  from job logs (there is no receipt artifact on failure). The primary `latest` tag's
  downgrade protection is npm's; the custom read-before-write guard covers only
  extra channel tags (`alpha`/`beta`/`rc`). Hosted headers/stream retention,
  cloud acceptance and hosted rollback remain unverified.

## Retirement conditions for the lean helpers

- `stamp-release-version.ts`, `sync-registry-state.ts` and
  `generate-releases-catalog.ts` retire when an upstream release workflow
  (for example Changesets/Release Please plus npm trusted publishing or a
  registry read-back API) covers the same single-source stamping, read-back
  and catalog projection. Keep only the OpenElement-specific policy checks.
- `qualification-evidence.ts`/`qualification-guard` retire when the release
  workflow can require and read a same-SHA full-qualification status directly
  (or a co-located evidence job replaces the `gh` query). The exact-job
  contract and fail-closed guard stay until then.
- `check-release-consistency.ts` retires when every stamp is generated from
  release-state instead of checked as an unavoidable copy (its header lists
  the generated versus guarded records).
- The search runtime's one-shot post-load focus restoration retires when the
  combobox runtime no longer schedules initial focus on open (or exposes an
  open entry without focus); native `<dialog>` now owns top layer, inertness,
  Escape/cancel, focus return and light dismiss (no manual trap, root overflow
  lock or close-focus handoff remains).

## Consequences

- Publishing now requires three independent gates in addition to environment
  approval: exact `main` SHA, a successful release gate, and a same-SHA
  successful full qualification. A GitHub API outage blocks publishing instead
  of silently admitting it.
- A failed full qualification must be rerun (or its failed jobs rerun) to
  completion on the candidate SHA before publish; a base-CI-only run is not
  evidence.
- `CONTRIBUTING.md` describes the post-merge order: merge, full qualification
  on the main SHA, `publish`, then the manual ledger/catalog refresh and
  Release/tag. `beta1-plan.md` and
  [security-and-release-engineering.md](../architecture/security-and-release-engineering.md)
  cite this ADR for the trust model.
- Rollback of this decision is an explicit workflow/ADR change, not an
  environment override. The retired `ci-evidence` job is not restored; a
  co-located evidence job can be added later if the GitHub API query becomes a
  reliability problem.

## References

- [Design principles](../architecture/design-principles.md)
- [Security and release engineering](../architecture/security-and-release-engineering.md)
- [Release workflow](../../.github/workflows/autoflow-release.yml)
- [AutoFlow CI workflow](../../.github/workflows/autoflow-ci.yml)
- [ADR-0178 (superseded release-line qualification anchor)](./ADR-0178-release-line-qualification-anchor.md)
- [ADR-0202: Beta1 HTTP entry and shared protocol](./ADR-0202-beta1-http-entry-and-shared-protocol.md)
- [ADR-0203: optional peers and Vite floor](./ADR-0203-beta1-optional-framework-peers-and-vite-floor.md)
