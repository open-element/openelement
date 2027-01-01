---
title: 'Lit and standalone interop'
lede: 'Server-render Lit components to Declarative Shadow DOM, hydrate them lazily, and run Element Custom Elements alongside any framework without a bridge runtime.'
---

## Sharing the platform contract

Element components and Lit components are both standard Custom Elements, so interoperating does not need a framework bridge or glue runtime. Share browser contracts instead:

- **Styling:** CSS custom properties on `:root` inherit across both shadow trees; `light-dark()` and `color-scheme` work in both.
- **State:** cross-framework state uses an ancestor WCCG `context-request` scope providing a per-subtree OpenElement Signal, plus the thin Lit `ReactiveController` adapter. Native DOM events with `bubbles: true, composed: true` remain the escape hatch for opaque third-party elements; the `detail` payload is plain data.
- **Composition:** native `<slot>` projection and attributes/properties follow platform rules.
- **Context:** `createContext` defines a Symbol-keyed token using the Community Context Protocol (`context-request`, bubbling and composed). `attachContextProvider(host, token, value)` publishes the same protocol from an imperative element or scope, and framework consumers (including Lit) can share the token without importing the provider.

`@openelement/router/lit` adds optional Lit SSG/SSR on top of that contract, and `@openelement/router/lit/hydrate` adds deferred client hydration. Neither is imported by pages that do not use Lit, so Lit's runtime stays out of non-Lit routes and first paint.

## Server-rendering Lit to DSD

Install the optional peers only in an app that uses the Lit adapter: `lit`, `@lit-labs/ssr` and `@lit-labs/ssr-client` (the router lists them as optional peer dependencies). `@openelement/router/lit` loads `@lit-labs/ssr` lazily; if it is missing or SSR throws, the call fails explicitly unless you pass an explicit `fallback` string, which produces a `T0` result with a `fallbackReason` instead of silently degrading.

The subpath exports:

- `renderLitSsr(template, options?)`: async; renders a Lit `html` template to a `LitSsrResult` (`{ html, tier: 'T2' | 'T0', fallbackReason? }`).
- `renderLitSsrSync(template, options?)`: synchronous variant; requires the runtime to be preloaded (or a custom `runtime` with `collectResultSync`) and otherwise fails closed unless a `fallback` is provided.
- `renderLitTrustedHtml(template, options?)`: async; returns a `TrustedHtml` value ready for a JSX `innerHTML` sink with the `trustedHtml` marker.
- `createLitSsrAdapter(defaults?)`: creates a reusable adapter that caches preloaded element modules. It exposes `preload(loaders)`, async and sync `render`/`renderSync`, `renderTrustedHtml`/`renderTrustedHtmlSync`, and `renderElement`/`renderElementSync`/`renderElementTrustedHtml`/`renderElementTrustedHtmlSync(tag, attrs?, innerHtml?, options?)`.

`LitSsrOptions` controls rendering:

| Option | Default | Meaning |
| --- | --- | --- |
| `deferHydration` | `true` | Emits `defer-hydration` on SSR custom-element hosts so browser hydration waits for your release call. |
| `trimOuterMarkers` | `true` | Strips the outer `<!--lit-part ...-->` comment wrappers. |
| `minifyStyles` | `true` | Compacts comments and redundant whitespace inside DSD `<style>` blocks. |
| `externalStyleHref` | unset | Callback receiving CSS text and returning a stylesheet URL; replaces inline `<style>` blocks inside DSD with `<link rel="stylesheet" href="...">` for strict-CSP delivery. Unsafe URLs are rejected. |
| `requireDsd` | `false` | Requires at least one `<template shadowrootmode=...>` in the output; otherwise fails (or returns the fallback). |
| `fallback` | unset | Explicit light-DOM fallback HTML for the `T0` tier when Lit SSR is unavailable or throws. |
| `renderInfo` | unset | Extra render info forwarded to Lit's server renderer. |
| `runtime` | default SSR runtime | Injectable runtime override, mainly for tests or custom loaders. |

A server-side module preloads the component definitions once and renders a custom element by tag:

```ts
// app/lit/lit-quote-ssr.ts
import { trustedHtml, type TrustedHtml } from '@openelement/element';
import { createLitSsrAdapter } from '@openelement/router/lit';

const litSsr = createLitSsrAdapter({
  deferHydration: true,
  trimOuterMarkers: true,
  minifyStyles: true,
  requireDsd: true,
});

await litSsr.preload([() => import('./lit-quote-widget.ts')]);

export interface LitQuoteOptions {
  quantity?: number;
  price?: number;
}

export function renderLitQuote(options: LitQuoteOptions = {}): TrustedHtml {
  const result = litSsr.renderElementSync('lit-quote', {
    quantity: options.quantity ?? 3,
    price: options.price ?? 24,
  });
  if (result.tier !== 'T2') {
    throw new Error(`Lit SSR did not reach DSD T2: ${result.fallbackReason ?? 'unknown reason'}`);
  }
  return trustedHtml(result.html);
}
```

The Lit component itself is an ordinary `LitElement`; register it when its module evaluates:

```ts
// app/lit/lit-quote-widget.ts
import { LitElement, css, html } from 'lit';

export class LitQuoteWidget extends LitElement {
  static properties = {
    quantity: { type: Number },
    price: { type: Number },
  };

  static styles = css`
    :host {
      display: block;
      color: var(--quote-foreground, #151515);
      background: var(--quote-card, #fff);
    }
  `;

  quantity = 3;
  price = 24;

  override render() {
    return html`
      <section part="card">
        <output aria-live="polite">${this.quantity} × ${this.price} = ${this.quantity * this.price}</output>
        <button type="button" @click=${() => (this.quantity = this.quantity + 1)}>+</button>
      </section>
    `;
  }
}

if (!customElements.get('lit-quote')) {
  customElements.define('lit-quote', LitQuoteWidget);
}
```

Then inject the trusted markup from a route or server component. The router page renderer emits Lit's SSR host and its DSD template untouched:

```tsx
// app/routes/index.tsx (excerpt)
import { renderLitQuote } from '../lit/lit-quote-ssr.ts';

export default function QuotePage() {
  const litHtml = renderLitQuote({ quantity: 3, price: 24 });
  return (
    <main>
      <h1>Quote</h1>
      <div innerHTML={litHtml} trustedHtml></div>
    </main>
  );
}
```

`renderElement` accepts attributes as `string | number | boolean | null | undefined`, escapes values and rejects invalid/unsafe attribute names and unsafe URL schemes; `true` emits a boolean attribute and `null`/`undefined`/`false` omit it. The tag must be a valid lowercase custom-element name containing a hyphen. For strict CSP, pass `externalStyleHref` so Lit's inline shadow styles become external stylesheet links; remember to emit those assets at build time and keep them cached.

## Lazy hydration in the browser

`@openelement/router/lit/hydrate` imports `@lit-labs/ssr-client/lit-element-hydrate-support.js` for its side effect and exports:

- `hydrateLitElements(tagName, root?)`: removes `defer-hydration` from matching instances inside `root` (default `document`), recursively descending through open shadow roots; returns the number of released elements.
- `hydrateLitTags(tagNames, root?)`: the same operation for several tag names in one DOM/shadow-root pass.
- `whenLitDefined(tagName, root?)`: waits for `customElements.whenDefined(tagName)` and then releases all deferred instances; resolves to the released count.
- `LitContextController`: a zero-dependency Lit `ReactiveController` adapter for WCCG context tokens. It requests a token from the nearest ancestor provider, subscribes to an OpenElement `Signal` (or tracks a plain value), calls `host.requestUpdate()` on changes, and releases its subscriptions in `hostDisconnected()`. See [Cross-framework state: three tiers](#cross-framework-state-three-tiers).

Import the hydrate module **before** any `LitElement` or Lit-based component library module so the hydrate patch is installed before the component class registers. Pair Lit SSR with Router's selective island delivery: keep the Lit chunk off first paint and release `defer-hydration` only when the island activates.

TSX components follow the Beta 4 zero-config model and take hydration at the call site, for example `<QuoteLane hydrate="visible" />` imported from `../components/quote-lane.tsx`. A `LitElement` class is not a TSX function component, so the working Lit client module below keeps a module-level delivery declaration (`tag`, `root: 'shadow'`, `hydrate: 'visible'`, `ssr: false`) that tells Router when to fetch the class module. Treat it as the Lit class-module delivery seam, not as the application authoring model. For TSX components, `export const openElement` sidecars are deprecated (`OEC9051`, [error guide](/errors/#OEC9051)); `oe migrate beta4` rewrites them to ESM CSS imports, native `<template shadowrootmode>` roots and call-site `hydrate` (see the [Beta 3 → Beta 4 migration guide](https://github.com/open-element/openelement/blob/main/docs/architecture/beta4-migration.md)).

```ts
// app/components/lit-quote.ts — Lit class-module delivery seam
import '@openelement/router/lit/hydrate';
import { hydrateLitElements } from '@openelement/router/lit/hydrate';
import { LitQuoteWidget } from '../lit/lit-quote-widget.ts';

export const openElement = {
  tag: 'lit-quote',
  root: 'shadow',
  hydrate: 'visible',
  ssr: false,
};

hydrateLitElements('lit-quote');

export default LitQuoteWidget;
```

Why `ssr: false` on this class module? The host markup comes from Lit's server render (`renderLitQuote`), not from Router's page renderer. The module's job is to ship the Lit client chunk at the declared `hydrate` trigger and release hydration in place; setting `ssr: false` prevents Router from emitting a second host for the same tag. Keep `root: 'shadow'` because Lit SSR defaults to an open shadow root, and `hydrateLitElements` only traverses open shadow roots (`element.shadowRoot`). For a lazily registered tag, call `await whenLitDefined('lit-quote')` instead of the immediate `hydrateLitElements` call.

While an SSR Lit host carries `defer-hydration`, style its controls with `:host(:not(:defined))` and `:host([defer-hydration])` so the server-painted content stays readable and non-interactive controls stay hidden until hydration. Do not hide the server-rendered output itself; it should paint before any Lit JavaScript arrives.

## Cross-framework state: three tiers

Pick the state channel by ownership and lifetime, not by framework. Prefer Tier 1 for cross-framework and multi-instance UI.

| Tier | Use it when | Pattern | Why / warning |
| --- | --- | --- | --- |
| **1. Ancestor WCCG `context-request` + OE Signal + Lit `ReactiveController`** (default) | Element ↔ Lit state, repeated widgets, multi-instance isolation, SSR/SSG pages | An ancestor scope element owns one `Signal<T>` per instance and provides a `createContext` token with `attachContextProvider`; consumers request that token with `context-request`; Lit uses `LitContextController` | Nearest ancestor wins, sibling scopes stay isolated, and the provider owns the signal lifetime. Disconnect/reconnect releases both the provider bridge and the signal subscription. SSR-safe because no mutable module-level state exists. |
| **2. Client-only shared signal module** | App-wide singleton state that only exists in the browser (for example an open-command-palette signal) | Export one `signal(...)` from a plain `.ts` module imported only by client code | Explicit warning: **never share mutable module-level signals across SSR requests.** A server process serves concurrent requests, so a module-level mutable signal leaks state between requests and users. Import it only inside client-only code, never during SSR render. |
| **3. `CustomEvent` escape hatch** | Opaque third-party black-box elements that cannot import your token and do not implement WCCG `context-request` | Dispatch a bubbling, composed event with plain serializable `detail` (for example with `emit`); listen on the element, a local ancestor, or the form that owns the interaction | Keep listeners scoped to the owning subtree and avoid document-wide event buses or `source` echo filtering for first-party components. Prefer Tier 1 whenever both sides can share a token. |

### Tier 1: an ancestor context scope

Define the token once. Its default is deliberately `undefined` rather than a mutable module-level signal, so a consumer without a provider can fall back to its own local state:

```ts
// app/quote-context.ts
import { createContext, type WritableSignal } from '@openelement/element';

export const QuoteContext = createContext<WritableSignal<number> | undefined>(
  Symbol.for('app.quote.quantity'),
  undefined,
);
```

An ancestor scope component owns one signal per subtree and publishes it with `attachContextProvider` (also available as `provideContext` inside a compiled provider component through the compiler's context intrinsic). In Beta 4 the scope is a zero-config TSX component: no sidecar, `onConnect` publishes the signal, and a native `<template shadowrootmode="open"><slot /></template>` returns its light children through a Declarative Shadow DOM shadow root. Two scopes on one page mean two independent signals:

```tsx
// app/components/quote-scope.tsx
import { attachContextProvider, onConnect, signal } from '@openelement/element';
import { QuoteContext } from '../quote-context.ts';

export default function QuoteScope() {
  const quantity = signal(3);
  onConnect((env) => attachContextProvider(env.host, QuoteContext, quantity));
  return (
    <template shadowrootmode="open">
      <slot />
    </template>
  );
}
```

Import it and compose the lanes as children with call-site hydration:

```tsx
// app/routes/index.tsx (excerpt)
import QuoteScope from '../components/quote-scope.tsx';
import QuoteLane from '../components/quote-lane.tsx';

export default function QuotePage() {
  return (
    <QuoteScope hydrate="load">
      <QuoteLane price={24} hydrate="visible" />
    </QuoteScope>
  );
}
```

The compiler derives the scope's custom-element tag from the module and records it in the build ledger (`oe explain` shows it); `QuoteScope` is imported and called as standard JSX, with no hand-written tag or sidecar.

Consumers request the token over the Community Context Protocol. On the Lit side the adapter is a thin `ReactiveController` with no runtime dependency on `lit` or `@openelement/element`:

```ts
// app/lit/quote-widget.ts (excerpt)
import { LitElement, html } from 'lit';
import { LitContextController } from '@openelement/router/lit/hydrate';
import { QuoteContext } from '../quote-context.ts';

class QuoteWidget extends LitElement {
  quantity = 3;
  readonly #quote = new LitContextController(this, QuoteContext, {
    fallback: () => this.quantity,
  });

  render() {
    const quantity = this.#quote.value ?? this.quantity;
    return html`
      <button type="button" @click=${() => this.#quote.set(quantity + 1)}>+</button>
      <output>${quantity}</output>
    `;
  }
}
```

`LitContextController` accepts both `Context<Signal<T>>` (it subscribes to `.subscribe(...)`, triggers `host.requestUpdate()` on every change, and exposes `.set(...)` for two-way writes) and a plain `Context<T>`. When rendered standalone or on the server during SSR, no provider answers and `.value` returns the fallback, so the Lit component still renders from its own property. `hostDisconnected()` unsubscribes the signal and the provider bridge; a later reconnect re-requests the nearest scope without leaking subscriptions. Element consumers can request the same token (or use `useContext(QuoteContext)` in a compiled zero-config component); both lanes then read and write the same signal.

### Styling tokens stay on `:root`

CSS custom properties remain the right way to share theme values. Define them once on `:root` so both shadow trees inherit them:

```css
/* app/styles/theme.css */
:root {
  --quote-card: light-dark(#ffffff, #191919);
  --quote-foreground: light-dark(#151515, #f2f2f2);
  color-scheme: light dark;
}
```

Both the Element component's shadow CSS and Lit's `static styles` read `var(--quote-card)` and `var(--quote-foreground)`. Flipping `data-theme` or the OS color scheme updates both components together, because custom properties inherit across shadow boundaries and `light-dark()` follows the computed `color-scheme`.

### Tier 3: `CustomEvent` escape hatch for opaque elements

When a third-party element cannot share your context token, use a native bubbling, composed event with plain serializable data. In a compiled zero-config Element component, `emit` is the one-line dispatch intrinsic (call it inside an event handler or a top-level `effect()`):

```ts
// Element component (inside an event handler or a top-level effect)
import { emit } from '@openelement/element';

emit('quote-change', {
  quantity: quantity.value,
  total: quantity.value * price,
});
```

`emit(name, detail?, options?)` lowers to `host.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true, ...options }))`, returns the `dispatchEvent` boolean, and adds no shared runtime helper. Pass `EmitOptions` (`bubbles`, `composed`, `cancelable`) only when you need to override the defaults. On the receiving side attach a listener on the element or a local ancestor (and remove it on disconnect in imperative code); prefer the ancestor context scope of Tier 1 whenever the other side can import the token.

## Standalone Element in Vite, React, Vue and static HTML

`@openelement/element` works without Router. Install `@openelement/element` and Vite, and mount the standalone Vite plugin:

```ts
// vite.config.ts
import { element } from '@openelement/element/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [element()],
});
```

Configure TypeScript for the JSX runtime in the consuming project:

```json
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "@openelement/element"
  },
  "include": ["src"]
}
```

When TypeScript should type imported `.css` sheets as `StyleSheetLike`, add `@openelement/element/css-modules` to `compilerOptions.types`; it is a types-only ambient declaration and resolves no runtime module.

Zero-config components are the default in standalone Vite apps too: mounting `element()` runs the same compile-time liveness classifier (static components erase to HTML with 0 B JS; live components become Custom Elements), Light DOM is the default root, and the compiler derives a deterministic tag from the module. A standalone component is just a function with an ESM stylesheet import:

```tsx
// src/counter.tsx
import { computed, signal } from '@openelement/element';
import './counter.css';

export default function Counter({ label = 'Count' }: { label?: string }) {
  const count = signal(0);
  const double = computed(() => count.value * 2);
  return (
    <button type="button" onClick={() => count.value++}>
      {label}: {count.value} (×2 = {double.value})
    </button>
  );
}
```

Importing this module registers the element under its deterministic tag (for example `oe-counter` for `src/counter.tsx`; Router's `oe explain` and `oe cem` report generated tags when Router is installed in the project). Primitive TypeScript props (`string`, `number`, `boolean`) are inferred automatically as reactive kebab-case attributes with defaults from the parameter. Shadow DOM is opt-in by returning `<template shadowrootmode="open">` (or `"closed"`) as the root JSX element; side-effect CSS imports in that module attach to the generated shadow root instead of the document head.

### Layer-2 escape hatch: `defineElement` for published component packages

`defineElement(Component, options)` is the Layer-2 escape hatch for publishable npm component packages (where the public tag is the external Web Component contract) and explicit `tag` overrides. Published live modules **must** declare an explicit `tag`; a live package module without one fails the package build with `OE_COMPONENT_PACKAGE_BUILD_TAG_REQUIRED` ([error guide](/errors/#OE_COMPONENT_PACKAGE_BUILD_TAG_REQUIRED)). The options argument is always required and must be a static literal:

```tsx
// src/acme-counter.tsx — published component package module
import { defineElement, signal, useFormInternals } from '@openelement/element';
import './acme-counter.css';

function AcmeCounter({ label = 'Count' }: { label?: string }) {
  const internals = useFormInternals();
  const count = signal(0);
  return (
    <template shadowrootmode="open">
      <button
        type="button"
        onClick={() => {
          count.value++;
          internals.setFormValue(String(count.value));
        }}
      >
        {label}: {count.value}
      </button>
    </template>
  );
}

export default defineElement(AcmeCounter, {
  tag: 'acme-counter',
  hydrate: 'visible',
  props: { label: { reflect: true } },
});
```

`acme-counter` is registered when the module is evaluated. `DefineElementOptions` accepts:

| Option | Meaning |
| --- | --- |
| `tag` | Public custom-element tag (lowercase ASCII with a hyphen). Required for published component packages; optional as an explicit override in an app, where an omitted tag uses a deterministic `oe-<module-stem>-<hash>` synthesis. |
| `hydrate` | Default strategy when the caller does not pass `hydrate` at the call site: `load`, `idle`, `visible` or `only`. |
| `props` | Per-property overrides `{ attribute?: string \| false; reflect?: boolean }`. Primitive TypeScript props are inferred automatically as reactive kebab-case attributes; use this only for `reflect: true`, `attribute: false` or a custom attribute name. |
| `island` | Explicit liveness marker accepted as a static boolean for opaque bridges; a standalone `defineElement` module already emits a live custom element. |

`root` and `formAssociated` remain accepted only as deprecated Beta 4 compatibility options: declare Shadow DOM with a `<template shadowrootmode="open">` (or `"closed"`) root and form association with `useFormInternals()` instead. `styles` is never a `defineElement` option: import CSS as a side effect (`import './acme-counter.css'`) and the compiler adopts it into the element root. The component must be a local named function declaration in the same module, and if the same tag is already registered with a different constructor, evaluation throws. See [Components](/core/components/) for the Layer-2 rules and the [Beta 3 → Beta 4 migration guide](https://github.com/open-element/openelement/blob/main/docs/architecture/beta4-migration.md) for migrating legacy wrappers.

In plain static HTML, import the module from a browser entry script once and then use the tag:

```html
<acme-counter label="Count"></acme-counter>
<script type="module" src="/src/main.ts"></script>
```

```ts
// src/main.ts
import './acme-counter.tsx';
```

In a React app, import the module from the application entry or component file so it registers, then render the custom-element tag (use `createElement` or declare the tag for TypeScript when JSX does not know intrinsic custom elements):

```tsx
import { createElement } from 'react';
import './counter.tsx';

export function App() {
  return createElement('acme-counter', { label: 'Count' });
}
```

In a Vue app, import the same module once in the app entry and use the tag in the template; tell Vue's compiler that `acme-counter` is a custom element if it warns:

```ts
// src/main.ts
import { createApp } from 'vue';
import App from './App.vue';
import './acme-counter.tsx';

createApp(App).mount('#app');
```

```html
<!-- src/App.vue template -->
<acme-counter label="Count"></acme-counter>
```

Primitive props are inferred automatically as reactive kebab-case attributes; for arrays, objects or functions set DOM properties on the element reference after it connects, and listen for `CustomEvent`s with `addEventListener`. Non-primitive values stay out of attributes.

## Deployment note

Keep `lit`, `@lit-labs/ssr` and Lit component bundles in the server graph and load the client hydrate chunk only through the island policy (for example `<QuoteLane hydrate="visible" />` or the Lit class module's `hydrate: 'visible'` declaration). Pages without Lit islands then ship no Lit bytes. See [Deployment and runtimes](/guides/deployment/) for the server/client split and caching checklist, and [Styling and DSD](/guides/styling/) for shared tokens and dark mode.

See also: [Components](/core/components/), [Styling and DSD](/guides/styling/), [Forms](/guides/forms/), [Compare](/guides/compare/), [FAQ](/guides/faq/) and the anchored [error guide](/errors/).
