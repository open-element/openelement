# Oros by openElement release

[ADR-0194](../adr/ADR-0194-oros.md) keeps Oros outside the six-package framework
train. Change only its [manifest version](../../oros/package.json) and add a
matching heading and release notes to the [Oros changelog](../../oros/CHANGELOG.md).
Keep the framework ledger, admitted train and framework tags unchanged. Use the
matching prerelease channel (`alpha`, `beta` or `rc`) or `latest` for a stable
version, including when the framework has the same version.

> **Tooling note (2026-12-22).** The custom `oros-release.yml` workflow and its
> rehearsal/consumer scripts (`oros-dry-run.ts`, `consumer-packaged-oros*.ts`,
> `consumer-packaged-site.ts`, `version-bump`) were removed in the Beta 1
> tooling reduction. Oros is not part of the automated framework release train;
> publishing `@openelement/oros` is an explicit maintainer action after the
> local checks below. The historical orchestration procedure is in Git history.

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
before the first upload. The trusted-publisher configuration must name a
workflow that exists in the repository; the removed `oros-release.yml` is not
part of the current automation. Never add a fallback npm token.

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
- `src/renderer/` renders articles and the Element shell. The default Tailwind
  theme lives in `src/theme/`.
- `src/client/` enhances the static HTML. It shares URL rules with the
  renderer through `src/paths.ts`.
- `scripts/build.js` generates JavaScript and declarations in `dist/`.
  `scripts/stage.js` builds in a clean directory and adds the offline manual.

Doc Kit Core supplies metadata. Element renders the TSX shell and API pages
as HTML. Router enhances compatible chapter links after the page loads.
Pagefind indexes the generated pages and supplies its search UI.
Vite bundles the Router client at package time. At site build time Vite and
the Tailwind plugin compile the default theme and optional site CSS in memory.
Oros checks file ownership before writing output. Only the static files ship
to readers. The CLI uses Vite for dev and preview.

## Production site consumers

Both site manifests depend on the registry version of `@openelement/oros`.
The workspace lockfile pins the last published archive. After publication,
update both sites together:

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
