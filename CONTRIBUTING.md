# Contributing to OpenElement

Start with the [developer guide](./DEVELOPER.md). Read the [code of conduct](./CODE_OF_CONDUCT.md). Report vulnerabilities privately using the [security policy](./SECURITY.md).

## Development

Start from `main`. Use the Node version in [`.node-version`](./.node-version) and the pnpm version pinned by `packageManager` in [package.json](./package.json). From the repository root, install the locked dependencies and shared Git hooks, then run one small test to verify the setup.

```sh
pnpm install --frozen-lockfile
pnpm exec vitest run "--project=!element-browser*" tools/repo/gate.test.ts
```

Replace the example path with the exact repository-relative Node test for your change. `pnpm exec vitest run "--project=!element-browser*" <path>` runs selected Node tests without a site build. Prepare any [generated inputs](./docs/agent-contract.md#generated-files--never-hand-edit) the test reads.

| Change | What to verify |
| --- | --- |
| Package code | Reproduce the bug, add a regression test and run the affected package suite. |
| Website | Run `pnpm exec vp run site:build` and the `@openelement/www` test task. Edit the site in `www` and its content in `www/content`. |
| Example | Follow its [run instructions](./examples/README.md) and run `node tools/repo/check-examples.ts`. |
| Cross-package behavior | Test the consuming application. For a new or changed ownership boundary, update the [seams registry](./docs/architecture/seams.md) and include a consumer test. |

Before pushing, review the diff, regenerate affected outputs, run the repository check and test every affected package. Use the exact workspace name with `--filter`. For example, an Element change needs these commands:

```sh
pnpm exec vp run check
pnpm exec vp run --no-cache --fail-if-no-match --filter @openelement/element test
```

The [development contract](./docs/agent-contract.md#the-canonical-task-entry) lists generation, browser and packaged application checks. Run the full set applicable to your change.

## Pull requests

Link the relevant issue, explain the user-visible outcome and give reviewers a way to reproduce it. Target `main` and [sign off each commit](#developer-certificate-of-origin-dco). Keep logs, temporary outputs and internal work notes outside the repository. A clean clone must be sufficient to run all checks.

Record the commit SHA, commands, results, Node and pnpm versions and any browser revision used. Required checks (`lint`, `test`, `e2e`, `pack` and `CodeQL`) must pass on the exact head being merged. Pending, skipped and cancelled runs do not qualify. If you rerun a job, record the original failure, why you suspect an environmental issue, the attempt number and the result in the pull request.

## Architecture review

Keep private details with their consumer. Split modules along independently
owned responsibilities or dependency boundaries. Review both unrelated work
in large modules and indirection in small ones ([ADR-0200](./docs/adr/ADR-0200-module-boundaries.md)).

Use public package boundaries and Web Platform primitives. Remove displaced implementations, tests and documentation together. Answer the four P7 questions in the pull request template. See the [design principles](./docs/architecture/design-principles.md) and [current architecture](./docs/architecture/README.md).

## When an ADR is required

Write an architecture decision record for a change to any of the following:

- A public API, export map, entry subpath, CLI binary or published package dependency direction.
- The set of published packages, the compiler/runtime boundary, import rules, ownership or a renderer or style-provider interface.
- Security or trust boundaries such as escaping, authentication, CSP or supply-chain policy.
- Platform support, compatibility policy or deliberate differences from platform behavior.
- Design principles, required checks or a registry those checks use.

Ordinary fixes, test changes, documentation and refactors that preserve these decisions need no ADR. If unsure, document a deliberate difference that would be costly to reverse.

Use `docs/adr/ADR-NNNN-<slug>.md` with the next number. Update the [ADR index](./docs/adr/README.md) in the same commit and match the record’s status, including `AMENDED` where applicable.

## Choosing and retiring tests

Name the regression a consumer could observe and choose the cheapest layer that
can expose it. Derive the expected result independently of the implementation.
For example, a compiler snapshot cannot show whether claim kept the original
SSR input node. Check its identity in a browser.
See [Andrew Trenk on behavior](https://testing.googleblog.com/2013/08/testing-on-toilet-test-behavior-not.html)
and [Ham Vocke on test layers](https://martinfowler.com/articles/practical-test-pyramid.html).

Merge cases when the input, consumer boundary and failure are the same. Share
immutable build output and isolate mutable state. Keep negative controls,
distinct browser engines, packed module resolution and the consumer proof for
each [P8 seam](./docs/architecture/seams.md).

Before deleting a test, show that a surviving test fails for the same deliberate
fault or identify the retired contract. Compare costs with the same command
and environment. Avoid deletion quotas. [Rothermel and colleagues](https://digitalcommons.unl.edu/csetechreports/82/)
found that reducing suites could also reduce fault detection in their experiments.

## Locating CI failures

Open the failing job in [AutoFlow CI](./.github/workflows/autoflow-ci.yml) and reproduce the [relevant check](./docs/agent-contract.md#gate-semantics) locally. Run `pnpm exec vp run --no-cache verify:core` for both source and packed application checks.

The fast CI jobs check generated files, types, tests and documentation.
Full qualification also runs the request-time and static-only fixture gates.
To see the current source checks in order, run
`node tools/repo/gate.ts --descriptor source --print`.

The [CI workflow](./.github/workflows/autoflow-ci.yml) release qualification
contract requires the exact-candidate Full dispatch with a successful SHA guard and
every one of the seven qualification job IDs (eight instances) successful.

- Single runs include `lint`, `test`, `e2e`, `pack`, `bfcache` and `fresh-install`.
- `e2e-full` runs `site-e2e` and `fixture-gates`.

## Commits

Use Conventional Commits with one of `fix`, `feat`, `docs`, `chore`, `refactor`, `test`, `ci` or `release`.

### Developer Certificate of Origin (DCO)

Contributions are accepted under the Developer Certificate of Origin 1.1
(<https://developercertificate.org/>): every commit must carry a
`Signed-off-by: Name <email>` trailer whose name and email match the commit
author, certifying that you have the right to submit the change under this
repository's MIT license (inbound = outbound).

Create signed-off commits with `git commit -s`. Repair a branch that is missing
trailers with `git rebase --signoff <base>`; keep the trailer when you rebase,
amend or squash. Do not rewrite already-published history to add trailers.
Automated bot commits (dependabot, renovate, and the repository service
identities) are out of scope.

## Release work

Follow the release gate sequence in the [release workflow](./.github/workflows/autoflow-release.yml). Local passes never authorize publication; releases require the exact candidate SHA, green required CI, human review, independent verification, and explicit maintainer approval.

Framework release prep is explicit (the alpha-era `version-bump` helper was retired with the Beta1 tooling reduction):
1. Choose the target version and stamp it with `node tools/release/stamp-release-version.ts <version> --write` (dry-run by default). It writes the five `packages/*/package.json` manifests (`element`, `router`, `create`, `compiler`, `protocol`), `packages/create/src/version.ts`, the private workspace members on the same release line (`www`, `tools/repo`, `tools/release`), the `README.md`/`README.zh.md` source-preview lines, and the `sourceVersion`/`activeTarget`/`maturity` fields of `docs/release/release-state.json`; authored CHANGELOG and generated records stay untouched. Leave the registry blocks and `latestPrerelease` at the last published version until after publish.
2. Add the matching `CHANGELOG.md` section. Run `pnpm run generate:all` (runs `node tools/repo/gate.ts tools/release/generate-releases-catalog.ts`, regenerating `www/content/releases.json` from `docs/release/release-state.json`; the Beta 3 site generates its content during `site:build`). Never hand-edit `www/content/releases.json`.
3. Run `pnpm check` (including `tools/repo/check-release-consistency.ts`), targeted release/site tests, `pack:dry-run`/`publish:npm:dry-run --record-packed` in a clean snapshot, and the release gate on the candidate SHA.
4. Merge to `main`, then dispatch full qualification on the exact main SHA (`autoflow-ci.yml`, `full_qualification=true`, `expected_sha=<main SHA>`). Publishing requires that same-SHA full qualification: `qualification-guard` in `autoflow-release.yml` refuses `publish` without a successful `workflow_dispatch` run whose nine full-qualification jobs all succeeded; `repoint` stays tag-only repair. Dispatch `operation=publish` and approve the `openelement-release` environment.
5. After an approved on-`main` release dispatch succeeds, there is no CI registry sync: the owner refreshes only `docs/release/release-state.json` registry blocks + `latestPrerelease` from npm read-back by running `node tools/release/sync-registry-state.ts --write` (read-only `npm view <pkg> dist-tags --json` queries for the published packages; `--check` reports per-package drift without writing; alternatively record the same read-back manually), which also regenerates `www/content/releases.json` through the exported catalog generator; then run `pnpm run generate:all` to regenerate the releases catalog (never hand-edit it); run the `@openelement/www` test task, `site:build` and `pnpm check` (stamps + catalog freshness); then create the GitHub Release/tag. The `alpha` dist-tag stays on the last alpha; a `1.0.0-beta.x` release advances `latest` + `beta` (and `1.0.0-rc.x` advances `latest` + `rc`).

Oros releases are separate from the framework train. Publish its
`@openelement/element` dependency first (1.0.0-beta.3 for Oros 0.2.2), then
stage the archive with `node oros/scripts/stage.js <dir>` and run the
installation smoke on Node 22.18.0:

```sh
npm exec --yes --package=node@22.18.0 -- \
  node tools/release/smoke-oros-tarball.mjs <dir>/openelement-oros-<version>.tgz
```

The Oros release workflow's `qualify` job re-runs that smoke before `publish`
verifies the qualified bytes and publishes; `--element-tarball` substitutes a
local element candidate while the other dependencies still resolve from the
registry. See [Oros release](./docs/release/oros.md).
