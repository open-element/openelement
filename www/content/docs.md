---
title: 'Documentation'
lede: 'Build HTML-first apps with ordinary TSX: zero-JavaScript static pages, native Custom Elements for interactive islands, and full-stack routing on WinterCG.'
---

openElement keeps the browser as the application runtime. Pages and components are ordinary TSX modules: a page default-exports a function and ships as complete HTML, while an interactive component adds a small `openElement` sidecar and compiles to a native Custom Element. You write the same TSX for static content and islands — no proprietary DSL stands between your source and the HTML the browser receives.

The manual gets a small application running first, then explains the machinery. Start with [Getting started](/start/getting-started/), browse [Examples](/examples/) for real apps you can run locally, or read [Components](/core/components/) and [Routing](/core/routing/) to understand the model.

## Start here

- [Getting started](/start/getting-started/): create a project, learn the starter layout and edit your first page.
- [Tutorial](/start/tutorial/): build a read-only quote page and a validated native form to see static and request-time rendering.
- [Components](/core/components/): declare interactive components, manage signals and lifecycle, and compare compiled components with server components.
- [Routing](/core/routing/): file routes, loaders, actions, layouts, API routes and error boundaries.
- [Forms](/guides/forms/): native HTML submissions, `Form` enhancement, validation and named actions with CSRF protection.
- [Examples](/examples/): editable order islands, Cloudflare Workers and CloudBase deployments, standalone Vite, and Lit interop.

## Your first page

A page is a `.tsx` file in `app/routes`. It default-exports a function that returns JSX; `head` describes the document title and description. The default route is static: it renders to HTML at build time, so the content is readable before any script runs and ships zero page JavaScript.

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

Put a component in `app/components` when part of the page needs browser state. Give it a plain `openElement` sidecar and use the tag derived from its filename. This component hydrates on idle and server-renders its initial value as Declarative Shadow DOM:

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
- **Guides**: [Styling and DSD](/guides/styling/), [Forms](/guides/forms/) and [Security](/guides/security/).
- **Examples**: [Showcase](/examples/), with source in the [examples directory](https://github.com/open-element/openelement/tree/main/examples).
- **Reference**: [API reference](/reference/), [Element API](/reference/element/), [Router API](/reference/router/) and [Error codes](/errors/).
- **Project**: [Blog](/blog/), [Changelog](/changelog/), [Contributing](/contributing/) and [Roadmap](/roadmap/).

## What you get

- **Zero-JS static pages by default**: every page renders to complete HTML at build time or on request; JavaScript is only sent for the islands that declare it.
- **Native Custom Elements + Declarative Shadow DOM**: components compile to standard tags with signals, lifecycle hooks, slots and optional shadow roots.
- **HTML-first forms, actions and CSRF**: native `<form>` submissions work with JavaScript disabled; `Form`, `action`/`actions`, validation and CSRF protection enhance them when scripts run.
- **Full-stack routing on WinterCG**: file routes, loaders, actions, API routes, redirects, error boundaries and server handlers exported as standard `(request, env) => Response` functions.
- **Portable across frameworks**: Custom Elements work standalone in Vite, inside Router apps, and alongside Lit or other web-component libraries.

## Project and resources

- [GitHub repository](https://github.com/open-element/openelement): source, examples and issue tracker.
- [Examples source](https://github.com/open-element/openelement/tree/main/examples): every showcase page links to a runnable example.
- [llms.txt](/llms.txt): a machine-readable index of the site's main documentation and reference pages.

## Next steps

Start with [Getting started](/start/getting-started/) to create a project, or follow the [Tutorial](/start/tutorial/) to build a page that accepts a native form submission. When the build or a request fails, look up the `OE-` code in [Error codes](/errors/).
