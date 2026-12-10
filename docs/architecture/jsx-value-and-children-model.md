---
status: active
topic: JSX values and repeatable children
summary: The compiler's mount-recipe model, per-read props semantics, projection ownership and evidence.
---

# JSX values and repeatable children

The compiler lowers admitted JSX values to internal mount recipes. A recipe
captures its definition owner, generated mount and optional claim functions,
and a props-record factory. Creating the recipe allocates no DOM or component
instance and evaluates no authored props expressions. Each insertion creates
a fresh child owner, region and props record. The recipe shape is private to
the generated runtime. [Runtime recipe contract](../../packages/element/src/internal/compiled/runtime/recipe.ts)

```tsx
function App() {
  const counter = <Counter />;
  return <>{counter}{counter}</>;
}
```

Each `counter` insertion has its own setup, private state, DOM and cleanup.
A signal captured from the defining scope can still feed both. Each projection
of JSX `props.children` follows the same rule. Removing one projection releases
its resources and range while sibling projections keep their own. Projection
requires a live defining owner and an inserting owner in the same permitted
lineage. [Ownership, disposal and reconnect](./jsx-value-and-children-model-execution.md)

## Evaluation and identity

- Ordinary JavaScript setup and destructuring evaluate once per logical
  instance. Explicit `computed` and compiler-tracked JSX reads update their
  dependents. An ordinary callback runs where the author calls it.
- A dynamic prop getter evaluates on every read in the reading context.
  Recipe creation reads nothing. Setup destructuring captures a snapshot, and
  a handler reads the value available at dispatch. Changing the evaluation
  count, returned value or side-effect order requires a semantic decision.
- A keyed list matches entries by owner, key and admitted component type.
  When an entry is reused, getters and handlers read its current input and
  private state remains with the instance. A key change creates a new instance.
  Unkeyed entries match position. DOM movement is subject to platform focus
  and selection behavior.
- Separate server and browser emitters use the same authored meaning. SSR
  produces ordered HTML, and client claim adopts the corresponding parsed
  regions. Compare evaluation counts for equivalent client phases and record
  SSR-specific reads separately. [Text and condition claim](./m08-text-boundary.md) ·
  [List claim](./m08-list-wire.md)

## Admission and remaining decisions

The frontend admits specific syntax and value flows. The recipe design does
not itself admit arbitrary storage, callback returns, delayed DOM insertion
or runtime-selected component types. In-build imported recipes and the frozen
precompiled phase ABI have separate admission rules. The packaged ABI checks
entry shape and runtime compatibility. [Author case catalogue](./tsx-author-candidate-contract-cases.md) ·
[In-build recipes](../adr/ADR-0185-cross-module-function-component-recipes.md) ·
[Precompiled component ABI](../adr/ADR-0186-component-abi-metadata-and-version-range.md)

The design rule keeps static component resolution and explicit ownership in the
compiler. Public VNodes and runtime tag resolution would introduce another
dispatch surface. Cloning live DOM would lose instance state and subscriptions.
Cloning a static intrinsic template remains an internal optimization subject
to equivalent behavior and profiling. Public deferred insertion, broader
iterable admission and HMR state preservation require their own contracts.
Full-await server components have a separate definition. [Full await](./m14-full-await-definition.md)

## Evidence and history

Run the consumer forms that observe the changed behavior. Repeated recipes and
children should preserve independent ownership, ordered claim and sibling
subscriptions. A failure must release acquired resources, and matching parsed
HTML should retain node identity. [Composition browser test](../../packages/compiler/__tests__/semantic-ir/generated-leaf.composition-ssr.browser.test.ts) ·
[Clean claim cases](../../packages/compiler/__tests__/semantic-ir/generated-leaf.claim.browser.clean-path-browser.test.ts) ·
[Semantic verification](./alpha16-18-semantic-test-matrix.md)

The [original design record](https://github.com/open-element/openelement/blob/f79f6aee973cc16dde06cde51c1978f262477259/docs/architecture/jsx-value-and-children-model.md)
preserves the owner decisions, rejected prototypes, cost hypotheses and
Alpha16–18 qualification plan.
