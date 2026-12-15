# @openelement/create

Project scaffolding CLI for openElement applications.

Docs and guides: <https://openelement.org>.

Use `npm create @openelement@latest` to run the latest published starter.
Check the current tags with `npm view @openelement/create dist-tags`.

`@openelement/create` defaults to the showcase starter with a static-first landing page with two islands, a static
About page, an `/api/ping` server route, and a Tailwind design-token sheet.
Its lifecycle scripts are plain Node commands and the manifest has no
`packageManager` pin. The starter pins the optional dev server’s transitive dependencies in root
`package.json` overrides for npm and Bun 1.4+, Yarn 4 resolutions, and pnpm 12
overrides in `pnpm-workspace.yaml`.

## Usage

```bash
npm create @openelement my-app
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
request-time server at `dist/server/`. [Deployment](https://openelement.org/guide/deployment/)

### Create a documentation site

The Oros template requires the Alpha20 generator and Oros 0.1.0 or later.
Once both packages are available on npm, run

```bash
npm create @openelement@latest my-docs -- --template oros
cd my-docs
npm run dev
```

Omit the project name to use `my-docs`, or replace it with your own name.
The project includes an English and Chinese guide, an API example and search.
In the new project, edit `./docs/index.md` and save to see the page reload. Run `npm run build`
and `npm run preview` to check the static site, or `npm run manual` to
generate an offline index. The only direct dependency is `@openelement/oros`.

### Optional flags

| Flag | Default | Meaning |
| --- | --- | --- |
| `-t, --template <name>` | `showcase` | `showcase` for apps or `oros` for documentation sites |
| `--install` / `--no-install` | install | dependency installation after scaffolding; a skipped install is taught in the handoff box (the detected manager's `<pm> install`, or `npm install`) |
| `--start` | off | start the dev server after a successful install |
| `--git` / `--no-git` | git init | initialize a git repository, skipped with a note when the target already lives inside one (requires the scaffold's `.gitignore`) |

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

Both templates run without prompts, including on a TTY.

```bash
npx @openelement/create my-app --no-install --no-git -t showcase
```

The canonical install command is exported from `@openelement/create/install-command` (one builder, every documented copy derives from it).

## The bootstrap is a plain npm invocation; the generated project is Node

The documented bootstrap runs the generator through `npm create` (or the
`npx` short form, or `pnpm dlx`) — plain Node tooling, no second runtime.
Node.js 24.2+ is the only host requirement for both the bootstrap and the
generated project. The packed package ships two equivalent npm bins
(`openelement-create`, `create-openelement`, both the same entry), so the pnpm
form must name one explicitly:

```bash
npx @openelement/create my-app
pnpm dlx --package=@openelement/create openelement-create my-app
```

The scaffolded project runs on Node.js 24.2+ under npm, pnpm, yarn, or bun.
Keep using the package manager that installed its dependencies. For a checkout
whose source version is ahead of npm, the [source preview](../../README.md#preview-the-source-checkout)
builds the starter against the checkout’s packages.

## Requirements

- **Bootstrap:** Node.js 24.2+ with npm (or pnpm for the `pnpm dlx` variant) —
  the verified floor this repository exercises in CI. The generator checks the
  host version before it writes anything: an older Node exits 1 with the exact
  install command instead of scaffolding a project it cannot run.
- **Generated project:** Node.js 24.2+ (the floor the packed `@openelement/*`
  engines declare and CI exercises) and any one of npm, pnpm, yarn, or bun for
  the lifecycle scripts. The showcase dev-server settings target npm, pnpm 12,
  Yarn 4 and Bun 1.4+.
  The scaffold ships a `.node-version` pinning 24.18.0, the development line
  this repository pins at its root.
- **git (optional):** `git init` runs by default and skips silently when git
  is not on PATH.

## What the showcase template creates

- `package.json` - starter dependencies and lifecycle scripts
  (`dev`/`fmt`/`lint`/`typecheck`/`test`/`build`/`start`; `dev`, `build` and
  `start` run the router's `oe` bin, `fmt`/`lint` run `oxfmt`/`oxlint`)
- `tsconfig.json` - the type-check surface for `npm run typecheck`: JSX authoring
  through the element import source, whole-`app/` coverage
- `vite.config.ts` - Vite build configuration only; framework options still
  have exactly one home:
- `openelement.config.ts` - the framework options. It is OPTIONAL and nearly
  empty by default; every option it omits comes from a file convention —
  design tokens from `app/styles/theme.css` (the @theme role sheet), structural document-head
  content from `app/head.tsx`, the site title from `package.json`. Passing
  framework options inline to `openElement()` while this file carries options
  is a hard error, and an unknown key fails the build with the accepted-key
  list.
- `app/` - the showcase application:
  - `app/routes/` — `/` and `/about` are prerendered at build time (SSG).
    The styled 404 renders at request time.
  - `app/routes/api/ping.ts` — a request-time server route returning
    `Response.json`
  - `app/islands/` — the two authored client components (`my-counter` hydrating
    on idle, `live-timer` client-only)
  - `app/layout.tsx` — the shared layout used to render the starter's pages
  - `app/styles/theme.css` — the @theme role sheet, Tailwind-ON single-default
    scaffold form (dark values ride
    `prefers-color-scheme`)
- `tests/` - Node tests, including one for the `/api/ping` response
- `public/` - static assets
- `README.md`, `AGENTS.md` and `.gitignore` - starter docs, agent entry point and ignore rules
- `pnpm-workspace.yaml` - pnpm-only overrides for the standalone starter
- `.node-version` - the Node development pin (`24.18.0`; the supported floor
  stays `24.2`)

The generated dependency set intentionally keeps protocol and build internals
out of the starter surface. Advanced contracts remain available through the
published workspace packages when a project needs them.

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
