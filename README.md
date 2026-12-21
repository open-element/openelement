<p align="center">
  <img src="./www/public/favicon.svg" alt="openElement logo" width="64" height="64" />
</p>

# openElement

<p align="center">
  <a href="https://www.bestpractices.dev/projects/16052"><img src="https://www.bestpractices.dev/projects/16052/badge" alt="OpenSSF Best Practices: passing" /></a>
  <img src="https://img.shields.io/npm/v/%40openelement%2Frouter" alt="npm version" />
</p>

English · [简体中文](./README.zh.md) · [Documentation](https://openelement.org/guide/getting-started/) · [Live demo](https://openelement.org/#home-live-demo)

**openElement serves HTML pages and forms and adds interaction with Web Components.** Use Router with Fetch handlers or an existing renderer such as Lit. With Native, the compiler turns TSX components into Custom Elements.

A quote form works without JavaScript. With scripts enabled, a quantity editor can update the total immediately. An existing app can also use Element without Router.

## Try it with Node.js 24.2+

Prerelease APIs may change. These commands use the published starter and install dependencies.

```sh
npm create @openelement my-app
cd my-app
npm run dev
```

Create `app/routes/score.tsx` in the new project. Reuse the starter’s counter twice to make a scoreboard.

```tsx
import { definePage } from '@openelement/router';

export function Scoreboard() {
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

export default definePage(Scoreboard, { head: { title: 'Scoreboard' } });
```

Open `/score` on the dev server. Click **+** under Home. The away score stays at zero. Now disable JavaScript and reload. Both initial scores are still in the HTML.

The [counter](./packages/create/templates/app/islands/my-counter.tsx.tmpl) creates a separate `signal(0)` for each instance. Its `hydrate: "idle"` setting tells the browser to connect the buttons when it has time. The headings need no client code. Compare this with the starter’s [About page](./packages/create/templates/app/routes/about.tsx.tmpl), which has no islands.

## Build and deploy

Stop the dev server, then run `npm run build` and `npm start`. For static hosting, upload only `dist-public/`. Keep `dist/server/` private. Request-time routes such as `/api/ping` need a running server. [Deployment guide](https://openelement.org/guide/deployment/)

## Explore the code

- [Build a form](https://openelement.org/guide/tutorial/) or [browse small examples](./examples/README.md).
- [Read the installed manual](./www/content/docs/guide/getting-started.md) for version-specific tasks. The [mixed quote example](./examples/mixed-quote/README.md) combines Lit, Native, streaming SSR and public page regeneration.
- [URLPatternList](https://github.com/open-element/url-pattern-list) indexes URL patterns for the [router](./packages/router/src/internal/router/url-pattern-router.ts) shared by the browser and server.

[Compiler](./packages/compiler) · [Element runtime](./packages/element) · [Router](./packages/router) · [Documentation site](./www)

## Benchmarks

[Run the Chromium benchmark](./benchmarks/keyed/README.md) to compare two revisions on the same machine. It updates every tenth row in a 1,000-row table and measures synchronous event handling and DOM updates, excluding paint.

## Contribute

Before changing OpenElement, read the [developer guide](./DEVELOPER.md).

## Preview the source checkout

This checkout previews `1.0.0-alpha.20` from source. To try a local framework change, run these commands from the repository root. They install the locally built packages into a temporary starter.

```sh
pnpm install --frozen-lockfile
export STARTER_SMOKE_WORK_DIR="$(mktemp -d)"
pnpm exec vp run --no-cache --fail-if-no-match --filter @openelement/e2e-starter-smoke setup
cd "$STARTER_SMOKE_WORK_DIR/my-blog"
pnpm run dev
```

[Contributor guide](./CONTRIBUTING.md) · [Architecture](./docs/architecture/README.md) · [Changelog](./CHANGELOG.md) · [Security](./SECURITY.md) · [MIT license](./LICENSE)
