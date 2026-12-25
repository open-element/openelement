---
title: 'Styling'
lede: 'Server function pages use document styles. Learn where to put CSS for light DOM, shadow DOM and client-only components.'
order: 5
---

## The shadow boundary

A server function page renders the function passed to `definePage` as HTML in the document. Document styles and utility classes apply directly.

When a component on the page declares `root: 'shadow'`, the server places its content in a Declarative Shadow DOM (DSD) template. The browser creates the shadow root as it parses `<template shadowrootmode="open">` and loads stylesheets linked inside the template.

Nested components can declare `root: 'shadow'`, `'closed'` or `'light'`. The default is light DOM.

## What crosses the boundary

A component can inherit CSS custom properties such as the starter’s `--color-brand` and `--color-ink` from the document. A value declared on the host overrides the inherited value. Text properties such as `color`, `font-family` and `line-height` also inherit. Use `:host` to style the component itself and `::slotted()` to style elements assigned to a slot.

For a light DOM component the build wraps its stylesheet in native `@scope (<tag>)`. It maps `:host` to `:scope`, `:host(<sel>)` to `:scope:is(<sel>)` and `::slotted(<sel>)` to `slot > :is(<sel>)`.

## What does not

Class, ID and tag selectors in a document stylesheet cannot match elements inside a shadow root. Even if a Tailwind utility works on the page, the shadow root needs its own stylesheet.

## The supported styling paths

Declare `styles: ['./name.css']` once in the component configuration. Paths are relative to the module. The rendering mode determines how the sheet loads.

- A **server-rendered shadow component** loads its sheet through `<link rel="stylesheet" data-oe-static-styles>` in the DSD template. Upgrading the component does not add a second copy.
- A **light-root** component's sheet is delivered to the document, wrapped in its tag's `@scope` (see above).
- A **server function page** uses an unscoped document stylesheet.
- A **client-only shadow component** has no server template. For example, the starter’s `live-timer` declares `./live-timer.css` in `styles` and applies it through `adoptedStyleSheets` on mount.

With Tailwind enabled, pages load utilities in the document and server-rendered shadow roots link a shared component sheet in their DSD templates. The emitted component sheet is automatically minified and strips shadow-ignored `@font-face` blocks (keeping them in the document sheet). Client-only shadow roots do not automatically load this shared sheet. Put their layout and typography in the component’s own CSS file. Compiled templates reject raw `<style>` tags.

### A document-level stylesheet (does not apply)

```css
/* app/styles.css — linked in the document head */
.card { border: 1px solid silver; }  /* never matches shadow content */
```

### A component `.css` file (applies)

```css
/* app/components/example-page.css */
:host { display: block; }
.card {
  border: 1px solid var(--color-line, silver);
  border-radius: 8px;
  padding: 1rem;
  color: var(--color-ink, inherit);
}
```

```tsx
// app/components/example-page.tsx
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'example-page',
  root: 'shadow',
  ssr: true,
  hydrate: 'none',
  styles: ['./example-page.css'],
});

export default function ExamplePage() {
  return <section class='card'>Themed through custom properties.</section>;
}
```

Add `import '../components/example-page.tsx'` to a route module and place `<example-page></example-page>` inside the page function’s markup. View the page source to find the stylesheet link inside the template.

`styles` requires relative `.css` paths. Invalid paths produce `OE_ISLAND_DESCRIPTOR_SHAPE`. A missing server-side DSD host for a shadow stylesheet produces `OE_ISLAND_STYLE_SHADOW_UNWIRED`. Modules that cannot compile to elements with declared styles produce `OE_ISLAND_STYLE_LANE_UNSUPPORTED`.

## Custom properties in practice

Edit `--color-brand` in the starter’s `app/styles/theme.css`. Check the page, counter buttons and timer in both light and dark modes. See [Theme with tokens](/guide/recipe-theming).

## See also

- [Design System](/architecture/design-system) — how those tokens and semantic roles are organized.
- [Core Concepts](/guide/core-concepts) — the root modes and the sidecar's `properties` table referenced here.
- [Islands and SSR](/guide/islands-and-ssr) — when a component needs a shadow root at all.
