---
title: 'Components'
lede: 'Element compiles ordinary TSX function components into native Custom Elements: static server components stay zero JavaScript, while live components get signals, call-site hydration and optional native Declarative Shadow DOM.'
---

## Two kinds of components

`app/components` holds ordinary TSX functions. The compiler classifies every component automatically at build time from its source:

- **Static server components** use no reactive primitives, lifecycle or DOM hooks, `ref={...}` attributes or JSX event handlers. The compiler erases them to pure HTML: no host tag and no component JavaScript (`0 B`).
- **Live components (islands)** use reactive state, lifecycle hooks, DOM or interaction features, or compose an imported live child component.

| Live trigger | What counts |
| --- | --- |
| Reactive primitives | `signal`, `computed`, `effect`, `batch`, `untrack` |
| Lifecycle and DOM hooks | `onConnect`, `onDispose`, `onError`, `onPropertyChange`, `ref`, `useHost`, `useFormInternals`, `emit`, `provideContext`, `useContext` |
| Template interaction | A JSX event handler (`onClick`, `onInput`, `onSubmit`, ...) or a `ref={...}` attribute |
| Composition | Rendering an imported live component |

Liveness inference is **fail-closed**. When the compiler cannot prove liveness statically — for example a dynamic JSX spread of unknown event handlers (`{...unknownProps}`) or a dynamic tag expression — it reports [`OEC9050`](/errors/#OEC9050) with `code`, `loc`, `reason` and an actionable `fix` instead of silently shipping broken HTML or extra JavaScript.

A static component is a plain function with no live triggers:

```tsx
// app/components/price-note.tsx
export default function PriceNote({ price }: { price: number }) {
  return <p>Unit price: {price}</p>;
}
```

Render it in a page as `<PriceNote price={25} />`. It has no host tag and no client script; the build inlines it into HTML. Named exports work the same way: `export function PriceNote(...)` is imported by name (`import { PriceNote } from '../components/price-note.tsx';`) and rendered as JSX.

## Declare an interactive component

A live component is the same plain TSX function, using reactive state or an interaction. It needs no configuration object and no wrapper call. The module below is a complete interactive island:

```tsx
// app/components/quote-editor.tsx
import { computed, signal } from '@openelement/element';
import './quote-editor.css';

export default function QuoteEditor({ price = 25 }: { price?: number }) {
  const quantity = signal(1);
  const total = computed(() => quantity.value * price);
  return (
    <div class="quote-editor">
      <button type="button" aria-label="Decrease quantity" onClick={() => quantity.value--}>
        -
      </button>
      <output>
        {quantity.value} × {price} = {total.value}
      </output>
      <button type="button" aria-label="Increase quantity" onClick={() => quantity.value++}>
        +
      </button>
    </div>
  );
}
```

- **Zero-config, Light DOM by default.** A default or named exported function is live when it uses a trigger from the table above. Its default root is Light DOM.
- **Styles are ES imports.** `import './quote-editor.css'` resolves relative to the module. In a Light DOM component it contributes document CSS; inside a component whose root is `<template shadowrootmode="open">`, the same import stays inside that component's shadow root (see Native Shadow DOM below).
- **Deterministic generated tag.** The compiler derives the custom-element tag from the module name: hyphenated names keep their short form (`my-counter.tsx` → `my-counter`, `quote-editor.tsx` → `quote-editor`), while single-word or non-letter-leading names receive the canonical `oe-` prefix (`counter.tsx` → `oe-counter`, `index.tsx` uses its directory name). You normally never write the tag: import the component and render it as JSX. Two files deriving the same tag fail closed with [`OEC9056`](/errors/#OEC9056), naming both files; rename one module or move a component package to the Layer-2 `defineElement` escape hatch.
- **Inferred primitive props.** Primitive TypeScript props (`string`, `number`, `boolean`) become reactive kebab-case attributes automatically, with defaults from destructuring (`price = 25`) or the type's zero value. Use the Layer-2 `defineElement` escape hatch (below) when a package needs an explicit public tag or external attribute/reflection metadata.

Use the component from a page by importing it and passing serializable props:

```tsx
// app/routes/quote.tsx
import QuoteEditor from '../components/quote-editor.tsx';

export default function QuotePage() {
  return (
    <main>
      <h1>Quote</h1>
      <QuoteEditor price={25} hydrate="visible" />
    </main>
  );
}
```

### Call-site hydration

Every live component defaults to `hydrate: 'load'`. Callers control when a specific island instance hydrates directly on the JSX call site:

| Value | Behavior |
| --- | --- |
| `'load'` (default) | Load with the page. |
| `'idle'` | Load when the browser is idle. |
| `'visible'` | Load when the island enters the viewport. |
| `'only'` | Browser-only: skip server markup for the component (keep a stable HTML or `<noscript>` placeholder around it, and start browser-only work in `effect()`). |

`hydrate` is a compiler-reserved prop on live JSX call sites. Declaring a user prop named `hydrate` on a live component fails at compile time with [`OEC9053`](/errors/#OEC9053), and a value outside the four strategies fails with [`OEC9054`](/errors/#OEC9054). Static components emit `0 B` JavaScript and never hydrate.

### Props across component boundaries

Prop checking depends on which side of the island boundary the caller lives on:

1. **Server page or static parent → live island:** props cross the HTML wire and must be statically serializable — primitives, plain JSON objects and arrays. Functions, `Map`/`Set`, class instances, symbols and cyclic values fail at compile time at the JSX call site with [`OEC9055`](/errors/#OEC9055).
2. **Live component → live child component:** props transfer over DOM properties in memory; callbacks, objects and `Signal`/`ReadonlySignal` values are permitted and type-checked normally.

Static-to-static composition is ordinary JSX inlined on the server and never crosses a runtime boundary.

### Explain, inspect and document components

Use the CLI to inspect exactly what the compiler inferred for a component or route:

```sh
oe explain app/components/quote-editor.tsx --json
oe cem --out custom-elements.json
oe doctor --strict
```

`oe explain <file-or-route> [--json]` reports the static or live verdict, the exact trigger line and symbol, generated tag, root mode, default hydration strategy, attached stylesheets, driver tier (direct vs sliced features) and measured closure bytes. `oe cem [--out <path>] [--json]` emits a standard Custom Elements Manifest for the project's live components. `oe doctor [--json] [--strict]` checks package health, peers, conventions, routes and components. All CLI commands are non-interactive under non-TTY stdin and support `--json`.

## Native Shadow DOM with Declarative Shadow DOM

Shadow DOM is opt-in through standard HTML Declarative Shadow DOM syntax. Return `<template shadowrootmode="open">` (or `"closed"`) as the root JSX element of the component:

```tsx
// app/components/hero-island.tsx
import { computed, signal } from '@openelement/element';
import './hero-island.css';

export default function HeroIsland() {
  const name = signal('my-app');
  const valid = computed(() => /^[a-z0-9][a-z0-9._-]{0,39}$/.test(name.value));

  return (
    <template shadowrootmode="open">
      <input
        value={name.value}
        aria-invalid={!valid.value}
        onInput={(event) => {
          name.value = (event.currentTarget as HTMLInputElement).value;
        }}
      />
      {valid.value ? null : <p role="alert">Use 1–40 lowercase characters.</p>}
    </template>
  );
}
```

- **Platform DSD root.** `<template shadowrootmode="open">` and `"closed"` are the native way to declare a shadow root. A `<template>` without `shadowrootmode` remains an ordinary HTML template. Standard DSD attributes — `shadowrootdelegatesfocus`, `shadowrootclonable`, `shadowrootserializable` — are forwarded natively. The `@openelement/element/jsx-runtime` types these template attributes.
- **Fail-closed root.** A dynamic or malformed DSD root declaration fails the build with [`OEC9052`](/errors/#OEC9052) instead of guessing a root mode.
- **Scoped styles.** Side-effect CSS imports in a shadow-root component attach to that component's shadow root (as a DSD `<link>` or shared `CSSStyleSheet`), never polluting the document head. Light DOM CSS imports are document CSS. External document stylesheets do not enter the shadow root; CSS custom properties and inherited properties still cross the boundary.
- **First paint without JavaScript.** A server-rendered shadow component emits its shadow root as Declarative Shadow DOM, so the browser parses and paints the initial template before any island script loads. On hydration, the generated `claim` adopts the existing DOM in place instead of clearing and rebuilding it; no `ssr` or `dsd` flags are needed.
- **Closed roots.** `shadowrootmode="closed"` hides `element.shadowRoot` and internal nodes from JavaScript, while `::part()` hooks and inherited custom properties continue to work. Events that must cross a shadow boundary in either mode need `composed: true` (and usually `bubbles: true`).

## Forms and useFormInternals

Call `useFormInternals()` inside a component to associate its host with the surrounding native form:

```tsx
// app/components/quantity-stepper.tsx
import { signal, useFormInternals } from '@openelement/element';

export default function QuantityStepper({ label = 'Quantity' }: { label?: string }) {
  const internals = useFormInternals();
  const qty = signal(1);
  const update = (next: number) => {
    qty.value = next;
    internals.setFormValue(String(next));
  };

  return (
    <template shadowrootmode="open">
      <label>
        {label}
        <button type="button" onClick={() => update(qty.value - 1)}>
          -
        </button>
        <output>{qty.value}</output>
        <button type="button" onClick={() => update(qty.value + 1)}>
          +
        </button>
      </label>
    </template>
  );
}
```

Calling `useFormInternals()` marks the component live and makes the compiler emit `static formAssociated = true` on the generated Custom Element class without a wrapper declaration. It returns the platform `ElementInternals` object, so `internals.setFormValue(...)`, `internals.setValidity(...)`, `internals.form` and the rest of the native API work directly. Call `setFormValue` whenever the value changes (and initialize it from `onConnect` or `effect()` if the starting value must be submitted before the first interaction).

A complete `<form>` and its native controls inside the same Shadow Root submit natively without JavaScript. When a Light DOM `<form>` surrounds a custom element whose control lives inside its shadow root, the host must be form-associated — `useFormInternals()` provides that — but an `ElementInternals` control cannot associate before its script loads. When a form must submit reliably without JavaScript, keep the `<form>` and native inputs in the Light DOM. The `<Form>` enhancement layer scans open shadow roots, so forms inside open shadow components are enhanced too, while native submission remains the fallback.

The legacy `formAssociated` option on Layer-2 `defineElement` remains accepted as deprecated during the Beta 4 compatibility window; prefer `useFormInternals()`.

## Signals, lifecycle and DOM references

`signal` is writable state and `computed` derives a value from other signals. Reads in the template compile to individual update points rather than re-running the whole component. The reactive primitives exported by `@openelement/element` are:

| Primitive | Contract |
| --- | --- |
| `signal<T>(initialValue)` | Creates a `WritableSignal<T>`. Read and write `.value`; `.subscribe(fn)` calls `fn` on later changes and returns an unsubscribe function. The public types are `WritableSignal`, `ReadonlySignal` and the `Signal` union. |
| `computed<T>(fn)` | Creates a `ReadonlySignal<T>` that derives its `.value` from the signals read inside `fn`. |
| `effect(fn)` | Runs a tracking side effect and reruns it when signals read inside change; returns a stop function (`Unsubscribe`). A direct top-level `effect(fn)` statement in a compiled component is automatically connection-scoped: it skips SSR, starts on connect, disposes on disconnect and restarts on reconnect. Nested uses inside `onConnect` or plain modules keep their ordinary behavior. |
| `batch(fn)` | Runs `fn` and publishes all signal writes inside as one reactive transaction. Returns the value returned by `fn`. |
| `untrack(fn)` | Runs `fn` without recording the signal reads inside as dependencies of the surrounding effect or computed. Returns the value returned by `fn`. |

### Lifecycle and host hooks

The lifecycle, error, event and DOM hooks are compiler intrinsics imported from `@openelement/element`. They are erased into the compiled element; calling the runtime placeholder outside the compiler pipeline fails closed. A direct top-level `effect(fn)` statement is also connection-scoped automatically; keep `onConnect` for imperative host setup and DOM listeners.

- `onConnect(callback)` runs on every connection of the element (initial mount and each reconnect). `callback` receives an optional `env` argument `{ host, signal, states }` and may return a cleanup function; the cleanup runs when that connection ends, and `env.signal` aborts at the start of disconnection before cleanups run. A reconnect receives a fresh signal.
- `onDispose(callback)` runs exactly once when the element instance is torn down, after that connection's cleanup. Its `env.signal` is the instance-lifetime teardown signal and is already aborted inside the callback.
- `onPropertyChange(callback)` runs after a **declared** property of the component commits a new value from an attribute write or a property write, never during setup. Primitive TypeScript props are declared reactive properties automatically, so `step` below is observed. The event carries `{ host, signal, name, value }`.
- `onError(callback)` is the per-element error boundary. It catches values escaping from the element's own work — the connect/claim pass and update-phase writes or DOM event handlers — and receives `{ host, signal, states, error }`, with `error` exactly as thrown. Handling the error prevents it from escaping, but does not undo partial DOM state; a handler that throws replaces the original error. It is client-owned and never runs during server rendering.
- `emit(name, detail?, options?)` dispatches a native `CustomEvent` on the host element and returns the `dispatchEvent` boolean. It defaults to `bubbles: true` and `composed: true`; `options` accepts `EmitOptions` (`bubbles`, `composed`, `cancelable`) and overrides those defaults. The compiler erases the call into `host.dispatchEvent(new CustomEvent(...))` with no shared runtime helper, so calling it outside compiled code fails closed.
- `ref<T>(callback?)` creates a stable handle for one native element in the template. Pass the handle to JSX as `ref={input}`; its `.current` points at the element while attached and is cleared on detach. The optional callback runs with the element on attach and `null` on detach (after the cleanup it returned). The handle is not reactive: reading `.current` does not track updates, and the handle must be used only as a template `ref`. `ref` is supported by the direct driver, so using it no longer forces a larger generic driver or a `querySelector` workaround.
- `useHost()` returns the owning `HTMLElement` of the component instance. The read is not reactive and needs no cleanup; use it when an expression needs the host instead of a callback parameter.
- `useFormInternals()` returns the component's `ElementInternals` and makes the host form-associated (see Forms and useFormInternals above).

### Global allowlist and SSR-safe globals

The compiler enforces a tiered standard-global allowlist so ordinary JavaScript and DOM code reads naturally:

- **Tier 1 — universal ECMAScript and WinterCG globals (allowed anywhere):** `Math`, `Number`, `String`, `Boolean`, `BigInt`, `Array`, `Object`, `JSON`, `Intl`, `Date`, `RegExp`, `Map`, `Set`, `WeakMap`, `WeakSet`, `Promise`, `Symbol`, `Error`, `TypeError`, `RangeError`, `URL`, `URLSearchParams`, `TextEncoder`, `TextDecoder`, `AbortController`, `AbortSignal`, `Headers`, `Request`, `Response`, `FormData`, `crypto`, `structuredClone`, `console`, `isNaN`, `isFinite`, `parseInt`, `parseFloat`, `encodeURIComponent` and `decodeURIComponent`.
- **Tier 2 — browser and DOM globals (allowed only inside client-only scopes: event handlers, `effect`, `onConnect`, `onDispose`):** `window`, `document`, `navigator`, `location`, `history`, `localStorage`, `sessionStorage`, `performance`, `setTimeout`, `clearTimeout`, `setInterval`, `clearInterval`, `requestAnimationFrame`, `cancelAnimationFrame`, `queueMicrotask`, `customElements`, `CustomEvent`, `Event`, `HTMLElement`, `Element`, `Node`, `ResizeObserver`, `IntersectionObserver`, `MutationObserver`, `matchMedia` and `getComputedStyle`.

Reference a Tier 2 global in top-level component setup or an SSR render expression and the build fails closed with [`OEC9043`](/errors/#OEC9043), directing the access into `effect()`, `onConnect()`, `onDispose()`, `ref()` or an event handler. Write `Math.min(...)`, `setInterval(...)`, `document.title` and `localStorage.getItem(...)` directly in the scopes that admit them; no prefix indirection is needed.

```tsx
// app/components/draft-recorder.tsx
import {
  effect,
  emit,
  onConnect,
  onDispose,
  onPropertyChange,
  ref,
  signal,
  useHost,
} from '@openelement/element';

export default function DraftRecorder({ step = 1 }: { step?: number }) {
  const quantity = signal(1);
  const input = ref<HTMLInputElement>((element) => element?.focus());
  const host = useHost();

  effect(() => {
    localStorage.setItem('quote:quantity', String(quantity.value));
    emit('quantity-change', { quantity: quantity.value });
    return () => localStorage.removeItem('quote:quantity');
  });

  onConnect(() => {
    host.dataset.ready = 'true';
    return () => {
      delete host.dataset.ready;
    };
  });

  onPropertyChange((event) => {
    if (event.name === 'step') quantity.value += Number(event.value) - 1;
  });

  onDispose(() => host.removeAttribute('data-ready'));

  return (
    <div>
      <input ref={input} type="number" min="1" step={step} aria-label="Quantity" />
      <button type="button" onClick={() => quantity.value++}>
        Quantity: {quantity.value}
      </button>
    </div>
  );
}
```

Use local state for values that change frequently, and props for values the parent page passes in. Props crossing the server-to-island boundary must be serializable plain data; use events or context for functions and object graphs.

### Context

Element's context API uses the Community Context Protocol: a `context-request` event that bubbles and is composed, keyed by a `Symbol`, so providers and consumers find each other through ordinary DOM propagation even across shadow boundaries.

- `createContext<T>(key, defaultValue)` creates a frozen token `{ key, defaultValue }` from a `Symbol` and its fallback value.
- `provideContext(context, read)` is the compiler intrinsic for a component provider. The second argument is a value thunk; the compiler re-reads it on connect and after a declared property commit, so the provider follows property changes without a second reactivity model. The nearest provider wins; registration and cleanup follow connect and disconnect.
- `useContext(context)` is the compiler intrinsic for a consumer. It returns a persistent `ReadonlySignal<T>` bound to the nearest provider (or the context default when none exists). Reading `.value` in a template updates when the provider changes; reading it in an event handler also sees the live value.
- `attachContextProvider(host, context, value)` is the runtime helper (also exported from the root entry) for imperative elements that are not compiled components. It attaches the same protocol listener to `host` and returns an unsubscribe function.

```ts
// app/theme-context.ts
import { createContext } from '@openelement/element';

export const ThemeContext = createContext(Symbol('theme'), 'light');
```

```tsx
// app/components/theme-provider.tsx
import { provideContext } from '@openelement/element';
import { ThemeContext } from '../theme-context.ts';

export default function ThemeProvider({ theme = 'light' }: { theme?: string }) {
  provideContext(ThemeContext, () => theme);
  return (
    <template shadowrootmode="open">
      <slot />
    </template>
  );
}
```

```tsx
// app/components/theme-pill.tsx
import { useContext } from '@openelement/element';
import { ThemeContext } from '../theme-context.ts';

export default function ThemePill() {
  const theme = useContext(ThemeContext);
  return <span>{theme.value}</span>;
}
```

```tsx
// app/routes/index.tsx (excerpt)
import ThemeProvider from '../components/theme-provider.tsx';
import ThemePill from '../components/theme-pill.tsx';

export default function HomePage() {
  return (
    <main>
      <ThemeProvider theme="dark">
        <ThemePill />
      </ThemeProvider>
    </main>
  );
}
```

Wrap consumers in the provider component; the provider's shadow `<slot>` projects the consumer into its shadow tree while `context-request` crosses the boundary. See [Lit and standalone interop](/guides/interop/) for sharing the same token with Lit through `LitContextController`.

### Error telemetry

`setErrorTelemetryHook(hook)` installs a process-wide runtime error hook. It is a single-owner slot: a later install replaces the current hook rather than stacking, and the returned unsubscribe removes only its own registration. Without a hook, `reportError(error)` falls back to `console.error`. The hook receives a `RuntimeErrorEvent` with `code`, `phase` (`ssr`, `claim`, `mount`, `update` or `navigation`), `message`, optional `cause` and `recoverable`. `formatError(error)` renders an error and its cause chain, and `OpenElementError` is the error class shared across the framework.

```ts
import { setErrorTelemetryHook } from '@openelement/element';

const stop = setErrorTelemetryHook((event) => {
  console.error('[client error]', event.code, event.phase, event.message);
});

// Remove this registration later, for example during hot reload cleanup.
stop();
```

### Trusted HTML

Ordinary JSX text and attributes are escaped automatically. When an HTML string has already been reviewed or sanitized and must be emitted as markup, wrap it with `trustedHtml()` and render it only through an `innerHTML` sink carrying the `trustedHtml` marker:

```tsx
import { trustedHtml } from '@openelement/element';

// Only pass HTML that has already been reviewed or sanitized.
const reviewed = trustedHtml('<strong>Reviewed</strong>');

export default function ReviewedNote() {
  return <p innerHTML={reviewed} trustedHtml></p>;
}
```

`trustedHtml()` is a trust boundary, not a sanitizer: plain strings and unbranded `{ html: '…' }` objects fail with `OE_UNTRUSTED_HTML_SINK`, and the brand does not survive JSON serialization. See [Security](/guides/security/) for the full boundary.

## Light DOM, Shadow DOM and slots

The default Light DOM component renders directly into the document tree, inherits document styles and fits native form controls. Choose a Shadow Root when you need style isolation or want to keep selectors from leaking in: return a native `<template shadowrootmode="open">` (or `"closed"`) root, import its stylesheet with a side-effect CSS import, and the compiler keeps that CSS inside the shadow root. External document stylesheets do not enter the root, while CSS custom properties and inherited properties still cross the boundary. Elements carrying a `part` attribute can be targeted from outside with `::part()`.

A native `<slot>` projects light-DOM children supplied by the caller; a named `<slot name="footer">` matches `slot="footer"` on the child:

```tsx
// app/components/info-card.tsx
import './info-card.css';

export default function InfoCard() {
  return (
    <template shadowrootmode="open">
      <article part="card">
        <slot></slot>
        <slot name="footer"></slot>
      </article>
    </template>
  );
}
```

Call it with children between the tags: `<InfoCard><p>Body</p><span slot="footer">Tax included</span></InfoCard>`. The module name `info-card.tsx` derives the tag `info-card` (confirm any generated tag with `oe explain` or `oe cem`), so external CSS writes `info-card::part(card) { border: 1px solid var(--color-line); }`, and the component accepts `padding: var(--card-padding, 1rem)` on the inside. Both `shadowrootmode="open"` and `"closed"` expose `part` elements to `::part()` and inherited custom properties; `closed` only hides `element.shadowRoot` and internal nodes from JavaScript. Custom events that need to cross a shadow boundary in either mode must set `composed: true` (and usually `bubbles: true`).

## Composition guidance

Choose the smallest mechanism that makes the interaction work, in this order:

1. **Pure HTML/CSS zero-JS controls first (P1/P4).** If a native element and a CSS state selector express the behavior — `<details>`/`<summary>` for disclosure, `<input type="radio">` + `<label>` + `:checked` for tab-like view switching, `<input type="checkbox">` + `<label>` for toggles, native `<form>` submission — ship it as plain HTML/CSS with `0 B` of JavaScript. Keep the inputs keyboard-reachable (`sr-only`, never `display: none`), group radios in a `<fieldset>` with an `sr-only` `<legend>` (or `role="radiogroup"` with an `aria-label`), and drive the active and focus styles from `:checked` and `:focus-visible` on the visible `<label>` instead of assigning ARIA `tab`/`tablist` roles to non-tab controls. The homepage Inspector's four views and its No-JS Snapshot toggle use this pattern.
2. **Declarative `<slot>` composition.** When a component owns layout, styling or semantics but the caller supplies the content, project light-DOM children with `<slot>`, and match a named `<slot name="footer">` with `slot="footer"` on the child. Slots are native, work during SSR and Declarative Shadow DOM, and need no JavaScript to distribute content.
3. **Compose child components and Context.** When markup needs shared state, pass serializable props to child components, or provide reactive state with `provideContext`/`useContext` (WCCG `context-request`) for descendant islands. Prefer local state and explicit props; use Context for cross-boundary shared state rather than document-level event buses.
4. **Imperative `<slot>` controllers are an escape hatch, not a recommended pattern.** A component whose only job is `querySelectorAll` over projected children followed by `addEventListener`/`setAttribute` wiring — like the homepage's former X-Ray tab controller — duplicates behavior the platform already provides, adds an island chunk and hydration dependency, and leaves its controls broken when JavaScript is disabled. Write one only when a third-party widget or an opaque platform API genuinely requires imperative DOM control; keep it small and isolated, and document why the declarative alternatives do not fit.

## Layer-2 escape hatch: publishable component packages

`defineElement(Component, options)` remains the sole explicit wrapper API, narrowed to external Web Component contract metadata that cannot live on a call site or a `<template>`: a stable public tag for a published npm component package, the default hydration strategy, attribute/reflection mappings and an explicit liveness marker. **Application authoring never requires `defineElement`.** Use zero-config components for app code; use `defineElement` when you publish a component package (where the explicit public `tag` is required) or need an explicit tag override in a standalone module.

```tsx
// src/stepper.tsx — a publishable component package module
import { defineElement, signal, useFormInternals } from '@openelement/element';
import './stepper.css';

function AcmeStepper({ disabled = false }: { disabled?: boolean }) {
  const internals = useFormInternals();
  const qty = signal(1);
  return (
    <template shadowrootmode="open">
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          qty.value++;
          internals.setFormValue(String(qty.value));
        }}
      >
        {qty.value}
      </button>
    </template>
  );
}

export default defineElement(AcmeStepper, {
  tag: 'acme-stepper',
  props: { disabled: { reflect: true } },
});
```

The options argument must be a static literal object:

| Option | Meaning |
| --- | --- |
| `tag` | Public custom-element tag (lowercase ASCII with a hyphen, not reserved). Required for published live component package modules: a package build that omits the explicit tag fails with [`OE_COMPONENT_PACKAGE_BUILD_TAG_REQUIRED`](/errors/#OE_COMPONENT_PACKAGE_BUILD_TAG_REQUIRED). Optional in standalone modules when the deterministic generated tag is acceptable. |
| `hydrate` | Default hydration strategy when the caller does not pass `hydrate` at the call site: `'load'` (default), `'idle'`, `'visible'` or `'only'`. A call-site `hydrate` overrides it. |
| `props` | Optional per-property overrides `{ attribute?: string \| false; reflect?: boolean }`. Primitive TypeScript props are inferred automatically as reactive kebab-case attributes; only strings, numbers and booleans map to attributes, the component's props type must be a local interface or type literal, and defaults are derived from its declarations. Use this table only to set `reflect: true`, `attribute: false` or a custom attribute name. |
| `island` | Explicit liveness marker accepted as a static boolean for opaque or third-party imperative bridges. A standalone `defineElement` module already emits a live custom element, so it does not change delivery policy for ordinary components. |
| `root` (deprecated) | `'light' \| 'shadow' \| 'closed'`. Accepted during the Beta 4 compatibility window only; declare the root with `<template shadowrootmode="open">` or `"closed"` instead. |
| `formAssociated` (deprecated) | Accepted during the Beta 4 compatibility window only; call `useFormInternals()` inside the component instead. |

`styles` is never a `defineElement` option — not even an empty array. Import the stylesheet as a side-effect in the module (`import './stepper.css'`); the compiler inlines and adopts it into the element root (the document for a Light DOM root, or the open/closed shadow root otherwise), preserving non-CSS side-effect imports. Any explicit `styles` literal fails the build with [`OEIR_DEFINED_ELEMENT_STYLES_UNSUPPORTED`](/errors/#OEIR_DEFINED_ELEMENT_STYLES_UNSUPPORTED). You can also style through platform CSS such as `::part()` and CSS custom properties.

The component must be a local named function declaration and the options must be static literals; the compiler reports a located diagnostic for dynamic options, namespace or bridge imports, or multiple declarations in one module. Importing the module registers the element automatically; importing a module whose tag is already registered by a different constructor throws at registration time. In a mixed module that also default-exports a page, render the defined element by its custom-element tag (`<acme-stepper>`); a JSX reference to the function promoted by `defineElement` fails with a located diagnostic that names the tag.

## Using Element outside Router

Element does not depend on Router. A standalone Vite project installs `@openelement/element` and Vite, mounts `element()`, configures the JSX runtime, and imports components from the browser entry. Zero-config components are the default here too: `element()` infers liveness and derives the deterministic tag (`counter.tsx` → `oe-counter`) with no wrapper call.

```ts
// vite.config.ts
import { element } from '@openelement/element/vite';
import { defineConfig } from 'vite';

export default defineConfig({ plugins: [element()] });
```

```json
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "@openelement/element"
  },
  "include": ["src"]
}
```

When TypeScript should type imported `.css` sheets as `StyleSheetLike`, add `@openelement/element/css-modules` to `compilerOptions.types`; it is a types-only ambient declaration for `*.css` and resolves no runtime module.

```tsx
// src/counter.tsx
import { signal } from '@openelement/element';
import './counter.css';

export default function Counter({ label = 'Count' }: { label?: string }) {
  const count = signal(0);
  return (
    <button type="button" onClick={() => count.value++}>
      {label}: {count.value}
    </button>
  );
}
```

Primitive TypeScript props are inferred automatically as reactive kebab-case attributes; use the Layer-2 `defineElement` escape hatch when a standalone module or published package needs an explicit public tag or attribute/reflection metadata. Import the module once to register the element, then render the tag from plain HTML, React or Vue:

```html
<oe-counter label="Count"></oe-counter>
<script type="module" src="/src/main.ts"></script>
```

```ts
// src/main.ts
import './counter.tsx';
```

```tsx
// React: import the module once, then render the registered tag
import { createElement } from 'react';
import './counter.tsx';

export function App() {
  return createElement('oe-counter', { label: 'Count' });
}
```

```ts
// Vue: import the module once in the app entry
import { createApp } from 'vue';
import App from './App.vue';
import './counter.tsx';

createApp(App).mount('#app');
```

```html
<!-- src/App.vue template -->
<oe-counter label="Count"></oe-counter>
```

For arrays, objects or functions, set DOM properties on the element reference after it connects and listen for `CustomEvent`s with `addEventListener`; non-primitive values stay out of attributes. When a stable public tag is part of a package contract, declare it with Layer-2 `defineElement(Component, { tag: 'proof-counter' })` so HTML, React and Vue consumers never depend on a derived name.

## Upgrading from Beta 3

Beta 3 projects declared component metadata in an `export const openElement = { ... }` sidecar and used hand-written `<my-counter>` tags in pages. Beta 4 deprecates both: they keep working with `OEC9051` / `OEC9058` warnings until Beta 5 / 1.0 RC, and redundant `globalThis.` prefixes can be removed. Run `oe migrate beta4 --dry-run` to inspect the diff, then `oe migrate beta4` to rewrite components, call sites and CSS imports automatically. See the [Beta 3 → Beta 4 migration guide](https://github.com/open-element/openelement/blob/main/docs/architecture/beta4-migration.md), [`OEC9051`](/errors/#OEC9051) and [`OEC9058`](/errors/#OEC9058).

## Compiled components versus server components

| Aspect | Server component | Live compiled component |
| --- | --- | --- |
| Source | Plain function with no live triggers | Plain function using a live trigger: signals, hooks, event handler, `ref={...}`, DSD root or imported live child |
| Output | Server HTML with no host tag and no component JavaScript (`0 B`) | Deterministic custom-element tag, optional server HTML and DSD, and a client chunk loaded by call-site hydration |
| Props | Ordinary JSX props from the page; inlined on the server | Primitive props inferred as reactive attributes; server-to-island props must be statically serializable; live-to-live props may include callbacks and signals |
| State | None | `signal` / `computed` plus reactive declared props |
| Styles | Side-effect CSS imports are document CSS | Light DOM CSS imports are document CSS; `<template shadowrootmode>` CSS imports stay in the shadow root |
| Form association | Native `<form>` controls in Light DOM | `useFormInternals()` emits `static formAssociated = true` |
| Composition | Imported and rendered as JSX (`<PriceNote price={25} />`) | Imported and rendered as JSX (`<QuoteEditor price={25} hydrate="visible" />`); optional Layer-2 `defineElement` for published packages and explicit tags |
| Client JavaScript | `0 B` | Only that island's compiled closure, loaded when its hydration trigger fires |

For the full export and type surface, see [Element API](/reference/element/). For causes and fixes, look up the diagnostic codes in [Error codes](/errors/), including [`OEC9043`](/errors/#OEC9043), [`OEC9050`](/errors/#OEC9050), [`OEC9052`](/errors/#OEC9052), [`OEC9053`](/errors/#OEC9053), [`OEC9054`](/errors/#OEC9054), [`OEC9055`](/errors/#OEC9055), [`OEC9056`](/errors/#OEC9056) and [`OEC9058`](/errors/#OEC9058). Continue with [Forms](/guides/forms/), [Styling and DSD](/guides/styling/), [Lit and standalone interop](/guides/interop/), [Security](/guides/security/) and the [FAQ](/guides/faq/).
