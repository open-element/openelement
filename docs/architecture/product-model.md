---
status: active
topic: Product scope and accepted direction
summary: The two public products (Element and Router) and the accepted 2026-11-03 direction.
---

# Product model

OpenElement has exactly two public core products: **Element** and **Router**.

| Product | Responsibility                                                                                                                 | Independent boundary                                                   |
| ------- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| Element | Compiled Custom Elements, reactivity, lifecycle, server serialization, fresh DOM, and existing-DOM hydration/update                | Installs, builds, and runs without Router                              |
| Router  | Route selection, HTTP semantics, navigation, loaders/actions, Document resolution, and Framework Mode orchestration with one compiled-native renderer | Route Mode runs without Element |

Function components compose without mandatory hosts. A generated Custom Element
provides a native boundary for registration, platform properties, events, slots
and island activation. The compiler translates JSX into HTML and browser updates.
Signals make reactive state explicit. Explicit and file-generated routes share
one route authority. URLPattern owns pattern syntax while Router owns ordered
winner selection, method dispatch, cancellation and application outcomes.

The `create` package is the supported creation entry for both products.
[Compiler-native architecture](./compiler-native-architecture.md) describes the
responsibilities of the compiler, Element and Router. `packages/ui` is an experimental product maintained in this repository outside the 1.0 stable promise. `www` is the official product surface. `apps/saas` is an independent first-party application in this repository, governed separately from the Alpha repository candidate; it is not a core product, not a public package, and not part of the Alpha repository GO criteria. Neither Site nor SaaS extends the Element/Router stable API promise, but both are owned and maintained by this repository.

## Accepted direction and evidence (2026-11-03; retirement executed 2026-11-08)

The current source has one compiled renderer. Third-party Lit Web Components
can run in the browser. Automatic Lit SSR and managed Lit DSD hydration are
outside this contract. The [ADR-0152 amendment](../adr/ADR-0152-product-router-and-alpha-convergence.md)
records the first-party Lit renderer retirement and the end of OhMyLit.

Alpha16 retired class authoring without a compatibility adapter. Native Custom
Elements still use generated classes internally. Alpha17 retired the serialized
Part Program, its executor and validator, and the emitted-runtime entry points.
See [ADR-0173](../adr/ADR-0173-component-execution-and-composition.md) and
[ADR-0184](../adr/ADR-0184-alpha17-emitted-runtime-entry-retirement.md) for the
decisions. The [runtime overview](./compiler-and-element-runtime.md) describes
current props, lifecycle and ownership behavior. The
[author candidate contract](./tsx-author-candidate-contract.md) records design
examples and open questions.

JSX children must produce renderable values. Direct prop reads in JSX can
track updates, while ordinary locals capture setup values. Unknown children
may require source-located runtime guards. Compiler IR, generated helpers and
markers are mechanisms, not the product or a zero-runtime guarantee. SSR and
client setup initialize separately. Existing security, independent consumption,
three-engine qualification, input fidelity and size budgets remain required.

| Familiar authoring | Compatibility boundary |
| --- | --- |
| Functions, JSX expressions, fragments and composition | Not React rerender snapshots, Hooks or a React scheduler |
| Explicit Signals and derivation | Ordinary locals do not become reactive by magic |
| CE properties/events/slots/forms | Foreign CE identity does not establish SSR capability |
| SSR followed by client claim | Hydration, not serialized closures or resumability |

Preserve G1 (real codegen slice), G2 (identity/owner before related expansion),
G3 (author and independent consumer proof before public API/default Starter).
Historical direction blogs remain records of their date; this document and the
amended ADRs state the current direction without rewriting those records.

`1.0.0-alpha.1` establishes a new public baseline. Historic pre-1.0 APIs do not create compatibility obligations unless a durable external data, protocol, security, or explicitly promised contract requires one.
