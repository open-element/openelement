<p align="center">
  <img src="./www/beta3/public/favicon.svg" alt="openElement logo" width="64" height="64" />
</p>

<h1 align="center">openElement</h1>

<p align="center">
  <strong>HTML-first web framework with progressive, standards-based Web Components.</strong><br />
  Zero-JS pages and native forms by default. Add Lit, Web Awesome, or compiled Shadow DOM islands only where interaction lives.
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
  <a href="https://openelement.org/start/getting-started/">Documentation</a> ·
  <a href="https://openelement.org/#home-live-demo">Live Demo</a> ·
  <a href="https://openelement.org/reference/">API Reference</a> ·
  <a href="./CHANGELOG.md">Changelog</a>
</p>

## Why openElement

- **HTML & native forms first**: Pages render on the server and stream complete HTML before scripts run. Links navigate and forms submit without JavaScript; islands enhance in place without losing drafts, focus, or DOM identity.
- **Heterogeneous Web Components on one page**: Combine zero-JS HTML, lightweight Lit components, third-party Declarative Shadow DOM libraries such as Web Awesome (`@openelement/router/lit`), and compiled reactive Shadow DOM islands on the same route.
- **Modular & WinterCG-native**: Every layer works independently. Use Element in any Vite app without Router, bring your own `.fetch` app or Hono routes to Router, and deploy standard `(request, env?, platform?) => Response` handlers anywhere.

## Progressive Architecture

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/architecture-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/assets/architecture-light.svg" />
    <img src="./docs/assets/architecture-light.svg" alt="openElement progressive architecture: zero-JS HTML and forms, Lit and Web Awesome declarative Shadow DOM islands, and compiled Element Shadow DOM islands over a shared WinterCG HTTP and Vite 8 base" width="880" />
  </picture>
</p>

Pick the lightest rendering tier each UI region needs:

| Tier | Stack | Client JS | Best for |
| --- | --- | --- | --- |
| **0 JS · HTML & Forms** | `@openelement/router` + `@openelement/oros` | `0 B` | Content pages, documentation, catalogs, native PRG forms |
| **Light & Ecosystem Islands** | Lit · `@openelement/router/lit` (DSD SSR) · Web Awesome | Per-tag lazy chunk | Lightweight widgets, design-system components (`<wa-*>`) |
| **Compiled DSD** | `@openelement/element` (compiler capability included through `vite`) | Per-island (`idle` / `visible` / `load`) | Stateful interactive islands with fine-grained signals & Shadow DOM |

## Quick Start

Requires **Node.js 22.12+**. Prerelease APIs may still evolve before `1.0.0`.

```sh
npm create @openelement my-app
cd my-app
npm run dev
```

Need an explicit HTTP entry (`wintercg`, `hono`, or pure `fetch`)? Pass `-- --template http` (or `-- --http=fetch`) to the starter command. Want to try a standalone Element island in the browser first? Open [`examples/standalone-vite` on StackBlitz](https://stackblitz.com/github/open-element/openelement/tree/main/examples/standalone-vite).

### Add a zero-JS page with isolated islands

Create `app/routes/score.tsx` in the new project and reuse the starter's counter twice:

```tsx
export default function Scoreboard() {
  return (
    <section>
      <h1>Scoreboard</h1>
      <h2>Home</h2>
      <my-counter></my-counter>
      <h2>Away</h2>
      <my-counter></my-counter>
    </section>
  );
}

export const head = { title: 'Scoreboard' };
```

Open `/score` on the dev server and click **+** under Home — Away stays at `0`. Disable JavaScript and reload: both initial scores are still rendered in HTML.

Each [`<my-counter>`](./packages/create/templates/app/components/my-counter.tsx.tmpl) owns an isolated `signal(0)` and hydrates lazily (`hydrate: "idle"`), while the headings ship zero client code. Compare with the starter's [About page](./packages/create/templates/app/routes/about.tsx.tmpl), which ships no client JavaScript at all.

## Packages

Adopt the full stack or pick individual packages:

| Package | Role | Standalone |
| --- | --- | --- |
| [`@openelement/router`](./packages/router) | File-based SSR/SSG/streaming router, WinterCG HTTP handlers, Vite 8 build pipeline, and `@openelement/router/lit` DSD SSR adapter | Works with HTML, Lit, Web Awesome, or any renderer |
| [`@openelement/element`](./packages/element) | Signals, reactive runtime, Custom Element primitives, and the carried compiler capability (TSX → Declarative Shadow DOM / Custom Elements with compile-time diagnostics) | Works in any Vite or browser app without Router |
| [`@openelement/create`](./packages/create) | Interactive project scaffolder (`showcase` default, `http`, `oros`) | CLI initializer |
| [`@openelement/oros`](./oros) | Content pipeline & offline package manual generator (Markdown, Markdoc, MDX, Pagefind) | Independently versioned ([changelog](./oros/CHANGELOG.md)) |

Beta 3 publishes exactly `@openelement/element`, `@openelement/router`, and
`@openelement/create`; the compiler and protocol packages are workspace-private
and inlined into those packages. `@openelement/ui` no longer publishes new
versions from this line.

## Measured on `openelement.org`

The [official documentation site](./www) is built by the Beta 3 site implementation in [`www/beta3`](./www/beta3): Router + Oros content, Tailwind v4 and CSS-only Basecoat, compiled Element islands, and an opt-in Lit DSD SSR lane.

Every production build measures the homepage's shipped JavaScript, island chunks and lane closures into `oe-site-metrics.json`, then fails closed if the two build passes disagree. Reproduce it with `pnpm exec vp run site:build`; the measurement lives in [`www/beta3/site-metrics.ts`](./www/beta3/site-metrics.ts) and the build driver in [`www/beta3/build.mjs`](./www/beta3/build.mjs).

- For micro-benchmarking reactive DOM updates on your own machine, run the [1,000-row keyed Chromium benchmark](./benchmarks/keyed/README.md).

## How It Compares

- **vs. Astro**: Both default to 0-JS HTML and islands; openElement builds directly on browser-native Custom Elements, Declarative Shadow DOM, and native PRG forms rather than framework adapters for React/Vue/Svelte trees.
- **vs. Fresh**: Both favor minimal, standards-first server HTML and selective islands; openElement runs on Node.js 22.12+ + Vite 8 with WinterCG Fetch handlers and first-party Lit / Web Awesome DSD SSR.
- **vs. standalone Lit**: Lit shines for authoring Web Components; openElement adds file-based SSR/SSG routing, per-tag lazy hydration, external-CSS strict-CSP DSD delivery (`@openelement/router/lit`), and optional compiled TSX signal islands.
- **When not to pick openElement**: Heavy client-side SPAs (canvas editors, dense real-time dashboards) or teams tightly coupled to React UI ecosystems are better served by a dedicated SPA framework. See the [Architecture Comparison (Beta 2 archive)](https://openelement.org/guides/migration/beta2/architecture/architecture/).

## Build and Deploy

```sh
npm run build
npm start
```

- **Static hosting**: upload only `dist-public/` and keep `dist/server/` private.
- **Server & Edge**: deploy the WinterCG server entry for request-time routes, form actions, and `/api/*` endpoints (Node.js, Cloudflare Workers, containers). See [Build and preview](https://openelement.org/start/getting-started/#build-and-preview).

## Examples & Ecosystem

- **[Standalone Vite](./examples/standalone-vite/README.md)** — embed one compiled Custom Element in an existing Vite app without Router.
- **[Quote](./examples/quote/README.md)** — zero-JS read-only page paired with a progressive-enhancement PRG edit form.
- **[Mixed Quote](./examples/mixed-quote/README.md)** — Lit and compiled Element components nested together with streaming SSR.
- **[Lit Quote](./examples/lit-quote/README.md)** — server-rendered Lit form that works with JavaScript disabled.
- **[Worker Orders](./examples/worker-orders/README.md)** & **[CloudBase Orders](./examples/cloudbase-orders/README.md)** — native forms with Cloudflare Workers / Node containers.
- Browse all walkthroughs in [`examples/README.md`](./examples/README.md), follow the [Tutorial](https://openelement.org/start/tutorial/), or read the getting-started source in [`www/beta3/content/start/getting-started.md`](./www/beta3/content/start/getting-started.md).
- Routing is indexed by [URLPatternList](https://github.com/open-element/url-pattern-list), shared across server and browser in [`url-pattern-router.ts`](./packages/router/src/internal/router/url-pattern-router.ts).

## Contribute

Before changing openElement, read the [Developer Guide](./DEVELOPER.md).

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
  <a href="./docs/architecture/README.md">Architecture</a> ·
  <a href="./CHANGELOG.md">Changelog</a> ·
  <a href="./SECURITY.md">Security</a> ·
  <a href="./LICENSE">MIT License</a>
</p>
