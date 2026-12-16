# Oros by openElement release

[ADR-0194](../adr/ADR-0194-oros.md) keeps Oros outside the six-package framework
train. Change only its [manifest version](../../oros/package.json) and add a
matching heading and release notes to the [Oros changelog](../../oros/CHANGELOG.md).
Keep the framework ledger, admitted train and framework tags unchanged.
Use the matching prerelease channel (`alpha`, `beta` or `rc`) or `latest`
for a stable version, including when the framework has the same version.

## Local rehearsal

From the repository root after frozen installation, run

```sh
pnpm exec vp run --no-cache test:focus tools/release/oros-dry-run.test.ts tools/release/oros-release.test.ts tools/release/publish-npm-candidate.test.ts tools/repo/version-bump.test.ts
pnpm exec vp run --no-cache --fail-if-no-match --filter @openelement/tools-release oros:dry-run
export OROS_ARCHIVE="$(node --input-type=module <<'JS'
import pkg from './oros/package.json' with { type: 'json' };
import { tarballPath } from './tools/lib/npm-tarball.ts';
console.log(tarballPath({ ...pkg, dir: process.cwd() + '/oros' }));
JS
)"
node tools/release/consumer-packaged-oros.ts
node tools/release/consumer-packaged-oros-site.ts
```

The rehearsal checks the staged exports, repository and installed manual,
then compares npm's offline dry-run receipt with the archive SHA-512.
Both consumers use that archive in clean directories. Their build dependencies
need network access or a warm cache. The second build replaces `oros-site/dist`.
The tests exercise independent and coincident versions in temporary copies
and run the protected shell against simulated commands. No npm write occurs.

For a framework-only bump inspect the version-bump dry run. A compatible
Oros needs no change. If a required peer range changes, qualify both
artifacts together and release the framework dependency first.

## Trusted publishing setup

An owner must confirm control of `@openelement/oros`, name clearance and
the package's [npm trusted publisher](https://docs.npmjs.com/trusted-publishers/).
Use GitHub Actions in `open-element/openelement`, workflow filename
`oros-release.yml` and environment `openelement-release`. Enable direct
`npm publish`. Staging permission alone does not authorize this workflow.
Use a public repository, GitHub-hosted runners and the pinned Node toolchain
with npm 11.5.1 or newer. Keep the manifest repository URL exact. Check
the publisher's activation deadline in npm before the first upload.

Require reviewer approval and restrict deployments to protected `main`
in GitHub environment settings. Confirm these protections before dispatch.
An unknown package, unavailable trust settings or unauthorized identity
leaves the first publication blocked. Resolve ownership and bootstrap
separately with explicit authorization. Never add a fallback npm token.
The workflow does not configure trust, create a package placeholder or
invoke `npm stage publish`.

## Owner dispatch and recovery

Use [Oros release](../../.github/workflows/oros-release.yml) on `main` with
the full reviewed commit SHA, exact Oros version and matching npm tag.
The default `dry-run` qualifies one archive and uploads it as run evidence
without OIDC permission. Review its digest and both consumer results.

For GitHub CLI, save the three reviewed values once in the same Bash
session. Set `reviewed_sha`, `oros_version` and `npm_tag` before running
the rehearsal from the repository root.

```bash
candidate=(-f "expected_sha=${reviewed_sha:?}" -f "version=${oros_version:?}" -f "tag=${npm_tag:?}")
gh workflow run oros-release.yml --ref main "${candidate[@]}" -f operation=dry-run
```

Only after explicit authorization and digest review, reuse the same
arguments with `-f operation=publish`. If main has advanced, review the
new commit and repeat the rehearsal.
This run independently requires successful main push and Full qualification
on that SHA, stages once and checks the registry for immutable conflicts.
Before approving the environment, compare its SHA-512 with the rehearsal.
The protected job downloads that run's artifact by ID, checks the current
main tip and archive digest, and uses OIDC with npm provenance. It runs no
workspace installation or package scripts. The short-lived GitHub token
on the CI evidence step only reads repository and Actions data.

Verify the registry integrity, channel and provenance readback, then the
separate clean install and `npm audit signatures` job. A failed check after
upload can leave the release public. Inspect the registry first. A repeat
dispatch with identical published bytes verifies only. Conflicting bytes
require a new version. Never rerun the framework release for an Oros failure.
Record the run, SHA, digest and Oros notes under a separate Git release
such as `oros-v<version>` when authorized. The workflow cannot create Git
tags, move existing npm channels independently or deploy the website.

## Architecture and consumer checks

Work in [the package](../../oros/src) for product changes and in
[the Oros site](../../oros-site) for its own content, header and branding.
The two sites import published package exports. Neither site imports the
package source or runs its build scripts.

- `src/content/` adapts Doc Kit sections, MDX and Markdoc into documents.
- `src/renderer/` renders articles and the Element shell. The default Tailwind
  theme lives in `src/theme/`.
- `src/client/` enhances the static HTML. It shares URL rules with the
  renderer through `src/paths.ts`.
- `scripts/build.js` generates JavaScript and declarations in `dist/`.
  `scripts/stage.js` builds in a clean directory and adds the offline manual.

Run `pnpm --dir oros test` for package tests and `pnpm --dir oros run build`
for local output. Use the archive checks below to test a candidate in a site.

Doc Kit Core supplies metadata. Element renders the TSX shell and API pages
as HTML. Router enhances compatible chapter links after the page loads.
Pagefind indexes the generated pages and supplies its search UI.
Vite bundles the Router client at package time. At site build time Vite and
the Tailwind plugin compile the default theme and optional site CSS in memory.
Oros checks file ownership before writing output. Only the static files ship
to readers. The CLI uses Vite for dev and preview.

Use the same archive in both consumer tests. The Oros site calls `buildSite`
with its own theme. The openElement site keeps its Router and Vite application
and consumes Oros articles, API references and search. Run
`node tools/release/consumer-packaged-site.ts` after packing the framework
and Oros candidates. Repeat with `--registry-oros` after publishing.

## Production site consumers

Both site manifests depend on the registry version of `@openelement/oros`.
The workspace lockfile pins the last published archive while the next
candidate runs in isolated consumers. After the protected upload, verify
the published archive with `--registry-oros`, then update both sites together.

```sh
pnpm --filter @openelement/www --filter @openelement/oros-site update @openelement/oros
pnpm --frozen-lockfile install
pnpm --dir oros-site run build
pnpm --dir www run build
```

Check both lockfile importers against the published version and integrity.
Reject a workspace link. The reader site's header uses the repository's
Element compiler at build time. The installed Oros package supplies the
site generator. Deploy `oros-site/dist` and `www/dist-public` only after
checking both production outputs. Never deploy an unpublished rehearsal.
