---
title: 'MDX'
lede: 'Markdown, Markdoc and MDX content compiles through Oros while Router stays focused on TypeScript routes.'
order: 50
---

## Content source

`@openelement/router` scans TypeScript and JavaScript routes (`app/routes/**/*.tsx|ts|jsx|js`) and does not bundle a Markdown or MDX compiler. Content pipelines — Markdown, Markdoc (`.mdoc`) and MDX (`.mdx`) — are owned by [`@openelement/oros`](https://oros.openelement.org/), OpenElement's first-party documentation and content generator.

Install Oros alongside your app when you author documentation or content collections:

```sh
npm install --save-dev @openelement/oros
```

Oros compiles your content directory (`oros content`) into structured data modules with frontmatter, navigation, syntax highlighting and search indexes, and `@openelement/oros/vite`'s `watchContent()` triggers dev reloads when content files change.

## Components

Keeping content compilation in Oros gives Markdown, Markdoc, and MDX pages full authoring capabilities (GFM tables, Shiki highlighting, Markdoc schemas, React-free native Web Components MDX, and frontmatter validation) without pulling Markdown parsers into `@openelement/router`.

Starting with `@openelement/oros@0.2.0`, `.mdx` compiles by default through Oros's zero-React HTML/Web Components JSX runtime (no `react` or `react-dom` required; pass `mdx: { renderer: 'react' }` only if you need legacy React MDX components). Declare `islands` (`@openelement/oros/islands`) to render Lit, Web Awesome, or compiled Element custom elements into Declarative Shadow DOM at build time while keeping pages without those tags at **0 B** extra client JS/CSS. `oros manual` automatically strips `<template shadowrootmode>` boilerplate so `agent-docs.json` preserves clean Light DOM text.

Sites that need custom content schemas keep the pipeline site-owned: a collection generator (such as `oros content`) compiles Markdown, Markdoc or MDX into first-party trusted HTML and metadata, and a compiled `.tsx` route receives the result through its props while composing interactive OpenElement islands around it.

## Build path

Run `oros content` before `oe build` (or wire `watchContent()` into `vite.config.ts` during `oe dev`). Router prerenders the generated `.tsx` routes into `dist/` under the same static or request-time rules as every other page, with zero extra runtime JavaScript on static pages.

## See also

- [Configuration](/guide/configuration) — where content pipelines stay site-owned.
- [Routing and Data](/guide/routing-and-data) — the route contract your content routes join.
- [Styling](/guide/styling) — how rendered content is styled on the page.
