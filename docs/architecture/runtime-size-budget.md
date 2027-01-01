# Runtime size budget

This document freezes the production island closure measurement for B4-05
(runtime slicing and the island budget gate). The gate is executable:
`tools/repo/check-island-budget.ts` compiles the four canonical fixtures through
the released generated-element emitter, runs a production Vite/Rolldown build,
and fails when a fixture grows past its explicit gzip-9 ceiling or when a
capability module crosses into a closure where it does not belong.

The 5–6 KB target is a **per-file gzip-9 closure budget** for the basic
interactive islands. Per-file bytes are what the browser receives for each
emitted chunk, and the Router build ledger uses the same accounting. Merged
gzip of the concatenated closure is reported alongside for context; the
primary gate is the per-file sum because each chunk is served and compressed
separately.

## Frozen measurement protocol

- Fixtures are compiled with
  `compileGeneratedElementCrossModuleIfAdmitted(source, file, { site: { tag, root }, componentModules: null, clientBundle: true })`.
  The compiler therefore takes the production `compactDom` / direct-driver /
  SSR-free client paths exercised by the Router client build.
- Bundling uses Vite 8 / Rolldown with `minify: 'oxc'`, hidden source maps and
  ESM output. The production defines are `OE_RUNTIME_MESSAGES=false` and
  `OE_RUNTIME_PROBE=false`; `OE_DOCUMENT_CLIENT_BUILD` is a transform define.
  No development diagnostics, probes, telemetry console output, shell class,
  form, context, theme, scraped-style delivery or keyed-list runtime is loaded
  unless the fixture uses it.
- Chunk splitting mirrors the Router client build groups: `element-bootstrap`
  (Vite's dynamic-import preload helper plus the pre-upgrade replay hook),
  `element-claim-pass`, `element-runtime` (the shared Element runtime with the
  Router's per-feature exclusions, so claim recovery stays lazy and
  `each-reconcile` stays with keyed-list islands), and `shared-contracts`
  (`@openelement/protocol` errors/part-program). Generated islands depend on
  those shared chunks exactly as they do in a real multi-island app.
- The **static closure** is the entry chunk plus every transitive static import.
  Dynamic chunks are excluded from the closure total. The `claim-recovery`
  module must be emitted as a dynamic chunk and must not appear in the static
  closure.
- The gate metric is the sum of `gzip -9` bytes over the emitted files in the
  static closure (`closureGzipBytes`). `mergedGzipBytes` (gzip-9 of the
  concatenated closure code) is reported in `--json` / `--report` output for
  comparison with the older beta-3 shape.
- The baseline in the table below was measured with the same fixture sources,
  bundler version, defines, chunk groups and gzip protocol against the last
  commit before this slice (HEAD compiler and runtime, including the old
  generated-element shell and direct drivers).

### Fixtures

| Fixture | Root | Shape | Expected production factory |
| --- | --- | --- | --- |
| `light-counter` | light | signal counter, click write, text slot, `ref` handle + focus | `createDirectLightClient` |
| `shadow-dsd-scaffolder` | shadow | signal + computed validation, `onInput` write, conditional alert branch | `createDirectShadowClientLean` |
| `form-control` | shadow | `formAssociated`, scalar properties (`value`, `label`) and a local signal | `createGeneratedElementClassWithFeatures` |
| `list-todo` | light | signal array, keyed `.map`, add button and event handler | `createDirectLightClient` |

The two basic islands are intentionally property-free so property coercion,
reflection, form internals and tracked-props plumbing must not enter their
closures. The form and list fixtures keep their feature runtimes and are
reported separately rather than held under the 6 KB basic-island target.

## Results

Measured under the frozen protocol (raw bytes; gzip-9 bytes summing emitted
static files; merged gzip informational):

| Fixture | Before raw | Before per-file gzip | Before merged | After raw | After per-file gzip | After merged | Ceiling |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `light-counter` | 26,769 | 10,120 | 9,654 | 13,632 | **5,779** | 5,443 | 5,900 |
| `shadow-dsd-scaffolder` | 22,265 | 9,030 | 8,327 | 14,057 | **5,973** | 5,607 | 6,000 |
| `form-control` | 39,743 | 14,272 | 13,783 | 38,907 | 14,011 | 13,518 | 14,100 |
| `list-todo` | 35,072 | 13,222 | 12,556 | 22,519 | 9,034 | 8,480 | 9,100 |

The basic light and shadow islands are now below **6.0 KB gzip** under the
per-file closure metric (and lower still when concatenated, as shown by the
merged column). Compared with the pre-slice baseline, `light-counter` drops
13,137 raw bytes and 4,341 static gzip bytes; `shadow-dsd-scaffolder` drops
8,208 raw bytes and 3,057 static gzip bytes. `list-todo` drops 12,553 raw bytes
and 4,188 gzip bytes because the direct leaf path replaces the generic shell
and no longer pulls form/context/theme/props code; `form-control` drops 836 raw
bytes as the shared runtime was compacted while keeping its form runtime.

### Chunk shape and lazy recovery

| Fixture | Bootstrap | Shared runtime | Island entry | Static closure per-file gzip | Lazy `claim-recovery` |
| --- | ---: | ---: | ---: | ---: | ---: |
| `light-counter` | 710 B | 4,253 B | 816 B | 5,779 B | 4,288 raw / 1,824 gzip |
| `shadow-dsd-scaffolder` | 710 B | 4,372 B | 891 B | 5,973 B | 4,288 raw / 1,824 gzip |
| `form-control` | 726 B | 12,059 B | 1,072 B | 14,011 B | 4,288 raw / 1,825 gzip |
| `list-todo` | 710 B | 5,227 B | 3,097 B | 9,034 B | 4,288 raw / 1,821 gzip |

`claim-recovery` is always a separate dynamic chunk (4,288 raw / ~1.8 KB gzip)
loaded only after a recoverable initial mid-position claim mismatch. It never
contributes to the static ceiling. The bootstrap chunk contains Vite's dynamic
import preload helper plus the pre-upgrade replay hook; the helper is emitted
for the lazy recovery import and is part of every closure (about 0.7 KB gzip of
fixed bootstrap cost). The raw size of `form-control` and `list-todo` includes
their on-demand feature modules (`form.ts`, `shell-scalar-properties.ts`,
`each-reconcile.ts`, `list-key.ts`, etc.); those modules stay out of the basic
island closures.

### Where the remaining bytes are (after slice)

Top module attributions from the emitted source map (raw bytes; standalone
slice gzip in the report is diagnostic and not additive because the chunk is
compressed as one stream):

| Module | `light-counter` | `shadow-dsd-scaffolder` | Role |
| --- | ---: | ---: | --- |
| `@preact/signals-core` | 4,487 | 4,521 | chartered reactive engine (fixed floor) |
| `direct-leaf-driver.ts` | 2,241 | 2,755 | property-free direct client: lifecycle, root resolution, lazy recovery handoff |
| generated island module | 1,401 | 1,459 | mount/claim for the fixture |
| bootstrap (`preload-helper` + replay hook) | 1,253 | 1,253 | lazy import helper + pre-upgrade replay hook |
| `dom-write.ts` | 1,071 | 961 | template mount, claim primitives, shared condition controller |
| `scope-core.ts` | 792 | 793 | tree-shaped lifetime owner (no AbortController unless requested) |
| `@openelement/protocol/errors` | 769 | 769 | shared `OpenElementError` + error codes |
| `core/errors.ts` | 323 | 323 | recovery telemetry bridge (shared runtime chunk) |
| `claim-invariants.ts` | 318 | 106 | claim mismatch construction / light-root guard |
| `preact-engine.ts` | 142 | 284 | branded signal/computed adapter |
| `claim-markers.ts` | 116 | 163 | fixed marker assertions |
| `bindings.ts` / `core/subscribe.ts` | 124 / 94 | 124 / 93 | signal write subscription plumbing |
| `values.ts` / `part-program` / `signal` | 100 / 71 / 36 | 58 / 53 / 35 | coercions and shared contracts |

The remaining shared floor is dominated by the chartered signals engine, the
Bootstrap preload helper, error construction and the direct driver. The shadow
island's incremental cost over the light island is its root-failure resolver,
the computed adapter, fixed condition-marker checks, and its generated
conditional branch/claim code.

The light and shadow closures are 27–121 bytes below their ceilings. A new
shared runtime feature or a longer generated fixture will trip the gate; the
next budget work should target the direct-driver root/recovery path, the
condition controller, or the preload-helper boundary without changing the
claims/recovery fail-closed behavior.

## Gate and invariants

Run `node tools/repo/check-island-budget.ts` (add `--json`, `--breakdown` or
`--report <path>` for diagnosis). It exits non-zero when:

- a fixture exceeds its explicit gzip-9 ceiling (table above);
- a required module is missing from the static closure: the basic fixtures
  require `direct-leaf-driver.ts`; `form-control` requires `form.ts`,
  `shell-internals.ts` and `shell-scalar-properties.ts`; `list-todo` requires
  `each-reconcile.ts`;
- a forbidden module enters a closure: the direct leaf fixtures forbid
  `shell-class.ts`, `shell-internals.ts`, `form.ts`, `context.ts`,
  `direct-styles.ts`, `open-element-theme.ts`, `open-element-styles.ts` and
  `each-reconcile.ts`; the shadow fixture additionally forbids
  `style-link-tags.ts` (the simple shadow claim skips the marked-style prefix
  walk only on the production direct path, while dev and composed/style-bearing
  modules retain it);
- `claim-recovery.ts` enters the static closure or its lazy chunk disappears.

The generated-module assertions in the compiler/element suites further pin the
claim wire, source maps, recovery behavior (lazy only for recoverable
mid-position initial mismatches; root, extra-node, reconnect and nested cases
fail closed) and the direct-driver/runtime boundaries.
