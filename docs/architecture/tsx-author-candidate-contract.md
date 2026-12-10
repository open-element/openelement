---
status: active
topic: Author contract
summary: Current author-visible TSX rules, admission boundaries and the historical candidate review.
---

# TSX author contract

The generated function-component lane accepts TypeScript and JSX through its
authored admission rules. Accepted code keeps JavaScript evaluation and
lexical binding semantics. Rejected forms receive a compiler diagnostic
instead of entering a runtime JSX renderer. The [public guides](../../www/content/docs/guide/getting-started.md)
describe supported authoring, and [the case catalogue](./tsx-author-candidate-contract-cases.md)
maps the historical TSX case identities to the applicable observations.

## Authoring rules

- Setup is once per logical instance for the applicable environment. SSR runs
  its own initialization without client connection callbacks. Ordinary
  variables and destructuring capture setup-time values. An explicit
  `computed` and a tracked JSX expression refresh their dependents.
- Component input reads follow the caller's getters. A prop expression
  evaluates on every read, so a handler reads the value available at dispatch.
  Passing nested objects preserves reference semantics. [Evaluation contract](./jsx-value-and-children-model-execution.md#42-observable-evaluation)
- An admitted JSX value is an internal recipe. Every insertion or JSX
  children projection gets its own instance and region. Closure variables
  come from the definition site, and cleanup belongs to the projection site.
  [Recipe ownership](./jsx-value-and-children-model.md)
- A surviving keyed entry keeps its state and DOM while new input reaches
  bindings and event handlers. Removal releases the old entry's resources.
  An unkeyed list matches by position. [List protocol](./m08-list-wire.md)
- Native custom-element behavior is explicit at its host boundary. The
  compiler lowers `onConnect`, `onDispose`, `onPropertyChange`, `onError`,
  `ref` and the context intrinsics in their admitted positions. Check the
  author APIs and their subpath declarations for callback signatures and
  placement. [Lifecycle intrinsics](../../packages/element/src/lifecycle.ts) ·
  [Capability decisions](../adr/ADR-0182-function-component-capability-api.md)

## Admission and failures

The compiler handles static component references, supported JSX render
positions, declared property and attribute channels and the applicable
server and browser delivery modes. Dynamic component resolution,
out-of-scope intrinsic calls, foreign or disposed projection owners,
unsupported runtime child values, and invalid keys fail closed. The source
contract also rejects server-only modules in a browser graph and fails
incompatible package metadata during admission. A malformed claim reports
the failed position and preserves borrowed DOM. [Compiler contract](./compiler-and-element-runtime.md) ·
[Claim behavior](./m08-text-boundary.md) ·
[Component ABI metadata](../adr/ADR-0186-component-abi-metadata-and-version-range.md)

Full-await rendering admits the documented server positions. Browser setup
is synchronous. Deferred rendering, new iterable families and runtime
component selection each require their own evaluation and ownership contract.
HMR runtime state policy remains distinct from authored source mapping and
released-subscription tests. [Full await](./m14-full-await-definition.md)

## Qualification and history

Verify authored cases through the affected phases and record separate evidence
for admission, runtime identity and release artifacts. Fresh mount and claim
must agree for equivalent client work. SSR-only evaluations have their own
counts. Record authored error spans, resource counts and DOM identity in
consumer form. [Semantic verification](./alpha16-18-semantic-test-matrix.md) ·
[Release qualification](./alpha16-18-execution-plan.md)

The [original November candidate](https://github.com/open-element/openelement/blob/f79f6aee973cc16dde06cde51c1978f262477259/docs/architecture/tsx-author-candidate-contract.md)
preserves the owner-reviewed TSX-03/04/05/09/10 examples, the phase applicability
grid and the original review sequence. Its provisional spellings and release
predictions describe that review's baseline.
