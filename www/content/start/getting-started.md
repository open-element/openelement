---
title: 'Getting started'
lede: 'Create an openElement project, explore the starter, change your first page and island, and build the production output.'
---

## Requirements

Use Node.js 22.12 or newer and npm. The `--template=oros` scaffold additionally requires Node.js 22.18 or newer because the generated documentation site installs `@openelement/oros`. The generated application works with npm, pnpm, yarn or bun; use one package manager for installs and scripts.

These commands target the `1.0.0-beta.3` line. If the npm registry serves an earlier release for `npm create @openelement`, follow that release's notes for the exact version. To try this version from source, build the local packages and starter as described in the repository README.

## Create a project

Run these three commands in the directory where you keep projects:

```sh
npm create @openelement my-app
cd my-app
npm run dev
```

The CLI scaffolds the project, installs dependencies with the invoking package manager, and prints the next commands. Open the URL from the terminal, usually `http://localhost:5173/`. Before changing anything, visit `/about`, `/api/ping` and an unknown path to see a static page, a JSON response and the styled 404.

The same scaffold supports three templates. The default is the `showcase` application; the `http` template creates an explicit HTTP application (with `wintercg`, `hono` or `fetch` server entries selected by `--http`); the `oros` template creates a documentation site. The CLI accepts `--template=showcase`, `--template=http` and `--template=oros`, the space-separated `--template <name>` form, and `-t` as the short alias:

```sh
npm create @openelement my-http-app -- --template http
npm create @openelement@latest my-docs -- --template oros
```

Use `npm create @openelement my-http-app -- --template http --http=fetch` for the explicit fetch-middleware server entry, or omit the project name for `oros` to use `my-docs`. The `showcase` and `http` templates pin Node.js 22.12 in `.node-version`; `oros` pins Node.js 22.18. The CLI refuses a host below the required floor before writing files.

## Explore the starter

The default `showcase` starter scaffolds 21 files. Every generated file belongs to the project; delete or edit them directly:

```text
.gitignore
.node-version            # Node.js 22.12 pin for the project
AGENTS.md                # working notes for coding agents
README.md                # starter guide and verification commands
app/
  components/
    live-timer.css       # shadow styles for the client-only timer
    live-timer.tsx       # client-only timer island (hydrate: 'only', ssr: false)
    my-counter.css       # shadow styles for the counter island
    my-counter.tsx       # DSD shadow island; hydrates on idle
  routes/
    api/
      ping.ts            # /api/ping — request-time JSON handler
    404.tsx              # dynamic styled 404 for unmatched paths
    about.tsx             # /about — static page with no islands
    index.tsx             # / — static landing with the counter and timer demos
  styles/
    theme.css             # Tailwind v4 @theme tokens and base styles
  head.tsx                # array of site-wide <head> entries (color-scheme meta)
  layout.tsx              # app-layout shell with currentPath and <slot>
openelement.config.ts     # tailwind.theme + shared head title/description/favicon
package.json              # dev/build/start/test/typecheck/lint/fmt scripts
public/
  openelement-mark.svg    # favicon and header mark
tests/
  ping.test.ts            # node:test coverage for /api/ping
tsconfig.json
vite.config.ts            # Vite config whose plugin list is [...openElement()]
```

Files in `app/routes` map to URLs, and each page module default-exports a page function. `app/components` holds both plain server components and interactive components with an `openElement` sidecar; `my-counter.tsx` declares `my-counter.css` in `styles`, while `live-timer.tsx` is the client-only timer. `app/layout.tsx` is registered automatically as the `app-layout` element and wraps each page; it receives `currentPath` so navigation can mark the active link. `app/head.tsx` default-exports an array of structural head entries (or a function returning one), such as `{ meta: { name: 'color-scheme', content: 'light dark' } }`. `openelement.config.ts` holds framework options (`tailwind.theme` and default `head` metadata), while `vite.config.ts` only adds `openElement()`.

The starter's `package.json` scripts are:

| Script | Command | What it does |
| --- | --- | --- |
| `dev` | `oe dev` | Starts the Vite dev server with SSR and HMR (default `http://localhost:5173/`). |
| `build` | `oe build` | Runs the production scan, client bundle and SSG/SSR build, writing `dist/` and the verified `dist-public/` snapshot. |
| `start` | `oe start` | Serves `dist-public/` and request-time routes from `dist/server/index.js`; needs no Vite runtime. |
| `test` | `node --experimental-strip-types --test` | Runs the TypeScript test files with Node's built-in test runner. On Node.js 22.12 and newer the explicit `--experimental-strip-types` flag is required; it strips types without transforming JSX, so the starter tests `.ts` modules such as `tests/ping.test.ts`. |
| `typecheck` | `tsc --noEmit` | Type-checks the project without emitting files. |
| `lint` | `oxlint` | Runs the linter over the project. |
| `fmt` | `oxfmt` | Formats the project. |

## Edit the first page

Replace `app/routes/index.tsx` with this page. `head` supplies the document metadata, and the default-exported function returns the markup:

```tsx
// app/routes/index.tsx
export const head = {
  title: 'My first page',
  description: 'Rendered at build time, readable before scripts load.',
};

export default function HomePage() {
  return (
    <main class="page-content">
      <div>
        <h1 class="headline">Rendered before JavaScript arrives</h1>
        <p class="mt-6 max-w-[44ch] text-lg text-ink-soft">
          Edit <code class="font-mono text-brand">app/routes/index.tsx</code> and save to
          see this page update in development.
        </p>
      </div>
      <my-counter></my-counter>
    </main>
  );
}
```

The development server reloads `/`. Changing `head.title` changes the browser tab title; `description` becomes `<meta name="description">`. No wrapper call is needed: a route module exports its page function directly, and `head` is a plain object. The page remains static: its HTML is complete before scripts arrive, and only `<my-counter>` adds client JavaScript.

## Edit the first island

The home page renders `<my-counter></my-counter>`. Open `app/components/my-counter.tsx`. Its sidecar decides how the component reaches the browser, and the component body uses signals for local state:

```tsx
// app/components/my-counter.tsx
import { signal } from '@openelement/element';

export const openElement = {
  hydrate: 'idle',
  ssr: true,
  dsd: true,
  root: 'shadow',
  styles: ['./my-counter.css'],
};

export default function MyCounter() {
  const count = signal(0);
  const label = count.value === 1 ? 'click' : 'clicks';

  return (
    <div class="inline-flex min-h-11 items-center gap-2">
      <button
        type="button"
        class="counter-step"
        aria-label="Decrease count (-)"
        onClick={() => count.value--}
      >
        -
      </button>
      <span id="count" aria-live="polite" class="min-w-[2ch] text-center text-xl font-semibold tabular-nums">
        {count.value}
      </span>
      <button
        type="button"
        class="counter-step"
        id="increment"
        aria-label="Increase count (+)"
        onClick={() => count.value++}
      >
        +
      </button>
      <span class="text-sm text-ink-soft">{label}</span>
      <button
        type="button"
        aria-label="Reset count"
        disabled={count.value === 0}
        onClick={({ currentTarget: reset }: Event) => {
          count.value = 0;
          (reset as HTMLElement).parentElement?.querySelector<HTMLButtonElement>('#increment')?.focus();
        }}
      >
        Reset
      </button>
    </div>
  );
}
```

Save the file and change the button text or the derived `label` expression. The sidecar fields control delivery:

- `root: 'shadow'` uses an open Shadow Root; omit it or use `'light'` to render into the document tree with document styles, or `'closed'` to hide `element.shadowRoot` from script.
- `hydrate: 'idle'` activates the component when the browser is idle. Other values are `load`, `visible`, `media`, `only` and `none`; omitted, it falls back to the build's `island.upgradeStrategy`, which defaults to `idle`.
- `ssr: true` and `dsd: true` make the server emit a Declarative Shadow DOM template with the initial count, so the content is visible before scripts load.
- `styles` lists CSS files relative to the component module; server-rendered shadow components deliver them with the template.

The filename `my-counter.tsx` derives the `<my-counter>` tag; no manual registration is needed in a Router app. For a client-only contrast, `live-timer.tsx` sets `hydrate: 'only'`, `ssr: false` and `dsd: false`, so it exists only in the browser and imports `styles` on the client; its `onConnect` callback starts an interval and returns a cleanup.

## Build and preview

Run the type check and tests, then build the production output:

```sh
npm run typecheck
npm test
npm run build
npm start
```

`npm test` runs `tests/ping.test.ts` with `node --experimental-strip-types --test`, so TypeScript tests work on Node.js 22.12 as well as newer releases. `npm run build` writes two things: `dist/` is the build workspace (it contains `publish-manifest.json` and the private `dist/server/` request-time entry), and `dist-public/` is the verified public snapshot you upload. Never upload `dist/server/`, `dist/`, `.openElement/` or `publish-manifest.json` as static assets; only `dist-public/` belongs on a static host or CDN. `npm start` serves `dist-public/` and request-time routes from `dist/server/index.js`, without needing Vite at runtime.

A pure static build omits `dist/server/` and can be previewed locally with `npx oe start --mode=preview`, which refuses a build that has a request-time server. Before uploading public files, run `npx oe publish --check` to compare `dist-public/` with the build's publish manifest.

## Common first-run problems

- **The target directory is not empty.** The scaffolder refuses to merge into existing files and lists what is in the way. Choose a new or empty directory, or run the command with `.` inside an empty directory.
- **`node` is too old.** The CLI checks the Node floor before writing anything. Upgrade to Node.js 22.12 or newer (Node.js 22.18 or newer for `--template=oros`) and rerun the command.
- **`oe` is not found or dependencies are missing.** The scaffolder installs dependencies by default. If you passed `--no-install`, or an install failed, run your package manager's install command once and reuse that same package manager for `dev`, `build`, `start` and `test`.
- **Port 5173 is already in use.** Stop the other dev server, pass another port with `npm run dev -- --port 5174`, or use `--strictPort` when you want the command to fail instead of choosing another port.
- **A page shows raw markup before becoming interactive.** That is expected: the server HTML and Declarative Shadow DOM paint first, then the island's chunk loads on its hydration trigger. With JavaScript disabled, the initial count, text and styles remain readable.
- **`openelement.config.ts` conflicts at startup or build.** Framework options have one home. When `openelement.config.ts` carries options, call `openElement()` with no arguments; when the file is absent, pass options inline to `openElement()`. Do not set both.
- **`/api/ping` works in dev but returns 404 after deploying only `dist-public/`.** File API routes and form posts need the request-time server. Deploy `dist/server/index.js` with `oe start` or your own WinterCG host; static-only hosting serves only the prebuilt GET pages.
- **A test importing a `.tsx` file fails under Node's test runner.** `--experimental-strip-types` strips TypeScript but does not transform JSX. Keep Node-run tests in `.ts` modules (or test the built output/browser); see [CLI, configuration and testing](/guides/cli-and-config/).

## Next steps

- Follow the [tutorial](/start/tutorial/) to build a quote application with loaders, actions, progressive form enhancement and an interactive island.
- Read [Components](/core/components/) for the sidecar fields, signals, lifecycle hooks and context.
- Read [Routing](/core/routing/) for file routes, dynamic parameters, `head`, API routes and error boundaries.
- Continue with [Forms](/guides/forms/), [Styling and DSD](/guides/styling/), [Security](/guides/security/) and [Deployment and runtimes](/guides/deployment/).
