# @openelement/compiler

**Workspace-private build-time TSX compiler that lowers openElement components into server renderers, Declarative Shadow DOM hosts and native Custom Elements with source-located `OEC*` diagnostics.**

> **Private package — not published or installable in Beta 3.** `@openelement/compiler` is a workspace source package (`"private": true`). Since `1.0.0-beta.3` its compiled implementation is inlined into `@openelement/element`
> ([ADR-0205](../../docs/adr/ADR-0205-beta3-three-package-topology.md)); do not add it to an
> application or library `package.json`, and do not import `@openelement/compiler/*`. Existing
> npm versions belong to the Beta 2 line; this checkout is the Beta 3 candidate.

## Public Beta 3 surface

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
