---
title: 'FAQ'
lede: 'Short, direct answers to the questions developers ask before adopting openElement.'
---

## Why Web Components?

Custom Elements and Declarative Shadow DOM are browser standards: a component written once runs in plain HTML, Vite, Router apps, Lit pages and third-party design systems without a framework-specific wrapper runtime. openElement builds the missing full-stack layer around that platform model — TSX compilation, signals, file routing, SSR/SSG, native forms, CSRF and WinterCG handlers — instead of inventing another component runtime. The trade-off is honest: you get platform boundaries and interop, not a framework-owned component ecosystem with a virtual DOM. See [Components](/core/components/) and [Compare openElement](/guides/compare/).

## Light DOM vs Shadow DOM?

Light DOM is the default: a zero-config component renders directly into the document tree, inherits document styles and works with native form controls. Opt into Shadow DOM by returning `<template shadowrootmode="open">` (or `"closed"`) as the component root; side-effect CSS imports (`import './counter.css'`) then attach inside that shadow root instead of the document head. CSS custom properties and `::part()` cross both open and closed boundaries. Form-associated custom elements call `useFormInternals()` to receive the platform `ElementInternals` and emit `static formAssociated = true`; remember that association starts only after the component script loads, so keep the `<form>` and native inputs in Light DOM when submission must work without JavaScript. See [Styling and DSD](/guides/styling/) and [Forms](/guides/forms/).

## Do I need `defineElement`?

No — not for application authoring. Components are plain TSX functions; the compiler infers static (0 B JS) versus live (Custom Element) from their source, derives a deterministic tag, defaults to Light DOM, and takes styles from ESM CSS imports. Hydration is chosen at the JSX call site: `<MyCounter hydrate="visible" />` (`"load"` is the default, alongside `"idle"`, `"visible"` and `"only"`). `defineElement` is the Layer-2 escape hatch for publishable npm component packages — where an explicit public `tag` is required, enforced by `OE_COMPONENT_PACKAGE_BUILD_TAG_REQUIRED` — and for explicit tag overrides in standalone package modules. Use `oe explain` to see a component's verdict, tag, root, hydration and measured bytes, and `oe cem` to emit a Custom Elements Manifest. See [Components](/core/components/) and [Lit and standalone interop](/guides/interop/).

## Can I use Tailwind, Lit, or existing Web Components?

Yes to all three:

- **Tailwind v4** is configured through `@tailwindcss/vite` with the theme entry in `app/styles/theme.css`; framework options live in the single `openElement({ ... })` call in `vite.config.ts`.
- **Lit and Web Awesome** render to Declarative Shadow DOM through `@openelement/router/lit`, hydrate lazily through `@openelement/router/lit/hydrate`, and share state with Element islands through an ancestor WCCG context scope plus the zero-dependency `LitContextController` adapter.
- **Existing Custom Elements** can be imported, registered and used as tags on the same page; they need no bridge runtime, only shared CSS custom properties and events where appropriate.

Lit stays off routes that do not import it, so non-Lit pages ship no Lit bytes. See [Styling and DSD](/guides/styling/) and [Lit and standalone interop](/guides/interop/).

## How big is the runtime?

Static pages ship **0 B** of framework JavaScript. Basic compiled island fixtures measure **5,779 B** gzip (light counter) and **5,973 B** gzip (shadow DSD scaffolder) as their per-file static closures in the frozen [runtime size budget](https://github.com/open-element/openelement/blob/main/docs/architecture/runtime-size-budget.md). Features have a cost: forms, keyed lists and context bring their own feature modules and are measured separately.

On `openelement.org`, the current production build measures the live compiled islands at **26,873 B** raw / **10,516 B** gzip for the Shadow DSD hero island and **23,340 B** raw / **9,522 B** gzip for the Light DOM quote lane, against **28,067 B** raw / **10,829 B** gzip for the Lit lane. The homepage initial module graph is **33,911 B** raw / **14,153 B** gzip, and JavaScript actually fetched on load (initial graph plus eager `load` island chunks) is **46,150 B** raw / **18,988 B** gzip — both include site chrome such as search and theme scripts, not framework runtime. Sizes depend on the features an island uses; measure your own build with `oe build`'s ledger and `oe explain`.

## Do pages need JavaScript? How do forms work without it?

No. Pages render to complete HTML at build time or request time, and islands hydrate only according to their call-site strategy. Native `<form method="post">` submissions work with JavaScript disabled: an `action` validates `formData`, returns `fail(422, data)` on errors and `redirect(location, 303)` on success. `<Form>` compiles to the same native form and progressively enhances the submission when scripts are available, morphing the returned page in place. POST, loaders and API routes need the request-time server (`dist/server/index.js`); static-only hosting serves prebuilt GET pages. See [Forms](/guides/forms/) and [Deployment and runtimes](/guides/deployment/).

## Is openElement a single-page-app framework?

No. openElement is an HTML-first multi-page/SSG/SSR framework with islands; it is not aimed at heavy client-side SPAs such as canvas editors or dense real-time dashboards, and teams tightly coupled to the React UI ecosystem may prefer React Router or Remix. If you need an Astro-style content site, SvelteKit's integrated Svelte model or standalone Lit components, those are strong choices too. See [Compare openElement](/guides/compare/) for the fair trade-offs.

## Can I use React or Vue components?

You can consume openElement Custom Elements in React, Vue or plain static HTML: import the component module so the tag registers, then render the tag (or set DOM properties for non-primitive values) and listen for `CustomEvent`s. openElement does not embed React or Vue inside its compiler or router; for React-heavy applications compare the trade-offs in [Compare openElement](/guides/compare/) and see [Lit and standalone interop](/guides/interop/).

## What is the Beta 4 → 1.0 stability and migration story?

Beta 4 freezes the unified authoring contract: zero-config TSX components, call-site hydration, native `<template shadowrootmode>` DSD roots, `useFormInternals()` and Layer-2 `defineElement` scoped to component packages and explicit tags. Beta 3 `export const openElement = { ... }` sidecars, hand-written live island tags and redundant `globalThis.` prefixes are accepted with `OEC9051` / `OEC9058` warnings during the Beta 4 dual-track window and removed at Beta 5 / 1.0 RC. Migrate with `oe migrate beta4 --dry-run` and then `oe migrate beta4` (an idempotent AST codemod with `--json` reports and TODO markers for non-encodable semantics), and verify with `oe doctor --strict`. The component-package ABI stays at v1, so precompiled Beta 3 packages remain consumable within their declared runtime range. Read the [Beta 3 → Beta 4 migration guide](https://github.com/open-element/openelement/blob/main/docs/architecture/beta4-migration.md) and look up diagnostics in [Error codes](/errors/).

## Where do I ask questions or report a bug?

Use [GitHub Discussions](https://github.com/open-element/openelement/discussions) for questions, ideas and show-and-tell, [GitHub issues](https://github.com/open-element/openelement/issues) for reproducible bugs, and the [security policy](https://github.com/open-element/openelement/blob/main/SECURITY.md) for vulnerabilities. Contribution setup and review rules are in [Contributing](/contributing/).

See also: [Compare openElement](/guides/compare/), [Documentation](/docs/), [Error codes](/errors/) and [Contributing](/contributing/).
