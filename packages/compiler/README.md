# @openelement/compiler

**Workspace-private build-time TSX compiler that lowers openElement components into server renderers, Declarative Shadow DOM hosts and native Custom Elements with source-located `OEC*` diagnostics.**

> **Private package — not published or installable in Beta 4.** `@openelement/compiler` is a workspace source package (`"private": true`). Since `1.0.0-beta.3` its compiled implementation is inlined into `@openelement/element`
> ([ADR-0205](../../docs/adr/ADR-0205-beta3-three-package-topology.md)); do not add it to an
> application or library `package.json`, and do not import `@openelement/compiler/*`. Existing
> npm versions belong to the Beta 2 line; this checkout is the Beta 4 candidate.

## Public Beta 4 surface

Use the compiler capability through the public Element entries:

| Public entry | What it provides |
| --- | --- |
| `@openelement/element/vite` | Standalone `element()` Vite plugin plus the host-side compiler bridge (`analyzeModuleSemantics`, `compileServerComponentIfAdmitted`, `compileGeneratedElementIfAdmitted`, `stableModuleId` and related helpers). |
| `@openelement/element/package` | The Node-only component-package producer: `buildComponentPackage({ root, outDir })` and the `ComponentManifest` contract. |
| `@openelement/element` | Runtime surface, compiler diagnostics/types (`DiagnosticEnvelope`, `DiagnosticReport`, `compilerDiagnosticsToEnvelopes`, `errorToEnvelope`, `serializeDiagnosticReport`) and error codes. |
| `@openelement/router/vite` | `openElement()` for Router applications; it uses the compiler carried by Element internally. |

The compiler's public authoring behaviour is documented with
[Components](https://openelement.org/core/components/),
[Error Codes](https://openelement.org/errors/),
[Element API Reference](https://openelement.org/reference/element/) and
[Router API Reference](https://openelement.org/reference/router/).

## Beta 4 authoring contract

- **Zero-config TSX components**: a page or component is a plain function
  (default or named export). The compiler classifies each function as
  **static** (erased to server HTML, `0 B` client JS) or **live** (compiled to a
  native Custom Element) from reactive primitives, lifecycle/DOM intrinsics,
  JSX event handlers and `ref`, or composition of an imported live component.
  Unprovable dynamic spreads/tags fail closed with `OEC9050`.
- **Light DOM default, native Shadow DOM opt-in**: components render into the
  document tree unless the root JSX is
  `<template shadowrootmode="open">` or `"closed"` (standard DSD attributes are
  forwarded). ESM CSS imports attach inside the shadow root for a DSD component
  and to the document for Light DOM; there is no `styles` sidecar array.
- **Call-site hydration**: imported live components accept
  `hydrate="load"` (default), `"idle"`, `"visible"` or `"only"` on the JSX call
  site. `hydrate` is compiler-reserved (`OEC9053`); invalid values fail with
  `OEC9054`.
- **Deterministic tags and tiered props**: in-app live components derive a
  deterministic kebab-case tag (`oe explain` reports it) and tag collisions fail
  closed with `OEC9056`. Server→island props must be statically serializable
  (`OEC9055`); live→live children may pass callbacks and signals in memory.
- **Tiered global allowlist**: universal ECMAScript/WinterCG globals (`Math`,
  `Number`, `JSON`, `URL`, …) are allowed everywhere; browser/DOM globals
  (`window`, `document`, `localStorage`, `setInterval`, …) are allowed only in
  client scopes (`effect`, `onConnect`, `onDispose`, event handlers). A DOM
  global read during SSR setup/render fails closed with `OEC9043`.
- **Forms and Layer-2 packages**: calling `useFormInternals()` emits
  `static formAssociated = true` without a wrapper. `defineElement` is narrowed
  to external Web Component contract metadata for publishable component packages
  and explicit `tag` overrides (`tag`, `hydrate`, `props`, `island`); `root` and
  `formAssociated` stay accepted as deprecated compatibility options, and
  `styles` is never an option (use `import './x.css'`).
- **Diagnostics and tooling**: legacy `export const openElement` sidecars and
  hand-written live tags emit deprecation warnings (`OEC9051`, `OEC9058`) with
  their Beta 3 → Beta 4 migration path (`oe migrate beta4`). All compiler
  diagnostics (`OEC9000`–`OEC9058`) and CLI codes have anchored explanations at
  https://openelement.org/errors/#CODE; `oe explain`, `oe doctor` and `oe cem`
  read the same liveness facts the compiler uses.

### Building a component package

```ts
// scripts/build-package.mjs — the library's own build script
import { buildComponentPackage } from '@openelement/element/package';

const built = buildComponentPackage({ root: process.cwd(), outDir: 'dist-package' });
console.log(`staged ${built.files.length} files, ${built.componentManifest.components.length} components`);
// publish the staged root: npm publish ./dist-package
```

The authored library's `package.json` declares its component modules in
`exports` (`"./leaf": "./src/leaf.tsx"`), each module is a named function
component (optionally with a side-effect `import './leaf.css';`), and
declarations are emitted from the typed TSX — there is no per-component table
and no hand-written published manifest. Failures are coded
`OE_COMPONENT_PACKAGE_BUILD_*` diagnostics.

A live module published by a component package declares its stable public tag
through Layer-2 `defineElement`; omitting it fails the package build with
`OE_COMPONENT_PACKAGE_BUILD_TAG_REQUIRED`:

```tsx
// src/counter.tsx
import { defineElement, signal } from '@openelement/element';
import './counter.css';

function Counter({ start = 0 }: { start?: number }) {
  const count = signal(start);
  return (
    <template shadowrootmode="open">
      <button type="button" onClick={() => count.value++}>{count.value}</button>
    </template>
  );
}

export default defineElement(Counter, {
  tag: 'acme-counter',
  props: { start: { reflect: true } },
});
```

Declare each local stylesheet with its own side-effect import. Within a sheet,
use data URLs, fragment references, site-root URLs supplied by the host or
remote URLs. The producer reports `OE_COMPONENT_PACKAGE_BUILD_STYLE_INVALID`
for package-relative and filesystem resource references, including `@import`.

When using `clientBundle: true` in a standalone Vite application, keep
`@openelement/element` and Vite as the installed public packages. Browser bundles
can import specialized internal factories for light DOM components and simple
open shadow roots; server builds and precompiled component packages keep their
existing entry points. Third-party dev servers that install live styles for hot
updates must omit `clientBundle` so components keep their stylesheet adoption
path, even when they initially have no client styles.

A native JSX event listener can call `fetch` and dispatch a `new CustomEvent(...)`
directly. This applies to the listener body, including a local function used
only as a listener. Setup expressions, server rendering, refs and nested
callbacks do not inherit these globals. Local bindings still take precedence.

## Internal workspace role

This package owns the semantic core, generated-element and generated-leaf
emitters, the Vite integration and the component-package producer as workspace
source. Its source exports are consumed only by other workspace packages:

- Element's `./vite` and `./package` entries re-export the public compiler
  bridge and producer; Element's packed output inlines the compiler under its
  `./internal/_compiler/*` entries.
- Router's build tools consume compiler internals through workspace specifiers.
  At pack time (`tools/lib/packed-private-inline.ts`) those specifiers are
  rewritten to Element's `@openelement/element/internal/_compiler/*` entries,
  so a published install carries one inlined copy and no private-package
  dependency.
- `@openelement/compiler` internal subpaths are implementation detail, not an
  author API. Direct workspace consumers only use them through the owning
  packages; see [the package-boundary ADR](../../docs/adr/ADR-0205-beta3-three-package-topology.md).

The compiler entry points use the TypeScript compiler API and belong in build
tooling. The browser loads the generated element module and its Element runtime.
Supported syntax and admission rules are described in
[Components](https://openelement.org/core/components/) and in the repository's
TSX author contract. Unsupported syntax in an admitted component produces a
source-located compiler diagnostic.

## License

MIT
