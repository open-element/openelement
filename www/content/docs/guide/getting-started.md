---
title: 'Getting Started'
lede: 'Change the starter homepage, add a route, and see which parts of the page need JavaScript.'
order: 1
---

## Install

Check that `node --version` reports Node.js 24.2 or newer (switch quickly with `nvm use 24`, `fnm use 24`, or `mise use node@24`).
Three commands create `my-app`, install its dependencies and start the dev server.

```bash
{{INSTALL_COMMAND}}
cd my-app
npm run dev
```

> {{SOURCE_LINE_NOTE}}

The command uses the published starter. If your files differ from the examples, [preview the source checkout](https://github.com/open-element/openelement/blob/main/README.md#preview-the-source-checkout) and use pnpm for the remaining steps. [Release status](/changelog)

## Read the installed manual offline

Run this in the project that imports Router, using Node.js and a POSIX shell. It prints the resolved package version and a runnable example for diagnosing HTTP method mismatches.

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs';
const url = import.meta.resolve('@openelement/router/agent-docs.json');
const read = file => JSON.parse(readFileSync(new URL(file, url), 'utf8'));
const { name, version, tasks } = read(url);
console.log(name, version);
const task = tasks.find(t => t.symbols?.includes('createRouteMiddleware'));
if (!task) throw Error('No matching task in this version');
console.log(read(task.file).find(section => section.anchor === task.anchor).markdown);
JS
```

Have your agent read the project's `AGENTS.md` first. Select tasks by `entry`, `symbols` or `diagnostics`. Save the example as an `.mjs` file in the project and run it. Expect `405 POST null`. Resolve the index again after an upgrade or when switching projects.

The public HTTP boundary is WinterCG `Request`/`Response`. Hono is a regular Router dependency and a replaceable internal default engine: explicit examples build a `new Hono()` app inside and export `toFetchHandler(app)` from `@openelement/router/hono`, mounting page handlers with `toHonoHandler(...)`. The task above uses the optional pure-fetch `@openelement/router/http` layer directly and needs no Hono app.

The Router and Compiler Vite plugins require Vite 8.1.7 or newer. Fetch handlers alone need no Vite installation.

## Choose an explicit HTTP starter

The default showcase uses Native file routing and is the recommended starting point for new HTML-first apps. For an existing server, Lit renderer, or explicit HTTP entry, generate the `http` template. It is one shared starter: the page, styles, manifest and README are identical; only `server.ts` changes with `--http=<mode>`.

Client-side route transitions (`@openelement/router/router/client`) require the browser Navigation API; browsers without it fall back naturally to ordinary full-document links and native forms.

| Mode | `server.ts` default export | What runs inside |
| --- | --- | --- |
| `wintercg` (default) | `toFetchHandler(app)` | Hono app internally; the page is mounted with `toHonoHandler(createPageHandler(...))` |
| `hono` | `app` directly | The same Hono app, exported as the escape hatch |
| `fetch` | a plain `(request, env?, platform?) => Response` handler | `createRouteMiddleware` + `createPageHandler`; no Hono |

```bash
npm create @openelement@latest my-http-app -- --template http
npm create @openelement@latest my-http-app -- --template http --http=hono
npm create @openelement@latest my-http-app -- --http=fetch
cd my-http-app
npm run dev
```

`--http=<mode>` implies `--template http`, and a bare `--http` selects `wintercg`. `--http` cannot be combined with `--template showcase` or `--template oros`. Edit `page.ts` for the page and document, and `server.ts` for the routes or the exported handler. `oe build` prerenders `/` to `dist-public/index.html` and writes `dist/server/index.js`; deploy that entry with a WinterCG-capable runtime as described in [Deployment](/guide/deployment).

## Verify

- **Files created.** Open `app/routes/index.tsx` in the generated project.
- **Server ready.** Visit the local URL Vite prints, usually `http://localhost:5173/`.
- **Page responds.** Click `+` in the counter. The count changes from 0 to 1.

In `HomePage`, change the text of the first `<h1>` to `My first site` and save. The heading on `/` updates. To change the browser tab title too, edit `head.title` in `definePage` at the bottom of the file.

**Troubleshoot startup**

If port 5173 is busy, use the URL printed by Vite. If dependency installation failed, check your connection and registry, then run `npm install` and `npm run dev` inside `my-app`. Keep using the same package manager throughout.

[Back to contents](#page-outline)

## Understand the project

A route decides **when to produce HTML**. An island decides **when a component becomes interactive**. Most pages fit into three progressive tiers:

| Tier | Stack | When to choose it |
| --- | --- | --- |
| **0 JS HTML** | Router + Oros | Content pages, docs, marketing routes, and Markdown collections that need no client script. |
| **Light islands** | Lit (`T0` / `@openelement/router/lit` `T2` DSD) & standard Web Components | Small progressive-enhancement leaves or third-party components (such as Web Awesome) without compiler coupling. |
| **Compiled DSD & UI** | Element (`T3`) + `@openelement/ui` | Stateful interactive components with signals, Declarative Shadow DOM SSR, and accessible primitives. |

The starter shares `app/layout.tsx` across pages and demonstrates how routes and islands combine.

| Open | Look in | What happens in production |
| --- | --- | --- |
| `/about` | `app/routes/about.tsx` | The build writes HTML. The page loads no JavaScript. |
| `/` | `app/islands/my-counter.tsx` | The initial count is in the HTML. The browser attaches the button handlers when idle. |
| `/` | `app/islands/live-timer.tsx` | The timer mounts only in the browser. |
| An unknown URL | `app/routes/404.tsx` | The server renders the 404 page on request. |
| `/api/ping` | `app/routes/api/ping.ts` | The server returns JSON with `"pong": true` on each request. |

Disable JavaScript and reload `/`. You can still read the heading and the initial count, but the buttons cannot change it and the timer cannot start. Enable JavaScript again before continuing.

## Build a page

Create `app/routes/hello.tsx`. The filename gives the page its URL, `/hello`.

```tsx
import { definePage } from '@openelement/router';

export function HelloPage() {
  return (
    <div class="page-content">
      <h1>Hello from my site</h1>
    </div>
  );
}

export default definePage(HelloPage, { head: { title: 'Hello' } });
```

Open `/hello` on the dev server. You should see **Hello from my site** inside the shared layout. View the page source to find the heading in the HTML. With the starter defaults, the production build prerenders this page without a client script.

For HTML that depends on the incoming request, see the `renderIntent: { mode: 'dynamic' }` option in `app/routes/404.tsx`. Request-time rendering (SSR) alone adds no browser interactivity.

## Add a Custom Element

Reuse the starter’s counter. In `app/routes/hello.tsx`, add this line immediately after `</h1>`, inside the same `<div>`.

```html
<my-counter></my-counter>
```

The router discovers `app/islands/my-counter.tsx` by filename. Its `defineIslandConfig` sets `ssr: true` to render the initial count and `hydrate: 'idle'` to enable interaction when the browser is idle. The page can still be prerendered.

Reload `/hello` and click `+`. To try independent state, add a second `<my-counter></my-counter>` beside the first. Clicking one changes only its own count.

## Build and deploy

Stop the dev server, then run these commands from the project root.

```bash
npm run typecheck
npm test
npm run build
npm start
```

`npm test` calls the ping handler directly. To check the built app, open the URL printed by `npm start` and visit `/api/ping` and `/hello`. In the browser’s Network panel, filter by JS and reload `/about`, then `/hello`. Only the page with the counter should request scripts. The dev server loads extra scripts for live updates.

Run `npx oe publish --check` before uploading `dist-public/`. The starter also needs a server for `/api/ping` and the dynamic 404 page. Deploy `dist/server/index.js` with a supported runtime as described in [Deployment](/guide/deployment).

## Go deeper

- **Build your own island and submit a form** in [Your First App](/guide/tutorial).
- **Load data for a route** with [Routing and Data](/guide/routing-and-data).
- **Choose when to load JavaScript** with [Islands and SSR](/guide/islands-and-ssr).
- **Understand how components fit together** in [Core Concepts](/guide/core-concepts).

## Styling and the Tailwind preset

Edit `app/styles/theme.css` to change the shared colors. The counter uses a shadow root, so add a `button` rule to `app/islands/my-counter.css` to style its buttons. See [Styling](/guide/styling) for shadow boundaries and [Configuration](/guide/configuration) for the Tailwind preset.

## Using element as a library

To add a Custom Element to an existing site without the Router, copy the [standalone Vite example](https://github.com/open-element/openelement/tree/main/examples/standalone-vite). In that directory, run `npm install`, `npm run build` and `npm run preview`. Open the printed URL and click **Count: 0** to see **Count: 1**.

`vite.config.js` maps `counter.tsx` to the `proof-counter` tag and its shadow root. `register.js` registers the compiled class with `customElements.define`.
