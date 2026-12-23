---
title: 'Configuration'
lede: 'Configuration stays close to the route, build or package surface it affects.'
order: 70
---

## openPipeline()

The lean Vite plugin entry, configured in `vite.config.ts`: `openPipeline({ routes: { dir }, island: { dir, upgradeStrategy }, output: { outDir }, viewTransition })`. Defaults: routes `app/routes`, islands `app/islands`, `viewTransition` on.

### vite.config.ts

```ts
import { defineConfig } from 'vite';
import { openPipeline } from '@openelement/router/vite';

export default defineConfig({
  plugins: [
    openPipeline({
      routes: { dir: 'app/routes' },
      island: { dir: 'app/islands', upgradeStrategy: 'visible' },
      output: { outDir: 'dist' },
      viewTransition: true,
    }),
  ],
});
```

## openElement() umbrella

The starter calls `plugins: [...openElement()]` in `vite.config.ts` and puts framework options in `openelement.config.ts`. To configure the plugin directly, use `openElement(options)` and remove the framework options from the config file. Setting options in both places fails the build. The low-level `openPipeline()` entry has its own option names.

Use `head` for document metadata, stylesheets and external scripts. To preload a font or inline critical CSS, pass `criticalAssets` directly to the Vite plugin. Each style object takes either `href` or `css`. This example preloads a font from `public/ui.woff2` and writes the CSS into the document head.

```ts
import { defineConfig } from 'vite';
import { openElement } from '@openelement/router/vite';

export default defineConfig({
  plugins: [
    ...openElement({
      head: { title: 'Orders' },
      criticalAssets: {
        fonts: [{ href: '/ui.woff2' }],
        styles: [{ css: 'body { margin: 0 }' }],
      },
    }),
  ],
});
```

## openelement.config.ts

Import `defineConfig` from `@openelement/router` and export your settings with `export default defineConfig({ ... })`. You can omit this file. The default paths follow the `dirs` block.

| Option | Convention when omitted |
| --- | --- |
| `dirs` | routes `app/routes`, islands `app/islands`, components `app/components` |
| design tokens | `<shared base>/styles/tokens.css` (inlined into every document `<head>`) |
| layout | `<shared base>/layout.tsx` (auto-registered; deleting the file is supported) |
| document head content | `<shared base>/head.tsx` |
| site title | the `name` field of `package.json` |

The shared base is the three roots' longest common directory: `dirs: { routes: 'src/routes', islands: 'src/islands', components: 'src/components' }` moves the tokens file to `src/styles/tokens.css`, the layout to `src/layout.tsx` and the head module to `src/head.tsx`. A partial `dirs` has no shared segment left (`src/pages` against the default `app/*`), so it moves only what it names and the conventions stay at `app`.

### tokens.css or theme.css

The starter uses only `theme.css`. If you supply both sheets, both apply.

- When `tokens.css` exists, the framework inlines its plain CSS in each document’s `<head>`. This works without Tailwind. Set `styles.tokens` to use a different file. When an engine’s theme list includes the conventional token file, the engine compiles it and the framework skips automatic inlining.
- The starter specifies `tailwind: { theme: ['app/styles/theme.css'] }` in `openelement.config.ts`. The dev server links the compiled stylesheet from the document. The production build writes it to `client/assets/` and generates the link for you.

### One policy, two stylesheet channels

In the starter, Tailwind compiles separate stylesheets for the document and server-rendered shadow roots.

| channel | what it carries | how it is delivered |
| --- | --- | --- |
| document | Theme variables, the Preflight reset and light DOM utilities | Each page links the sheet in its `<head>`. |
| component | Theme variables and utilities without the Preflight reset | Components such as `my-counter` link the sheet in their Declarative Shadow DOM (DSD) templates. |

A client-only shadow component has no DSD template and does not receive the shared utility sheet automatically. Declare its own CSS file in `styles`, as `live-timer` does. See [Styling](/guide/styling).

Enable one style engine at a time. If you omit both keys, Tailwind runs only when a component package your app uses declares style sources or a compilation requirement in `openElement.tailwind`. Package `sources` resolve relative to the package. The build deduplicates files and loads package styles before your theme. An explicit `false` disables automatic compilation when no other engine is enabled. The build then fails if a package declares `required: true`.

The config file accepts the following keys. Unknown keys produce an error.

- `renderer` — the Native rendering backend, set to `'native'` by default.
- `dirs` — `{ routes, islands, components }`.
- `layout` — `false` to opt out, or `{ import, props }`. The tag name is derived from the import's basename, so it is not configurable.
- `packageIslands` controls how Router discovers component packages. By default (`'auto'`), it follows imports in routes, layouts, islands and components. The package must export a `./manifest` module with a valid `manifest` for its Custom Elements. Router reads that module directly and bundles admitted packages for SSR. An array such as `['@openelement/ui']` adds explicit packages and gives them priority over automatically discovered packages for the same tag. `'manual'` turns off automatic discovery.
- `head` — the structured document-head channel: `title`, `description`, `lang`, `favicon`, `ogImage`, `stylesheets: string[]` and `scripts: { src, defer?, crossOrigin?, integrity? }[]`. `lang` sets `<html lang>` and defaults to `en`; when `i18n` is configured, the locale derived from the request path overrides it (ADR-0172).
- `styles` — `{ tokens }` to point the token convention at another file.
- `tailwind` accepts a boolean or `{ theme: ['app/styles/theme.css'] }`. Set it to `true` for the default theme and package-declared sources.
- `unocss` accepts a boolean or `{ config: 'uno.config.ts', theme: ['app/styles/tokens.css'] }`. Both fields are optional. Use plain CSS for the theme files.
- `i18n` — `{ locales, defaultLocale }`; the build expands every route under each additional locale prefix.
- `viewTransition` — boolean (default `true`).
  This `viewTransition` is the BUILD-side switch (whether client navigation carries the View Transition meta). It is a different knob from the client router's `viewTransitions` option (`createRouter`, default off) — the switch that wraps each navigation's render in `document.startViewTransition` and stays opt-in for the input-suppression reasons its JSDoc records.
- `speculation` — `false`, `true` or `'headers'` (off when omitted). `true` embeds speculation rules in each HTML page. `'headers'` emits one shared `/speculation-rules.json` and a Pages `_headers` rule for a root-hosted static build: reserve both filenames, deploy the verified public output with header processing enabled, and on other hosts send `Speculation-Rules: "/speculation-rules.json"` on HTML and serve the rules file as `application/speculationrules+json`. This mode requires a root `base` and at least one static page.

- `build` — `{ manifestBudget }`, an advisory per-entry manifest budget in KB.
- `middleware` — `{ corsOrigin }` static allowlist data; the origin *callback* lives in a module (`middleware.use` / `middleware.corsOriginModule`), never in the config file.

### app/head.tsx

Structural head content a URL list cannot express — site meta tags, font preloads, icon and feed links, inline critical CSS — belongs in the head convention module, not in the config file. It is compiled into the app's module graph, so it may import CSS by URL and pull constants from local modules; it must not use host APIs, because its output is a build artifact rather than a runtime read.

```tsx
// app/head.tsx — entries are data; the framework serializes them.
export default [
  { meta: { property: 'og:site_name', content: 'My App' } },
  { link: { rel: 'preload', href: '/assets/inter.woff2', as: 'font', crossorigin: 'anonymous' } },
  { style: 'html{visibility:visible!important}' },
];
```

Each entry is a `{ meta }` record, a `{ link }` record (`rel` and `href` required) or a `{ style }` CSS string, emitted in the order written. Attribute names, URL protocols and inline CSS all pass the same fail-closed checks as every other head fragment: an unsafe attribute name, a `javascript:` URL, an `@import` or a `</style>` that closes the block early fails the build instead of being dropped. Import CSS with `?raw` when the file must reach the document byte-for-byte (`?inline` runs it through Vite's CSS pipeline).

## Content collections are site-owned

The reference site defines the guide and architecture frontmatter schemas in [`www/lib/markdown.ts`](https://github.com/open-element/openelement/blob/main/www/lib/markdown.ts). Its build validates and renders Markdown, then writes the data consumed by a shared server-rendered article view. Sanitize external content before passing it to `trustedHtml`.

## Code-block highlighting (build-time)

The reference site highlights language-tagged code fences at build time with Shiki. The highlighted HTML and theme styles ship with the page. Add a language to a Markdown fence, such as `tsx` or `bash`, to enable highlighting.

## middleware.use

`middleware.use` registers fetch middleware with the WinterCG shape `(request, next) => Promise<Response>` — no HTTP-framework dialect in the author contract. The public HTTP boundary stays WinterCG `Request`/`Response`; Hono is a replaceable internal default engine for the generated runtime and the documented explicit HTTP examples, and the built-in `requestId`/`logger`/`cors`/`securityHeaders`/`csp` middleware use Hono's upstream implementations while keeping their names and request-time semantics. The `middleware.use` chain is composed around the generated handler in onion order (`use[0]` is outermost: first to see the request, last to see the response), outside the built-in middleware. Middleware semantics are request-time only: a static GET/HEAD is served straight from the built artifacts (`tryStatic`) and never passes through the `middleware.use` chain or the built-in middleware, so do not rely on middleware to guard prerendered pages. On the request-time dispatch path (dynamic routes, POSTs, and non-static fallbacks) the same chain runs in the dev server, the `start` CLI, the e2e fixture server, and the Nitro production entry (locked by the request-time parity contract test). A middleware may short-circuit by returning a `Response` without calling `next()`. Each entry is a **module path** (resolved like `layout.import`): the module default-exports the middleware, and the generated server entry imports it — so middleware may close over module scope and import local helpers and third-party packages. Route-scoped `_middleware.ts` files use the same WinterCG shape: a root or nested `_middleware.ts` default-exports `(request, next) => Promise<Response>`, applied to its route subtree.

### vite.config.ts — middleware.use

The `middleware` block in `openelement.config.ts` accepts only `corsOrigin`. To use `middleware.use`, move your framework options into `openElement(...)` so the two configurations do not conflict.

```ts
import { defineConfig } from 'vite';
import { openElement } from '@openelement/router/vite';

export default defineConfig({
  plugins: [
    ...openElement({
      // Onion order: responseTime wraps guard wraps the app handler.
      middleware: {
        use: ['./app/middleware/response-time.ts', './app/middleware/guard.ts'],
      },
    }),
  ],
});
```

### app/middleware/response-time.ts

```ts
import type { Middleware } from '@openelement/element';

// A real module: close over module scope, import helpers and packages.
const started = () => performance.now();

const responseTime: Middleware = async (_request, next) => {
  const begin = started();
  const response = await next();
  response.headers.set('x-response-time', String(started() - begin));
  return response;
};

export default responseTime;
```

### app/middleware/guard.ts

```ts
import type { Middleware } from '@openelement/element';

const guard: Middleware = (request, next) => {
  // Short-circuit: skip next() and return a Response directly.
  if (new URL(request.url).pathname.startsWith('/internal')) {
    return Promise.resolve(new Response('Forbidden', { status: 403 }));
  }
  return next();
};

export default guard;
```

### middleware.corsOrigin / middleware.corsOriginModule

`middleware.corsOrigin` takes static allowlist data (`string | string[]`), serialized into the generated entry as JSON. When the allowlist needs logic, point `middleware.corsOriginModule` at a module default-exporting `(origin: string) => string | undefined` — the entry imports the module and references the callback, so it can import dependencies and close over module scope just like a `middleware.use` module. The two options are mutually exclusive (configuring both is a build-time config error).

## See also

- [Deployment](/guide/deployment) — how the configured output is emitted and served.
- [Security](/guide/security) — the middleware, CORS and CSP options in context.
- [Routing and Data](/guide/routing-and-data) — routes, rendering modes and data boundaries.
