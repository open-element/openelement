---
title: 'Components'
lede: 'Element compiles TSX function components into native Custom Elements, with an openElement sidecar for root mode, styles and delivery policy.'
---

## Two kinds of components

`app/components` holds two kinds of components, distinguished by their source rather than a manual switch:

- **Server components** are plain function components with no signals and no browser events. They render to HTML on the server and send no component JavaScript.
- **Compiled components (islands)** carry an `openElement` sidecar and use client features such as `signal` and `onClick`. They compile to native Custom Elements and hydrate in the browser according to their delivery policy.

A server component is imported and composed like a local function:

```tsx
// app/components/price-note.tsx
export default function PriceNote(props: { price: number }) {
  return <p>Unit price: {props.price}</p>;
}
```

Render it in a page as `<PriceNote price={25} />`. It has no sidecar and no tag name; the build turns it into HTML and the browser receives no script for it.

## Declare an interactive component

An interactive component default-exports a function and exports a plain `openElement` object. The sidecar is static data read at build time, not a runtime call:

```tsx
// app/components/quote-editor.tsx
import { computed, signal } from '@openelement/element';

export const openElement = {
  root: 'shadow',
  hydrate: 'load',
  styles: ['./quote-editor.css'],
  properties: { price: { default: 25 } },
};

export default function QuoteEditor(props: { price: number }) {
  const quantity = signal(1);
  const total = computed(() => quantity.value * props.price);
  return (
    <div>
      <button type="button" aria-label="Decrease quantity" onClick={() => quantity.value--}>-</button>
      <output>{quantity.value} × {props.price} = {total.value}</output>
      <button type="button" aria-label="Increase quantity" onClick={() => quantity.value++}>+</button>
    </div>
  );
}
```

The filename derives the `<quote-editor>` tag, so a page can use `<quote-editor price={25}></quote-editor>` without importing or registering it. Here `properties.price` exists only to set a non-zero default. Primitive TypeScript props (`string`, `number` and `boolean`) are inferred automatically as reactive kebab-case attributes with type-zero defaults (or parameter defaults), so a component typed `props: { price?: number; max?: number }` exposes `price` and `max` without a `properties` table. Declare `openElement.properties` only to override a default, set `reflect: true`, disable the attribute channel with `attribute: false`, choose a custom attribute name, or declare a non-primitive prop (arrays, objects and `trustedHtml` require `attribute: false` and an explicit default).

### Sidecar options

The sidecar object must be a static literal so the build can read it without executing the module. Its public fields are:

| Field | Meaning |
| --- | --- |
| `tag` | Explicit custom-element tag. Usually omitted because the filename derives it; set it when a component lives outside the configured directory or needs another tag. A module the path convention already owns may declare `tag` only when it agrees with the derived tag. |
| `root` | `light` (default) renders into the document tree; `shadow` creates an open Shadow Root; `closed` creates a closed one. With server rendering enabled, both shadow modes use Declarative Shadow DOM. |
| `hydrate` | When the browser loads the module: `load`, `idle`, `visible`, `media`, `only` or `none`. Omitted, it falls back to the build's `island.upgradeStrategy`, which defaults to `idle`. `media` requires `media` in the sidecar. `only` is browser-only and forces `ssr` and `dsd` off; `none` emits no client chunk (server-rendered markup only). |
| `media` | Media query required by the `media` delivery strategy. |
| `ssr` | Whether the server renders the island's content. Local islands render on the server by default; `ssr: false` renders only in the browser. |
| `dsd` | Whether a shadow root is emitted as Declarative Shadow DOM when server-rendered. With SSR active, `root: 'shadow'` and `root: 'closed'` use DSD by default, so `dsd: true` is redundant; set `dsd: false` to opt out. `dsd` has no effect on a light root. |
| `styles` | A static array of `.css` paths resolved relative to the component module. Server-rendered shadow components deliver the sheet inside the DSD template; client-only shadow components import it when the module loads. A light-root component may also declare `styles`; its sheet reaches the document wrapped in `@scope (<tag>)`. Concatenated strings and spread expressions are rejected. |
| `properties` | Optional `openElement.properties` per-prop overrides: `default` initial value, `attribute` name or `false`, and `reflect` for writing property changes back to an attribute. Primitive TypeScript props are inferred automatically as reactive kebab-case attributes; declare an entry only to override a default, set `reflect: true`, disable the channel with `attribute: false`, choose a custom attribute name, or declare non-primitive props (arrays, objects and `trustedHtml` require `attribute: false` and an explicit default). `reflect: true` requires an attribute channel. |
| `formAssociated` | Associate the host with its surrounding native form (`static formAssociated = true` and `ElementInternals`). The form value is the declared string property named `value`; optional boolean `required` and `disabled` properties enable validation and fieldset-disabled mirroring. |
| `delegatesFocus` | Delegate focus to the shadow root (`shadowrootdelegatesfocus` in DSD and `attachShadow({ delegatesFocus: true })` for a client-created root). Requires `root: 'shadow'`. |
| `scopedElements` | Imported, registration-free constructors local to this shadow island (a per-shadow custom element registry). |
| `tags`, `tagNames`, `exportNames` | Delivery metadata used by generated artifact producers and package components; local components normally need none of them. `tags` lists custom-element tags delivered by one capability module, `tagNames` is an accepted alias, and `exportNames` maps a tag to a named constructor export. |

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
- `onPropertyChange(callback)` runs after a **declared** property of the component commits a new value from an attribute write or a property write, never during setup. The event carries `{ host, signal, name, value }`.
- `onError(callback)` is the per-element error boundary. It catches values escaping from the element's own work — the connect/claim pass and update-phase writes or DOM event handlers — and receives `{ host, signal, states, error }`, with `error` exactly as thrown. Handling the error prevents it from escaping, but does not undo partial DOM state; a handler that throws replaces the original error. It is client-owned and never runs during server rendering.
- `emit(name, detail?, options?)` dispatches a native `CustomEvent` on the host element and returns the `dispatchEvent` boolean. It defaults to `bubbles: true` and `composed: true`; `options` accepts `EmitOptions` (`bubbles`, `composed`, `cancelable`) and overrides those defaults. The compiler erases the call into `host.dispatchEvent(new CustomEvent(...))` with no shared runtime helper, so calling it outside compiled code fails closed.
- `ref<T>(callback?)` creates a stable handle for one native element in the template. Pass the handle to JSX as `ref={input}`; its `.current` points at the element while attached and is cleared on detach. The optional callback runs with the element on attach and `null` on detach (after the cleanup it returned). The handle is not reactive: reading `.current` does not track updates, and the handle must be used only as a template `ref`.
- `useHost()` returns the owning `HTMLElement` of the component instance. The read is not reactive and needs no cleanup; use it when an expression needs the host instead of a callback parameter.

```tsx
import { effect, emit, onConnect, onDispose, onPropertyChange, ref, signal, useHost } from '@openelement/element';

export const openElement = {
  root: 'shadow', hydrate: 'load', ssr: false,
  properties: { step: { default: 1, reflect: true } },
};

export default function DraftRecorder(props: { step: number }) {
  const quantity = signal(1);
  const input = ref<HTMLInputElement>((element) => element?.focus());
  const host = useHost();

  effect(() => {
    globalThis.localStorage.setItem('quote:quantity', String(quantity.value));
    emit('quantity-change', { quantity: quantity.value });
    return () => globalThis.localStorage.removeItem('quote:quantity');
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
      <input ref={input} type="number" min="1" step={props.step} aria-label="Quantity" />
      <button type="button" onClick={() => quantity.value++}>Quantity: {quantity.value}</button>
    </div>
  );
}
```

Use local state for values that change frequently, and declared `properties` for values the host page passes in from markup or script. Values crossing a component boundary should be serializable plain data; use events or context for functions and object graphs.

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

export const openElement = {
  root: 'shadow', hydrate: 'idle',
  properties: { theme: { default: 'light' } },
};

export default function ThemeProvider(props: { theme: string }) {
  provideContext(ThemeContext, () => props.theme);
  return <slot></slot>;
}
```

```tsx
// app/components/theme-pill.tsx
import { useContext } from '@openelement/element';
import { ThemeContext } from '../theme-context.ts';

export const openElement = { root: 'shadow', hydrate: 'idle' };

export default function ThemePill() {
  const theme = useContext(ThemeContext);
  return <span>{theme.value}</span>;
}
```

Use the provider element around consumers: `<theme-provider theme="dark"><theme-pill></theme-pill></theme-provider>`.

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

The default Light DOM component renders directly into the document tree, inherits document styles and fits native form controls. Choose a Shadow Root when you need style isolation or want to keep selectors from leaking in: shadow styles come from the sidecar's `styles`, external stylesheets do not enter the root, and CSS custom properties and inherited properties still cross the boundary. Elements carrying a `part` attribute can be targeted from outside with `::part()`.

A native `<slot>` projects light-DOM children supplied by the caller; a named `<slot name="footer">` matches `slot="footer"` on the child:

```tsx
// app/components/info-card.tsx
export const openElement = { root: 'shadow', hydrate: 'idle' };

export default function InfoCard() {
  return <article part="card"><slot></slot><slot name="footer"></slot></article>;
}
```

Use it with children between the tags: `<info-card><p>Body</p><span slot="footer">Tax included</span></info-card>`. From outside, `info-card::part(card) { border: 1px solid var(--color-line); }` styles the card, and the component can accept `padding: var(--card-padding, 1rem)` on the inside. Both `root: 'shadow'` (open) and `root: 'closed'` expose `part` elements to `::part()` and inherited custom properties; `closed` only hides `element.shadowRoot` and internal nodes from JavaScript. Custom events that need to cross a shadow boundary in either mode must set `composed: true` (and usually `bubbles: true`).

## Composition guidance

Choose the smallest mechanism that makes the interaction work, in this order:

1. **Pure HTML/CSS zero-JS controls first (P1/P4).** If a native element and a CSS state selector express the behavior — `<details>`/`<summary>` for disclosure, `<input type="radio">` + `<label>` + `:checked` for tab-like view switching, `<input type="checkbox">` + `<label>` for toggles, native `<form>` submission — ship it as plain HTML/CSS with `0 B` of JavaScript. Keep the inputs keyboard-reachable (`sr-only`, never `display: none`), group radios in a `<fieldset>` with an `sr-only` `<legend>` (or `role="radiogroup"` with an `aria-label`), and drive the active and focus styles from `:checked` and `:focus-visible` on the visible `<label>` instead of assigning ARIA `tab`/`tablist` roles to non-tab controls. The homepage Inspector's four views and its No-JS Snapshot toggle use this pattern.
2. **Declarative `<slot>` composition.** When a component owns layout, styling or semantics but the caller supplies the content, project light-DOM children with `<slot>`, and match a named `<slot name="footer">` with `slot="footer"` on the child. Slots are native, work during SSR and Declarative Shadow DOM, and need no JavaScript to distribute content.
3. **Compose child components and Context.** When markup needs shared state, pass serializable props to child components, or provide reactive state with `provideContext`/`useContext` (WCCG `context-request`) for descendant islands. Prefer local state and explicit props; use Context for cross-boundary shared state rather than document-level event buses.
4. **Imperative `<slot>` controllers are an escape hatch, not a recommended pattern.** A component whose only job is `querySelectorAll` over projected children followed by `addEventListener`/`setAttribute` wiring — like the homepage's former X-Ray tab controller — duplicates behavior the platform already provides, adds an island chunk and hydration dependency, and leaves its controls broken when JavaScript is disabled. Write one only when a third-party widget or an opaque platform API genuinely requires imperative DOM control; keep it small and isolated, and document why the declarative alternatives do not fit.

## Using Element outside Router

Element does not depend on Router. A standalone Vite project installs `@openelement/element` and Vite, mounts `element()`, and imports the component from the browser entry:

```ts
// vite.config.ts
import { element } from '@openelement/element/vite';
import { defineConfig } from 'vite';

export default defineConfig({ plugins: [element()] });
```

In a standalone project, declare the host and its properties with `defineElement(Component, options)`. It always takes **two arguments**: the component function and an options object (pass `{}` when no options are needed):

```tsx
// counter.tsx
import { defineElement, signal } from '@openelement/element';

function Counter(props: { label: string }) {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>{props.label}: {count.value}</button>;
}

export const CounterElement = defineElement(Counter, {
  tag: 'proof-counter',
  root: 'shadow',
  props: { label: { reflect: true } },
});
```

Import `CounterElement` from the browser entry; the compiled module registers the element under its `tag` and reflects `label` as an attribute. The typed `label: string` prop is inferred automatically as a reactive `label` attribute; `props.label` only adds `reflect: true`. The second argument is a static literal object and accepts:

| Option | Meaning |
| --- | --- |
| `tag` | Custom-element tag (lowercase ASCII with a hyphen, not reserved). If omitted, the compiler synthesizes a deterministic `oe-<module-stem>-<hash>` tag; declare an explicit tag for a stable public name. |
| `root` | `'light' \| 'shadow' \| 'closed'`. Defaults to `'light'`; `'shadow'` creates an open Shadow Root and `'closed'` a closed one. |
| `formAssociated` | Associate the host with a surrounding form via `ElementInternals`. |
| `island` | Explicit liveness marker accepted as a static boolean. A standalone `defineElement` module already emits a live custom element, so it does not change delivery policy. |
| `props` | Optional per-property overrides `{ attribute?: string \| false; reflect?: boolean }`. Primitive TypeScript props are inferred automatically as reactive kebab-case attributes; only strings, numbers and booleans map to attributes, the component's props type must be a local interface or type literal, and defaults are derived from its declarations. Use this table only to set `reflect: true`, `attribute: false`, or a custom attribute name. |

The component must be a local named function declaration and the options must be static literals; the compiler reports a located diagnostic for dynamic options, namespace/bridge imports or multiple declarations in one module. The standalone `defineElement` public options do not include `styles`: any explicit `styles` literal — including an empty array — fails the build with `OEIR_DEFINED_ELEMENT_STYLES_UNSUPPORTED` instead of being ignored or silently dropping CSS. `styles` belongs only to the Router `openElement` sidecar. For standalone elements, import the stylesheet explicitly in that module (`import './counter.css'`): the compiler inlines the module's CSS imports and adopts the resulting stylesheets into the element root (the document for a light root, or the open/closed shadow root otherwise), preserving non-CSS side-effect imports. You can also style through platform CSS such as `::part()` and CSS custom properties; [Styling and DSD](/guides/styling/) covers the type-only `@openelement/element/css-modules` entry.

Importing the module registers the element automatically; importing a module whose tag is already registered by a different constructor throws at registration time. In a mixed module that also default-exports a page, render the defined element by its custom-element tag (`<proof-counter>`). A JSX `<Counter />` reference to the function promoted by `defineElement` fails with a located diagnostic that names the tag; use the tag string in JSX.

## Compiled components versus server components

| Aspect | Server component | Compiled component |
| --- | --- | --- |
| Source | Default-exported function, no sidecar, signals or events | Default-exported function with an `openElement` sidecar or `defineElement` |
| Output | Server HTML with no host tag and no component JavaScript | Custom-element tag, optional server HTML and DSD, client chunk loaded by policy |
| State | None; data arrives as props from the page | `signal` / `computed`, plus reactive properties declared in `properties` |
| Composition | Imported by a page or another component | Used by tag in a page, or rendered by another component |

Values crossing a component boundary should be serializable plain data. Do not rely on functions, `Map`, `Set` or custom class instances as properties; use events or context instead. For the complete export and type reference, see [Element API](/reference/element/).
