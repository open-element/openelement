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

export const openElement = { root: 'shadow', hydrate: 'load', ssr: true, dsd: true, properties: { price: { default: 25 } } };

export default function QuoteEditor(props: { price: number }) {
  const quantity = signal(1);
  const total = computed(() => quantity.value * props.price);
  return (
    <div>
      <button type="button" onClick={() => quantity.value--}>-</button>
      <output>{quantity.value} × {props.price} = {total.value}</output>
      <button type="button" onClick={() => quantity.value++}>+</button>
    </div>
  );
}
```

The filename derives the `<quote-editor>` tag, so a page can use `<quote-editor price={25}></quote-editor>` without importing or registering it. If a component lives outside the configured directory or needs another tag, declare `tag` in the sidecar.

| Field | Meaning |
| --- | --- |
| `tag` | Explicit custom-element tag. Usually omitted because the filename derives it; set it when a component lives outside the configured directory or needs another tag. |
| `root` | `light` (default) renders into the document tree; `shadow` creates an open Shadow Root; `closed` creates a closed one. |
| `hydrate` | When the browser loads the module: `load`, `idle`, `visible`, `media`, `only` or `none`. Omitted, it falls back to the build's `island.upgradeStrategy`, which defaults to `idle`. `media` requires a `media` query in the sidecar. |
| `ssr` / `dsd` | Local components render on the server by default: `ssr: true` emits HTML, and `root: 'shadow'` with `dsd: true` emits a Declarative Shadow DOM template. `ssr: false` renders only in the browser; `hydrate: 'only'` also forces both `ssr` and `dsd` off. |
| `styles` | An array of `.css` paths relative to the component module. Server-rendered shadow components deliver the sheet with their template; client-only shadow components import it when the module loads. A light-root component may also declare `styles`; its sheet reaches the document wrapped in `@scope (<tag>)`. |
| `properties` | One entry per reactive prop: `default` initial value, `attribute` name or `false`, and `reflect` for writing back to an attribute. Primitives map to attributes by default; arrays, objects and `trustedHtml` must use `attribute: false` and an explicit default. |

## Signals, lifecycle and DOM references

`signal` is writable state and `computed` derives a value from other signals. Reads in the template compile to individual update points rather than re-running the whole component. `effect` runs a side effect for values that are not written directly in markup and returns a stop function; `onConnect` runs whenever the element connects, and its returned function runs when that connection ends:

```tsx
import { effect, onConnect, signal } from '@openelement/element';

export const openElement = { root: 'shadow', hydrate: 'load', ssr: false };

export default function DraftRecorder() {
  const quantity = signal(1);
  onConnect(() => {
    const stop = effect(() =>
      globalThis.localStorage.setItem('quote:quantity', String(quantity.value)));
    return stop;
  });
  return <button type="button" onClick={() => quantity.value++}>Quantity: {quantity.value}</button>;
}
```

`effect` and `onConnect` run only in the browser; server rendering skips them. `onDispose` runs once when the element instance is torn down, after that connection's cleanup, which makes it the place for resources kept across reconnects. `ref` holds a stable handle to a native element in the template; the same handle survives a reconnect, and `current` is cleared on detach:

```tsx
import { ref } from '@openelement/element';

export const openElement = { root: 'shadow', hydrate: 'load', ssr: true, dsd: true };

export default function SearchBox() {
  const input = ref<HTMLInputElement>((element) => { element?.focus(); });
  return <input ref={input} type="search" aria-label="Search" />;
}
```

Use a handle only as a template `ref` value; it is not reactive and reading `current` does not trigger updates. `trustedHtml()` marks HTML you have already reviewed and belongs only on an `innerHTML` sink carrying the `trustedHtml` marker; see [Security](/guides/security/).

## Light DOM, Shadow DOM and slots

The default Light DOM component renders directly into the document tree, inherits document styles and fits native form controls. Choose a Shadow Root when you need style isolation or want to keep selectors from leaking in: shadow styles come from the sidecar's `styles`, external stylesheets do not enter the root, CSS custom properties and inherited properties still cross the boundary, and elements carrying a `part` attribute can be targeted with `::part()`.

A native `<slot>` projects light-DOM children supplied by the caller; a named `<slot name="footer">` matches `slot="footer"` on the child:

```tsx
// app/components/info-card.tsx
export const openElement = { root: 'shadow', hydrate: 'idle', ssr: true, dsd: true };

export default function InfoCard() {
  return <article part="card"><slot></slot><slot name="footer"></slot></article>;
}
```

Use it with children between the tags: `<info-card><p>Body</p><span slot="footer">Tax included</span></info-card>`. From outside, `info-card::part(card) { border: 1px solid var(--color-line); }` styles the card, and the component can accept `padding: var(--card-padding, 1rem)` on the inside. A `closed` root hides `shadowRoot` and internal nodes from script, but `::part()` still styles elements that explicitly expose a `part` attribute.

## Using Element outside Router

Element does not depend on Router. A standalone Vite project installs `@openelement/element` and Vite, mounts `element()`, and imports the component from the browser entry:

```ts
// vite.config.ts
import { element } from '@openelement/element/vite';
import { defineConfig } from 'vite';

export default defineConfig({ plugins: [element()] });
```

In a standalone project, declare the host and its properties with `defineElement(Component, options)`, the second entry point outside Router's compiled-component scan:

```tsx
// counter.tsx
import { defineElement, signal } from '@openelement/element';

function Counter(props: { label: string }) {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>{props.label}: {count.value}</button>;
}

export const CounterElement = defineElement(Counter, {
  tag: 'proof-counter',
  shadow: true,
  props: { label: { reflect: true } },
});
```

Import `CounterElement` from the browser entry; the module registers the element under its `tag` and reflects `label` as an attribute. These snippets build with `@openelement/element/vite` and Vite alone. In a Router application, prefer the sidecar so the build discovers tags and client chunks together.

The standalone `defineElement` public options do not include `styles`: any explicit `styles` literal — including an empty array — fails the build with `OEIR_DEFINED_ELEMENT_STYLES_UNSUPPORTED` instead of being ignored or silently dropping CSS. `styles` belongs only to the Router `openElement` sidecar. For standalone elements, import the stylesheet explicitly in that module (`import './counter.css'`): the compiler inlines the module's CSS imports and adopts the resulting stylesheets into the element root (the document for a light root, or the open/closed shadow root otherwise), preserving non-CSS side-effect imports. You can also style through platform CSS such as `::part()` and CSS custom properties.

In a mixed module that also default-exports a page, render the defined element by its custom-element tag (`<proof-counter>`). A JSX `<Counter />` reference to the function promoted by `defineElement` fails with a located diagnostic that names the tag; use the tag string in JSX. `island` is accepted as an explicit liveness marker, but a standalone `defineElement` module already emits a live custom element, so it does not change its delivery policy.

## Compiled components versus server components

| Aspect | Server component | Compiled component |
| --- | --- | --- |
| Source | Default-exported function, no sidecar, signals or events | Default-exported function with an `openElement` sidecar or `defineElement` |
| Output | Server HTML with no host tag and no component JavaScript | Custom-element tag, optional server HTML and DSD, client chunk loaded by policy |
| State | None; data arrives as props from the page | `signal` / `computed`, plus reactive properties declared in `properties` |
| Composition | Imported by a page or another component | Used by tag in a page, or rendered by another component |

Values crossing a component boundary should be serializable plain data. Do not rely on functions, `Map`, `Set` or custom class instances as properties; use events or context instead. For the complete export and type reference, see [Element API](/reference/element/).
