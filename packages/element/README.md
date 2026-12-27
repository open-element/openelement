# @openelement/element

**Signals, reactive runtime, and Custom Element primitives for openElement — usable standalone in any Vite or browser app without Router.**

[![npm](https://img.shields.io/npm/v/%40openelement%2Felement)](https://www.npmjs.com/package/@openelement/element) ![Node.js 24.2+](https://img.shields.io/badge/node-%3E%3D24.2-339933) ![MIT License](https://img.shields.io/badge/license-MIT-blue)

[Documentation](https://openelement.org/guide/core-concepts/) · [Standalone Vite Example](https://github.com/open-element/openelement/tree/main/examples/standalone-vite) · [API Reference](https://openelement.org/reference/element/)

Pair `@openelement/element` with `@openelement/compiler` to compile TSX function components into standard Custom Elements that render HTML on the server, claim existing Declarative Shadow DOM in place, and update reactively with fine-grained signals.

Key primitives included:

- **Signals**: `signal`, `computed`, `effect`, and the `Signal` type
- **Shadow & Light DOM**: declare `root: 'shadow'` or `'closed'` in `defineIslandConfig` (default: light DOM)
- **Context & HTML safety**: `createContext` / `provideContext` / `consumeContext`, `StyleSheet`, HTML escaping utilities, and the explicit `trustedHtml` boundary
- **Error boundaries**: `onError(cb)` (compiler-erased intrinsic that catches connect/claim, update, and event-dispatch failures inside compiled elements)

## Install

```bash
npm install @openelement/element
# add the compiler when authoring TSX components:
npm install -D @openelement/compiler
```

## Usage

In a Router application, default-export the component function and use
`defineIslandConfig` from `@openelement/router` to declare its tag, root and
reactive properties.

```tsx
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'my-card',
  root: 'shadow',
  properties: { title: { attribute: false } },
});

export default function MyCard(props: { title: string }) {
  return (
    <article>
      <h2>{props.title}</h2>
    </article>
  );
}
```

The sidecar's `properties` table is the reactive state contract; the compiler
wires each row to the signal engine so server output, fresh DOM, and claimed DOM
share one identity model. Styles ship via a declared `.css` sheet in the
sidecar; raw-text `<style>`/`<script>` tags are rejected from templates.

## Subpath exports

The package root is the authoring surface. The internal subpaths support
compiler, build, and runtime integration.

| Subpath                                | Import it for                                                                                                                                                                |
| -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@openelement/element`                 | Runtime surface for generated components: signals, context, `StyleSheet`, HTML escaping, `trustedHtml`, and the compiler-erased lifecycle/error intrinsics (`onConnect`, `onDispose`, `onError`, `ref`, `useContext`). |
| `@openelement/element/jsx-runtime`     | Automatic JSX runtime target (`jsxImportSource`); typecheck-only — compiled output never calls the factories, they fail closed.                                              |
| `@openelement/element/jsx-dev-runtime` | Development JSX runtime target; same typecheck-only, fail-closed contract.                                                                                                   |
| `@openelement/element/authoring`       | Runtime guards shared by authoring layers (tag names, dangerous keys, error class, hydration strategies, action headers).                                                    |
| `@openelement/element/html`            | Pure document helpers: `escapeHtml`/`escapeAttr`, `wrapInDocument`, `trustedHtml` — no runtime kernel in the graph.                                                          |
| `@openelement/element/vite` | Standalone Vite plugin `element(options)` for independent component packages and Vite applications. |
| `@openelement/element/package` | Component-package build entry: `buildComponentPackage({ root, outDir })` and the `ComponentManifest` contract. |
| `@openelement/element/logger`          | The shared structured logger (`createLogger`, `createWarnScope`, `warnOnce`) without pulling in the compiled runtime.                                                        |
| `@openelement/element/build-utils`     | Build orchestration for adapters: JSON formatting, tag/path helpers, `SsrRenderError`, island transforms, runtime adapters.                                                  |
| `@openelement/element/css-modules`     | Ambient `*.css` module type (#1558): the default export of an imported `.css` sheet is the cross-realm `StyleSheetLike`. Types-only — load it through tsconfig `types` (the vite/client pattern); it resolves no runtime module. |
| `@openelement/element/lifecycle` | Side-effect-free imports for compiler intrinsics such as `onConnect`, `onDispose`, `onPropertyChange`, `provideContext`, `ref`, `useHost`, and `useContext`. Import `onError` from the package root. |
| `@openelement/element/document-services` | Document-level installers for fragment navigation into shadow roots and pre-upgrade event capture. |
| `@openelement/element/server` | HTML constructors called by compiled server function components. |
| `@openelement/element/internal/compiled/leaf-runtime` | Runtime helpers imported by compiler-generated components, including mount, claim, and server context. |
| `@openelement/element/internal/compiled/generated-element/shell` | The generated Native Custom Element shell (`createGeneratedElementClass`, `defineGeneratedElement`). Emitted-code import target; not author API — the compiler-private descriptor is the only contract. |
| `@openelement/element/internal/_protocol/*` | Inlined private protocol modules (Beta 3 three-package line); Router-internal import target, not author API. |
| `@openelement/element/internal/_compiler/*` | Inlined private compiler modules (Beta 3 three-package line); Router-internal import target, not author API. |

In a compiled component, call `provideContext(token, () => value)` from the
`lifecycle` entry and read the nearest provider through the signal returned by
`useContext(token)`. A `ref()` handle keeps its identity across reconnects and
its `current` value is cleared on detach.

Generated elements carry their mount and claim functions. Reconnect uses
the element's retained instance and DOM ownership record.

The compiler (`@openelement/compiler`, including the standalone `element()`
Vite plugin at `@openelement/compiler/vite`) is a separate package since the
#1557 split: it imports the TypeScript compiler API and must never be reached
from browser/runtime entry points. The shared lowering types, generated host markers, error codes, and admission
descriptors live in `@openelement/protocol`.

## Boundary

`@openelement/element` does not own routing, Vite, Nitro, UI components,
database, auth, or cache. It owns the framework-level signal API
(`signal`/`computed`/`effect`), backed by the built-in
`@preact/signals-core` adapter. It is the only supported and verified engine; Preact's own API is not Element public API,
and arbitrary third-party engines are not promised.

## License

MIT

## Offline task — Register a prebuilt element in a browser

- Environment: `Browser`
- Dependency: `@openelement/ui/open-code-block`
- Symbols: `CustomElementRegistry`, `customElements.define`, `attachShadow`

Import the constructor from the component library. For example, with the
matching UI package installed, use the following module.

```js
import { OpenCodeBlockElement } from '@openelement/ui/open-code-block';
customElements.define('open-code-block', OpenCodeBlockElement);
```

When two libraries share a tag, give each shadow tree its own
`new CustomElementRegistry()`. Call `registry.define(tag, Constructor)`
and pass `{ mode: 'open', customElementRegistry: registry }` to
`attachShadow`. Check that each element's constructor matches its library
and that the global definition is unchanged. A second definition in one
registry throws. If scoped registries are unavailable, keep readable
fallback HTML and avoid registering the competing definitions globally.

The installed `./agent-docs.json` index links to this task for the exact package version.
