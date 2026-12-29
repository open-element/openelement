# ADR-0177: Artifact-resolution subpaths under `internal/` (named deviation)

- Status: ACCEPTED; **AMENDED** 2026-11-20 (the third internal subpath named)
  and 2026-11-28 (`./internal/compiled/runtime` retired with its target module —
  see the amendment at the end)
- Date: 2026-11-14
- Owner authorization: 2026-11-14 session ruling (all recommendations accepted;
  no alias, single source of truth, no JSR or second runtime requirement (ADR-0161), full P1–P8 compliance).
  This ADR is the first written carrier of that ruling.
- Related: [ADR-0152](./ADR-0152-product-router-and-alpha-convergence.md), [ADR-0174](./ADR-0174-generated-code-runtime-and-compatibility.md), [ADR-0205](./ADR-0205-beta3-three-package-topology.md)

## Context

`packages/element/package.json`:16-17 publishes two export subpaths:

```
"./internal/compiled/generated-element/shell": "./src/internal/compiled/generated-element/shell.ts",
"./internal/compiled/runtime": "./src/internal/compiled/runtime.ts",
```

They are **emitted-code import targets, not author API**. The compiler writes
these specifiers into a generated module so a packed consumer can resolve them
through standard package `exports`, with no build alias and no workspace alias.
`docs/architecture/m09-1-emitter.md`:246-249 records the reason — "without the
subpath no generated module can be built from the tarball" — and :251 states
"Both subpaths are public and their names say 'internal'".

The public-package boundary rule says that public package entries expose
deliberate facade modules and **never name an `internal/` module**. The current
three-package topology and the author-facing entry list live in
[ADR-0205](./ADR-0205-beta3-three-package-topology.md),
[beta3-capability-migration.md](../architecture/beta3-capability-migration.md)
and `docs/release/public-interface-snapshot.json`. The public snapshot covers
only author entries; internal artifact-resolution subpaths are tracked
separately in `docs/release/internal-abi-snapshot.json`, whose
`tools/repo/check-public-interface-snapshot.ts` check has no naming assertion
for `internal/` and leaves the gate policy unchanged. At the time of this
deviation the internal subpaths carried their own `publicSymbols` entries in
the snapshot and `gate:source` stayed green.

`design-principles.md`:16-19 makes "comply or explain" the working rule: a
deviation must be **named in the commit message or ADR, citing the principle it
trades against**; "an unnamed deviation is a defect and is reverted". The
introducing change set `3d4992859` (PR #1782, M09-1b) contains explanatory text
at `:61-73` about the API-reference generator skipping `internal/` subpaths by
convention and carrying "no stability promise", but it does not cite the
public-entry rule or any P1–P8 principle, and it gives no written retirement condition. The
preceding shell slice `735749b1c`:72-75 says "This is a release boundary, not a
gate exemption or a runtime allowlist". The repository does use the naming
mechanism elsewhere (`1e1bcd759`, `ca4671c75` carry "NAMED DEVIATION (P7/P5/P8)"),
so the mechanism exists; it was not applied here.

## Decision

This record names the deviation. **No exemption is granted and the public
facade rule remains in force throughout.** The public-entry rule is not edited, and
`packages/element/package.json`:16-17 (`exports`) is unchanged — the public
surface is neither widened nor renamed. This is a time-limited, evidence-gated
deviation, not a stability promise.

The deviation is traded against:

- **P1 / public-entry rule** — an author-facing entry names an `internal/` module. The reason is
  that the generated module is a *compiler artifact*: the consumer never writes
  this specifier, and the alternative (a build alias or a hand-maintained
  allowlist) would create a second resolution mechanism, which P6 forbids.
- **P2** — the new runtime surface still needs an ADR and byte attribution in the
  full reachable page closure (`ADR-0174`:42-50, :118-119, :127-128). That
  measurement is **not** delivered by this record; it remains an open obligation
  (`ADR-0174`:12-13 says size attribution is NOT RUN).
- **P5 / P6 / P8** — the deviation carries one written retirement condition,
  owned by this record. The package manifest and checks reflect that decision.

### Written retirement condition

Both `/internal/*` export subpaths retire — deleted from
`packages/element/package.json` `exports` and removed from
`docs/release/internal-abi-snapshot.json` in the same commit — when
`tools/release/check-package-graph.ts` reports zero importers outside
`packages/element`, `tools/repo/check-esm-boundary.ts` reports no
external resolution of either specifier, and the internal ABI snapshot records
zero symbols behind either subpath, with `gate:release` and `gate:packed`
green at that one SHA; the public-entry rule remains in force throughout and no fixed
version, date or exemption is granted.

The condition is a predicate on existing gate outputs at one reproducible SHA.
It deliberately does not treat the prior nominal gate list as a verdict: the
naming-boundary assertion does not exist there today.

### Gates to be verified when the condition is claimed

| Gate | What it proves |
| --- | --- |
| `tools/repo/check-public-interface-snapshot.ts` (`tools/repo/check-public-interface-snapshot.ts`) | only that `exports` and both snapshots agree; at retirement, that the internal ABI snapshot has zero symbols behind both subpaths. It cannot alone decide public-entry-rule compliance. |
| `tools/release/check-package-graph.ts` (`tools/release/check-package-graph.ts`) + `tools/repo/check-esm-boundary.ts` + `export-files:check` | zero importers / zero external resolution in the packed tarball and module graph — the only decidable source of that predicate. |
| `tools/release/check-package-artifacts.ts --prepacked` + `gate:packed` + `@openelement/tools-repo#gate:release` | both green at the same SHA, per the [Runtime qualification](../architecture/compiler-and-element-runtime.md#qualification). Browser coverage still requires its own result. |

Adding a naming-boundary assertion to `check-public-interface-snapshot.ts` would
be a **gate-policy change**, and this record does not make it. The risk register
leaves it unassigned rather than owner-ruled: R14 (`execution-plan`:283,
"documentation drift between canonical docs and ADRs") records
`Blocking gate = —` and `Owner decision? = No`, so the plan authorizes no
blocking assertion there and assigns the decision to no one. The gap is
therefore recorded as **unassigned**, not queued as an owner candidate — no one
is waiting on an owner ruling to close it, and saying otherwise would invent a
queue that does not exist.

## Consequences

- `packages/element/package.json`:5 `"//"` annotation gains a derived pointer to
  this record; the `exports` map is untouched. This follows the existing pattern
  for the earlier retired entry variants (preserved in Git history), whose
  written retirement conditions are the compliant precedent. That annotation
  previously covered only those three subpaths.
- `docs/adr/README.md` gains one entry; `adr-index:check` covers it in
  `gate:source`.
- This record creates no version, tag, publication, public API freeze or release
  claim, and no P5 evidence or milestone exit.
- P7 review gate: (1) platform = the package `exports` map and the module graph,
  not a new registry; (2) compile-time only, no product code; (3) no runtime or
   server-contract change; (4) precedent = the earlier retired-subpath written retirement
  conditions, with the deliberate difference that these subpaths are
  emitted-code import targets rather than author-facing entry variants.

## Amendment (2026-11-20): the third `/internal/*` subpath, `./internal/compiled/leaf-runtime`

### The third subpath and why it is internal

`packages/element/package.json` publishes a third internal artifact-resolution
subpath alongside the two above:

```
"./internal/compiled/leaf-runtime": "./src/internal/compiled/leaf-runtime.ts",
```

It is the **generated-leaf runtime entry** (M11-3). The compiled-leaf modules the
compiler emits (mount/claim/SSR factories) import their primitives from here
instead of from the `internal/compiled/runtime` facade. The reason is the facade's
reach: it re-exports `serializeToHtml`, `createFreshDom`, `hydrateExistingDom` and
their kernels, so a generated island chunk that imported the facade pulled the
whole generic executor into its chunk (measured at M10-P1: one 64-module
`element-runtime-<hash>.js` holding both the generated-element shell and the six
executor endpoints, reachable from every island). The generated lane never calls
those endpoints, so the entry is a **closed set, not a convenience index**: every
symbol resolves to a leaf-safe module (`values`, `markers`, `claim-invariants`,
`recipe`, `instance-ledger`, `static-sibling-ranges`, `list-key`, `bindings`,
`observability`, `signal/*`), and importing from `program-kernel.ts` — even just
to re-export `removeNodes` — would put the executor back in the graph, which is
exactly the defect the entry removes.

It is `internal` rather than public for the same reason as the two subpaths above:
it is an emitted-code import target the consumer never writes, its resolution has
to go through standard package `exports` with no build alias, and it names an
`internal/` module directly — so it is a **named deviation from the public-entry rule**, not
a deliberate facade. That last clause is what separates it from the two new
   public subpaths this change published (`./lifecycle`, `./document-services`,
   later consolidated into the root author surface in Beta 3): those were facade
   modules whose targets lived outside `internal/`; this one is the deviation,
   and this record stays its single owner.

The Decision's sentence "`packages/element/package.json`:16-17 (`exports`) is
unchanged — the public surface is neither widened nor renamed" described that
change set, not a standing freeze. This PR widens the exports map with three
   subpaths, each authorized by its own record: this amendment for
   `./internal/compiled/leaf-runtime`, and the 2026-11-20 amendment for the
   two public ones.

### P7 (short form)

1. **Platform.** The package `exports` map and the module graph — the same
   platform as the two subpaths above, not a new registry.
2. **Compile-time cost.** None at runtime: the entry is a closed re-export set,
   and its only consumer is emitted code. The cost is bare attribution
   (`ADR-0174`:42-50, :118-119), which stays an open obligation exactly as the
   Context records for the other two.
3. **Runtime / server contract.** No runtime or server-contract change; the
   closed set *removes* a module edge and adds none.
4. **Prior art and deliberate difference.** Precedent = the two subpaths of this
   record and the earlier retired-subpath written retirement conditions. The deliberate
   difference is that this is a closed emitted-code leaf set whose whole value is
   the absence of the executor edge: a "convenience index" reading would recreate
   the measured defect, so the closed-set rule is part of the decision, not a
   style note.

### Later reading of the retirement condition: three subpaths, one owner

The Decision's retirement condition says "Both `/internal/*` export subpaths
retire … either specifier … either subpath". The later reading is: **all three
internal artifact-resolution subpaths are covered by the ONE written retirement
condition of this record**, applied per subpath — `graph:check` reports zero
importers outside `packages/element`, `esm:boundary-check` reports no external
resolution, the internal ABI snapshot records zero symbols behind the subpath,
and `gate:release` + `gate:packed` are green at that one SHA; the public-entry
rule remains in force throughout and no fixed version, date or exemption is
granted.

This record remains the **single record owner** of the internal-subpath deviation
and of that condition. The separate public-subpath conditions are separate events
for separate surfaces and do not own this deviation.

The package manifest lists the exported subpaths. This ADR defines which
internal entries generated artifacts may resolve. The count changed as the
leaf runtime was added and the shared runtime was later retired.

## Amendment (2026-11-28): `./internal/compiled/runtime` retires with its target module

Append-only amendment. Owner-directed 2026-11-28 in session as part of the
three-PR Alpha17 delivery; the written carrier for the public-surface half is
preserved in Git history. The Context, Decision and both earlier amendments stay
as written; this section records one covered subpath leaving the set.

What changed: `packages/element/package.json` no longer publishes
`./internal/compiled/runtime`; `packages/element/src/internal/compiled/runtime.ts`
is deleted together with the generic executor it re-exported (commit
`681b5e3ce`). Emitted code now resolves its leaf helpers through the closed
`./internal/compiled/leaf-runtime` set named by the 2026-11-20 amendment, and
the element shell through `./internal/compiled/generated-element/shell`;
`packages/compiler/src/internal/compiler/semantic-ir/generated-leaf/generate.ts`
names the leaf specifier the emitted module imports.

Which predicate is claimed: **none of this record's multi-clause gate predicate
is presented as the authority for this removal.** The predicate was written to
retire a *published subpath while its module still exists* — zero importers
outside `packages/element`, no external resolution, zero snapshot
`publicSymbols` behind the subpath, `gate:release` + `gate:packed` green at one
SHA. Here the target module itself was deleted, so no `exports` entry can
resolve and the snapshot records nothing behind the specifier. That is a
stronger event than removing an unused alias; it is not a claim about
`graph:check` / `esm:boundary-check` output at one SHA, and this record asserts
no release-lane qualification. Alpha permits the break; the
artifact-resolution subpaths carried no stability promise.

Later reading of the covered set: two internal artifact-resolution subpaths
remain — `./internal/compiled/generated-element/shell` and
`./internal/compiled/leaf-runtime` — and the ONE written retirement condition
of this record still covers them, applied per subpath, with this record as the
single owner. The retired `./internal/compiled/runtime` is not replaced by a
fourth name: its shared helpers moved to the closed leaf set or the shell
(2026-11-20 amendment), or were deleted with the executor.

Derived pointer and governance: the `packages/element/package.json` `//`
annotation that this record described as a derived pointer at `:5` of the then
file was removed in the same change set, alongside the annotations for
`./client-only`, `./no-blocks` and `./base` whose exports were retired. The
governance reading: it was a derived pointer, not an owner, so its deletion
changes no authority — this record's decision, the public-entry-rule deviation naming
and the retirement condition above remain in force and are now carried by this
document alone. Consequence recorded for a later change: the two surviving
internal subpaths currently have no in-package pointer annotation; restoring one
belongs in a change that already touches that manifest and creates no second
owner. The public-entry rule remains in force throughout; the retirement narrows the
deviation, it grants no exemption.
