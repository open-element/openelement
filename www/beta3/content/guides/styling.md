---
title: 'Styling and DSD'
lede: 'Document styles, Shadow Root styles and Declarative Shadow DOM each solve a different problem, and each has a no-JavaScript story.'
---

## Document styles and Tailwind v4

Ordinary pages use document-level stylesheets. Router's Tailwind integration uses the official `@tailwindcss/vite` plugin, with your theme in a normal CSS file. The starter's `openelement.config.ts` names `app/styles/theme.css` as that theme:

```ts
// openelement.config.ts
import type { OpenElementUserConfig } from '@openelement/router';

export default {
  tailwind: { theme: ['app/styles/theme.css'] },
  head: { title: 'Example site', favicon: '/favicon.svg' },
} satisfies OpenElementUserConfig;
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
  :root { color-scheme: dark; }
}
[data-theme="dark"] { color-scheme: dark; }
```

`@theme static` keeps tokens emitted as CSS variables even when no utility currently uses them; utilities such as `bg-paper`, `text-brand` and `rounded-(--radius-l)` read those variables. `light-dark()` needs an effective `color-scheme` on the element, which is why the root declares a light value and a dark media query.

## Plain CSS and Shadow Root styles

Light DOM pages and server components can import CSS directly; Vite processes it and adds it to the document stylesheet:

```tsx
// app/components/price-note.tsx
import './price-note.css';

export default function PriceNote(props: { price: number }) {
  return <p class="price-note">Unit price: {props.price}</p>;
}
```

A Shadow Root does not inherit document stylesheets. Declare its CSS in the sidecar's `styles`, with paths relative to the component module:

```tsx
// app/components/my-counter.tsx
export const openElement = {
  root: 'shadow', hydrate: 'idle', ssr: true, dsd: true, styles: ['./my-counter.css'],
};
export default function MyCounter() {
  // ...
}
```

```css
/* app/components/my-counter.css */
:host { display: inline-block; }
:host(:not(:defined)) button { display: none; }
```

`styles` must be a static array of `.css` paths; concatenated strings and spread expressions are rejected. A server-rendered shadow component delivers its sheets with the Declarative Shadow DOM template. A client-only shadow component (`ssr: false` or `hydrate: 'only'`) imports them with its module and applies them to its root. A light-root component may also declare `styles`, in which case its sheet reaches the document wrapped in `@scope (<tag>)`; plain CSS imports from pages and server components are unscoped document CSS.

## CSS custom properties and ::part

The most stable contract across a shadow boundary is CSS custom properties plus `::part()`. Custom properties inherit, so the component reads `var(--card-padding, 1rem)`; a `part="card"` attribute in an open Shadow Root lets the outside target it:

```tsx
// Inside the component
return <article part="card"><slot></slot></article>;
```

```css
/* Inside the component */
article {
  padding: var(--card-padding, 1rem);
  border: 1px solid var(--color-line, #ddd);
}

/* In the document, only for root: 'shadow' */
info-card::part(card) { border-radius: var(--radius-l); }
```

`part` is a public styling hook and internal class names are not; a `closed` root cannot be styled through `::part()`. When spacing or color needs to vary often, expose a custom property instead of adding many variant attributes.

## DSD, SSR and form boundaries

With `root: 'shadow'`, `ssr: true` and `dsd: true`, the server places content and styles in a Declarative Shadow DOM template. The browser builds the shadow tree while parsing HTML and shows the first render before scripts run; when the module arrives, the component claims the existing DOM instead of clearing and rebuilding it. `hydrate` only decides when the script loads: `idle` waits for browser idle time, `visible` waits for the viewport, `load` loads with the page, and `media` waits for a media query. With `ssr: false` or `hydrate: 'only'`, the server emits no component content and `styles` arrives from the client module; `dsd` only applies to shadow roots.

Forms need separate attention. When a complete `<form>` and its native controls live inside the same Shadow Root, the declarative template still submits natively without JavaScript; the repository's quote example uses this shape. But if a Light DOM `<form>` surrounds a custom element whose control is inside its shadow root, the value will not join that form automatically: the component must declare `formAssociated: true` and implement value participation through `ElementInternals` after upgrade. An ElementInternals control cannot associate before its script loads. When a form must submit reliably without JavaScript, keep the `<form>` and native inputs in the Light DOM.

## No JavaScript and color scheme

What a reader sees without JavaScript is whatever the server already emitted. Static pages and server-rendered shadow components have complete HTML and styles: the document stylesheet is linked in `<head>` and the DSD template carries its own shadow styles. Do not hide the whole page with a script and wait for it to reveal content, and do not put essential content only in a client component.

Progressive enhancement can be expressed with selectors: `:host(:not(:defined))` matches before the element upgrades and can hide controls that are not yet interactive or keep read-only text; `:defined` matches after upgrade; `@media (scripting: none)` can hide a "loading script" message. The starter's `my-counter.css` uses `:host(:not(:defined))`; the `timer-note` rules live in `app/styles/theme.css` with the `<noscript>` fallback in `app/routes/index.tsx`. Disabling scripts still leaves a readable count and an understandable page.

Color scheme also belongs to the no-script path: `<meta name="color-scheme" content="light dark">` in `app/head.tsx`, together with `color-scheme` in the theme CSS, makes native controls, scrollbars and `light-dark()` match the system preference on first paint. For a manual light/dark switch, override `color-scheme` with an attribute such as `data-theme` and persist the choice; read the stored value before first paint, for example from a small script referenced by the site's head, to avoid a flash of the wrong theme.
