# Oros by openElement release

[ADR-0194](../adr/ADR-0194-oros.md) keeps Oros outside the three-package
framework train. Change only its [manifest version](../../oros/package.json) and
add a matching heading and release notes to the
[Oros changelog](../../oros/CHANGELOG.md). Keep the framework ledger, admitted
train and framework tags unchanged. Use the matching prerelease channel
(`alpha`, `beta` or `rc`) or `latest` for a stable version, including when the
framework has the same version.

The scaffolded Oros starter floor lives in
[`OROS_STARTER_VERSION`](../../packages/create/src/version.ts); keep it aligned
with the Oros manifest when a starter-visible change (such as the built-in
default theme) needs a newer floor. The create tests compare the two.

> **Tooling note (revised 2026-12-29).** Oros is not part of the framework
> release train. Its explicit [Oros release workflow](../../.github/workflows/oros-release.yml)
> runs only on `workflow_dispatch`, binds the run to a reviewed `main` commit
> (`expected_sha`), and separates `operation: dry-run` from
> `operation: publish`. No push, pull request, merge or framework release
> triggers it. `oros/scripts/stage.js` owns the staged candidate: it
> materializes `workspace:*` dependencies from the workspace manifests before
> `npm pack`, so the archive never carries the workspace protocol. The workflow
> owns OIDC trusted publishing; its `publish` job installs the pinned
> `npm@12.2.0` because the repository's Node pin (22.23.4) bundles npm 10.9.9,
> which is older than the npm 11.5 trusted-publishing floor. The older helper
> scripts (`oros-dry-run.ts`, `consumer-packaged-oros*`,
> `consumer-packaged-site.ts`, `version-bump`) remain retired. Publishing
> `@openelement/oros` is still an explicit maintainer action after the local
> checks below.

## Release order

Oros consumes `@openelement/element` from the registry through its published
manifest. For 0.2.2, `oros/scripts/stage.js` materializes
`"@openelement/element": "workspace:*"` as `>=1.0.0-beta.3`, so the staged
`openelement-oros-0.2.2.tgz` needs that framework version published first.

1. Publish `@openelement/element@1.0.0-beta.3` (with the matching Router and
   Create packages) through the [framework release train](../../CONTRIBUTING.md#release-work),
   and confirm `npm view @openelement/element@1.0.0-beta.3 version` succeeds.
2. Dispatch the [Oros release workflow](../../.github/workflows/oros-release.yml)
   for 0.2.2 once the framework artifacts are publicly resolvable. Its
   `qualify` job installs the staged tarball from npm in a clean project, so an
   unpublished framework version fails `qualify` with a clear
   `publish @openelement/element 1.0.0-beta.3 first` message instead of an npm
   resolution trace.
3. Do not work around that guard by narrowing the dependency range or skipping
   the smoke; release the framework dependency first.

A framework-only bump needs no Oros change when the peer range still matches.
If a required peer range changes, qualify both Oros and the framework artifacts
together and release the framework dependency first.

## Local checks

From the repository root after frozen installation, run

```sh
pnpm --dir oros run typecheck
pnpm --dir oros test
pnpm --dir oros run build
pnpm --dir oros-site run build
```

The Oros package tests and build check the staged exports, manual generation and
consumer paths. The Oros site build verifies its own content, header and branding
against published package exports; neither site imports the package source or
runs its build scripts. Build output is local; do not deploy an unpublished
change.

### Staged tarball installation smoke

`oros build` inside this workspace can borrow workspace links, so release
qualification installs the archive that will actually be published. Stage it
first:

```sh
node oros/scripts/stage.js /tmp/oros-stage
```

This writes `openelement-oros-<version>.tgz` with concrete framework
dependencies. Oros declares `engines.node >=22.18`: its transitive
`cosmiconfig@10.0.1` (through `@doc-kit/core`) requires `^22.18 || >=24`.
Run the installation smoke on the Node 22.18 compatibility floor explicitly:

```sh
npm exec --yes --package=node@22.18.0 -- \
  node tools/release/smoke-oros-tarball.mjs \
  /tmp/oros-stage/openelement-oros-0.2.2.tgz
```

The smoke writes a minimal `package.json` in a fresh temporary directory and
runs `npm install --engine-strict --ignore-scripts --no-audit --no-fund
<archive>`. The strict engine check makes an unsupported Node or dependency
engine range fail the smoke instead of printing an `EBADENGINE` warning.
Without `--element-tarball` it resolves `@openelement/element` from the
registry; if the framework release is not published it exits nonzero with
`publish @openelement/element 1.0.0-beta.3 first`. To substitute a local
element candidate build for the published framework package, pass the element
archive explicitly; this replaces only `@openelement/element`, and Oros's other
dependencies (including `@doc-kit/core`) still resolve from the registry:

```sh
npm exec --yes --package=node@22.18.0 -- \
  node tools/release/smoke-oros-tarball.mjs \
  /tmp/oros-stage/openelement-oros-0.2.2.tgz \
  --element-tarball /tmp/candidate/openelement-element-1.0.0-beta.3.tgz
```

The script runs `init` and `build` through the installed `dist/cli.js` with
`process.execPath`, so the CLI and its children stay on the same Node 22.18
binary instead of a PATH shim. It asserts `dist/index.html`, the default-theme
`dist/oros-theme.css`, the starter pages, `dist/articles.json`, Pagefind output
and importable package exports, then removes the temporary project.

The `qualify` job runs this smoke on Node 22.18.0 with strict engine checks
after `stage.js` and before uploading the artifact. It runs for both `dry-run`
and `publish`; the `publish` job still verifies the qualified bytes and
publishes them with the pinned OIDC-capable npm described under Publication.

## Publication

An owner must confirm control of `@openelement/oros`, name clearance and the
package's [npm trusted publisher](https://docs.npmjs.com/trusted-publishers/)
before the first upload. The trusted-publisher configuration must name the
repository's existing `oros-release.yml` workflow, which is the only automation
permitted to publish Oros. Never add a fallback npm token.

The `publish` job runs on the repository's Node pin (`.node-version`, currently
22.23.4), whose bundled npm is 10.9.9 and cannot authenticate with npm trusted
publishing (npm 11.5.0 or newer is required). The workflow therefore installs
the pinned `npm@12.2.0` (the same `RELEASE_NPM` pin as the framework
[release workflow](../../.github/workflows/autoflow-release.yml); npm 12.2.0
supports Node 22.23.4) with `--ignore-scripts` before publishing, and the
publish step refuses to run unless `npm --version` matches that pin. The
`verify` job has no OIDC permission and only runs public install and
`npm audit signatures` checks with the Node-bundled npm.

Publishing is an explicit, owner-authorized manual action with the matching
prerelease channel or `latest`; no push, merge or CI success publishes Oros.
After publication, verify the registry integrity, channel and provenance
readback, then a clean install and `npm audit signatures`. A failed check after
upload can leave the release public; inspect the registry first. A repeat with
identical published bytes verifies only; conflicting bytes require a new
version. Never rerun the framework release for an Oros failure. Record the run,
SHA, digest and Oros notes under a separate Git release such as
`oros-v<version>` when authorized.

Before dispatch, the repository's development Node in
[`.node-version`](../../.node-version) is newer than the Oros engine floor; the
release smoke explicitly exercises the Oros Node 22.18.0 compatibility floor
with strict engine checks rather than assuming the local toolchain covers it.
The framework's packed Beta 3 verifier (`--node22` mode) separately exercises
the framework packages' Node 22.12.0 floor.

## Architecture and consumer checks

Work in [the package](../../oros/src) for product changes and in
[the Oros site](../../oros-site) for its own content, header and branding.
The two sites import published package exports. Neither site imports the
package source or runs its build scripts.

- `src/content/` adapts Doc Kit sections, MDX and Markdoc into documents.
- `src/renderer/` renders articles and the Element shell. `src/theme/` ships the
  built-in Basecoat Nova default theme (`theme.css`, tokens, shell, prose and
  the `highlight.css` contract); site themes can extend or replace it.
- `src/starter-templates/` holds the real starter Markdown and config files
  copied by `src/starter.js`; no starter content or CSS is embedded in JS.
- `src/client/` enhances the static HTML. It shares URL rules with the
  renderer through `src/paths.ts`.
- `scripts/build.js` generates JavaScript and declarations in `dist/`.
  `scripts/stage.js` builds in a clean directory and adds the offline manual.

Doc Kit Core supplies metadata. Element renders the TSX shell and API pages
as HTML. Router enhances compatible chapter links after the page loads.
Pagefind indexes the generated pages and supplies its search UI.
Vite bundles the Router client at package time. At site build time Vite and
the Tailwind plugin compile the active theme entry in memory: the built-in
default theme unless the site declares another `theme` entry, and no stylesheet
when `theme` is `false`.
Oros checks file ownership before writing output. Only the static files ship
to readers. The CLI uses Vite for dev and preview.

## Production site consumers

Both site manifests consume `@openelement/oros` through workspace links in this
repository. Build the package before the two sites:

```sh
pnpm --dir oros run build
pnpm --dir oros-site run build
pnpm --dir www run build
```

The Oros site's header is a plain build-time JavaScript module; no compiler is
required. The linked Oros package supplies the site generator. Deploy
`oros-site/dist` and `www/dist-public` only after checking both production
outputs; `www/dist-public` is the finalized public tree for the official site
(the Cloudflare Pages destination should be `www/dist-public`; `www/dist` is
retained only as a compatibility mirror until that setting moves). Never deploy
an unpublished rehearsal.
