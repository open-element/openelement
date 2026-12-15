# Oros by openElement release rehearsal

[ADR-0194](../adr/ADR-0194-oros.md) keeps Oros outside the six-package framework
train. Change only the version in [its manifest](../../oros/package.json)
and add the corresponding heading and release notes in the
[Oros changelog](../../oros/CHANGELOG.md). Keep the framework ledger,
admitted train and framework tags unchanged.

From the repository root after frozen installation, run

```sh
pnpm exec vp run --no-cache --fail-if-no-match --filter @openelement/tools-release oros:dry-run
pnpm exec vp run --no-cache test:focus tools/release/oros-dry-run.test.ts tools/repo/version-bump.test.ts
pnpm exec vp run --no-cache --fail-if-no-match --filter @openelement/tools-release consumer:packaged-oros
```

The first command stages one tarball in `oros/`, checks both generator exports
and the installed manual format, and runs npm's offline dry run with scripts
disabled. It compares npm's receipt to the archive and reports the package
name, version, proposed npm tag and SHA-512 integrity. Prereleases use their
own alpha, beta or rc tag even when the version matches the framework.
Stable versions use latest. The tests exercise independent version changes
and equal versions in temporary directories. The consumer check builds a
fresh archive and can require network access to install build dependencies.
Record both digests before treating separate runs as evidence for one candidate.

For a framework-only bump use the normal version-bump dry run and inspect
the selected stamps. A compatible Oros release needs no change. When a peer
range excludes the required framework version, qualify the updated pair
together and release the framework dependency first.

## Publication boundary

These commands neither publish nor create Git tags. Before any publication,
verify npm ownership, hosted qualification, release approval and the exact
tested tarball. Use a distinct Git tag such as `oros-v<version>` and attach
the Oros notes and digest to its release. Check registry integrity and the
installed package before claiming adoption. If only Oros failed, verify
the existing framework artifacts and retry only Oros. The framework workflow
does not authorize an Oros upload.
