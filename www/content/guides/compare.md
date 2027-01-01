---
title: 'Compare openElement'
lede: 'An honest technical comparison with Astro, SvelteKit, Remix / React Router and Lit: where each model fits and when to choose another tool.'
---

openElement is an HTML-first full-stack framework built on browser standards. Pages are ordinary TSX modules that render to complete HTML and ship no JavaScript by default; interactive parts compile to native Custom Elements, opt into Declarative Shadow DOM (DSD) with `<template shadowrootmode>`, and load only the JavaScript their island needs. This page explains what that model is good at, how it differs from four established tools, and when one of those tools is the better choice.

## What openElement optimizes for

- **Complete HTML before JavaScript**: static routes render at build time and ship `0 B` of page JavaScript. Native forms submit without scripts; hydration only adds behavior.
- **Browser-native components**: live components compile to standard Custom Elements with fine-grained signals and compiler-generated DOM `claim`; Shadow DOM is opted into with native DSD syntax, not a framework-specific template dialect.
- **Compile-time TSX with no virtual DOM**: ordinary TypeScript function components, zero-config by default, with liveness inference, deterministic tags, call-site hydration (`hydrate="load" | "idle" | "visible" | "only"`) and compile-time diagnostics.
- **Full-stack routing and forms on WinterCG**: file routes, `loader`, `action`/`actions`, `Form` progressive enhancement, CSRF protection, API routes and a standard `(request, env?, platform?) => Response` handler.
- **Production serving without Vite**: `oe build` produces a verified `dist-public/` snapshot and, only when request-time routes exist, a plain WinterCG server entry that `oe start` serves without loading Vite. This site's production build uses the same pipeline.
- **Platform portability**: compiled components are standard Custom Elements; CSS custom properties, `::part()`, native events and WCCG `context-request` carry state across Element and Lit islands without a bridge runtime.

## At a glance

| Aspect | openElement | Astro | SvelteKit | Remix / React Router | Lit |
| --- | --- | --- | --- | --- | --- |
| Authoring model | TSX function components compiled at build time; zero-config Light DOM by default | `.astro` components with islands and content collections; UI islands use React/Vue/Svelte/etc. | Svelte single-file components with a compiler and runes; optional SPA/SSR adapters | React route modules with web-standard `loader`/`action` functions | Web Component classes with tagged `html` templates (or TypeScript decorators) |
| Interactive boundary | Automatic static/live classification; every live component is an island with call-site hydration | Explicit `client:*` directives per island; rest of page is HTML | Component boundaries hydrate per route; interactive UI is Svelte by default | Route-level hydration and progressive enhancement; React components render on the client | You choose where to register and load each Custom Element |
| SSR / shadow output | Server HTML plus optional native DSD (`<template shadowrootmode>`) and external shadow CSS links | HTML-first SSR/SSG; framework integrations render their own component model | SSR/SSG with Svelte component output; Shadow DOM only via custom elements | SSR with React streaming/markup and hydration; Custom Elements usable but not the core model | `@lit-labs/ssr` renders templates into Declarative Shadow DOM |
| Full-stack routing & forms | File routes, loaders/actions, native PRG forms, `Form` enhancement, CSRF, API routes, WinterCG handler | File-based routes, endpoints and actions, adapters for many hosts | File-based routing, form actions, load functions, adapters for many hosts | Nested routes, loaders, actions, built-in progressive form APIs | None built in; you bring a router, server and form stack |
| Production serving | `oe start` serves the verified build on Node.js without Vite, or deploy the WinterCG handler anywhere | Adapter-specific output (Node, static hosts, edge) | Adapter-specific output (Node, static hosts, edge) | Adapter/deploy-specific output; React Router runs on Node and edge runtimes | Static files or your own SSR host |
| Default runtime posture | `0 B` framework JS for static pages; each live island pays only for its compiled closure | `0 B` page JS unless islands are added; islands hydrate with their UI framework | Svelte runtime per hydrated app/route | React runtime per hydrated route/app | Lit runtime per component entry |

## When to choose openElement

Choose openElement when you want both halves of the HTML-first promise in one framework: static pages with zero page JavaScript, and rich interactive islands that are genuine Custom Elements with Declarative Shadow DOM, without adopting a SPA framework or a framework-specific component language. It fits:

- content and documentation sites that also need form actions, validation, PRG redirects and CSRF protection;
- teams whose components must stay portable across servers, frameworks and plain HTML;
- applications where a strict CSP, external DSD stylesheets and no build-time framework runtime are requirements;
- projects that want a single Vite configuration, a built-in Node serving path and a WinterCG deploy boundary.

## Astro

### Where Astro is strong

Astro is the most mature HTML-first islands framework in this list. Its strengths are a large adapter and integration ecosystem, content collections and MDX support, the ability to mix React, Vue, Svelte, Solid and Preact islands on one page, and explicit `client:load` / `client:idle` / `client:visible` directives that are familiar to many teams. The `.astro` component format is expressive for mostly static pages, and Astro's documentation and community are considerably larger.

### How openElement differs

- **Component model**: Astro islands are usually instances of another UI framework's components. openElement compiles TSX directly into native Custom Elements with signals and DSD; static components stay plain functions and emit no host tag.
- **Hydration default**: both frameworks default to HTML, but openElement classifies components as static or live automatically and defaults live components to `hydrate="load"`, while Astro asks the author to place a `client:*` directive on each interactive island. openElement sets hydration at the JSX call site (`hydrate="idle"`, `"visible"`, `"only"`), much like Astro's directives.
- **Shadow DOM and CSS**: Astro leaves shadow roots to the UI library or custom element. openElement makes native `<template shadowrootmode>` a first-class root that carries component CSS inside the DSD template.
- **Full-stack layer**: Astro has file routes, endpoints and actions; openElement's `Form` enhancement, named actions, PRG defaults and CSRF origin policy are built around native HTML forms, with a WinterCG handler and `oe start` runtime as first-class exports.
- **Language**: openElement uses standard TSX and TypeScript types throughout; Astro has its own `.astro` component syntax in addition to the island framework's language.

### When to choose Astro instead

Choose Astro if you need a mature content-first ecosystem, MDX/content collections with rich integrations, multiple UI frameworks coexisting as islands, or a large adapter catalog (static hosts, serverless, edge) with a long production track record. If your team already knows React/Vue/Svelte well and wants to keep writing components in those UI models, Astro lets you keep them.

## SvelteKit

### Where SvelteKit is strong

SvelteKit pairs the Svelte compiler (including runes for reactivity) with full-stack file routing, `load` functions, form actions, layouts, error boundaries and adapters for Node, serverless and static hosts. The compiled Svelte output is fast and ergonomic, the single-file component format keeps markup, styles and logic together, and the ecosystem around Svelte and SvelteKit is mature. Svelte also supports custom elements as an output option.

### How openElement differs

- **Target output**: SvelteKit's default output is Svelte components; Custom Elements are an optional compilation target. openElement's default output for live components is a standard Custom Element with native DSD and a component-specific client closure.
- **Template model**: Svelte is a dedicated template language with its own reactivity syntax and compiler. openElement keeps ordinary TSX and TypeScript types, and uses signals (`signal`, `computed`, `effect`) without a virtual DOM or a template compiler dialect.
- **Islands**: SvelteKit hydrates the page with Svelte components; openElement selects per-component island delivery and can keep a page's static HTML free of framework runtime while individual islands hydrate lazily.
- **Forms and server boundary**: both support progressive enhancement and server actions. openElement's forms target native HTML submissions with a built-in same-origin CSRF policy and a WinterCG `Request`/`Response` boundary; SvelteKit's forms are tightly integrated with SvelteKit's server layer and adapters.

### When to choose SvelteKit instead

Choose SvelteKit if you are building a full Svelte application with rich client-side transitions, shared layouts, heavy client state and a large Svelte ecosystem, and you want the cohesive Svelte single-file authoring experience. SvelteKit is also the better fit when your team already knows Svelte or needs its broad adapter and deployment ecosystem.

## Remix / React Router

### Where Remix / React Router is strong

Remix (now continuing as React Router's framework mode) popularized web-standard `loader` and `action` functions, nested routes and progressive enhancement that works without JavaScript. Its form handling, optimistic UI patterns, error boundaries and nested layouts are excellent, and it benefits from the enormous React ecosystem: component libraries, state managers, DevTools and hiring pools. React Router's framework mode keeps the web Fetch request/response model central.

### How openElement differs

- **Rendering model**: Remix / React Router renders React components and hydrates React on the client. openElement compiles TSX to native Custom Elements or plain HTML with no React runtime and no virtual DOM.
- **Progressive forms**: both start from native HTML forms. openElement's `Form` compiles to a native `<form>` plus an enhancement marker and ships no framework runtime for static pages; Remix also enhances forms through React hydration, so the page carries React even where only a form is interactive.
- **Components outside React**: openElement's islands are standard Custom Elements that can be consumed from plain HTML, Vue, Svelte or another server; Remix's primary component unit is a React component.
- **Serving**: both expose a Fetch-style handler. openElement's `oe start` serves a verified build without Vite and keeps production static dispatch separate from request-time routes; Remix / React Router deploy through their adapters.

### When to choose Remix / React Router instead

Choose Remix / React Router if your product is a React application with complex client-side state, nested live layouts and a need for the React ecosystem (component libraries, Suspense-heavy data patterns, React Native/React tooling, or a large React team). If React is a hard requirement for hiring or shared UI, the React ecosystem is the decisive advantage.

## Lit

### Where Lit is strong

Lit is a focused, mature library for authoring standards-based Web Components. Its class-based component model, `html` tagged templates, reactive properties, `static styles` and small runtime have made it a dependable choice for design systems and component libraries. Lit's SSR packages (`@lit-labs/ssr` and `@lit-labs/ssr-client`) render components into Declarative Shadow DOM, and libraries such as Shoelace and Web Awesome are built on Lit. openElement itself interoperates with Lit: the site renders a Lit lane through `@openelement/router/lit`, shares state with the Element lane over WCCG context and uses the thin `LitContextController` adapter.

### How openElement differs

- **Scope**: Lit is a component library, not a full-stack framework. It does not include file routing, loaders/actions, native form handling, CSRF protection, static prerendering or a production server. openElement includes those layers and can still use Lit components alongside its own.
- **Authoring**: Lit uses classes, decorators (optional) and tagged template literals. openElement compiles TSX function components with signals; `defineElement` exists only as a Layer-2 escape hatch for publishable component packages and explicit tags.
- **Hydration and delivery**: openElement generates claim code that adopts server-rendered DOM and provides per-island hydration strategies and build-time style/assets delivery. With Lit you assemble those pieces yourself, or use openElement's Lit adapter for T2 DSD SSR and deferred hydration.
- **When to combine them**: keep Lit for existing design-system components and use openElement for full-stack routes, forms and TSX islands. A Lit class module is still loaded through Router's island delivery seam, while TSX components in the same app need no sidecar.

### When to choose Lit instead

Choose Lit (or standalone Lit plus a router) if you are building a design system or a component library that must run in any framework and host, or if your application is already a Lit codebase and you do not need a framework-owned router and form layer. For a single-page component library distribution, Lit is smaller in scope and purpose-built.

## Trade-offs to know about openElement

- **Younger ecosystem**: openElement is pre-1.0. Beta 4 carries a dual-track migration window for Beta 3 authoring (sidecars, hand-written island tags and redundant `globalThis.` prefixes) until Beta 5 / 1.0 RC; run `oe migrate beta4` and follow the migration guide. The integration catalogue and community are smaller than React, Svelte or Astro ecosystems.
- **Not an SPA framework**: heavy client-side applications (canvas editors, dense real-time dashboards, deeply stateful client routing) are better served by React, Svelte or another SPA-oriented framework. openElement is designed for HTML-first pages with islands.
- **Platform boundaries are real**: server-to-island props must be serializable (primitives and plain JSON); callbacks cross only between live components. Styling across shadow boundaries relies on CSS custom properties and `::part()`. These are browser rules, not framework workarounds, and they shape component APIs.
- **Lit class modules**: TSX components are zero-config and set hydration at the call site. A class-based Lit module uses the module-level delivery declaration to opt into Router's island delivery; this is a deliberate interop seam rather than the app authoring model.
- **Debugging model**: there is no virtual DOM and no React DevTools tree; `oe explain`, `oe doctor`, source-located diagnostics and the build ledger replace that layer, and the generated output is standard Custom Elements and DSD you can inspect in browser DevTools.

## Evidence: measured numbers

These figures come from this repository's own production build and the frozen runtime-size budget. They describe openElement, not competitors; runtime weight for any framework depends on the widget, bundler and build. Measure your own widgets before drawing conclusions.

| Measurement | Raw | gzip -9 |
| --- | ---: | ---: |
| Framework JS required for first paint on static pages | **0 B** | **0 B** |
| Basic compiled island fixture: light counter (`docs/architecture/runtime-size-budget.md`) | — | **5,779 B** |
| Basic compiled island fixture: shadow DSD scaffolder (`docs/architecture/runtime-size-budget.md`) | — | **5,973 B** |
| Site hero island closure (`oe-hero-island`, Shadow DSD, `load`) | **26,873 B** | **10,516 B** |
| Site Light DOM quote lane closure (`oe-quote-lane`, `visible`) | **23,340 B** | **9,522 B** |
| Site Lit lane closure (`oe-lit-quote`, same controls, `visible`) | **28,067 B** | **10,829 B** |
| Site homepage initial module graph (`homepage`) | **33,911 B** | **14,153 B** |
| Site homepage JS on load (`homepageJs`, initial graph + eager `load` islands) | **46,150 B** | **18,988 B** |

The two basic fixtures compile to per-file static closures under 6.0 KB gzip; the live site numbers include the site's shared runtime chunks, context scope and real widgets. The production `oe start` server serves the built output without a Vite runtime dependency, and static pages ship no framework JavaScript at all.

## See also

- [FAQ](/guides/faq/): short answers on Web Components, Light vs Shadow DOM, runtime size and migration.
- [Documentation](/docs/): the three-package model, pages, islands and forms.
- [Lit and standalone interop](/guides/interop/): Lit DSD SSR, shared context and standalone Element usage.
- [Error codes](/errors/): anchored diagnostics and fixes.
- Questions or comparisons to add? Open a thread in [GitHub Discussions](https://github.com/open-element/openelement/discussions).
