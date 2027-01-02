# @openelement/element

**Compile TSX function components into native Custom Elements with fine-grained signals, Declarative Shadow DOM, and zero-VDOM hydration — standalone in any Vite or browser app, or inside openElement Router.**

[![npm](https://img.shields.io/npm/v/%40openelement%2Felement)](https://www.npmjs.com/package/@openelement/element) ![Node.js 22.12+](https://img.shields.io/badge/node-%3E%3D22.12-339933) ![MIT License](https://img.shields.io/badge/license-MIT-blue)

[Documentation](https://openelement.org/core/components/) · [Why openElement](https://openelement.org/blog/why-build-a-new-web-components-framework/) · [Lit & Standalone Interop](https://openelement.org/guides/interop/) · [Compare](https://openelement.org/guides/compare/) · [FAQ](https://openelement.org/guides/faq/) · [Error guide](https://openelement.org/errors/) · [API Reference](https://openelement.org/reference/element/)

`@openelement/element` compiles zero-config TSX function components into standard Custom Elements that render HTML on the server, claim existing Declarative Shadow DOM in place, and update reactively with fine-grained signals. The compiler and protocol capability ships inside the element package through its `./vite` and `./package` entries; there is no separate compiler package to install and no public protocol subpath.

## Why `@openelement/element`?

- **Zero-config TSX + Signals**: write standard TSX with `signal`, `computed` and `effect`; there is no virtual DOM, no sidecar and no `$` serialization step. The compiler classifies each function as static (server HTML, `0 B` JS) or live (Custom Element) automatically.
- **Measured weight**: basic compiled island fixtures measure `5,779 B` gzip (Light DOM counter) and `5,973 B` gzip (Shadow DSD scaffolder) static closure per `docs/architecture/runtime-size-budget.md`; on the live `openelement.org` production build the Shadow DSD hero island closure is `26,873 B` raw / `10,516 B` gzip, the Light DOM quote lane is `23,340 B` raw / `9,522 B` gzip, and the Lit lane closure is `28,067 B` raw / `10,829 B` gzip. Static pages stay at `0 B` of framework JavaScript.
- **Native Light DOM and opt-in Shadow DOM**: Light DOM is the default. Return `<template shadowrootmode="open">` (or `"closed"`) as the root JSX to opt into platform Declarative Shadow DOM; standard `shadowrootdelegatesfocus`, `shadowrootclonable` and `shadowrootserializable` attributes forward natively.
- **ESM CSS imports**: import component CSS with `import './seat-picker.css'`. Inside a Shadow DOM component the sheet attaches to the shadow root, never document head; in Light DOM it joins the document stylesheet.
- **Call-site hydration**: default strategy is `load`; override per island with `<SeatPicker hydrate="idle" />`, `hydrate="visible"` or `hydrate="only"` (client-only).
- **Auto-inferred TS props**: primitive TypeScript props (`string`, `number`, `boolean`) become reactive kebab-case attributes automatically, with defaults from destructured parameter values. Properties crossing a server page → live island boundary must be statically serializable; live-to-live child composition may pass callbacks and signals.
- **Tiered standard globals**: `Math`, `Number`, `JSON`, `URL` and other ECMAScript/WinterCG globals work everywhere; browser/DOM globals (`window`, `document`, `localStorage`, `setInterval`) work directly inside client-only scopes (`effect`, `onConnect`, `onDispose`, event handlers) without `globalThis.` boilerplate.
- **Auto-scoped top-level `effect()`**: a top-level `effect()` skips SSR, starts on connect, disposes on disconnect and restarts on reconnect.
- **One-line native `emit()`**: `emit('seat-change', detail)` compiles to a native `CustomEvent` on the host with `bubbles: true, composed: true` defaults and no shared runtime helper.
- **Form association without wrappers**: call `useFormInternals()` inside a component to get the platform `ElementInternals` instance; the compiler emits `static formAssociated = true` automatically.
- **Layer-2 `defineElement` for packages**: application authoring never requires `defineElement`. Use it only for publishable npm component packages that need a stable public `tag`, or for an explicit `tag` override on a standalone module.

Key primitives included:

- **Signals**: `signal`, `computed`, `effect`, `batch`, `untrack`, and the `Signal` type. A direct top-level `effect(fn)` in a compiled component is connection-scoped automatically: it skips SSR, starts on connect, disposes on disconnect and restarts on reconnect.
- **Shadow & Light DOM**: declare Shadow DOM with the native `<template shadowrootmode="open">` / `"closed"` root (default: Light DOM). Primitive TypeScript props (`string`, `number`, `boolean`) are inferred automatically as reactive kebab-case attributes; use `props` on `defineElement` only to set `reflect: true`, disable an attribute with `attribute: false`, or choose a custom attribute name.
- **Refs & form internals**: `ref<T>()` returns a stable `{ current }` handle that works in the direct driver (use `ref={input}` in JSX); `useFormInternals()` returns the platform `ElementInternals` and marks the host form-associated; `useContext` / `provideContext` implement WCCG `context-request`.
- **Native events**: `emit(name, detail?, options?)` dispatches a native `CustomEvent` on the compiled host (defaults: `bubbles: true`, `composed: true`), returns the `dispatchEvent` boolean, and accepts `EmitOptions` (`bubbles`, `composed`, `cancelable`) to override those defaults. The compiler erases it to `host.dispatchEvent(new CustomEvent(...))` with no shared runtime helper.
- **Context & HTML safety**: `createContext` / `provideContext` / `useContext` / `attachContextProvider`, the explicit `trustedHtml` boundary, and server HTML escaping on `@openelement/element/html`
- **Error boundaries & telemetry**: `onError(cb)` (compiler-erased intrinsic that catches connect/claim, update, and event-dispatch failures inside compiled elements), plus `setErrorTelemetryHook`, `reportError`, `formatError`, `OpenElementError` and `errorCodes`

## Install

```bash
npm install @openelement/element
```

`@openelement/compiler` and `@openelement/protocol` are workspace-private source
packages inlined into Element; neither is published or installable, and no
separate compiler or protocol package is needed. The compiler capability is
carried by `@openelement/element/vite` and `@openelement/element/package`.

## Usage

In a Router application, default-export a plain component function. The
compiler infers liveness from `signal`, `effect`, `ref`, event handlers and the
other live triggers, derives a deterministic tag from the module/component name
(reported by `oe explain` and the build ledger), and renders Light DOM by
default. Return `<template shadowrootmode="open">` to opt into Declarative
Shadow DOM; side-effect CSS imports belong to the shadow root. Destructured
parameter defaults declare reactive props with no options table:

```tsx
// app/components/seat-picker.tsx
import { computed, effect, emit, signal } from '@openelement/element';
import './seat-picker.css';

export default function SeatPicker({ price = 24, max = 12 }: { price?: number; max?: number }) {
  const seats = signal(2);
  const total = computed(() => seats.value * price);

  effect(() => {
    document.title = `${seats.value} seats · $${total.value}`;
    emit('seat-change', { seats: seats.value, total: total.value });
    return () => {
      document.title = 'Seat picker';
    };
  });

  return (
    <template shadowrootmode="open">
      <fieldset part="picker" aria-label="Seat picker">
        <legend>Seats · ${total.value}</legend>
        <button
          type="button"
          onClick={() => seats.value--}
          disabled={seats.value <= 1}
          aria-label="Remove seat"
        >
          −
        </button>
        <output aria-live="polite">{seats.value}</output>
        <button
          type="button"
          onClick={() => seats.value++}
          disabled={seats.value >= max}
          aria-label="Add seat"
        >
          +
        </button>
      </fieldset>
    </template>
  );
}
```

A page imports and renders the component as JSX and chooses its hydration
trigger at the call site:

```tsx
// app/routes/index.tsx
import SeatPicker from '../components/seat-picker';

export default function HomePage() {
  return <SeatPicker price={24} hydrate="visible" />;
}
```

The default strategy is `load`; `idle`, `visible` and `only` are the other
call-site values. `hydrate` is a compiler-reserved prop on live island call
sites (declaring a user prop named `hydrate` fails with `OEC9053`). Primitive
TypeScript props become reactive kebab-case attributes with type-zero or
parameter defaults; override them only for reflection, an explicit attribute
name, or a property-only channel. Values crossing the server page → live island
boundary must be statically serializable; callbacks and signal values may cross
between a live parent and a live child composed in memory. Styles come from
the module's ESM CSS import (`import './seat-picker.css'`); raw-text `<style>`
and `<script>` tags are rejected from templates.

`oe explain app/components/seat-picker.tsx` reports the static/live verdict,
exact trigger, generated tag, root mode, default hydration strategy, attached
stylesheets, driver tier and measured closure bytes; `oe cem` emits a Custom
Elements Manifest for the live components, and `oe doctor --strict` checks
project health. For form-associated elements, call `useFormInternals()` inside
the component and use `internals.setFormValue(...)` / `internals.setValidity(...)`;
no wrapper or option is required.

Upgrading from Beta 3: `export const openElement = { ... }` sidecars and
hand-written island tags still compile during the Beta 4 dual-track window with
`OEC9051` / `OEC9058` warnings until Beta 5 / 1.0 RC. Run `oe migrate beta4`
to rewrite sidecars, call sites and redundant `globalThis.` prefixes
automatically; see the
[Beta 3 → Beta 4 migration guide](https://github.com/open-element/openelement/blob/main/docs/architecture/beta4-migration.md).

For browser effects, a direct top-level `effect(fn)` statement in a compiled
component is automatically scoped to the element connection: it is skipped
during SSR, starts on connect, disposes its subscriptions and returned cleanup
on disconnect, and restarts on reconnect. Keep `onConnect` for imperative host
setup and DOM listeners; `emit(...)` calls inside event handlers, `onConnect`
or top-level effects compile to direct native `CustomEvent` dispatches on the
host element.

### Standalone in Vite

Outside Router, mount `element()` from `@openelement/element/vite`. Zero-config
components work the same way: the plugin infers static vs live, derives a
deterministic tag, and importing the module registers the element.

```tsx
// src/seat-picker.tsx
import { signal } from '@openelement/element';
import './seat-picker.css';

function SeatPicker() {
  const seats = signal(2);
  return <button type="button" onClick={() => seats.value++}>{seats.value} seats</button>;
}

export default SeatPicker;
```

Use Layer-2 `defineElement(Component, options)` for publishable npm component
packages and explicit `tag` overrides. `tag` is required for published live
package modules (a missing explicit tag fails the package build with
`OE_COMPONENT_PACKAGE_BUILD_TAG_REQUIRED`); the wrapper also accepts `hydrate`
(default strategy), `props` (attribute/reflect overrides) and `island`. `root`
and `formAssociated` remain accepted as deprecated Beta 4 compatibility
options — use `<template shadowrootmode>` and `useFormInternals()` instead.

```tsx
// src/acme-stepper.tsx — publishable component package module
import { defineElement, signal, useFormInternals } from '@openelement/element';
import './stepper.css';

function AcmeStepper({ label = 'Quantity' }: { label?: string }) {
  const internals = useFormInternals();
  const qty = signal(1);
  return (
    <template shadowrootmode="open">
      <button
        type="button"
        onClick={() => {
          qty.value++;
          internals.setFormValue(String(qty.value));
        }}
      >
        {label}: {qty.value}
      </button>
    </template>
  );
}

export default defineElement(AcmeStepper, {
  tag: 'acme-stepper',
  props: { label: { reflect: true } },
});
```

`defineElement` always takes two arguments, and its options must be static
literals. `styles` is never a `defineElement` option (an explicit `styles`
literal fails with `OEIR_DEFINED_ELEMENT_STYLES_UNSUPPORTED`): import a `.css`
file as a side effect in the module and the compiler adopts it into the element
root. The component must be a local function declaration in the same module.
See [Errors](https://openelement.org/errors/#OE_COMPONENT_PACKAGE_BUILD_TAG_REQUIRED)
for package-build diagnostics and
[Lit & Standalone Interop](https://openelement.org/guides/interop/) for the
full Vite setup and type configuration.

## Subpath exports

The package root is the authoring surface. The remaining subpaths split into
author entries and the internal ABI that generated code and the Router build
import; internal entries are not public author API.

### Author entries

| Subpath | Import it for |
| --- | --- |
| `@openelement/element` | Clean author API: `signal`, `computed`, `effect`, `batch`, `untrack`, the compiler-erased lifecycle/context/form/error intrinsics (`onConnect`, `onDispose`, `onPropertyChange`, `onError`, `emit`, `EmitOptions`, `createContext`, `provideContext`, `ref`, `useContext`, `useHost`, `useFormInternals`), `attachContextProvider`, `defineElement` (`DefineElementOptions`), `trustedHtml`, and the error/telemetry surface (`setErrorTelemetryHook`, `OpenElementError`, `formatError`, `reportError`, `errorCodes`). Lifecycle intrinsics are imported from this root entry; there is no separate lifecycle subpath. |
| `@openelement/element/runtime` | Compiler-generated island runtime entry (`defineIsland`, signals, DOM bindings, context and form helpers) imported by emitted client modules; applications normally import from the package root instead. |
| `@openelement/element/jsx-runtime` | Automatic JSX runtime target (`jsxImportSource`); typecheck-only — compiled output never calls the factories, they fail closed. |
| `@openelement/element/jsx-dev-runtime` | Development JSX runtime target; same typecheck-only, fail-closed contract. |
| `@openelement/element/html` | Server HTML entry: `renderToString`, `wrapInDocument`, `escapeHtml`/`escapeAttr`, `documentStreamParts`, `createDocumentStyleResources`, `trustedHtml`, plus the compiled-template ABI `__h`/`__t` retained for build pipelines (not author API; `__t` escapes text, `__h` takes serialized children and a `trustedHtml`-branded `innerHTML` sink). It reaches the compiled server renderer, not the browser kernel, compiler or client entry. |
| `@openelement/element/vite` | Standalone Vite plugin `element(options)` for independent component packages and Vite applications. |
| `@openelement/element/package` | Component-package build entry: `buildComponentPackage({ root, outDir })` and the `ComponentManifest` contract. |
| `@openelement/element/css-modules` | Ambient `*.css` module type (#1558): the default export of an imported `.css` sheet is the cross-realm `StyleSheetLike`. Types-only — load it through tsconfig `types` (the vite/client pattern); it resolves no runtime module. |

### Internal ABI (not author API)

| Subpath | Import it for |
| --- | --- |
| `@openelement/element/internal/server` | HTML constructors and the request-time stylesheet URL channel called by compiled/generated server entries. |
| `@openelement/element/internal/document-services` | Document-level installers for fragment navigation into shadow roots and pre-upgrade event capture. |
| `@openelement/element/internal/build-utils` | Build orchestration for adapters: JSON formatting, tag/path helpers, `SsrRenderError`, island transforms, runtime adapters. |
| `@openelement/element/internal/logger` | Structured logger (`createLogger`, `createWarnScope`, `warnOnce`) used by Router tooling. |
| `@openelement/element/internal/security` | Shared attribute/URL sink predicates (`isSafeAttributeName`, `unsafeUrlSchemeAttribute`, `DANGEROUS_KEYS`, `isDangerousKey`) used by build adapters. |
| `@openelement/element/internal/style-sheet` | Cross-realm `StyleSheet` constructor and `StyleSheetLike` type used by generated style adapters and SSR polyfills. |
| `@openelement/element/internal/compiled/leaf-runtime` | Runtime helpers imported by compiler-generated components, including mount, claim, and server context. |
| `@openelement/element/internal/compiled/generated-element/shell` | The generated Native Custom Element shell (`createGeneratedElementClass`, `defineGeneratedElement`). Emitted-code import target; not author API — the compiler-private descriptor is the only contract. |
| `@openelement/element/internal/_protocol/*` | Inlined private protocol modules (three-package line); packed Router-internal import target, not author API. |
| `@openelement/element/internal/_compiler/*` | Inlined private compiler modules (three-package line); packed Router-internal import target, not author API. |

The former `./authoring` and `./logger` public aliases were removed from the
author surface. Authoring guards ship inside the element package and are reached
through `@openelement/element` (the error class and shared helpers live on the
package root), while the structured logger, security predicates and stylesheet
constructor are internal ABI reached through their `./internal/*` subpaths.

In a compiled component, import `provideContext`, `useContext`, and the other
lifecycle intrinsics from `@openelement/element`: call
`provideContext(token, () => value)` and read the nearest provider through the
signal returned by `useContext(token)`. A `ref()` handle keeps its identity
across reconnects and its `current` value is cleared on detach.

Generated elements carry their mount and claim functions. Reconnect uses
the element's retained instance and DOM ownership record.

The compiler — including the standalone `element()` Vite plugin exported from
`@openelement/element/vite` — carries the TypeScript compiler API for build
time only and must never be reached from browser/runtime entry points. The
shared lowering types, generated host markers, error codes and admission
descriptors live in the inlined private protocol modules behind
`@openelement/element/internal/_protocol/*`; those entries are internal ABI for
generated output and Router's build, not author API.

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
- Dependency: `@openelement/element`
- Symbols: `CustomElementRegistry`, `customElements.define`, `attachShadow`, `signal`

Build a minimal prebuilt element with `signal` from the package root, then
register it in a scoped `CustomElementRegistry` so it shares a tag with another
library without changing the global registry.

```js
import { signal } from '@openelement/element';

class OpenCodeBlockElement extends HTMLElement {
  count = signal(0);
  connectedCallback() {
    const output = document.createElement('output');
    const button = document.createElement('button');
    button.textContent = 'Increment';
    button.addEventListener('click', () => {
      this.count.value += 1;
      output.textContent = String(this.count.value);
    });
    this.append(button, output);
    output.textContent = String(this.count.value);
  }
}

const registry = new CustomElementRegistry();
registry.define('open-code-block', OpenCodeBlockElement);
const host = document.createElement('div');
const root = host.attachShadow({ mode: 'open', customElementRegistry: registry });
root.innerHTML = '<open-code-block></open-code-block>';
document.body.append(host);
```

`customElements.define` owns global registration; `registry.define` is scoped to
the shadow tree created with that registry. Check that each element's
constructor matches its library and that the global definition is unchanged. A
second definition in one registry throws. If scoped registries are unavailable,
keep readable fallback HTML and avoid registering the competing definitions
globally.

The installed `./agent-docs.json` index links to this task for the exact package version.
