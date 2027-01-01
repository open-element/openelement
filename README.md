<p align="center">
  <img src="./www/public/favicon.svg" alt="openElement logo" width="64" height="64" />
</p>

<h1 align="center">openElement</h1>

<p align="center">
  <strong>HTML-first web framework with progressive, standards-based Web Components.</strong><br />
  Zero-JS pages and native forms by default. Add Lit, Web Awesome, or zero-config TSX islands compiled to native Custom Elements only where interaction lives.
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@openelement/router"><img src="https://img.shields.io/npm/v/%40openelement%2Frouter?label=npm" alt="npm version" /></a>
  <a href="https://www.bestpractices.dev/projects/16052"><img src="https://www.bestpractices.dev/projects/16052/badge" alt="OpenSSF Best Practices: passing" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22.12-339933" alt="Node.js 22.12+" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT License" /></a>
</p>

<p align="center">
  English ·
  <a href="./README.zh.md">简体中文</a> ·
  <a href="https://openelement.org/">Documentation</a> ·
  <a href="https://openelement.org/#home-live-demo">Live Demo</a> ·
  <a href="https://openelement.org/reference/">API Reference</a> ·
  <a href="./CHANGELOG.md">Changelog</a>
</p>

## Why openElement

- **HTML & native forms first**: Pages render on the server and stream complete HTML before scripts run. Links navigate and forms submit without JavaScript; islands enhance in place without losing drafts, focus, or DOM identity.
- **Heterogeneous Web Components on one page**: Combine zero-JS HTML, lightweight Lit components, third-party Declarative Shadow DOM libraries such as Web Awesome (`@openelement/router/lit`), and compiled reactive Custom Element islands on the same route.
- **Modular & WinterCG-native**: Every layer works independently. Use Element in any Vite app without Router, bring your own `.fetch` app or Hono routes to Router, and deploy standard `(request, env?, platform?) => Response` handlers anywhere.

## Progressive Architecture

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/architecture-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/assets/architecture-light.svg" />
    <img src="./docs/assets/architecture-light.svg" alt="openElement progressive architecture: zero-JS HTML and forms, Lit and Web Awesome declarative Shadow DOM islands, and compiled TSX Custom Element islands over a shared WinterCG HTTP and Vite 8 base" width="880" />
  </picture>
</p>

Pick the lightest rendering tier each UI region needs:

| Tier | Stack | Client JS | Best for |
| --- | --- | --- | --- |
| **0 JS · HTML & Forms** | `@openelement/router` | `0 B` | Content pages, catalogs, native PRG forms |
| **Light & Ecosystem Islands** | Lit · `@openelement/router/lit` (DSD SSR) · Web Awesome | Per-tag lazy chunk | Lightweight widgets, design-system components (`<wa-*>`) |
| **Compiled TSX Islands** | `@openelement/element` (compiler capability included through `vite`) | Per-island call-site `hydrate` (`load` default / `idle` / `visible` / `only`) | Stateful interactive islands with fine-grained signals; Light DOM by default, native `<template shadowrootmode>` DSD when opted in |

Beta 4 compiles plain TSX functions into native Custom Elements with automatic static/live classification, call-site hydration, Light DOM by default and platform-native Declarative Shadow DOM opt-in. Static pages stay at 0 B of first-paint framework JavaScript, and shadow CSS can ship as external stylesheet links for strict `style-src 'self'` CSP.

## Quick Start

Requires **Node.js 22.12+**. Prerelease APIs may still evolve before `1.0.0`.

```sh
npm create @openelement my-app
cd my-app
npm run dev
```

Need an explicit HTTP entry (`wintercg`, `hono`, or pure `fetch`)? Pass `-- --template http` (or `-- --http=fetch`) to the starter command. For a documentation site, pass `-- --template oros`; see [oros.openelement.org](https://oros.openelement.org/). Read the [documentation](https://openelement.org/) or [getting started](https://openelement.org/start/getting-started/).

As you build, `oe explain <file-or-route> [--json]` reports static vs live verdicts, trigger, generated tag, root mode, hydration and measured bytes; `oe doctor [--strict]` checks project health; `oe cem` exports a Custom Elements Manifest; and `oe migrate beta4` rewrites Beta 3 sidecars, hand-written island tags and redundant `globalThis.` prefixes.

### Add a zero-JS page with isolated islands

Create `app/routes/score.tsx` in the new project and reuse the starter's counter twice:

```tsx
import MyCounter from '../components/my-counter';

export default function Scoreboard() {
  return (
    <section>
      <h1>Scoreboard</h1>
      <h2>Home</h2>
      <MyCounter />
      <h2>Away</h2>
      <MyCounter />
    </section>
  );
}

export const head = { title: 'Scoreboard' };
```

Open `/score` on the dev server and click **+** under Home — Away stays at `0`. Disable JavaScript and reload: both initial scores are still rendered in HTML.

Each [`<MyCounter />`](./packages/create/templates/app/components/my-counter.tsx.tmpl) owns an isolated `signal(0)`; hydration is controlled at the call site (`hydrate="load"` default, or `"idle"`, `"visible"`, `"only"`), while the headings ship zero client code. Components are zero-config Light DOM by default: styles come from `import './my-counter.css'`, Shadow DOM is opted into with a native `<template shadowrootmode="open">` root, and form-associated elements call `useFormInternals()`. Published npm component packages and explicit `tag` overrides use the Layer-2 `defineElement` escape hatch; application code never needs it. Compare with the starter's [About page](./packages/create/templates/app/routes/about.tsx.tmpl), which ships no client JavaScript at all.

## Packages

The framework ships as three published packages; the compiler and protocol
packages are workspace-private and inlined into `@openelement/element` and
`@openelement/router`:

| Package | Role | Standalone |
| --- | --- | --- |
| [`@openelement/router`](./packages/router) | File-based SSR/SSG/streaming router, native forms + default CSRF, WinterCG HTTP handlers, Vite 8 build pipeline, `@openelement/router/lit` DSD SSR adapter, and the `oe` CLI (`dev`, `build`, `start`, `explain`, `doctor`, `cem`, `migrate beta4`) | Works with HTML, Lit, Web Awesome, or any renderer |
| [`@openelement/element`](./packages/element) | Zero-config TSX components compiled to native Custom Elements, signals/reactive runtime, lifecycle/context/form intrinsics (`useFormInternals`), Layer-2 `defineElement` package escape hatch, and the carried compiler capability (TSX → Light DOM / native or authored DSD Custom Elements with compile-time diagnostics) | Works in any Vite or browser app, with or without Router |
| [`@openelement/create`](./packages/create) | Project scaffolder CLI (`showcase` default, `http`, `oros`) | CLI initializer |

Application authoring follows the Beta 4 authoring contract: plain TSX functions,
call-site `hydrate`, `import './x.css'`, native `<template shadowrootmode>` and
`useFormInternals()`, with `defineElement` scoped to publication metadata. Beta 3
sidecars, hand-written tags and redundant `globalThis.` prefixes remain accepted
with deprecation warnings during the Beta 4 compatibility window and migrate with
`oe migrate beta4` — see the [Beta 3 → Beta 4 migration guide](./docs/architecture/beta4-migration.md).

`@openelement/oros` is a separate, independently versioned content engine and
offline package manual builder; it is not part of the three-package framework
release train. See [Oros](./oros/README.md) and [oros.openelement.org](https://oros.openelement.org/).

## Measured on `openelement.org`

The [official documentation site](./www) is built by the site implementation in [`www`](./www): Router + Oros content, Tailwind v4 and CSS-only Basecoat, compiled Element islands, and an opt-in Lit DSD SSR lane. `pnpm exec vp run site:build` writes the raw workspace to `www/dist` and the finalized deployment snapshot to `www/dist-public`.

Every production build measures the homepage's shipped JavaScript, island chunks and lane closures into `oe-site-metrics.json`, then fails closed if the two build passes disagree. Reproduce it with `pnpm exec vp run site:build`; the measurement lives in [`www/site-metrics.ts`](./www/site-metrics.ts) and the build driver in [`www/build.mjs`](./www/build.mjs).

Current verified measurements:

- Basic compiled island fixtures: **5,779 B gzip** (Light DOM counter) and **5,973 B gzip** (Shadow DSD scaffolder) static closure per [`docs/architecture/runtime-size-budget.md`](./docs/architecture/runtime-size-budget.md); merged gzip is 5,443 B and 5,607 B.
- Live site island closures: Shadow DSD hero island **26,873 B raw / 10,516 B gzip**, Light DOM quote lane **23,340 B raw / 9,522 B gzip**, and the Lit lane closure **28,067 B raw / 10,829 B gzip**.
- Homepage shipped JavaScript: initial module graph **33,911 B raw / 14,153 B gzip**; JavaScript on load **46,150 B raw / 18,988 B gzip**. Both totals include the site's own chrome assets (search trigger, theme script), not framework runtime.
- First-paint framework JavaScript on static pages: **0 B**.
- For micro-benchmarking reactive DOM updates on your own machine, run the [1,000-row keyed Chromium benchmark](./benchmarks/keyed/README.md).

These are measurements of this repository's production build, not competitor benchmarks; measure your own widgets with `oe build` and `oe explain`.

## How It Compares

Read the honest, evidence-backed [technical comparison](https://openelement.org/guides/compare/) and [FAQ](https://openelement.org/guides/faq/), and look up any diagnostic with causes and before/after fixes in the [error guide](https://openelement.org/errors/).

- **vs. Astro**: Both default to 0-JS HTML and islands; openElement builds directly on native Custom Elements, Declarative Shadow DOM, and native PRG forms rather than framework adapters for React/Vue/Svelte trees. Pick Astro when you need its mature content collections, MDX pipeline, image tooling and large integration catalog.
- **vs. SvelteKit**: Both offer compiled reactivity and file-based full-stack apps; SvelteKit ships Svelte's mature ecosystem, adapters and rich SPA ergonomics, while openElement keeps the Custom Element/DSD boundary and standard TSX with cross-framework interop. Pick SvelteKit for Svelte-first teams building highly interactive apps.
- **vs. Remix / React Router**: Both favor web-standard `Request`/`Response`, loaders/actions and progressive-enhancement forms; Remix / React Router run React applications with the React ecosystem, while openElement ships no VDOM or React runtime and keeps static pages at 0 B framework JS. Pick Remix / React Router when your team is invested in React and client-rich state.
- **vs. standalone Lit**: Lit shines for authoring Web Components classes for distribution; openElement adds a TSX compiler, file-based SSR/SSG routing, native forms and CSRF, per-tag lazy hydration, external-CSS strict-CSP DSD delivery (`@openelement/router/lit`), optional compiled TSX signal islands, and `LitContextController` interop. Pick Lit alone for a class-based component library without a full-stack framework.
- **When not to pick openElement**: Heavy client-side SPAs (canvas editors, dense real-time dashboards) or teams tightly coupled to the React or Svelte ecosystems are better served by a dedicated SPA framework. See the [documentation](https://openelement.org/docs/) and [comparison page](https://openelement.org/guides/compare/) for how openElement is put together and when another tool fits better.

## Build and Deploy

```sh
npm run build
npm start
```

- **Static hosting**: upload only `dist-public/` and keep `dist/server/` private.
- **Server & Edge**: deploy the WinterCG server entry for request-time routes, form actions, and `/api/*` endpoints (Node.js, Cloudflare Workers, containers). See [Build and preview](https://openelement.org/start/getting-started/#build-and-preview).
- **Diagnostics**: build failures use the `openelement.diagnostics/1` envelope (`code`, `severity`, `loc`, `reason`, `fix`); look up any code in the [error guide](https://openelement.org/errors/).

## Examples & ecosystem

The [`examples/`](./examples/README.md) directory contains internal repository
reference fixtures, not standalone npm quickstarts; each requires copying
outside the workspace and installing local package tarballs.

- Follow the [Tutorial](https://openelement.org/start/tutorial/) or [Getting started](https://openelement.org/start/getting-started/) for the primary walkthrough, or read the getting-started source in [`www/content/start/getting-started.md`](./www/content/start/getting-started.md).
- Routing is indexed by [URLPatternList](https://github.com/open-element/url-pattern-list), shared across server and browser in [`url-pattern-router.ts`](./packages/router/src/internal/router/url-pattern-router.ts).

## Contribute

Questions, ideas and show-and-tell belong in [GitHub Discussions](https://github.com/open-element/openelement/discussions). Before changing openElement, read the [Developer Guide](./DEVELOPER.md).

## Preview the source checkout

This checkout previews `1.0.0-beta.3` from source. To try a local framework change, run these commands from the repository root. They install the locally built packages into a temporary starter.

```sh
pnpm install --frozen-lockfile
export STARTER_SMOKE_WORK_DIR="$(mktemp -d)"
pnpm exec vp run --no-cache --fail-if-no-match --filter @openelement/e2e-starter-smoke setup
cd "$STARTER_SMOKE_WORK_DIR/my-blog"
pnpm run dev
```

---

<p align="center">
  <a href="./CONTRIBUTING.md">Contributing</a> ·
  <a href="https://github.com/open-element/openelement/discussions">Discussions</a> ·
  <a href="./docs/architecture/README.md">Architecture</a> ·
  <a href="./CHANGELOG.md">Changelog</a> ·
  <a href="./SECURITY.md">Security</a> ·
  <a href="./LICENSE">MIT License</a>
</p>
