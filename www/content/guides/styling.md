---
title: 'Styling and DSD'
lede: 'Document styles, Shadow Root styles and Declarative Shadow DOM each solve a different problem, and each has a no-JavaScript story.'
---

## Document styles and Tailwind v4

Ordinary pages use document-level stylesheets. Router's Tailwind integration uses the official `@tailwindcss/vite` plugin, with your theme in a normal CSS file. The starter's `vite.config.ts` names `app/styles/theme.css` as that theme in `openElement()`:

```ts
// vite.config.ts
import { openElement } from '@openelement/router/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    openElement({
      tailwind: { theme: ['app/styles/theme.css'] },
      head: {
        title: 'Example site',
        description: 'A small HTML-first site.',
        favicon: '/favicon.svg',
      },
    }),
  ],
});
```

`package.json` needs `tailwindcss` and `@tailwindcss/vite` in `devDependencies`. Router mounts the official plugin itself, so do not add it to `vite.config.ts` as well; only a standalone Vite project that does not use Router configures `tailwindcss()` directly. Router generates an entry that imports Tailwind and then your theme, so `theme.css` holds `@theme` tokens and base styles rather than its own Tailwind import:

```css
/* app/styles/theme.css */
@theme static {
  --color-paper: light-dark(#f7f7f7, #0e0e0e);
  --color-surface: light-dark(#ffffff, #191919);
  --color-brand: light-dark(#151515, #f2f2f2);
  --font-sans: Inter, system-ui, sans-serif;
}

:root {
  --radius-l: 8px;
  --content-width: 80rem;
  color-scheme: light;
}

@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
  }
}

[data-theme='dark'] {
  color-scheme: dark;
}
```

`@theme static` keeps tokens emitted as CSS variables even when no utility currently uses them; utilities such as `bg-paper`, `text-brand` and `rounded-(--radius-l)` read those variables. `light-dark()` needs an effective `color-scheme` on the element, which is why the root declares a light value and a dark media query. Router's `tailwind` option accepts `true`, `{ theme: [...] }` or `false`. If omitted, Tailwind runs only when a component package supplies style sources or requires compilation; setting `false` disables automatic compilation, and the build fails if a package requires it.

Without Tailwind, design tokens follow the `app/styles/tokens.css` convention and are included in the document head automatically. Setting `styles.tokens` in `openElement()` moves that path; including the same file in `tailwind.theme` skips automatic inlining because the Tailwind entry already owns it.

## Plain CSS, CSS modules and Shadow Root styles

Light DOM pages and static components import CSS directly; Vite processes it and adds it to the document stylesheet:

```tsx
// app/components/price-note.tsx
import './price-note.css';

export default function PriceNote(props: { price: number }) {
  return <p class="price-note">Unit price: {props.price}</p>;
}
```

A Shadow Root does not inherit document stylesheets. Shadow DOM is opted in with standard HTML Declarative Shadow DOM syntax: return `<template shadowrootmode="open">` (or `"closed"`) as the component's root JSX, and import its CSS with a normal side-effect import in the same module:

```tsx
// app/components/my-counter.tsx
import { signal } from '@openelement/element';
import './my-counter.css';

export default function MyCounter() {
  const count = signal(0);
  return (
    <template shadowrootmode="open">
      <button type="button" onClick={() => count.value++}>Clicked {count.value} times</button>
    </template>
  );
}
```

```css
/* app/components/my-counter.css */
:host {
  display: inline-block;
}

:host(:not(:defined)) button {
  display: none;
}
```

The compiler attaches side-effect CSS imports of a Shadow DOM component to that component's shadow root: server output carries them as marked external links (`<link rel="stylesheet" href="..." data-oe-static-styles />`) inside the DSD template, and client-only or fresh roots adopt the same sheet with `CSSStyleSheet`. They never pollute the document head. Light DOM components keep their side-effect CSS imports in the document stylesheet, where you can scope rules with distinct class names, CSS modules or native `@scope`. Standard DSD attributes (`shadowrootdelegatesfocus`, `shadowrootclonable`, `shadowrootserializable`) are forwarded natively, and only the root `<template shadowrootmode>` triggers Shadow DOM; an ordinary `<template>` without `shadowrootmode` stays a normal HTML template.

For standalone `defineElement` modules (outside Router, including published component packages), `styles` is not an option. Import the stylesheet as a side effect in the module (`import './counter.css'`) and the compiler inlines and adopts it into the element root. The `@openelement/element/css-modules` export is a **types-only** ambient declaration for `*.css`: it declares that the default export of an imported stylesheet is a `StyleSheetLike` (the browser `CSSStyleSheet` or the SSR stylesheet shim). Load it through tsconfig `compilerOptions.types` when TypeScript should use that sheet shape; it resolves no runtime module and emits nothing to the bundle.

> **Upgrading from Beta 3:** the `export const openElement = { styles: [...] }` sidecar array is deprecated in Beta 4 and still accepted with an [`OEC9051`](/errors/#OEC9051) warning until Beta 5 / 1.0 RC. Run `oe migrate beta4` to replace it with `import './x.css'`, native `<template shadowrootmode>` roots and call-site `hydrate` attributes; see the [Beta 3 → Beta 4 migration guide](https://github.com/open-element/openelement/blob/main/docs/architecture/beta4-migration.md).

## DSD first-paint inlining

With a root `<template shadowrootmode="open">` component (or `shadowrootmode="closed"`), server rendering uses Declarative Shadow DOM by default: the server places the component markup and its imported styles inside `<template shadowrootmode="open">` (or `"closed"`). The browser builds the shadow tree while parsing the HTML, so the first screen paints before the island script loads. Router emits the component's declared sheets inside the template as marked external links:

```html
<template shadowrootmode="open">
  <link rel="stylesheet" href="/client/assets/my-counter-abc123.css" data-oe-static-styles />
  <div class="counter">...</div>
</template>
```

The `data-oe-static-styles` marker identifies the framework's canonical style-delivery node. The external link can still cost a secondary stylesheet request before the styled first paint completes. The framework's claim walk and static-sibling parser accept both the marked `<link>` form and an inline marked `<style data-oe-static-styles>` node with the same bytes, so a build can inline the small critical component CSS into the DSD template and drop the duplicate document link:

```html
<template shadowrootmode="open">
  <style data-oe-static-styles>:host{display:inline-block}...</style>
  <div class="counter">...</div>
</template>
```

This site's own build keeps a strict `style-src 'self'` CSP, so first-screen DSD hosts link their thin component stylesheet as an external asset (for example `/assets/oe-hero-island.css`) inside the template instead of inlining it (see the coverage in [Getting started](/start/getting-started/) for what ships without JavaScript). In your application, inline only small component sheets that are on the first screen; larger sheets benefit from the content-hashed external link and long-lived caching, and the publish manifest already marks hashed `/client/assets/*` files immutable. Inline `<style>` also needs a `style-src` allowance (or nonce) in a strict Content Security Policy; external links work with a normal stylesheet policy. Standalone `defineElement` shadow modules have no host stylesheet URL resolver, so their SSR output writes the imported CSS inline as `<style data-oe-static-styles>` directly.

When an island module loads is controlled at the JSX call site rather than in the component: `hydrate="load"` is the default, `hydrate="idle"` waits for browser idle time, `hydrate="visible"` waits for the viewport, and `hydrate="only"` is client-only and skips server-rendered markup. Static components emit `0 B` of JavaScript and never hydrate.

```tsx
import MyCounter from '../components/my-counter';

export default function Page() {
  return <MyCounter hydrate="visible" />;
}
```

## `:root` custom properties and `::part()`

The most stable contract across a shadow boundary is CSS custom properties plus `::part()`. Custom properties inherit, so a token defined on `:root` reaches into every open and closed shadow tree without piercing the boundary:

```css
/* app/styles/theme.css */
:root {
  --card-padding: 1rem;
  --color-line: #d0d5dd;
  --radius-l: 8px;
}
```

```css
/* Inside a shadow-root component */
article {
  padding: var(--card-padding, 1rem);
  border: 1px solid var(--color-line, #ddd);
}
```

A `part="card"` attribute exposes a styling hook to the outside. `::part()` works on **both open and closed shadow roots**; closing a shadow root only hides `element.shadowRoot` and internal nodes from JavaScript, not the CSS part contract:

```tsx
// Inside the component
return <article part="card"><slot></slot></article>;
```

```css
/* In the document, for open and closed shadow roots */
info-card::part(card) {
  border-radius: var(--radius-l);
}
```

`part` is a public styling hook and internal class names are not. When spacing or color needs to vary often, expose a custom property instead of adding many variant attributes. Both custom properties and `::part()` keep their full behavior in DSD: the shadow tree is parsed and styled during HTML parsing, before any JavaScript runs.

## Dark mode with light-dark() and color-scheme

Use the CSS system color scheme together with `light-dark()`:

1. Declare `{ meta: { name: 'color-scheme', content: 'light dark' } }` in `app/head.tsx` so native controls and scrollbars negotiate light and dark before styles load.
2. Set `color-scheme` on `:root` (usually `light` by default and `dark` under `prefers-color-scheme: dark`), and add explicit overrides for a manual switch such as `[data-theme='dark']` and `[data-theme='light']`.
3. Define theme tokens with `light-dark(lightValue, darkValue)` inside `@theme static` or ordinary custom properties. `light-dark()` resolves against the computed `color-scheme` of the element, so the same token works in document CSS and inside shadow roots that inherit it from `:root`.

```css
:root {
  color-scheme: light;
}

@media (prefers-color-scheme: dark) {
  :root {
    color-scheme: dark;
  }
}

[data-theme='light'] {
  color-scheme: light;
}

[data-theme='dark'] {
  color-scheme: dark;
}
```

Because custom properties inherit, flipping `data-theme` or the OS preference updates document components, Element shadow components and Lit shadow components together; the two lanes on the homepage demonstrate one header control changing both shadow trees through `:root` tokens.

For a manual toggle, persist the choice and apply it before first paint to avoid a flash of the wrong theme. `openElement({ head: { scripts } })` accepts external head scripts through `head.scripts` (structured descriptors only; inline code is not accepted):

```ts
// vite.config.ts (excerpt)
import { openElement } from '@openelement/router/vite';

openElement({
  head: {
    scripts: [{ src: '/theme-init.js', injectsIslands: false }],
  },
});
```

Place `theme-init.js` in `public/`; it reads stored preference and sets `data-theme` / `class` on `<html>` before paint. `injectsIslands: false` marks it as static chrome that never adds custom elements, so zero-island pages remain zero-JS. See [CLI, configuration and testing](/guides/cli-and-config/) for the `head` option and script descriptor fields.

## DSD, SSR and form boundaries

With a `<template shadowrootmode="open">` (or `"closed"`) root, server rendering and Declarative Shadow DOM are the defaults for a Shadow DOM component. The browser builds the shadow tree while parsing HTML and shows the first render before scripts run; when the module arrives, the component claims the existing DOM instead of clearing and rebuilding it. Call-site `hydrate` only decides when the script loads. Static components ship `0 B` of JavaScript; `hydrate="only"` is client-only and skips server-rendered markup, with styles arriving from the client module. A closed shadow root still receives DSD markup and `::part()` styling; only its `shadowRoot` property is hidden from script.

Forms need separate attention. When a complete `<form>` and its native controls live inside the same Shadow Root, the declarative template still submits natively without JavaScript. But if a Light DOM `<form>` surrounds a custom element whose control is inside its shadow root, the value will not join that form automatically. Calling `useFormInternals()` inside a component marks it live and automatically emits `static formAssociated = true` on the generated Custom Element class; it returns the platform `ElementInternals` instance so the component can call `internals.setFormValue(...)` and `internals.setValidity(...)`:

```tsx
// app/components/quantity-field.tsx
import { signal, useFormInternals } from '@openelement/element';

export default function QuantityField() {
  const internals = useFormInternals();
  const quantity = signal(1);
  return (
    <template shadowrootmode="open">
      <button
        type="button"
        onClick={() => {
          quantity.value += 1;
          internals.setFormValue(String(quantity.value));
        }}
      >
        Quantity: {quantity.value}
      </button>
    </template>
  );
}
```

An `ElementInternals` control cannot associate before its script loads. When a form must submit reliably without JavaScript, keep the `<form>` and native inputs in the Light DOM. `<Form>` note: the enhancement layer scans open shadow roots, so forms inside open shadow components are enhanced too, while native submission remains the fallback. See [Components](/core/components/), [Forms](/guides/forms/) and [Error codes](/errors/) for the component model, form checklist and diagnostic codes.

## No JavaScript and progressive enhancement

What a reader sees without JavaScript is whatever the server already emitted. Static pages and server-rendered Shadow DOM components have complete HTML and styles: the document stylesheet is linked in `<head>` and the DSD template carries its own shadow styles. Do not hide the whole page with a script and wait for it to reveal content, and do not put essential content only in a client component.

Progressive enhancement can be expressed with selectors: `:host(:not(:defined))` matches before the element upgrades and can hide controls that are not yet interactive or keep read-only text; `:defined` matches after upgrade; `@media (scripting: none)` can hide a loading message; `@media (prefers-reduced-motion: reduce)` should disable non-essential motion. The starter's `my-counter.css` uses `:host(:not(:defined))` to hide its buttons until hydration, while the server-rendered count remains visible. The starter's `theme.css` also uses `@media (scripting: none)` and `live-timer:defined` to keep the timer's explanatory note readable without scripts.

Color scheme belongs to the no-script path too: the `color-scheme` meta in `app/head.tsx`, together with `color-scheme` declarations in the theme CSS, makes native controls, scrollbars and `light-dark()` match the system preference on first paint, before any script or stored preference is read.
