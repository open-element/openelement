# C2 — independent precompiled component package fixture

Proves the package-boundary half of TSX-21 for PR3 (ADR-0186): a REAL component
package tarball, installed into a FRESH app outside the repository, composed
through the compiler plugin's host adapter and exercised SSR -> claim -> mount ->
update in Chromium — plus the coded fail-closed rows C2 owns.

This is fixture-local qualification, not a supported publishing pipeline
(ADR-0186 R4); it claims no ABI freeze (ADR-0186 stays DRAFT).

## Layout

| Path | Role |
| --- | --- |
| `leaf-kit/src/` | authored recipe modules (`Leaf`, `Badge`), plain leaf grammar |
| `leaf-kit/styles/` | declared sheets (must ship in the tarball) |
| `leaf-kit/declarations/` | hand-authored published `.d.ts` for the hardened fixture |
| `build-fixture.ts` | stages `dist/*.js` from the branch recipe lane, generates `componentManifest` from the compiler's return values, writes the package manifest and `npm pack`s the tarball |
| `app/island.tsx` | the fresh app's one island root; it composes `@acme/leaf-kit/leaf` by JSX (no library TSX ships) |
| `app/host-adapter.mjs` | the consumer host adapter: package I/O + the shared compiler validator + style resolution (ADR-0186 §2.3) |
| `app/entry-*.ts` | SSR entry, client entry and the phase-harness bundle entry |
| `run-consumer.ts` | the harness: install, green builds, tsc, browser phases, mutated fail-closed rows, evidence JSON |

## Run

```sh
node tests/fixtures/abi-package/run-consumer.ts
```

Requires the release tarballs for `@openelement/element`,
`@openelement/protocol` and `@openelement/compiler` to be packed (and newer than
`HEAD`) in `packages/*/`; the harness fails loudly otherwise. It writes
`.codex-alpha17/team-pr3/c2-consumer-evidence.json` and prints a PASS/UNRUN
summary. A temp app is created under the OS temp dir and removed on success
(`--keep` retains it; `--evidence <path>` redirects the JSON).

The fail-closed rows mutate the INSTALLED copy under the temp app (never this
fixture, never the repository) and run each build in a fresh process, so a green
control is always qualified first.
