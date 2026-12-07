# C2/C3/C4 — independent precompiled component package fixture

Proves the package-boundary half of TSX-21 for PR3 (ADR-0186): a REAL component
package tarball, installed into a FRESH app outside the repository, and
qualified by TWO separate consumers:

- **the stock consumer story** (`app/` + `run-stock-consumer.ts`, A18-04
  I2/I3/I4/I5/I6): a plain Router application — page route, islands composing
  the packaged component — installed from the packed tarballs and built,
  dev-served, typechecked and browser-driven through the Router's own
  discovery/validation pipeline. It carries **no host adapter file and no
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
| `app/` | the STOCK consumer app: `vite.config.ts` mounts `openElement()` from `@openelement/router/vite`; `routes/index.tsx` hosts the LIGHT island `islands/stock-card.tsx` (composes `@acme/leaf-kit/leaf` by JSX) and the non-composing local island `islands/local-card.tsx` (its own `local-card.css`); `routes/live.tsx` hosts TWO instances of the composing lifecycle island `islands/stock-live.tsx` (signal + declared host property + its own `stock-live.css` — the GH #1847 shape); `routes/shadow.tsx` hosts TWO instances of the CLIENT-ONLY shadow island `islands/stock-shadow.tsx` (composes `@acme/leaf-kit/badge`, signal + its own `stock-shadow.css`); `routes/host-attrs.tsx` hosts the GH #1846 probe island `islands/stock-flag.tsx` (`flag-on={true}`). No library TSX ships, no adapter, no alias. `app/tsconfig.json` is the consumer compile the I4 rows run against the INSTALLED package |
| `harness/app/` | the INDEPENDENT harness's own app workload: its island plus the SSR/client/phase entries and the declaration type-check; materialized into the temp app only by `run-consumer.ts` |
| `harness/host-contract.js` | the harness-owned HOST-CONTRACT SIMULATOR: package I/O + the shared compiler validator + style resolution (ADR-0186 §2.3). Not a consumer requirement — it exists so the compiler/validator proof does not trust the Router |
| `run-consumer.ts` | the independent harness: install, green builds, tsc, all browser phases, the C3 rows, evidence JSON |
| `run-stock-consumer.ts` | the stock consumer harness: install, green build, declared-entry row, fail-closed matrix and dev rows through the installed Router CLI |
| `stock-consumer-support.ts` | the fresh-app/build/mutation plumbing the two stock row sets share (evidence bookkeeping, tarball app, installed-copy mutators) |
| `stock-style-delivery.ts` | the A18-04 I3 delivery row set over the same fresh app: light `@scope` asset + one document link, client-only shadow adoption, local non-regression, coded refusals (escape/refusal/unused), Chromium before/after claim, dev resources |
| `stock-shadow-ssr.ts` | packed assets on real generated open and closed Shadow DOM hosts, canonical DSD link order, Chromium styling before upgrade and node reuse on claim, dev resources, and coded refusal when the compiler emits no host |
| `stock-declarations.ts` | the A18-04 I4 declaration row set over the same installed app: `tsc --noEmit` consumes the producer-emitted `.d.ts` through the published entry, wrong props fail the consumer compile (`TS2322`), a missing declaration fails closed (`TS7016`) |
| `stock-browser-lifecycle.ts` | the A18-04 I5 three-engine row set (Chromium + Firefox + WebKit) over the SAME built app: SSR->claim->update->dispose for light and shadow roots, independent instances, disconnect/reconnect retention, claim-failure rollback, styles before/after activation (#1847 shape) and the #1846 host-attribute regression |

## I4 — the packaged declaration surface on the stock path

A component package publishes TypeScript declarations beside every compiled
module. The producer (`buildComponentPackage`, ADR-0187) emits them from the
AUTHORED typed TSX (`leaf-kit/src/*.tsx` — never a hand-maintained
`declarations/` directory), validates that every published component subpath
carries its declaration, and the generated `package.json` resolves each
subpath through an `exports` `types` condition:

```json
"./leaf": { "types": "./dist/leaf.d.ts", "default": "./dist/leaf.js" }
```

The stock consumer app consumes exactly that surface — it imports
`@acme/leaf-kit/leaf` and writes `<Leaf label="hello" />`, never the library
source (no `.tsx` ships in the tarball). `app/tsconfig.json` is the consumer's
own compile: `moduleResolution: "bundler"` resolves the subpath through the
installed `exports` map, so `--listFiles` names
`node_modules/@acme/leaf-kit/dist/leaf.d.ts` as a program input. The I4 rows
assert this end to end:

- **positive** — `tsc --noEmit` exits 0 over the installed app and the program
  lists both packaged declarations;
- **wrong props** — `<Leaf label={42} />` fails the SAME compile with
  `TS2322` (the packaged `LeafProps.label` drives the error), and the restored
  source compiles again;
- **missing declaration** — deleting `dist/leaf.d.ts` from the installed copy
  fails the compile with `TS7016` instead of silently degrading the component
  to `any`.

The rows run in `run-stock-consumer.ts` after the green build, over the SAME
temp app; the repo's standing fixture typecheck keeps its documented
`abi-package/app` waiver because the tarball dependencies only exist in that
materialized temp app.

## I5 — three-engine stock-path lifecycle

`stock-browser-lifecycle.ts` drives the SAME fresh installed app (the one built
by `assertGreenBuild`, no harness phase entry, no deep import) in Chromium,
Firefox and WebKit and records one row set per engine. A browser that is not
installed records `UNRUN` for that engine (never a pass); on this machine all
three ran. Per engine:

- **SSR -> claim**: with the island bootstrap blocked the page renders the
  authored SSR bytes; after activation the light island adopts that markup in
  place and seeds its declared host property from the serialized attribute.
- **update**: the island's own signal control updates the PACKAGED component in
  place — one characterData write, no child list rewrite, stable node identity
  — and the independent second instance is untouched.
- **disconnect/reconnect**: the second instance advances its signal, is
  detached (no writes while detached), has its host property written while
  detached, and on re-insert applies that write to the SAME retained nodes with
  its instance state intact.
- **dispose**: `element.dispose()` removes the owned region; a later connect
  mounts a fresh instance (dispose is not disconnect).
- **claim-failure rollback**: a served document whose packaged-component SSR
  boundary markers disagree with the authored template fails the claim with the
  coded `OEIR_LEAF_CLAIM_MISMATCH`; the borrowed DOM stays intact, the unclaimed
  tree takes no live writes, and a clean reload claims again.
- **styles before/after activation**: the composited PACKAGE sheet and the
  COMPOSING island's OWN authored sheet (GH #1847 shape — a composing light
  island's declared `styles` must never be silently dropped) both apply to the
  SSR markup before claim and remain applied after.
- **client-only shadow root**: the packaged `Badge` sheet and the island's own
  sheet are both adopted into the shadow root (two `adoptedStyleSheets`, package
  styles computed), update is instance-local, and teardown releases the region
  and sheets before a remount adopts them again.
- **GH #1846**: a server page hosting `<stock-flag flag-on={true}>` renders the
  TRUE state in the SSR bytes and keeps it through the claim (the raw boolean
  wire is seeded, never silently defaulted).

The rows are part of the same `component-abi:stock-consumer:check` harness the
release gate already runs; no separate gate row is added.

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
