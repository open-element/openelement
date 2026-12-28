---
title: 'Migration from Beta 2'
lede: 'Beta 3 removes wrapper functions from pages, components and configuration, and moves component, middleware and error-boundary locations.'
---

Beta 3 narrows the author surface: pages, islands and framework configuration drop their wrapper functions in favor of plain functions, plain objects and named exports; component, error-handling and middleware locations are unified. Work through the checklist below. Old file paths and old APIs produce `OE-MIGRATE-*` errors or explicit removal messages rather than being ignored.

## Release line and packages

On the npm release line, `@openelement/element`, `@openelement/router` and `@openelement/create` remain the packages to install. `@openelement/compiler` and `@openelement/protocol` are now workspace-private source packages inlined into Element's JavaScript and declarations: do not depend on them in `package.json`, and there are no standalone subpaths to import. `@openelement/ui` receives no new versions from this line. `1.0.0-beta.3` is a source candidate and not yet on npm; verify a migration with Element, Router and Create from the same build.

Router's CLI keeps the `oe` and `openelement` executables, with `dev`, `build`, `start` and `publish --check` run through the bin. The old public `./cli/*` subpaths are removed; scripts and tools should resolve the package's `bin` field and start a subprocess instead of importing a CLI module.

## Pages: from wrapper to exports

Beta 2 wrapped the component and its options with `definePage`. In Beta 3 a page default-exports a function and declares capabilities with named exports:

```tsx
// Beta 2
import { definePage } from '@openelement/router';
function HomePage() { return <main><h1>Hello</h1></main>; }
export default definePage(HomePage, { head: { title: 'Home' } });
```

```tsx
// Beta 3
export const head = { title: 'Home' };
export default function HomePage() { return <main><h1>Hello</h1></main>; }
```

`head`, `render`, `loader`, `action`, `actions`, `staticPaths` and `middleware` are named exports of the page module. `render` is the string `'static'` or `'dynamic'`, no longer inside a `renderIntent` object; static parameter routes must export `staticPaths()` returning parameter objects; `action` and `actions` are mutually exclusive. `definePage` in source now fails with a Beta 3 removal message. Pages, layouts and error boundaries follow the same rule: default-export a function, with no `definePage` or descriptor object.

## Components: app/components and plain sidecars

The island directory moves from `app/islands` to `app/components`. An old directory fails with `OE-MIGRATE-002`; if you configured `dirs`, point both `islands` and `components` at the new component root. The sidecar wrapper is gone too:

```tsx
// Beta 2: app/islands/my-counter.tsx
import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: 'my-counter', root: 'shadow', hydrate: 'idle', ssr: true,
});
export default function MyCounter() { return <button type="button">Count</button>; }
```

```tsx
// Beta 3: app/components/my-counter.tsx
export const openElement = {
  tag: 'my-counter', root: 'shadow', hydrate: 'idle', ssr: true, dsd: true,
};
export default function MyCounter() { return <button type="button">Count</button>; }
```

`openElement` is now a plain object read statically at build time; fields include `tag`, `root`, `hydrate`, `ssr`, `dsd`, `media`, `styles`, `properties` and `formAssociated`. See [Components](/core/components/) for semantics. Omit `tag` when the filename already derives it. `defineElement(Component, options)` remains as the second escape hatch for standalone Vite projects or components that declare their host explicitly; Router applications should still prefer the sidecar. Server components need no declaration at all: a plain function component compiles to HTML.

## Middleware and error boundaries

Nested `app/routes/_middleware.ts` and root `_middleware.ts` are removed and fail with `OE-MIGRATE-001`. Global middleware has one location: the default export of `app/middleware.ts`, either one function or an array of functions. Route and layout middleware is `export const middleware = [...]` on the route module or `_layout.tsx`:

```ts
// Beta 3: app/middleware.ts
export default [
  async (request: Request, next: () => Promise<Response>) => {
    const response = await next();
    response.headers.set('X-Site', '1');
    return response;
  },
];
```

Middleware that runs once per request and reads user information belongs on a dynamic route or its `_layout.tsx`. A static page exporting `middleware` fails at build time with `OE-ROUTE-009`: static files are returned by the host and never run middleware, so either make the page `render = 'dynamic'` or move security headers to the host layer.

Error pages also moved: `_app.tsx` becomes `_layout.tsx`, `_404.tsx` is replaced by `app/routes/404.tsx` and `notFound()`, and `_500.tsx` is replaced by the nearest `_error.tsx`. An error boundary default-exports a function receiving `{ status, error }`:

```tsx
// Beta 3: app/routes/_error.tsx
import type { ErrorBoundaryProps } from '@openelement/router';
export default function RouteError({ status }: ErrorBoundaryProps) {
  return <main><h1>Page unavailable ({status})</h1></main>;
}
```

Boundaries match by directory and catch loader, action and render errors; `redirect()`, `notFound()` and the JSON action channel do not enter a boundary. See [Routing](/core/routing/) for the full rules.

## Configuration and Oros 0.2.2

`defineConfig` is removed from Router, and `openelement.config.ts` default-exports a plain object constrained by `OpenElementUserConfig`:

```ts
// Beta 3: openelement.config.ts
import type { OpenElementUserConfig } from '@openelement/router';
export default { head: { title: 'My site', favicon: '/favicon.svg' } } satisfies OpenElementUserConfig;
```

`openPipeline()` (including the default export of `@openelement/router/vite`) is also removed; configure Vite with the named `openElement()`. Old options `routes.dir`, `island.dir` and `output.outDir` become `routesDir`, `islandsDir` and `build.outDir`. Framework options have one home: when `openelement.config.ts` is non-empty, `openElement()` no longer accepts inline framework options; merge both into one place.

If the site generates documentation with Oros, note the Oros 0.2.2 theme contract: Oros compiles its built-in Basecoat Nova documentation theme into `oros-theme.css` and links it on every page by default. A site can override it by declaring `theme: './theme.css'` (import `@openelement/oros/theme.css` first to extend it), or opt out with `theme: false` to emit semantic, unstyled HTML without the default stylesheet or its `color-scheme` meta. A theme entry can import Tailwind or prebuilt CSS directly, and the old `@reference "oros-theme"` form is gone. `@openelement/oros/highlight.css` remains available for standalone syntax-highlight tokens. Oros's default `buildSite` shell, navigation and templates still exist for sites that use them; this site renders its documentation through `buildArticles` and its own TSX documentation shell.

## Archived Beta 2 guides

The old manual remains in the site archive with a Beta 2 notice stating that it describes the old API. Consult it while migrating, but do not copy its examples directly into a new project:

- [Beta 2 getting started](/guides/migration/beta2/guide/getting-started/)
- [Compiled grammar and component model](/guides/migration/beta2/guide/compiled-grammar/)
- [Routing and data](/guides/migration/beta2/guide/routing-and-data/)
- [Configuration](/guides/migration/beta2/guide/configuration/)
- [Security](/guides/migration/beta2/guide/security/)
