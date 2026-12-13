---
status: active
topic: Author contract — TSX case catalogue
summary: Author-facing behavior and failure cases keyed to the original 30-case TSX design review.
---

# TSX author case catalogue

These cases describe behavior to observe when an affected shape is admitted.
They do not qualify every authored expression form or record a candidate test
verdict. Use the [author contract](./tsx-author-candidate-contract.md) and the
applicable compiler/runtime boundary to decide which phases and negative cases
to exercise. The [original case catalogue](https://github.com/open-element/openelement/blob/f79f6aee973cc16dde06cde51c1978f262477259/docs/architecture/tsx-author-candidate-contract-cases.md)
preserves the illustrative snippets, phase rows and historical open items.

| Case | Behavior to preserve |
| --- | --- |
| TSX-01 — roots and fragments | Admitted multiple roots retain document order. An empty projection still has an owner, and a matching claim adopts existing nodes. Unsupported return shapes fail at compile time. |
| TSX-02 — signals and computed | Signal writes refresh only dependent output. Setup runs once, and writes after disposal leave the released region and subscription graph untouched. |
| TSX-03 — props and destructuring | A tracked member read refreshes, while setup destructuring retains its snapshot. Object shorthand `{ count }` keeps its key and reads the live value. The compiler now flags writes to live destructured bindings such as `count++` or `({ count } = next)` at the binding. Earlier output could mutate the caller’s props. In an event callback, copy the value into a local variable before changing it, as in `let local = count; local++`. Nested object mutation such as `obj.value++` retains reference semantics. |
| TSX-04 — keyed replacement | Same owner, key and admitted type preserve private state, input value, DOM and current handlers. Deletion releases the region. A changed key creates a new entry. |
| TSX-05 — expression evaluation | An ordinary setup local evaluates once, an explicit computed derives reactively, a tracked JSX expression refreshes on dependency changes, and an event callback evaluates at dispatch. |
| TSX-06 — conditions and zero | A branch owns its inserted state and releases it on exit. Re-entry creates a fresh branch. Use the documented child-value rules for false, empty values and numeric zero. |
| TSX-07 — keyed movement | Reuse the keyed entry and its current input. Observe focus and selection subject to real platform movement. Duplicate keys fail closed. |
| TSX-08 — unkeyed positions | Identity follows the position. A reorder can change which data is presented by an existing instance. |
| TSX-09 — reusable JSX values | Each insertion of an admitted recipe creates independent state, ownership and cleanup. Lexical reads still see the values in the defining scope. |
| TSX-10 — repeated children | Each JSX children projection creates an independent subtree. Removing one preserves its sibling. Explicit callback calls keep ordinary JavaScript semantics. |
| TSX-11 — spread order and removal | Later attributes follow authored precedence. Removing a spread key clears the appropriate channel. Preserve getter ordering, event rules and the safety checks for URL and dangerous names. |
| TSX-12 — events, callbacks and refs | Listeners receive native events, callbacks run only when called, and ref attachment and cleanup follow the node lifecycle. SSR omits client-only bindings. |
| TSX-13 — context isolation | Resolve the nearest provider, including retained hostless owners. Preserve sibling isolation, the token's default and per-render server scope. Provider commits refresh live consumers. |
| TSX-14 — native lifecycle | The logical instance retains setup and state across reconnect, while connection callbacks and resources belong to each connection. Connection hooks follow the generated lifecycle, including the first-connection prologue before fresh projection. Platform callbacks and focus depend on actual moves. |
| TSX-15 — renderable values | Exercise admitted text and empty cases and the relevant located refusal for unsupported values. No implicit invocation or generic object-to-text fallback is part of this contract. |
| TSX-16 — collections | Exercise array-backed list sources. One-shot, infinite and additional iterable forms require explicit admission and ownership. |
| TSX-17 — server async | Full await settles the admitted server positions before HTML returns. The browser graph excludes server-only modules. Deferred delivery is a separate capability. |
| TSX-18 — claim fidelity | Matching parsed output preserves node identity, pre-activation input, focus and selection. Verify claims before writes and release resources on failure. Earlier activation writes can survive a later activation failure. |
| TSX-19 — error and cleanup | An admitted error hook captures its documented connection and update failures. Attempt every acquired cleanup and preserve the construction error on rollback. Ancestor boundary behavior has its own scope and does not follow from an element-scoped hook. |
| TSX-20 — custom-element interop | Exercise ordinary HTML and foreign consumers through declared native properties, events, slots, form behavior and shadow roots. Foreign internals are outside generated claim, and a declaration alone proves neither registration nor SSR. |
| TSX-21 — package consumer | Install tarballs in an independent application with declarations and relocatable styles. Test missing or incompatible ABI and runtime metadata and inspect the client graph for server code. In-build recipe coverage has separate scope. |
| TSX-22 — development and source locations | Map errors to authored TSX and release subscriptions when replacing an instance. Full HMR state preservation needs a separate policy. |
| TSX-23 — repeated insertion | Two insertions have two private state sets, owners, DOM ranges and cleanups. Updating one private state leaves the other alone. |
| TSX-24 — shared signal | One write to a shared captured signal updates both projections. Disposing one leaves the sibling subscribed. Claim establishes each expected subscription once. |
| TSX-25 — deferred insertion | Recipe creation runs no props expression or setup. Internal insertion checks liveness and reads current values. The historical public defer spelling remains illustrative. |
| TSX-26 — independent projection and lineage | Removing a projection detaches its own range and releases its resources. A stale or foreign owner is refused before allocation. |
| TSX-27 — disposal cascades | Dispose each live descendant once. Plain disposal keeps the DOM, detach mode removes owned ranges, and repeating disposal cannot upgrade the original mode. Attempt remaining cleanups after a throw. |
| TSX-28 — read counts | Getter bodies run at every read. Compare fresh mount with the equivalent client claim phase, and record SSR evaluations separately. Per-read counts are a decided contract. |
| TSX-29 — dynamic components | Runtime-selected JSX component type is refused at the authored reference. A future dynamic construct would need its own identity, lineage and disposal rules. |
| TSX-30 — ordered repeated claim | Repeated server insertion emits multiple regions in order. Claim adopts the same regions independently and fails on incompatible order without replacing borrowed DOM. |

The [recipe execution detail](./jsx-value-and-children-model-execution.md)
defines resource rollback and evaluation counts. The [claim protocol](./m08-text-boundary.md)
defines text and conditional activation. [Semantic verification](./alpha16-18-semantic-test-matrix.md)
records how to qualify affected scenarios and links to the original evidence.
