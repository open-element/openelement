# url-pattern-list-audit

Lockfile fixture for **npm registry signature and provenance verification** of
the externally published, OpenElement-maintained `@openelement/url-pattern-list`
matching fork (ADR-0152 / #1324). It carries no source: its only job is to pin
an exact dependency graph so `npm audit signatures` can verify the published
tarball's provenance.

```bash
vp run --no-cache --fail-if-no-match --filter @openelement/tools-repo url-pattern-list:provenance
```

This is the one fixture that is npm-shaped (`package.json` +
`package-lock.json`) rather than a pnpm workspace member, which is why the
pnpm-workspace globs exclude it; its lockfile is the committed exact
dependency graph the signature audit verifies.

Before installation, the gate compares the Router dependency and its pnpm
resolution with this fixture's npm manifest, locked version, tarball URL and
SHA-512 integrity. When upgrading the Router dependency, refresh the fixture
from the repository root and rerun the gate.

```bash
version=$(node -p "require('./packages/router/package.json').dependencies['@openelement/url-pattern-list']")
npm install --prefix tests/fixtures/url-pattern-list-audit --package-lock-only --save-exact --ignore-scripts --no-audit --no-fund "@openelement/url-pattern-list@$version"
```
