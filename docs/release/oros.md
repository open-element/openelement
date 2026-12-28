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

> **Tooling note (revised 2026-12-28).** Oros is not part of the framework
> release train. Its explicit [Oros release workflow](../../.github/workflows/oros-release.yml)
> runs only on `workflow_dispatch`, binds the run to a reviewed `main` commit
> (`expected_sha`), and separates `operation: dry-run` from
> `operation: publish`. No push, pull request, merge or framework release
> triggers it. The older helper scripts (`oros-dry-run.ts`,
> `consumer-packaged-oros*`, `consumer-packaged-site.ts`, `version-bump`)
> remain retired; `oros/scripts/stage.js` owns the staged candidate and the
> workflow owns OIDC trusted publishing. Publishing `@openelement/oros` is
> still an explicit maintainer action after the local checks below.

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

For a framework-only bump, a compatible Oros needs no change. If a required peer
range changes, qualify both Oros and the framework artifacts together and
release the framework dependency first.

## Publication

An owner must confirm control of `@openelement/oros`, name clearance and the
package's [npm trusted publisher](https://docs.npmjs.com/trusted-publishers/)
before the first upload. The trusted-publisher configuration must name the
repository's existing `oros-release.yml` workflow, which is the only automation
permitted to publish Oros. Never add a fallback npm token.

Publishing is an explicit, owner-authorized manual action with the matching
prerelease channel or `latest`; no push, merge or CI success publishes Oros.
After publication, verify the registry integrity, channel and provenance
readback, then a clean install and `npm audit signatures`. A failed check after
upload can leave the release public; inspect the registry first. A repeat with
identical published bytes verifies only; conflicting bytes require a new
version. Never rerun the framework release for an Oros failure. Record the run,
SHA, digest and Oros notes under a separate Git release such as
`oros-v<version>` when authorized.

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
