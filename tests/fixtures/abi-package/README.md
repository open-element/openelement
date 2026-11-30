# C2/C3/C4 — independent precompiled component package fixture

Proves the package-boundary half of TSX-21 for PR3 (ADR-0186): a REAL component
package tarball, installed into a FRESH app outside the repository, and
qualified by TWO separate consumers:

- **the stock consumer story** (`app/` + `run-stock-consumer.ts`, A18-04 I2/I6):
  a plain Router application — page route, island composing the packaged
  component — built and dev-served from the packed tarballs through the Router's
  own package discovery/validation. It carries **no host adapter file and no
  workspace alias**: that is the delivery a real consumer follows.
- **the independent harness** (`run-consumer.ts` + `harness/`): owns the
  producer-built tarball, the phase workload and the host-contract simulator, so
  the compiler and the shared validator are qualified *without trusting the
  Router*. This half is evidence machinery, not a consumer requirement.

The package is produced by the SUPPORTED producer entry
(`@openelement/compiler/package`, ADR-0187) from the authored `leaf-kit/`
inputs; the fixture wrapper only keeps the `npm pack` step and the tarball
content guard. The harness qualifies the ACCEPTED package-boundary contract
(ADR-0186 §2.3) end to end: SSR -> claim -> mount -> update -> dispose in
Chromium, including claim-then-update on the claimed projection and
disconnect/reconnect retention (rows C3-16/C3-17), plus the C3 mismatch matrix
(each row on a mutated installed copy in a fresh process, green control first
and nothing emitted on failure), the hardened frozen-entry shape rows
C3-18…C3-24, the loop-head compatible control C3-25 (25 C3 rows total), and the
C4 TSX-21 row (all phases with runtime probe cleanup counts, engine honesty, C3
negatives by reference).

## Layout

| Path | Role |
| --- | --- |
| `leaf-kit/package.json` | the AUTHORED build input: `exports` map is the component identity rule (ADR-0187) |
| `leaf-kit/tsconfig.json` | the author config the declaration emit honors |
| `leaf-kit/src/` | authored typed recipe modules (`Leaf`, `Badge`) plus their side-effect `.css` sheets |
| `build-fixture.ts` | calls `buildComponentPackage({ root: leaf-kit, outDir })` (the supported producer entry, ADR-0187) and `npm pack`s the staged tarball |
| `app/` | the STOCK consumer app: `vite.config.ts` mounts `openElement()` from `@openelement/router/vite`; `routes/index.tsx` hosts the LIGHT island `islands/stock-card.tsx` (composes `@acme/leaf-kit/leaf` by JSX) and the non-composing local island `islands/local-card.tsx` (its own `local-card.css`); `routes/shadow.tsx` hosts the CLIENT-ONLY shadow island `islands/stock-shadow.tsx` (composes `@acme/leaf-kit/badge`). No library TSX ships, no adapter, no alias |
| `harness/app/` | the INDEPENDENT harness's own app workload: its island plus the SSR/client/phase entries and the declaration type-check; materialized into the temp app only by `run-consumer.ts` |
| `harness/host-contract.js` | the harness-owned HOST-CONTRACT SIMULATOR: package I/O + the shared compiler validator + style resolution (ADR-0186 §2.3). Not a consumer requirement — it exists so the compiler/validator proof does not trust the Router |
| `run-consumer.ts` | the independent harness: install, green builds, tsc, all browser phases, the C3 rows, evidence JSON |
| `run-stock-consumer.ts` | the stock consumer harness: install, green build, declared-entry row, fail-closed matrix and dev rows through the installed Router CLI |
| `stock-consumer-support.ts` | the fresh-app/build/mutation plumbing the two stock row sets share (evidence bookkeeping, tarball app, installed-copy mutators) |
| `stock-style-delivery.ts` | the A18-04 I3 delivery row set over the same fresh app: light `@scope` asset + one document link, client-only shadow adoption, local non-regression, coded refusals (escape/refusal/unused), Chromium before/after claim, dev resources |

## Run

```sh
node tests/fixtures/abi-package/run-consumer.ts
node tests/fixtures/abi-package/run-stock-consumer.ts
```

Requires the release tarballs for `@openelement/element`,
`@openelement/protocol`, `@openelement/compiler` (and `@openelement/router` for
the stock harness) to be packed (and newer than `HEAD`) in `packages/*/`; the
harnesses fail loudly otherwise — run `pnpm --dir tools/release run pack:dry-run`
first. Both create a temp app under the OS temp dir from `file:` tarballs and
remove it on success (`--keep` retains it; `--evidence <path>` redirects the
JSON).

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
