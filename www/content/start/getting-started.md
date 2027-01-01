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

The default `showcase` starter scaffolds 19 files. Every generated file belongs to the project; delete or edit them directly:

```text
.gitignore
.node-version            # Node.js 22.12 pin for the project
AGENTS.md                # working notes for coding agents
README.md                # starter guide and verification commands
app/
  components/
    live-timer.tsx       # client-only timer island using a top-level effect()
    my-counter.css       # styles imported by the counter component
    my-counter.tsx       # zero-config Light DOM counter island
    site-shell.tsx       # shared static shell (header, main, footer)
  routes/
    api/
      ping.ts            # /api/ping — request-time JSON handler
    404.tsx              # dynamic styled 404 for unmatched paths
    about.tsx             # /about — static page with no islands
    index.tsx             # / — static landing with the counter and timer demos
  styles/
    theme.css             # Tailwind v4 @theme tokens and base styles
  head.tsx                # array of site-wide <head> entries (color-scheme meta)
package.json              # dev/build/start/test/typecheck/lint/fmt scripts
public/
  openelement-mark.svg    # favicon and header mark
tests/
  ping.test.ts            # node:test coverage for /api/ping
tsconfig.json
vite.config.ts            # Vite config; openElement({...}) holds framework options
```

Files in `app/routes` map to URLs, and each page module default-exports a page function. `app/components` holds both plain server components and interactive components: both are zero-config TSX functions, and the compiler classifies each one as static or live from its source. `my-counter.tsx` is a Light DOM component that imports `./my-counter.css` and uses `signal` plus a `ref` handle; `live-timer.tsx` is a browser-only timer driven by a top-level `effect()`. Pages compose components with ordinary JSX imports — `import MyCounter from '../components/my-counter'` and `<MyCounter />` — so TypeScript checks props at the call site and no hand-written custom-element tag is needed. `site-shell.tsx` is a static component imported by the pages; an optional `app/layout.tsx` registered as `app-layout` remains available as a framework convention. `app/head.tsx` default-exports an array of structural head entries (or a function returning one), such as `{ meta: { name: 'color-scheme', content: 'light dark' } }`. `vite.config.ts`'s `openElement({...})` call is the one home for framework options (`tailwind.theme` and default `head` metadata).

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

Replace `app/routes/index.tsx` with this page. `head` supplies the document metadata, the default-exported function returns the markup, and the counter is imported as a normal JSX component:

```tsx
// app/routes/index.tsx
import MyCounter from '../components/my-counter';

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
      <MyCounter />
    </main>
  );
}
```

The development server reloads `/`. Changing `head.title` changes the browser tab title; `description` becomes `<meta name="description">`. No wrapper call is needed: a route module exports its page function directly, and `head` is a plain object. The page remains static: its HTML is complete before scripts arrive, and only `<MyCounter />` adds client JavaScript.

## Edit the first island

The home page renders `<MyCounter />`. Open `app/components/my-counter.tsx`. It is a zero-config component: there is no metadata object and no wrapper call. The compiler sees `signal`, `ref` and the click handlers in the source, classifies the component as live, compiles it to a native Custom Element and defaults it to Light DOM:

```tsx
// app/components/my-counter.tsx
import { ref, signal } from '@openelement/element';
import './my-counter.css';

export default function MyCounter() {
  const count = signal(0);
  const incBtn = ref<HTMLButtonElement>();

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
      <output aria-live="polite" class="min-w-[2ch] text-center text-xl font-semibold tabular-nums">
        {count.value}
      </output>
      <button
        ref={incBtn}
        type="button"
        class="counter-step"
        aria-label="Increase count (+)"
        onClick={() => count.value++}
      >
        +
      </button>
      <button
        type="button"
        aria-label="Reset count"
        disabled={count.value === 0}
        onClick={() => {
          count.value = 0;
          incBtn.current?.focus();
        }}
      >
        Reset
      </button>
    </div>
  );
}
```

Save the file and change the button text or the derived values. A few Beta 4 rules explain how the component reaches the browser:

- **Automatic liveness.** A component that uses signals, lifecycle hooks, `ref`, `useFormInternals`, `emit`, context hooks or JSX event handlers compiles to a live Custom Element. A component with none of those compiles to plain server HTML and ships `0 B` of component JavaScript.
- **Light DOM by default.** The host renders into the document tree and inherits document styles. That is why `import './my-counter.css'` is ordinary component CSS. To opt into Shadow DOM, return `<template shadowrootmode="open">` (or `"closed"`) as the component's root JSX element; CSS imports in that component then attach to its shadow root instead of polluting the document head.
- **Call-site hydration.** Hydration is chosen where the component is used, not inside the component. `<MyCounter />` defaults to `hydrate="load"`; pass `hydrate="idle"`, `hydrate="visible"` or `hydrate="only"` to change when the chunk loads. `hydrate="only"` is browser-only and keeps the server-rendered markup out of the page, so provide a placeholder or `<noscript>` fallback.
- **Direct DOM APIs.** `ref<T>()` creates a stable handle for one element in the template, and a top-level `effect(fn)` is connection-scoped: it skips SSR, starts on connect, disposes on disconnect and restarts on reconnect. Use direct `Math`, `setInterval`, `window`, `document` and `localStorage` calls inside `effect()`, `onConnect()` or event handlers; `globalThis.*` prefixes are unnecessary.
- **Form-associated elements.** Calling `useFormInternals()` inside a component automatically emits `static formAssociated = true` on the generated Custom Element and returns the `ElementInternals` instance for `setFormValue()` and validation. No `formAssociated` declaration is needed.
- **Deterministic tags.** The compiler derives a deterministic tag from the component/module name and records it in the build ledger. Use the JSX import rather than spelling the tag by hand; tag collisions fail the build with a located diagnostic, and `oe explain` reports the generated tag.

For a browser-only contrast, `live-timer.tsx` uses a top-level `effect()` that starts an interval and returns its cleanup, with direct browser globals inside that client-only scope:

```tsx
// app/components/live-timer.tsx
import { effect, signal } from '@openelement/element';

export default function LiveTimer() {
  const elapsed = signal('0.0');

  effect(() => {
    const id = setInterval(() => {
      elapsed.value = (performance.now() / 1000).toFixed(1);
    }, 100);
    return () => clearInterval(id);
  });

  return (
    <div role="timer">
      <span>{elapsed.value}</span> seconds on this page
    </div>
  );
}
```

The starter renders it with `<LiveTimer hydrate="only" />` so the page ships a static placeholder and the timer script loads only for that island. Inspect either component from the project directory with the CLI:

```sh
npx oe explain app/components/my-counter.tsx   # verdict, trigger, tag, root, hydrate, styles, bytes
npx oe doctor --strict                         # project health; fails on deprecated declarations
npx oe cem --out custom-elements.json          # Custom Elements Manifest for live components
```

**Upgrading from Beta 3.** `export const openElement = { ... }` sidecars, hand-written live component tags and redundant `globalThis.` prefixes are deprecated in Beta 4; they keep working with `OEC9051`/`OEC9058` warnings until Beta 5 / 1.0 RC. Run `oe migrate beta4` (with `--dry-run` first) to convert them, and see the [Beta 3 → Beta 4 migration guide](https://github.com/open-element/openelement/blob/main/docs/architecture/beta4-migration.md) for the full compatibility and rollback matrix.

## Build and preview

Run the type check and tests, then build the production output:

```sh
npm run typecheck
npm test
npm run build
npm start
```

`npm test` runs `tests/ping.test.ts` with `node --experimental-strip-types --test`, so TypeScript tests work on Node.js 22.12 as well as newer releases. `npm run build` writes two things: `dist/` is the build workspace (it contains `publish-manifest.json` and the private `dist/server/` request-time entry), and `dist-public/` is the verified public snapshot you upload. Never upload `dist/server/`, `dist/`, `.openElement/` or `publish-manifest.json` as static assets; only `dist-public/` belongs on a static host or CDN. `npm start` serves `dist-public/` and request-time routes from `dist/server/index.js`, without needing Vite at runtime.

A pure static build omits `dist/server/` and can be previewed locally with `npx oe start --mode=preview`, which refuses a build that has a request-time server. Before uploading public files, run `npx oe publish --check` to compare `dist-public/` with the build's publish manifest. Use `npx oe explain <file-or-route>` to inspect a component or route's static/live verdict, generated tag, root mode, hydration strategy, attached styles, driver tier and measured bytes; `npx oe doctor` checks the project's Node floor, package versions, peers, conventions, deprecated declarations and scan diagnostics.

## Common first-run problems

- **The target directory is not empty.** The scaffolder refuses to merge into existing files and lists what is in the way. Choose a new or empty directory, or run the command with `.` inside an empty directory.
- **`node` is too old.** The CLI checks the Node floor before writing anything. Upgrade to Node.js 22.12 or newer (Node.js 22.18 or newer for `--template=oros`) and rerun the command.
- **`oe` is not found or dependencies are missing.** The scaffolder installs dependencies by default. If you passed `--no-install`, or an install failed, run your package manager's install command once and reuse that same package manager for `dev`, `build`, `start` and `test`.
- **Port 5173 is already in use.** Stop the other dev server, pass another port with `npm run dev -- --port 5174`, or use `--strictPort` when you want the command to fail instead of choosing another port.
- **A page shows raw markup before becoming interactive.** That is expected: the server HTML and Declarative Shadow DOM paint first, then the island's chunk loads on its hydration trigger. With JavaScript disabled, the initial count, text and styles remain readable.
- **A browser or DOM global fails the build (`OEC9043`).** Top-level setup and SSR render expressions cannot read browser globals. Move `window`, `document`, `setInterval` and similar calls into `effect()`, `onConnect()`, `onDispose()` or a JSX event handler, and write them directly instead of through `globalThis.`. Look up the diagnostic in the [error guide](/errors/#OEC9043).
- **A hand-written tag or deprecated Beta 3 declaration produces a warning.** `OEC9058` means a route uses a hand-written live tag; import the component and render `<MyComponent />` instead. `OEC9051` means a component still carries a deprecated Beta 3 declaration; run `oe migrate beta4` and see the [migration guide](https://github.com/open-element/openelement/blob/main/docs/architecture/beta4-migration.md).
- **A framework option is rejected at startup or build.** Framework options have one home: the `openElement({ ... })` call in `vite.config.ts`. Unknown keys fail with the accepted-key list, and the retired inline `html` key must be written as `head`.
- **`/api/ping` works in dev but returns 404 after deploying only `dist-public/`.** File API routes and form posts need the request-time server. Deploy `dist/server/index.js` with `oe start` or your own WinterCG host; static-only hosting serves only the prebuilt GET pages.
- **A test importing a `.tsx` file fails under Node's test runner.** `--experimental-strip-types` strips TypeScript but does not transform JSX. Keep Node-run tests in `.ts` modules (or test the built output/browser); see [CLI, configuration and testing](/guides/cli-and-config/).

## Next steps

- Follow the [tutorial](/start/tutorial/) to build a quote application with loaders, actions, progressive form enhancement and an interactive island.
- Read [Components](/core/components/) for liveness inference, call-site hydration, native DSD roots, signals, lifecycle hooks, context and forms.
- Read [Routing](/core/routing/) for file routes, dynamic parameters, `head`, API routes and error boundaries.
- Compare openElement with other frameworks in [Compare](/guides/compare/) and read the [FAQ](/guides/faq/).
- Continue with [Forms](/guides/forms/), [Styling and DSD](/guides/styling/), [Security](/guides/security/) and [Deployment and runtimes](/guides/deployment/).
- When a build or request fails, look up its code in the [error guide](/errors/).
