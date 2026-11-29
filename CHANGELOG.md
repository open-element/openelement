# Changelog

## 1.0.0-alpha.17

Source version `1.0.0-alpha.17` (not yet published to npm; the registry still
serves `1.0.0-alpha.16`). Node.js 24.2 or newer.
[Release state](./docs/release/release-state.json)

### Delivery and runtime

- The client bootstrap and island catalogue are now selected from each rendered
  response. A document that carries no island, no enhanced form, no fragment
  target and no authored executable content ships HTML and CSS with **no
  framework JavaScript**; the built Site's 66 documents carry zero inline
  executable scripts, zero `<style>` blocks and zero `style` attributes.
- Embedded documents fail closed: an `iframe`/`frame`/`object`/`embed` whose
  isolation cannot be proven from the serialized markup keeps the bootstrap,
  including SVG/MathML integration-point children and `data:`-URL frames whose
  initial-document isolation is not a lifetime guarantee.
- Bootstrap dependencies and island activation files are derived from the
  emitted graph; cross-page speculation stays behind the existing explicit
  setting; viewport/media activations keep their deferred partition.
- Keyed list updates skip equal text and data-attribute writes and minimize
  placement after claim; early input is replayed to its nearest declared island.

### Composition

- Function components compose **across modules**: an island or recipe module may
  import a named function component and render it, with one compiled recipe
  entry per component identity, one static import per resolved module and an
  explicit claim-cursor handoff between modules. Cycles, non-static import
  forms, role conflicts and unsupported child shapes fail closed with coded
  diagnostics ([ADR-0185](./docs/adr/ADR-0185-cross-module-function-component-recipes.md)).

### Precompiled components

- A component package can ship a `componentManifest` with its compiled entries
  and be consumed without library TSX or a workspace alias. The consumer
  validator enforces exact schema/ABI/runtime versions, requires the declared
  entry to be an exported frozen object with exactly the declared callable
  phases, and fails closed with `OEIR_COMPONENT_PACKAGE_*` diagnostics
  ([ADR-0186](./docs/adr/ADR-0186-component-abi-metadata-and-version-range.md)).
  This is a **fixture-qualified** contract: stock-Router package auto-discovery,
  a package build toolchain and a version-range policy are not delivered.

### Removed (breaking)

- The generic Part Program executor, its serialized schema/validator, the class
  component authoring path and the page streaming machinery are retired.
- The `@openelement/element` export subpaths `./client-only`, `./no-blocks`,
  `./base` and `./internal/compiled/runtime` are removed; generated code imports
  `./internal/compiled/generated-element/shell`, `./internal/compiled/leaf-runtime`
  and the surviving public subpaths instead ([ADR-0184](./docs/adr/ADR-0184-alpha17-emitted-runtime-entry-retirement.md)).
- `validatePartProgram`, `PART_PROGRAM_VERSION` and the component exchange
  schema no longer exist. A consumer that imported them must move to the
  generated component API.

### Migration notes

- Replace `@openelement/element/client-only`, `./no-blocks` or `./base` imports
  with the default entry (or the generated entry the compiler emits). No
  compatibility alias is provided, by recorded decision (ADR-0155/0166/0184).
- Replace Part Program APIs with generated component functions; server JSX
  lowering keeps its node and binding types.
- A page that embeds a cross-origin frame it cannot sandbox now ships the client
  bootstrap. Pass the sandbox tokens when the frame is isolated, or accept the
  bootstrap cost.
- A precompiled component package must be rebuilt against this element version:
  ABI v1 pins the exact runtime version.

### Site and tooling

- The Site links one external View Transitions stylesheet and serves its theme
  and token styles from the document stylesheet (no per-page style blocks).
- CI captures fixture browser traces and failure artifacts; the independent ABI
  consumer harness runs inside full qualification.

## 1.0.0-alpha.16

Install the published Alpha16 starter with
`npm create @openelement@1.0.0-alpha.16 my-app` on Node.js 24.2 or newer.
[Release state](./docs/release/release-state.json)

- Function components power compiled native custom elements and server-rendered
  pages. Generated elements manage local `signal` and `computed` state, keyed
  lists, and retained DOM during claim and updates.
- Generated owners support lifecycle callbacks, context, native element refs,
  host access, and error handling. A client error handler works within its
  existing owner scope. Server rendering can report a failed nested expansion
  through `onNestedFailure` and keep rendering siblings.
- Generated custom elements support Declarative Shadow DOM, light and shadow
  stylesheets, Custom Elements Manifest output, and form participation through
  `ElementInternals`.
- The starter uses server function pages, a generated layout, and a stateful
  counter island. The packed consumer qualification covers the authored Board's
  keyed identity, pre-upgrade input, focus, selection, and cleanup in Chromium,
  Firefox, and WebKit.
- Router accepts JavaScript JSX alongside TypeScript TSX for compiled pages
  and islands. JavaScript authors can declare prop shapes with JSDoc.
- Local fixtures exercise the generated Nitro Node and Workers hosts, including
  public asset delivery, request isolation, and private artifact denial.
- The SaaS reference app supports workspace creation and single-use invitation
  codes. Private attachments pass through server-side reservation and scan
  checks. Disposable PostgreSQL and Chromium fixtures cover the local flows.

See the [compiler and element runtime](./docs/architecture/compiler-and-element-runtime.md)
for the current contract.
