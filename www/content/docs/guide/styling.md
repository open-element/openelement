---
title: 'Styling'
lede: 'Server function pages use document styles. Learn where to put CSS for light DOM, shadow DOM and client-only components.'
order: 5
---

## The shadow boundary

A server function page renders the function passed to `definePage` as HTML in the document. Document styles and utility classes apply directly.

A page rooted in a custom element uses a declarative shadow DOM template. For `root: 'shadow'`, the browser creates a shadow root when it parses `<template shadowrootmode="open">`. The component’s stylesheet link lives inside that template.

Nested components can declare `root: 'shadow'`, `'closed'` or `'light'`. The default is light DOM.

## What crosses the boundary

CSS custom properties inherit through shadow boundaries: `--text-primary`, `--brand` and friends defined on `:root` are readable inside every page. `:host` styles the page element itself from inside; `::slotted()` styles light-DOM children projected into slots. Inherited text properties (`color`, `font-family`, `line-height`) also pass through.

For a light DOM component the build wraps its stylesheet in native `@scope (<tag>)`. It maps `:host` to `:scope`, `:host(<sel>)` to `:scope:is(<sel>)` and `::slotted(<sel>)` to `slot > :is(<sel>)`.

## What does not

Class, ID and tag selectors in a document stylesheet cannot match elements inside a shadow root. Even if a Tailwind utility works on the page, the shadow root needs its own stylesheet.

## The supported styling paths

Declare `styles: ['./name.css']` once in the component configuration. Paths are relative to the module. The rendering mode determines how the sheet loads.

- A **server-rendered shadow component** loads its sheet through `<link rel="stylesheet" data-oe-static-styles>` in the DSD template. Upgrading the component does not add a second copy.
- A **light-root** component's sheet is delivered to the document, wrapped in its tag's `@scope` (see above).
- A **server function page** uses an unscoped document stylesheet.
- A **client-only shadow component**, such as the starter’s `hydrate: 'only'` timer, has no server template. After creating the shadow root, the component applies its styles through `adoptedStyleSheets`.

Tailwind or UnoCSS generates document styles for light DOM and a separate utility sheet for shadow components. If the build warns that a package stylesheet cannot be emitted, add a client entry for the package. Compiled templates reject raw `<style>` tags.

### A document-level stylesheet (does not apply)

```css
/* app/styles.css — linked in the document head */
.card { border: 1px solid silver; }  /* never matches shadow content */
```

### A component `.css` file (applies)

```css
/* app/components/example-page.css — the sheet is a file, not a JS string */
:host { display: block; }
.card {
  border: 1px solid var(--line);
  border-radius: 8px;
  padding: 1rem;
  color: var(--text-primary);
}
```

```tsx
// app/components/example-page.tsx — compiled by the open:compiled-element transform
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'example-page',
  // The boundary is the whole point of this sheet: a document-level `.card`
  // rule cannot reach in, and this file's `.card` rule cannot leak out.
  root: 'shadow',
  // A specifier resolved against THIS module: the build emits it as a
  // content-addressed asset and declares it inside the DSD template, so no CSS
  // text is ever embedded in the component's JavaScript chunk.
  styles: ['./example-page.css'],
});

export default function ExamplePage() {
  return <section class='card'>Themed through custom properties.</section>;
}
```

`styles` accepts relative `.css` specifiers only: a bare package specifier, a URL or absolute path, or a non-`.css` entry fails with `OE_ISLAND_DESCRIPTOR_SHAPE`, a server-rendered shadow component with no compiled DSD host producer to declare the sheet in fails with `OE_ISLAND_STYLE_SHADOW_UNWIRED`, and a module the generated lane does not compile fails with `OE_ISLAND_STYLE_LANE_UNSUPPORTED` rather than being silently left unstyled.

## Custom properties in practice

The starter defines a design-token layer on `:root` (colors, fonts, spacing) precisely so pages can be themed entirely through custom properties. Theme with tokens first; use the component's `.css` sheet for the page-internal layout and typography.

## See also

- [Design System](/architecture/design-system) — how those tokens and semantic roles are organized.
- [Core Concepts](/guide/core-concepts) — the root modes and the sidecar's `properties` table referenced here.
- [Islands and SSR](/guide/islands-and-ssr) — when a component needs a shadow root at all.
