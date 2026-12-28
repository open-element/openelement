---
title: 'Documentation'
lede: 'The openElement 1.0.0-beta.3 manual: from a first page to interactive islands, routes, forms and security boundaries.'
---

This manual covers the `1.0.0-beta.3` candidate of openElement. Beta 3 treats pages and components as ordinary TSX modules: a route file default-exports a page function, and an interactive component declares its delivery with a plain `openElement` sidecar. You do not need to learn a proprietary DSL before understanding the HTML the browser receives. The manual gets a small application running first, then explains the machinery; start with [Getting started](/start/getting-started/), or read [Migration from Beta 2](/guides/migration/) if you are upgrading.

## Start here

- [Getting started](/start/getting-started/): create a project, learn the starter layout and edit your first page.
- [Tutorial](/start/tutorial/): build a read-only quote page and a validated native form to see static and request-time rendering.
- [Components](/core/components/): declare interactive components, manage signals and lifecycle, and compare compiled components with server components.
- [Routing](/core/routing/): file routes, loaders, actions, layouts, API routes and error boundaries.
- [Forms](/guides/forms/): native submissions, `Form`, validation and named actions.

## Your first page

A page is a `.tsx` file in `app/routes`. It default-exports a function that returns JSX; `head` describes the document title and description. The default route is static: it renders to HTML at build time, so the content is readable before any script runs.

```tsx
// app/routes/index.tsx
export const head = {
  title: 'My first page',
  description: 'HTML that is complete before JavaScript arrives.',
};

export default function HomePage() {
  return <main><h1>Hello, openElement</h1><p>Save the file and the page reloads.</p></main>;
}
```

## Add an island

Put a component in `app/components` when part of the page needs browser state. Give it a plain `openElement` sidecar and use the tag derived from its filename. This component hydrates on idle and server-renders its initial value:

```tsx
// app/components/site-counter.tsx
import { signal } from '@openelement/element';

export const openElement = { root: 'shadow', hydrate: 'idle', ssr: true, dsd: true };

export default function SiteCounter() {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>Clicked {count.value} times</button>;
}
```

Use `<site-counter></site-counter>` in a page. The filename supplies the tag; `signal` updates only the DOM that reads it. Declare component stylesheets in the sidecar's `styles` array.

## How the manual is organized

- **Start**: [Getting started](/start/getting-started/) and [Tutorial](/start/tutorial/).
- **Core**: [Components](/core/components/) and [Routing](/core/routing/).
- **Guides**: [Styling and DSD](/guides/styling/), [Forms](/guides/forms/), [Security](/guides/security/) and [Migration from Beta 2](/guides/migration/).
- **Reference**: [API reference](/reference/), [Element API](/reference/element/), [Router API](/reference/router/) and [Error codes](/errors/).
- **Project**: [Blog](/blog/), [Changelog](/changelog/), [Contributing](/contributing/) and [Roadmap](/roadmap/).

## What is new in Beta 3

- **Direct page functions**: pages default-export a function and declare `head`, `render`, `loader`, `action`, `actions`, `staticPaths` and `middleware` as named exports.
- **One component directory**: `app/components` holds server components and interactive components; a non-empty `app/islands` fails with `OE-MIGRATE-002`.
- **`_error.tsx` error boundaries**: the nearest boundary catches loader, action and render failures; `redirect()` and `notFound()` pass through. Unmatched paths render `404.tsx`.
- **Oros 0.2.2 and its Basecoat default theme**: the documentation generator now ships a built-in Basecoat (CSS-only) + Tailwind v4 documentation theme, with `theme` for overrides and `theme: false` to opt out. This site still uses its own TSX shell and theme entry; Basecoat and Tailwind v4 are not required dependencies of a Router application.
- **Element and Lit**: Element compiles TSX function components to native Custom Elements with Declarative Shadow DOM; Router keeps an optional Lit DSD SSR adapter at `@openelement/router/lit`.

## Project and resources

- [GitHub repository](https://github.com/open-element/openelement): source, examples and issue tracker.
- [Agent contract](https://github.com/open-element/openelement/blob/main/docs/agent-contract.md): repository rules for coding agents, including build and test entries.
- [llms.txt](/llms.txt): a machine-readable index of the site's main documentation and reference pages.
- [Oros 0.2.2 changelog](https://github.com/open-element/openelement/blob/main/oros/CHANGELOG.md): what changed in the content pipeline and offline manual generator.

## Next steps

Start with [Getting started](/start/getting-started/) to create a project, or follow the [Tutorial](/start/tutorial/) to build a page that accepts a native form submission. When the build or a request fails, look up the `OE-` code in [Error codes](/errors/).
