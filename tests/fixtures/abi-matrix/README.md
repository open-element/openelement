# ABI compatibility matrix (A18-05, #1837)

The `-a20` artifact IDs are stable identifiers. Read the candidate version from
`candidate.targetVersion` in `abi-matrix.lock.json`. A full version bump updates
the candidate pins, archive names and mismatch expectations together.

Four real compatibility cells prove the **exact-version** component-ABI contract
end to end. No achievable combination is fabricated, no ABI v2 and no N−1 window
is promised: the matrix demonstrates that a compiled component package is
consumed only by the `@openelement/element` runtime it was built against, and that
a cross-version pairing is refused at build time with a coded diagnostic instead
of failing later in the browser.

| compiled package | Alpha18 element                   | candidate element                 |
| ---------------- | --------------------------------- | --------------------------------- |
| Alpha18          | **green** — builds and renders    | fail closed (`_RUNTIME_MISMATCH`) |
| candidate        | fail closed (`_RUNTIME_MISMATCH`) | **green** — builds and renders    |

Each cell installs verified `file:` tarballs into a fresh app outside the
repository and proves the refusal/acceptance twice:

1. the **independent compiler validator/witness** path — the shipped
   `validateComponentPackage`/`witnessComponentEntry` called directly by this
   driver, never through the Router;
2. the **stock Router build** path — the product itself.

A matching cell must emit the build and render the packaged component
(`<p class="leaf">`, the client bundle carries the packaged module). A
cross-version cell must exit non-zero with
`OEIR_COMPONENT_PACKAGE_RUNTIME_MISMATCH`, name the expected and actual runtime
versions, and emit nothing (`dist/` absent).

## Version semantics reported independently

The three numbers are separate checks (ADR-0186 D-6); the evidence JSON reports
each cell's `schema` / `abi` / `runtime` rows separately:

| number            | constant                                       | semantics                                                                                                                                           |
| ----------------- | ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| `schemaVersion`   | `COMPONENT_MANIFEST_SCHEMA_VERSION` (protocol) | `componentManifest` document-format generation; matched exactly.                                                                                    |
| `abiVersion`      | `COMPONENT_ABI_VERSION` (protocol)             | Emitted frozen entry/phase contract generation (mount/claim/ssr + source); matched exactly. A new phase is a new generation, not an additive field. |
| `runtime.version` | exact `@openelement/element` version           | The runtime the compiled bytes were built against; matched exactly against the version the consumer resolves. No range.                             |

Both generations in this matrix carry schema v1 and ABI v1; only the runtime pin
differs between Alpha18 and the candidate. That is why the cross-version
cells fail on the runtime row while their witness row still passes — the
artifacts are well-formed; the pairing is not supported.

## Artifacts: no committed binaries

[`abi-matrix.lock.json`](./abi-matrix.lock.json) defines the artifact policy and
exact versions. Each cell uses the toolchain matching its runtime.

| artifact                                                | source                                                                                                                                               | pinned by                                                           |
| ------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| `element-a18`, `toolchain-a18`                          | npm registry, Element, protocol, compiler and Router at `1.0.0-alpha.18`                                                                             | `dist.integrity` (sha512) **and** sha256 in `abi-matrix.lock.json`  |
| `component-package-a18`                                 | generated from the pinned Alpha18 published tree `4c9d1c300072` (reachable on `origin/main`) with the `@openelement/compiler/package` producer entry | output sha256 in the lock                                           |
| `element-a20`, `toolchain-a20`, `component-package-a20` | built from the candidate tree under test                                                                                                             | sha256 recorded per run in the cache manifest and the evidence JSON |

The candidate side is built in a **detached temporary worktree** that reproduces the
candidate tree (committed `HEAD` plus every uncommitted tracked change and
untracked non-ignored file), so the matrix qualifies the developer's working
tree. The source version must match the lock's candidate target before
any cache lookup or build. The replay preserves symbolic link targets verbatim
and skips opaque nested repositories. It checks the reconstructed overlay
against the selected cache key before installing dependencies. If a file
changed between those steps, rerun the matrix with stable inputs.

Artifacts live in the git-ignored `.cache/` (restored in CI with
`actions/cache`) and every file is sha256-verified fail-closed before use:

- a cached file that disagrees with the cache manifest is **tampered** — the run
  fails closed and never silently re-downloads over it;
- a generated/downloaded file that disagrees with a **lock-pinned sha256** fails
  closed (re-pin deliberately, in a commit that shows the new hash);
- a complete same-key cache entry is verified byte-for-byte against the
  manifest hash before use. An online run regenerates a partial entry and
  records fresh hashes. These hashes document the candidate build without
  proving that repeated builds produce identical bytes.
- an offline run with a partial cache fails closed — it never passes.

## Usage

```sh
# Populate/verify the cache only.
node tests/fixtures/abi-matrix/fetch-artifacts.ts

# Run the four cells and write the evidence document.
node tests/fixtures/abi-matrix/run-matrix.ts \
  --evidence .tmp/component-abi-matrix-evidence.json

# Offline qualification from an existing artifact directory (identical checks).
node tests/fixtures/abi-matrix/run-matrix.ts --from-cache /path/to/cache

# Gate entry point (release descriptor, `retired-and-abi` phase).
pnpm --dir tools/repo run component-abi:matrix:check
```

Exit codes: `0` every cell passed, `1` an artifact/cell assertion failed, `2`
lock/usage error, `3` **UNRUN** (the registry, network, pinned commit or required
offline inputs are unavailable). UNRUN is never PASS: the gate goes red and the evidence
document records the reason. A compatibility claim is not made on a partial
environment.

The evidence document records the lock sha256, the three-version table, each
artifact's provenance/cache key/sha256, the candidate commit + uncommitted
overlay, and per cell: installed identities, the independently reported
schema/ABI/runtime rows, the witness/validator outcomes, the stock build result,
the observation and the rows that prove it.

## Files

- `abi-matrix.lock.json` — the reviewed data contract: artifact sources, pins,
  the three-version table, the claims (rows: no N−1 promise, no ABI v2), the
  candidate version check and the four cells with their expected outcomes.
- `lock.ts` — lock schema + validation + the expectation algebra (dependency-free).
- `cache.ts` — content-addressed, hash-verified fail-closed cache.
- `fetch-artifacts.ts` — registry fetch, pinned-tree generation, candidate-tree
  build; `--from-cache`/`--offline` supported.
- `matrix-support.ts` — one cell: fresh app, install, validator/witness rows,
  stock build, assertions.
- `run-matrix.ts` — the four-cell orchestrator, evidence writer, UNRUN verdict.

The tools TypeScript project checks both ABI drivers. The generated consumer
apps use their own manifests and compiler settings.

Unit tests for the lock/cache/expectation contract live in
`tools/repo/component-abi-matrix.test.ts` (the `tools` vitest project); the four
end-to-end cells are the matrix task itself because they need the registry, the
pinned git history and real builds.
