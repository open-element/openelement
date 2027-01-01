---
title: 'Documentation'
lede: 'Build HTML-first apps with ordinary TSX: zero-JavaScript static pages, native Custom Elements for interactive islands, and full-stack routing on WinterCG.'
---

openElement keeps the browser as the application runtime. Pages and components are ordinary TSX modules: a page default-exports a function and ships as complete HTML, while a component function becomes interactive only when the compiler proves live state or browser handlers and compiles it to a native Custom Element. The same TSX covers static content, islands and server routes — no proprietary DSL stands between your source and the HTML the browser receives.

The model has three moving parts:

- **Pages** are route modules in `app/routes`. They default-export a function and may name-export `head`, `loader`, `action`/`actions`, `render`, `staticPaths` and `middleware`. Static pages render to complete HTML at build time and ship no page JavaScript; `render = 'dynamic'` pages render per request.
- **Islands** are zero-config TSX functions in `app/components`. The compiler classifies each function at build time: static components erase to pure server HTML with `0 B` JavaScript, while live components compile to native Custom Elements. Light DOM is the default; Shadow DOM is opted into with `<template shadowrootmode="open">` (or `"closed"`), styles use standard `import './x.css'` side-effect imports, and hydration is chosen at the JSX call site (`hydrate="load"` by default, plus `"idle"`, `"visible"` and `"only"`). Form-associated elements call `useFormInternals()`.
- **Server routes** handle request-time work: loaders fetch data, actions process HTML form submissions with validation and PRG redirects, and API routes answer standard `Request`/`Response` calls on a WinterCG boundary. Forms work without JavaScript; `Form`, client navigation and CSRF checks enhance the same paths progressively.

Everything the browser needs is a web standard: HTML, CSS, Custom Elements, Declarative Shadow DOM, native forms and Fetch. The framework runs at build time and on the server; the browser receives HTML, CSS, Custom Elements and only the JavaScript an interactive island or enhanced form declares.

## The three packages

| Package | What it owns | When you install or import it |
| --- | --- | --- |
| `@openelement/element` | Authoring and runtime primitives: `signal`, `computed`, `effect`, `batch`, `untrack`, lifecycle and context intrinsics, `ref`, `useFormInternals`, `trustedHtml`, error telemetry, the Layer-2 `defineElement` escape hatch for publishable component packages and explicit `tag` overrides, the standalone Vite plugin `@openelement/element/vite`, and the CSS module type entry `@openelement/element/css-modules`. | Install directly for standalone Custom Elements in a plain Vite project. Router applications receive it as a dependency; import its primitives from `@openelement/element` inside components. |
| `@openelement/router` | File routing, loaders, actions, `Form`, `PageHead`, error boundaries, the Vite build plugin `@openelement/router/vite`, explicit HTTP entries (`/http`, `/vite/http`, `/hono`), the Lit SSR adapter (`/lit`, `/lit/hydrate`), built-in middleware, and the `oe` / `openelement` CLI including `oe explain`, `oe doctor`, `oe cem` and `oe migrate beta4`. | Every Router application depends on it. Import authoring types and helpers from `@openelement/router`, configure Vite through `@openelement/router/vite`, and run lifecycle commands through the `oe` bin. |
| `@openelement/create` | The project scaffolder behind `npm create @openelement`, with `showcase`, `http` and `oros` templates. | Installed on demand by `npm create`; you do not add it to an application's dependencies. |

A Router application needs only `@openelement/router` (and `@openelement/element` for component imports) plus Vite and Tailwind at build time. There are no other framework packages to install.

## Manual map

The handbook has twelve pages in reading order:

- **Start**
  - [Getting started](/start/getting-started/): create a project, understand the starter layout, edit your first page and island.
  - [Tutorial](/start/tutorial/): build a complete quote app with a static route, loader, native form, `Form` enhancement and an interactive island.
- **Core**
  - [Components](/core/components/): zero-config components, automatic static/live inference, call-site hydration, native Declarative Shadow DOM, signals, lifecycle hooks, context, slots, form association with `useFormInternals()` and the Layer-2 package escape hatch.
  - [Routing](/core/routing/): file routes, static and dynamic rendering, loaders, actions, `head`, API routes, middleware, error boundaries and response helpers.
- **Guides**
  - [Forms](/guides/forms/): native form lifecycle, `Form` enhancement, server validation, named actions, uploads, form-associated elements and CSRF interaction.
  - [Styling and DSD](/guides/styling/): document CSS, Tailwind v4, ESM CSS imports, native DSD first-paint delivery, custom properties, `::part()`, dark mode and form boundaries.
  - [Security](/guides/security/): same-origin write protection, proxies, explicit exemptions, the HTML trust boundary, CSP and the built-in security headers.
  - [Deployment and runtimes](/guides/deployment/): static hosting, `oe start` on Node.js, WinterCG and edge runtimes, Hono integration, caching and reverse-proxy checks.
  - [Lit and standalone interop](/guides/interop/): Lit SSR into DSD, lazy hydration, shared CSS tokens and context, and running Element outside Router.
  - [CLI, configuration and testing](/guides/cli-and-config/): the full `oe` command reference (`explain`, `doctor`, `cem`, `migrate beta4` included), framework options in `vite.config.ts`, scaffolder flags and testing patterns.
  - [Compare](/guides/compare/): an honest technical comparison with Astro, SvelteKit, Remix / React Router and Lit, including when to choose another tool.
  - [FAQ](/guides/faq/): direct answers on Web Components, Light vs Shadow DOM, Tailwind and Lit interop, runtime size and the Beta 4 → 1.0 stability story.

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

Put a component in `app/components` when part of the page needs browser state. It is a plain function: no wrapper call and no configuration object. Use `<template shadowrootmode="open">` as the root JSX element when the component needs its own shadow tree, and import its stylesheet normally:

```tsx
// app/components/site-counter.tsx
import { signal } from '@openelement/element';
import './site-counter.css';

export default function SiteCounter({ start = 0 }: { start?: number }) {
  const count = signal(start);
  return (
    <template shadowrootmode="open">
      <button type="button" onClick={() => count.value++}>Clicked {count.value} times</button>
    </template>
  );
}
```

Import it from the page and choose when that instance hydrates at the call site:

```tsx
// app/routes/index.tsx
import SiteCounter from '../components/site-counter';

export default function HomePage() {
  return (
    <main>
      <h1>Hello, openElement</h1>
      <SiteCounter start={3} hydrate="idle" />
    </main>
  );
}
```

How the model works:

- **Static or live is inferred, not declared.** A function with no reactive state, lifecycle hook, `ref`, form internals or JSX event handler stays a static server component and ships `0 B` JavaScript. Using `signal`, `computed`, `effect`, `onConnect`, `ref`, `useFormInternals`, an event handler or a live child makes it a live Custom Element island. Unprovable dynamic spreads or dynamic tags fail closed with a located compiler diagnostic.
- **Light DOM is the default; Shadow DOM is native HTML DSD.** A plain function renders into the document tree and uses document styles. Returning `<template shadowrootmode="open">` (or `"closed"`) as the root opts into Shadow DOM; standard DSD attributes such as `shadowrootdelegatesfocus` are forwarded, and side-effect CSS imports in that module attach to the shadow root instead of the document head. An ordinary `<template>` without `shadowrootmode` stays a normal template.
- **Hydration is a call-site choice.** Every live component defaults to `hydrate="load"`. Add `hydrate="idle"` to wait for browser idle time, `hydrate="visible"` to wait for the viewport, or `hydrate="only"` for a client-only widget that skips SSR markup. `hydrate` is reserved by the compiler on live JSX call sites; a user prop with that name fails closed.
- **Styles are ESM imports.** `import './site-counter.css'` is the single style channel in app code; for a shadow component the sheet stays inside the shadow root, and for a Light DOM component it joins the document stylesheet.
- **Tags are deterministic and inspectable.** The compiler derives a deterministic kebab-case tag from the component module/name and records it in the build ledger. `oe explain app/components/site-counter.tsx` (add `--json` in scripts and agents) prints the static/live verdict, trigger, generated tag, root mode, hydration strategy, attached stylesheets, driver tier and measured bytes. `oe cem` emits a Custom Elements Manifest for the project's live components, and `oe doctor` checks project health and configuration. Application components need no explicit wrapper; the Layer-2 package escape hatch is covered in [Components](/core/components/).
- **Form association uses `useFormInternals()`.** Call `const internals = useFormInternals()` inside a component and the compiler emits `static formAssociated = true` automatically; use `internals.setFormValue(...)` and the rest of the platform `ElementInternals` API. See [Components](/core/components/) and [Forms](/guides/forms/).
- **Props have a checked boundary.** Primitive TypeScript props are inferred as reactive kebab-case attributes with defaults from destructured parameters. Props crossing from a server page or static parent into a live island must be statically serializable (primitives and plain JSON objects/arrays); pass callbacks or signals only between live components.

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

## Glossary

The terms below describe the moving parts of the model. They are expanded with examples in the linked guides.

- **Island** — one interactive component that hydrates on its own after the rest of the page is already readable. Static pages ship `0 B` of framework JavaScript; only live islands add a client chunk, and the call-site `hydrate` strategy decides when it loads. See [Components](/core/components/).
- **Declarative Shadow DOM (DSD)** — the native `<template shadowrootmode="open">` (or `"closed"`) syntax that lets the browser build and style a shadow tree while parsing HTML, before any JavaScript loads. openElement components opt in by returning that template as their root JSX. See [Styling and DSD](/guides/styling/) and [Components](/core/components/).
- **Hydration** — the browser upgrading server-rendered HTML into an interactive Custom Element while the compiler-generated `claim` attaches event listeners and reactive bindings to the existing DOM in place instead of rebuilding it. Input drafts, focus and node identity survive. See [Components](/core/components/).
- **Static vs live component** — the compiler's build-time classification: a static function renders to pure HTML with `0 B` JavaScript, while a live function (signals, lifecycle hooks, `ref`, `useFormInternals()`, event handlers or live children) becomes a native Custom Element island.

## How the manual is organized

- **Start**: [Getting started](/start/getting-started/) and [Tutorial](/start/tutorial/).
- **Core**: [Components](/core/components/) and [Routing](/core/routing/).
- **Guides**: [Forms](/guides/forms/), [Styling and DSD](/guides/styling/), [Security](/guides/security/), [Deployment and runtimes](/guides/deployment/), [Lit and standalone interop](/guides/interop/), [CLI, configuration and testing](/guides/cli-and-config/), [Compare](/guides/compare/) and [FAQ](/guides/faq/).
- **Reference**: [API reference](/reference/), [Element API](/reference/element/), [Router API](/reference/router/) and the anchored [error guide](/errors/).
- **Project**: [Blog](/blog/), [Changelog](/changelog/), [Contributing](/contributing/) and [Roadmap](/roadmap/).

## What you get

- **Zero-JS static pages by default**: every page renders to complete HTML at build time or on request; JavaScript is only sent for live islands and enhanced forms that declare it.
- **Zero-config native Custom Elements + Declarative Shadow DOM**: plain TSX functions compile to standard tags — Light DOM by default, native `<template shadowrootmode>` opt-in for Shadow DOM, call-site hydration (`load` / `idle` / `visible` / `only`), signals, lifecycle hooks, context, slots and `useFormInternals()` form association.
- **HTML-first forms, actions and CSRF**: native `<form>` submissions work with JavaScript disabled; `Form`, `action`/`actions`, validation and CSRF protection enhance them when scripts run.
- **Full-stack routing on WinterCG**: file routes, loaders, actions, API routes, redirects, error boundaries and server handlers exported as standard `(request, env, platform) => Response` functions.
- **Portable across frameworks**: Custom Elements work standalone in Vite, inside Router apps, and alongside Lit or other web-component libraries.

Runtime weight is measured, not estimated. First-paint framework JavaScript is **0 B**. The basic compiled island fixtures in the repository's runtime-size budget close at **5,779 B gzip** (light counter) and **5,973 B gzip** (shadow DSD scaffolder) for their static import closure. On this site's current production build, the live Shadow DSD hero island closes at **26,873 B raw / 10,516 B gzip**, the Light DOM quote lane at **23,340 B raw / 9,522 B gzip**, and the Lit lane at **28,067 B raw / 10,829 B gzip**; the homepage initial module graph measures **33,911 B raw / 14,153 B gzip** and homepage JavaScript on load **46,150 B raw / 18,988 B gzip** (including site chrome, not framework runtime).

## Upgrading from Beta 3

Beta 3 authoring still compiles during the Beta 4 dual-track window: `export const openElement = { ... }` sidecars, hand-written island tags and redundant `globalThis.` prefixes emit `OEC9051` / `OEC9058` deprecation warnings until Beta 5 / 1.0 RC. Run `oe migrate beta4 --dry-run` to preview the AST codemod, then `oe migrate beta4` to rewrite them, and `oe doctor --strict` to confirm zero remaining sidecars. See the [Beta 3 → Beta 4 migration guide](https://github.com/open-element/openelement/blob/main/docs/architecture/beta4-migration.md) and the [error guide](/errors/#OEC9051).

## Project and resources

- [GitHub repository](https://github.com/open-element/openelement): source and issue tracker.
- [GitHub Discussions](https://github.com/open-element/openelement/discussions): questions, ideas, show-and-tell and design discussion.
- [Examples in the repository](https://github.com/open-element/openelement/tree/main/examples): runnable apps maintained alongside the framework source.
- [llms.txt](/llms.txt): a machine-readable index of the site's main documentation and reference pages.

## Next steps

Start with [Getting started](/start/getting-started/) to create a project, or follow the [Tutorial](/start/tutorial/) to build a page that accepts a native form submission. Compare framework trade-offs in [Compare](/guides/compare/) and browse common questions in the [FAQ](/guides/faq/). When the build or a request fails, look up its code in the anchored [error guide](/errors/) and its `#CODE` anchor: runtime and framework diagnostics use the `OE_` family (for example [`OE_CSRF_INVALID_ALLOWED_ORIGIN`](/errors/#OE_CSRF_INVALID_ALLOWED_ORIGIN) and [`OE_SSG_CSP_META_UNSUPPORTED`](/errors/#OE_SSG_CSP_META_UNSUPPORTED)); file-route authoring uses `OE-ROUTE-` (for example [`OE-ROUTE-006`](/errors/#OE-ROUTE-006)); the compiler uses `OEC####` (for example [`OEC9043`](/errors/#OEC9043) and [`OEC9051`](/errors/#OEC9051)); package builds use `OE_COMPONENT_PACKAGE_BUILD_`; and the CLI uses `OE_DOCTOR_`, `OE_EXPLAIN_` and `OE_SCAN`. Run `oe explain <file-or-route> [--json]` to inspect a component's liveness and bytes, and `oe doctor [--strict]` to check project health.
