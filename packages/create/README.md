# @openelement/create

**Scaffold HTML-first openElement apps, WinterCG/Hono HTTP services, or Oros documentation sites with zero-JS static pages and native Custom Elements.**

[![npm](https://img.shields.io/npm/v/%40openelement%2Fcreate)](https://www.npmjs.com/package/@openelement/create) ![Node.js 22.12+](https://img.shields.io/badge/node-%3E%3D22.12-339933) ![MIT License](https://img.shields.io/badge/license-MIT-blue)

[Documentation](https://openelement.org/start/getting-started/) · [Why openElement](https://openelement.org/blog/why-build-a-new-web-components-framework/) · [CLI & Config](https://openelement.org/guides/cli-and-config/) · [Compare](https://openelement.org/guides/compare/) · [FAQ](https://openelement.org/guides/faq/) · [Error Codes](https://openelement.org/errors/)

`@openelement/create` is the project scaffolding CLI for openElement applications. The default `showcase` starter is a clean 19-file, zero-bloat app: a `vite.config.ts` with one `openElement()` call, Tailwind v4 design tokens in `app/styles/theme.css`, zero-JS static pages, Light DOM islands with zero-config TSX components, an `/api/ping` server route, and `node --test` coverage. The `http` template generates an explicit HTTP application with a shared page and one of three server entries selected by `--http`; `oros` scaffolds a documentation site. Every lifecycle script is plain Node and the manifest has no `packageManager` pin.

## Templates

| Template | Bootstrap | What you get |
| --- | --- | --- |
| `showcase` (default) | `npm create @openelement my-app` | 19-file zero-bloat starter: `vite.config.ts`, `app/head.tsx`, Tailwind v4 `app/styles/theme.css`, shared static `site-shell.tsx`, zero-JS static pages, zero-config Light DOM islands (`my-counter`, `live-timer`), `/api/ping`, and `node --test` coverage |
| `http` | `npm create @openelement my-app -- --template http` | Shared page and document serializer with one server entry: `wintercg` (default), `hono`, or `fetch` via `--http`; implies `--template http` |
| `oros` | `npm create @openelement@latest my-docs -- --template oros` | Oros documentation site with English and Chinese guides, search and the Basecoat theme; requires Node.js 22.18+ |

Bootstrap with npm, pnpm or bun — the CLI installs dependencies with the invoking package manager, and the generated project runs on any of them:

| Package manager | Bootstrap | Start developing |
| --- | --- | --- |
| npm | `npm create @openelement my-app` | `cd my-app && npm run dev` |
| pnpm | `pnpm create @openelement my-app` | `cd my-app && pnpm run dev` |
| bun | `bun create @openelement my-app` | `cd my-app && bun run dev` |

## Usage

```bash
npm create @openelement my-app
```

To pin the exact version `@latest` resolves to, tag the scope alias:

```bash
npm create @openelement@1.0.0-beta.3 my-app
```

The CLI installs dependencies with the invoking package manager, so the command
above uses npm even when pnpm is on `PATH`. On a direct CLI invocation with no
package manager identified, it checks `PATH` in pnpm, npm, yarn, bun order. You
can scaffold without any manager using `--no-install`. The handoff shows the
commands for the selected manager. The CLI also initializes git when available
and the target is outside an existing repository.

Start the dev server from the generated project. Edit the heading in
`app/routes/index.tsx` and save to see the home page update. Stop the dev
server, run `npm run build` and `npm start`, then open the production URL.
The build writes an uploadable public directory at `dist-public/` and a
request-time server at `dist/server/`. [Build and preview](https://openelement.org/start/getting-started/#build-and-preview)

### Beta 4 authoring in the showcase starter

Components are zero-config TSX functions — no sidecar object and no
`defineElement` call in application code. The compiler classifies each function
at build time: static components such as `app/components/site-shell.tsx` erase
to HTML (`0 B` JS); live components become native Custom Elements when they use
`signal`/`effect`, `ref()`, lifecycle hooks or JSX event handlers. Light DOM is
the default (`app/components/my-counter.tsx` imports `./my-counter.css`), and
Shadow DOM is opted into by returning `<template shadowrootmode="open">` as the
component root.

Hydration is chosen at the JSX call site: `<MyCounter />` loads by default
(`'load'`); add `hydrate="idle"`, `hydrate="visible"` or `hydrate="only"` as
needed (`<LiveTimer hydrate="only" />` in `app/routes/index.tsx`). Browser APIs
are written directly inside client scopes — for example `setInterval()` and
`performance.now()` inside the top-level `effect()` in
`app/components/live-timer.tsx` — without `globalThis.` prefixes.

After scaffolding, use the built-in CLI to inspect and verify the project:

```sh
npx oe explain app/components/my-counter.tsx
npx oe doctor --strict
npx oe cem --out custom-elements.json
```

`oe explain` reports the static/live verdict, trigger, deterministic tag, root
mode, hydration strategy, styles, driver tier and measured bytes (`--json` for
tools); `oe doctor` checks Node/package/peer/config health; `oe cem` exports a
Custom Elements Manifest for live components. Projects coming from Beta 3 can
run `oe migrate beta4 --dry-run` then `oe migrate beta4` to convert sidecars,
hand-written island tags and redundant `globalThis.` prefixes — see the
[Beta 3 → Beta 4 migration guide](https://github.com/open-element/openelement/blob/main/docs/architecture/beta4-migration.md).

### Create a documentation site

```bash
npm create @openelement@latest my-docs -- --template oros
cd my-docs
npm run dev
```

Omit the project name to use `my-docs`, or replace it with your own name.
The project includes an English and Chinese guide, an API example, search and
Oros's built-in Basecoat documentation theme. To override colors and
typography, add a `theme.css` entry and import `@openelement/oros/theme.css`
before your own tokens, then set `theme: './theme.css'` in `oros.config.mjs`.
Or edit `./docs/index.md` and save to see the page reload. Run `npm run build`
and `npm run preview` to check the static site, or `npm run manual` to generate
an offline index. The only direct dependency is `@openelement/oros >=0.2.2`.
The Oros template requires Node.js 22.18+ and writes `.node-version` with
`22.18.0`.

### Create an explicit HTTP app

The `http` template is one shared starter, not three copies: the page, document
serializer, stylesheet and README are identical in every variant; only
`server.ts` and the manifest's dependency list differ. Pick the server entry
with `--http=<mode>`; it implies `--template http`. `--template http` alone
defaults to `wintercg`, and a bare `--http` also selects the default entry.

```bash
npm create @openelement@latest my-http-app -- --template http
npm create @openelement@latest my-http-app -- --template http --http=hono
npm create @openelement@latest my-http-app -- --http=fetch
cd my-http-app
npm run dev
```

| `--http` mode | `server.ts` default export | What runs inside |
| --- | --- | --- |
| `wintercg` (default) | `fetchHandler(request)` | Framework-neutral `createRouteMiddleware` from `@openelement/router/http` with explicit `/`, `/api/hello` and 404 answers; no Hono import or direct `hono` dependency |
| `hono` | `app` directly | A Hono app exported as the explicit opt-in escape hatch; the only mode that imports and declares `hono` |
| `fetch` | an async `(request, env?, platform?) => Response` handler | `createRouteMiddleware` from `@openelement/router/http` plus a `publicCache` fetch middleware; no Hono |

`--http=<mode>` cannot be combined with `--template showcase` or
`--template oros`; an unknown mode fails before any files are written. Edit
`page.ts` for the page and document, and `server.ts` for the routes or the
exported handler. The build prerenders `/` to `dist-public/index.html` and
writes the server entry to `dist/server/index.js`. Only the explicit `hono`
mode installs `hono`; the default `wintercg` and `fetch` modes depend on
`@openelement/router` alone. `@openelement/router/hono` remains available as an
opt-in adapter (`toFetchHandler`, `toHonoHandler`) for bridging an existing
Hono app or mounting a handler on Hono.

### Optional flags

| Flag | Default | Meaning |
| --- | --- | --- |
| `-t, --template <name>` | `showcase` | `showcase` for apps, `oros` for documentation sites, or `http` for an explicit HTTP application |
| `--http <mode>` | `wintercg` | HTTP starter server entry: `wintercg` (default; lean framework-neutral `fetchHandler` built on `@openelement/router/http`), `hono` (explicit opt-in Hono app exported directly; the only mode that installs `hono`), or `fetch` (three-argument plain fetch handler with a middleware chain, no Hono). Implies `--template http`; a bare `--http` selects `wintercg` |
| `--install` / `--no-install` | install | dependency installation after scaffolding; a skipped install is taught in the handoff box (the detected manager's `<pm> install`, or `npm install`) |
| `--start` | off | start the dev server after a successful install |
| `--git` / `--no-git` | git init | initialize a git repository, skipped with a note when the target already lives inside one (requires the scaffold's `.gitignore`) |
| `-v, --version` | off | print the CLI version and exit |

The target is a new directory, an existing EMPTY directory, or `.` for the
current directory (which the same emptiness rule applies to):

```bash
npm create @openelement my-app      # new, or already empty, directory
npm create @openelement .           # the current directory, which must be empty
```

A non-empty target is refused, and the error names the entries that are in the
way — the CLI never merges into files it does not own and never advises
deleting a directory it did not create. An in-place scaffold writes the
manifest name from the directory's own name (lowercased into the npm
package-name grammar).

All templates run without prompts, including on a TTY.

```bash
npx @openelement/create my-app --no-install --no-git -t showcase
```

The canonical install command is built by the CLI's `install-command` module
(the same builder is used by the release consumer-alias check). The published
package is a bin-only CLI: it exposes `openelement-create` and
`create-openelement`, and no library entry points.

## The bootstrap is a plain npm invocation; the generated project is Node

The documented bootstrap runs the generator through `npm create` (or the
`npx` short form, or `pnpm dlx`) — plain Node tooling, no second runtime.
Node.js 22.12+ is the host requirement for the bootstrap and the framework
templates (`--template oros` requires Node.js 22.18+). The packed package ships
two equivalent npm bins
(`openelement-create`, `create-openelement`, both the same entry), so the
explicit `pnpm dlx` form must name one:

```bash
npx @openelement/create my-app
pnpm dlx --package=@openelement/create openelement-create my-app
```

The scaffolded project runs on Node.js 22.12+ under npm, pnpm, yarn, or bun;
the `--template oros` scaffold requires Node.js 22.18+ and pins `.node-version`
to `22.18.0`. Keep using the package manager that installed its dependencies. For a checkout
whose source version is ahead of npm, the [source preview](https://github.com/open-element/openelement/blob/main/README.md#preview-the-source-checkout)
builds the starter against the checkout’s packages.

## Requirements

- **Bootstrap:** Node.js 22.12+ with npm (or pnpm for the `pnpm dlx` variant) —
  the verified floor this repository exercises in CI. The generator checks the
  host version before it writes anything: an older Node exits 1 with the exact
  install command instead of scaffolding a project it cannot run. The
  `--template oros` scaffold additionally requires Node.js 22.18+ and is
  refused before any files are written on an older host.
- **Generated project:** Node.js 22.12+ (the floor the packed `@openelement/*`
  engines declare and CI exercises) and any one of npm, pnpm, yarn, or bun for
  the lifecycle scripts. The showcase and HTTP templates ship a `.node-version`
  pinning `22.12.0` and declare `engines.node` `>=22.12`; the
  `--template oros` scaffold requires Node.js 22.18+ (`engines.node` `>=22.18`)
  and writes `.node-version` `22.18.0`. The repository root may pin a newer
  22.x development release.
- **git (optional):** `git init` runs by default and skips silently when git
  is not on PATH.

## What the showcase template creates

- `package.json` - starter dependencies and lifecycle scripts
  (`dev`/`fmt`/`lint`/`typecheck`/`test`/`build`/`start`; `dev`, `build` and
  `start` run the router's `oe` bin, `fmt`/`lint` run `oxfmt`/`oxlint`)
- `tsconfig.json` - the type-check surface for `npm run typecheck`: JSX authoring
  through the element import source, whole-`app/` coverage
- `vite.config.ts` - Vite build configuration that registers `openElement()`
  with the starter's framework options: `tailwind: { theme: ["app/styles/theme.css"] }`
  and `head` (`title`, `description`, `favicon`). `openElement()` is the one
  home for framework options; omitted options come from file conventions —
  design tokens from `app/styles/theme.css` (the @theme role sheet), structural
  document-head entries from `app/head.tsx`. An unknown option key fails the
  build with the accepted-key list.
- `app/` - the showcase application:
  - `app/routes/` — `/` and `/about` are prerendered at build time (SSG).
    The styled 404 renders at request time.
  - `app/routes/api/ping.ts` — a request-time server route returning
    `Response.json`
  - `app/components/` — the shared static `site-shell.tsx` plus the two
    zero-config islands (`my-counter` hydrating on load with its standard
    `import "./my-counter.css"`, `live-timer` client-only via
    `<LiveTimer hydrate="only" />`)
  - `app/head.tsx` — structural document-head entries (for example the
    `color-scheme` meta)
  - `app/styles/theme.css` — the @theme role sheet, Tailwind-ON single-default
    scaffold form (dark values ride
    `prefers-color-scheme`)
- `tests/` - Node tests, including one for the `/api/ping` response
- `public/` - static assets
- `README.md`, `AGENTS.md` and `.gitignore` - starter docs, agent entry point and ignore rules
- `.node-version` - the Node development pin (`22.12.0`; the supported floor
  stays `22.12`)

The generated dependency set intentionally keeps private protocol and
compiler/build internals out of the starter surface. Only
`@openelement/element`, `@openelement/router`, and `@openelement/create` are
published; `@openelement/compiler` and `@openelement/protocol` are private
workspace internals, and the compiler capability ships inside
`@openelement/element`.

## What the HTTP template creates

The three `--http` modes share every file except `server.ts` and the manifest's
dependency list, so switching the entry never changes the page, renderer or
build.

- `server.ts` - the explicit HTTP entry for the selected mode: the `/` page
  route, `/api/hello`, the 404 answer and the default export accepted by
  `httpApp`. `wintercg` (default) exports `fetchHandler(request)`, a lean
  framework-neutral WinterCG handler built with `createRouteMiddleware` from
  `@openelement/router/http`; `hono` exports a Hono app directly (the explicit
  opt-in and the only mode that imports Hono); `fetch` exports an async
  `(request, env?, platform?) => Response` handler with a `publicCache` fetch
  middleware, also framework-neutral.
- `page.ts` - the shared `pageHandler` (`HttpHandler`) that returns the
  rendered document for `/`, plus the `hello()` JSON handler for `/api/hello`.
- `render.ts` - the small document serializer (`renderDocument`,
  `escapeHtml`) used by the page; replace it with your own template engine or
  JSX serializer.
- `public/app.css` - the stylesheet linked from the page.
- `vite.config.ts` - `httpApp({ server: "server.ts", prerender: ["/"] })`.
- `tests/render.test.ts` - a Node test for the serializer, run by `npm test`.
- `package.json`, `tsconfig.json`, `README.md`, `AGENTS.md`, `.gitignore` and
  `.node-version` - the same lifecycle scripts and aligned toolchain pins as
  the showcase starter; every mode depends on `@openelement/router`, and only
  the explicit `hono` mode adds the direct `hono` dependency.

`oe build` prerenders `/` to `dist-public/index.html`, copies the stylesheet,
and writes the server entry to `dist/server/index.js`. `npm start` serves
both; deploy the server entry with a WinterCG-capable runtime or adapt the
exported handler to your host.

## License

MIT

## Offline task — Build a starter

- Environment: `Node`
- Command: `create-openelement`
- Symbols: `--no-install`

The showcase starter’s `@openelement/*` dependencies use `>=` with the scaffolder’s
release as the minimum version. Use Node and npm in an empty parent directory.
With this package installed, run
`npm exec --offline -- create-openelement my-app`. The scaffolder installs
project dependencies, so a fresh dependency cache requires network access.
Use `--no-install` to scaffold offline and install from a populated cache
before building. If the destination exists, choose an unused directory. In the generated
directory run `npm run build` and verify that the output includes the home
page. Check the requirements in the installed README before retrying.

The installed `./agent-docs.json` index links to this task for the exact package version.
