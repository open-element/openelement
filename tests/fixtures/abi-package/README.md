# C2/C3/C4 — independent precompiled component package fixture

Proves the package-boundary half of TSX-21 for PR3 (ADR-0186): a REAL component
package tarball, installed into a FRESH app outside the repository, composed
through the compiler plugin's host adapter and exercised SSR -> claim -> mount ->
update -> dispose in Chromium, including claim-then-update on the claimed
projection and disconnect/reconnect retention (rows C3-16/C3-17), plus the C3
mismatch matrix (each row on a
mutated installed copy in a fresh process, green control first and nothing
emitted on failure), the hardened frozen-entry shape rows C3-18…C3-24, the
loop-head compatible control C3-25 (25 C3 rows total), and the
C4 TSX-21 row (all phases with runtime probe cleanup counts, engine honesty, C3
negatives by reference).

The package is produced by the SUPPORTED producer entry
(`@openelement/compiler/package`, ADR-0187) from the authored `leaf-kit/`
inputs; the fixture wrapper only keeps the `npm pack` step and the tarball
content guard. The harness still qualifies the ACCEPTED package-boundary
contract with an app-owned consumer host adapter (ADR-0186 §2.3); stock-Router
discovery is the consumer lane and is not claimed here.

## Layout

| Path | Role |
| --- | --- |
| `leaf-kit/package.json` | the AUTHORED build input: `exports` map is the component identity rule (ADR-0187) |
| `leaf-kit/tsconfig.json` | the author config the declaration emit honors |
| `leaf-kit/src/` | authored typed recipe modules (`Leaf`, `Badge`) plus their side-effect `.css` sheets |
| `build-fixture.ts` | calls `buildComponentPackage({ root: leaf-kit, outDir })` (the supported producer entry, ADR-0187) and `npm pack`s the staged tarball |
| `app/island.tsx` | the fresh app's one island root; it composes `@acme/leaf-kit/leaf` by JSX (no library TSX ships) |
| `app/host-adapter.js` | the consumer host adapter: package I/O + the shared compiler validator + style resolution (ADR-0186 §2.3) |
| `app/entry-*.ts` | SSR entry, client entry and the phase-harness bundle entry |
| `run-consumer.ts` | the harness: install, green builds, tsc, all browser phases, the C3 rows, evidence JSON |

## Run

```sh
node tests/fixtures/abi-package/run-consumer.ts
```

Requires the release tarballs for `@openelement/element`,
`@openelement/protocol` and `@openelement/compiler` to be packed (and newer than
`HEAD`) in `packages/*/`; the harness fails loudly otherwise. It writes
`.codex-alpha17/team-pr3/c3-consumer-evidence.json` and prints a PASS/UNRUN
summary. The committed C2 record keeps `c2-consumer-evidence.json`; a C3/C4 run
must not overwrite it. A temp app is created under the OS temp dir and removed
on success (`--keep` retains it; `--evidence <path>` redirects the JSON).

The C3 rows mutate the INSTALLED copy under the temp app (never this fixture,
never the repository) and run each build in a fresh process. Every row runs its
own un-mutated green control first, then asserts both the coded diagnostic and
that the failed build wrote no output; the C3-14/C3-15 compatible rows assert
the build stays green. C3-11 mounts the production duplicate-runtime guard
(`elementRuntimeSingleCopyPlugin`, router source) in the consumer build.

The hardened artifact-witness negatives C3-18…C3-21 mutate the installed frozen
entry block itself — an unfrozen object literal, a non-callable phase target, an
injected `setup` member and an `export let` binding — and assert
`OEIR_COMPONENT_PACKAGE_ENTRY_SHAPE` with nothing emitted. They complement the
metadata-side entry rows C3-8/C3-9: the witness checks the frozen wrapper, the
binding kind, the exact member set and the statically decidable phase targets,
not only presence.

The non-declaration write rows C3-22…C3-24 prepend a `for…of`/`for…in`
assignment head to the installed module instead: those heads write their target
on each iteration without being a binary assignment, so they could reassign a
phase target or the `Object.freeze` wrapper. The C3-25 compatible control
prepends a normal loop declaration and asserts the build stays green. The C3
matrix is 25 rows (21 through C3-21, plus C3-22…C3-25).
