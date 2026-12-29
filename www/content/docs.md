---
title: 'Documentation'
lede: 'Build HTML-first apps with ordinary TSX: zero-JavaScript static pages, native Custom Elements for interactive islands, and full-stack routing on WinterCG.'
---

openElement keeps the browser as the application runtime. Pages and components are ordinary TSX modules: a page default-exports a function and ships as complete HTML, while an interactive component adds a small `openElement` sidecar and compiles to a native Custom Element. The same TSX covers static content, islands and server routes — no proprietary DSL stands between your source and the HTML the browser receives.

The model has three moving parts:

- **Pages** are route modules in `app/routes`. They default-export a function and may name-export `head`, `loader`, `action`/`actions`, `render`, `staticPaths` and `middleware`. Static pages render to complete HTML at build time and ship no page JavaScript; `render = 'dynamic'` pages render per request.
- **Islands** are components in `app/components` with an `openElement` sidecar. They compile to native Custom Elements, optionally render Declarative Shadow DOM (DSD) on the server, and load a small client chunk according to the sidecar's hydration policy.
- **Server routes** handle request-time work: loaders fetch data, actions process HTML form submissions with validation and PRG redirects, and API routes answer standard `Request`/`Response` calls on a WinterCG boundary. Forms work without JavaScript; `Form`, client navigation and CSRF checks enhance the same paths progressively.

Everything the browser needs is a web standard: HTML, CSS, Custom Elements, Declarative Shadow DOM, native forms and Fetch. The framework runs at build time and on the server; the browser receives HTML, CSS, Custom Elements and only the JavaScript an interactive island or enhanced form declares.

## The three packages

| Package | What it owns | When you install or import it |
| --- | --- | --- |
| `@openelement/element` | Authoring and runtime primitives: `signal`, `computed`, `effect`, `batch`, `untrack`, lifecycle and context intrinsics, `defineElement`, `trustedHtml`, error telemetry, the standalone Vite plugin `@openelement/element/vite`, and the CSS module type entry `@openelement/element/css-modules`. | Install directly for standalone Custom Elements in a plain Vite project. Router applications receive it as a dependency; import its primitives from `@openelement/element` inside components. |
| `@openelement/router` | File routing, loaders, actions, `Form`, `PageHead`, error boundaries, the Vite build plugin `@openelement/router/vite`, explicit HTTP entries (`/http`, `/vite/http`, `/hono`), the Lit SSR adapter (`/lit`, `/lit/hydrate`), built-in middleware, and the `oe` / `openelement` CLI. | Every Router application depends on it. Import authoring types and helpers from `@openelement/router`, configure Vite through `@openelement/router/vite`, and run lifecycle commands through the `oe` bin. |
| `@openelement/create` | The project scaffolder behind `npm create @openelement`, with `showcase`, `http` and `oros` templates. | Installed on demand by `npm create`; you do not add it to an application's dependencies. |

A Router application needs only `@openelement/router` (and `@openelement/element` for component imports) plus Vite and Tailwind at build time. There are no other framework packages to install.

## Manual map

The handbook has ten pages in reading order:

- **Start**
  - [Getting started](/start/getting-started/): create a project, understand the starter layout, edit your first page and island.
  - [Tutorial](/start/tutorial/): build a complete quote app with a static route, loader, native form, `Form` enhancement and an interactive island.
- **Core**
  - [Components](/core/components/): the `openElement` sidecar, signals, lifecycle hooks, context, slots, shadow styles and standalone `defineElement`.
  - [Routing](/core/routing/): file routes, static and dynamic rendering, loaders, actions, `head`, API routes, middleware, error boundaries and response helpers.
- **Guides**
  - [Forms](/guides/forms/): native form lifecycle, `Form` enhancement, server validation, named actions, uploads and CSRF interaction.
  - [Styling and DSD](/guides/styling/): document CSS, Tailwind v4, shadow styles, DSD first-paint delivery, custom properties, `::part()`, dark mode and form boundaries.
  - [Security](/guides/security/): same-origin write protection, proxies, explicit exemptions, the HTML trust boundary, CSP and the built-in security headers.
  - [Deployment and runtimes](/guides/deployment/): static hosting, `oe start` on Node.js, WinterCG and edge runtimes, Hono integration, caching and reverse-proxy checks.
  - [Lit and standalone interop](/guides/interop/): Lit SSR into DSD, lazy hydration, shared CSS tokens and events, and `defineElement` outside Router.
  - [CLI, configuration and testing](/guides/cli-and-config/): the full `oe` command reference, framework options in `vite.config.ts`, scaffolder flags and testing patterns.

## Your first page

A page is a `.tsx` file under `app/routes`. It default-exports a function that returns JSX; `head` describes the document title and description. The default route is static: it renders to HTML at build time, so the content is readable before any script runs and ships zero page JavaScript.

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

export const openElement = { root: 'shadow', hydrate: 'idle' };

export default function SiteCounter() {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>Clicked {count.value} times</button>;
}
```

Use `<site-counter></site-counter>` in a page. The filename supplies the tag; `signal` updates only the DOM that reads it. Declare component stylesheets in the sidecar's `styles` array. Primitive TypeScript props (`string`, `number`, `boolean`) are inferred automatically as reactive kebab-case attributes with type-zero defaults (or parameter defaults), so a component typed `props: { price?: number }` needs no `properties` entry; add `openElement.properties` only to override a default, set `reflect: true`, disable an attribute with `attribute: false`, rename it, or declare a non-primitive prop. Because `root: 'shadow'` uses SSR and Declarative Shadow DOM by default, `ssr: true` and `dsd: true` are unnecessary.

## Add a native form

A form works before scripts load when a page exports an `action`. The action receives the submitted `formData`, returns `fail(422, data)` for validation errors, and returns `redirect(location, 303)` after a successful write so a refresh does not resubmit. `Form` compiles to a native `<form method="post">` and adds progressive enhancement when scripts are available:

```tsx
// app/routes/guestbook.tsx
import { Form, fail, redirect, type ActionContext, type LoaderContext, type PageProps } from '@openelement/router';

export const render = 'dynamic';
export const head = { title: 'Guestbook' };

export function loader({ searchParams }: LoaderContext) {
  return { posted: searchParams.get('posted') ?? '' };
}

export function action({ formData }: ActionContext) {
  const note = String(formData.get('note') ?? '').trim();
  if (!note) return fail(422, { error: 'Write a note first', note });
  return redirect(`/guestbook?posted=${encodeURIComponent(note)}`, 303);
}

export default function Guestbook({ data, actionData }: PageProps<typeof loader, typeof action>) {
  return (
    <main>
      <h1>Guestbook</h1>
      <p>{data.posted ? `Saved: ${data.posted}` : ''}</p>
      <Form method="post">
        <label>
          Note
          <textarea name="note">{actionData?.note ?? ''}</textarea>
        </label>
        <p role="alert">{actionData ? actionData.error : ''}</p>
        <button type="submit">Submit</button>
      </Form>
    </main>
  );
}
```

Without JavaScript the browser posts the form natively and receives the complete 422 or redirected HTML. With scripts loaded, `<Form>` intercepts the same submission, sends the same `FormData`, and swaps the returned page in place. Both paths share one server action.

## How the manual is organized

- **Start**: [Getting started](/start/getting-started/) and [Tutorial](/start/tutorial/).
- **Core**: [Components](/core/components/) and [Routing](/core/routing/).
- **Guides**: [Forms](/guides/forms/), [Styling and DSD](/guides/styling/), [Security](/guides/security/), [Deployment and runtimes](/guides/deployment/), [Lit and standalone interop](/guides/interop/) and [CLI, configuration and testing](/guides/cli-and-config/).
- **Reference**: [API reference](/reference/), [Element API](/reference/element/), [Router API](/reference/router/) and [Error codes](/errors/).
- **Project**: [Blog](/blog/), [Changelog](/changelog/), [Contributing](/contributing/) and [Roadmap](/roadmap/).

## What you get

- **Zero-JS static pages by default**: every page renders to complete HTML at build time or on request; JavaScript is only sent for the islands and enhanced forms that declare it.
- **Native Custom Elements + Declarative Shadow DOM**: components compile to standard tags with signals, lifecycle hooks, context, slots and optional shadow roots.
- **HTML-first forms, actions and CSRF**: native `<form>` submissions work with JavaScript disabled; `Form`, `action`/`actions`, validation and CSRF protection enhance them when scripts run.
- **Full-stack routing on WinterCG**: file routes, loaders, actions, API routes, redirects, error boundaries and server handlers exported as standard `(request, env, platform) => Response` functions.
- **Portable across frameworks**: Custom Elements work standalone in Vite, inside Router apps, and alongside Lit or other web-component libraries.

## Project and resources

- [GitHub repository](https://github.com/open-element/openelement): source and issue tracker.
- [Examples in the repository](https://github.com/open-element/openelement/tree/main/examples): runnable apps maintained alongside the framework source.
- [llms.txt](/llms.txt): a machine-readable index of the site's main documentation and reference pages.

## Next steps

Start with [Getting started](/start/getting-started/) to create a project, or follow the [Tutorial](/start/tutorial/) to build a page that accepts a native form submission. When the build or a request fails, look up its error code in [Error codes](/errors/). Framework and runtime diagnostics use the `OE_` family (for example `OE_CSRF_INVALID_ALLOWED_ORIGIN` and `OE_SSG_CSP_META_UNSUPPORTED`); file-route authoring and migration use the hyphenated `OE-ROUTE-` and `OE-MIGRATE-` families (for example `OE-ROUTE-006`). The error index groups both spellings together.
