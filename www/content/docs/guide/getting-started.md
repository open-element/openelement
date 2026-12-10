---
title: 'Getting Started'
lede: 'Create a starter app, run it locally, and build it for production.'
order: 1
---

## Install

Use Node.js 24.2 or newer (`node --version`) and a package manager such as npm, pnpm, Yarn, or Bun.
Three commands start the published starter:

```bash
{{INSTALL_COMMAND}}
cd my-app
npm run dev
```

What each step does:

- `{{INSTALL_COMMAND}}` — fetch the published create CLI (without a tag, npm uses `latest`), scaffold the showcase starter into `my-app/`, and install its dependencies.
- `cd my-app` — enter the generated project.
- `npm run dev` — start the project's Vite dev server.

> {{SOURCE_LINE_NOTE}}

The examples use the source version shown above. If your installed version differs, [preview the source checkout](https://github.com/open-element/openelement/blob/main/README.md#preview-the-source-checkout), then continue below with that starter. Run the equivalent pnpm commands in the source-preview project. [Release status](/changelog)

## Verify

**Check the starter**

- **Files created.** The scaffold prints a `created <path>` line for each file, then shows the next commands for your package manager.
- **Server ready.** `npm run dev` prints the local URL, usually `http://localhost:5173/`.
- **Page responds.** Open the local URL. Try the counter, check that the timer starts, then edit the heading in `app/routes/index.tsx` and save to see the page update.

**Troubleshoot startup**

- **Older Node version.** If you see `This CLI requires Node.js 24.2.0 or newer`, check `node --version` and retry on Node 24.2+. The project's `.node-version` pins the 24.18 line.
- **Port in use.** Vite tries the next free port when 5173 is busy. Open the printed `Local:` URL. To require port 5180, use `npm run dev -- --port 5180 --strictPort` with npm or `pnpm run dev --port 5180 --strictPort` with pnpm. Yarn accepts the same port flags as pnpm. Switching package managers can reinstall dependencies.
- **Dependency install failed.** The project files are already written. Check the network and registry settings. For `No package manager found`, check your package manager is on `PATH`. Retry with `cd my-app && npm install` or your manager's equivalent.
- **Need to scaffold before installing dependencies.** Use `npm create @openelement my-app -- --no-install`, then follow the install command in the CLI output. npm still needs access to the create package.
- **Upgrading an existing starter.** For a project scaffolded by an earlier release, follow the [dev server upgrade steps](/guide/deployment#enable-or-upgrade-the-dev-server-dependencies) for your package manager.

The scaffold uses the invoking package manager, or the first of pnpm/npm/yarn/bun it finds on `PATH`. Keep using the same manager. `pnpm run dev`, `yarn dev` and `bun run dev` start the same server.

[Back to contents](#page-outline)

## Understand the project

The scaffold writes one small directory. Every path has one job:

```text
my-app/
  app/
    routes/          one file per URL — index.tsx (/), about.tsx (/about),
                     404.tsx, api/ping.ts (/api/ping)
    (components/     page-scope components, when you add one)
    islands/         modules that opt into client delivery (my-counter, live-timer)
    layout.tsx       the auto-registered site chrome wrapped around every page
    head.tsx         structural <head> entries — here the color-scheme meta
    styles/theme.css the @theme token sheet every utility reads
  public/            authored assets copied to the public output
  openelement.config.ts  framework options, including the Tailwind entry
  vite.config.ts     Vite configuration; the plugin call stays bare
  tsconfig.json      the app's type-check surface
  package.json       dependencies + the dev/build/start/test/fmt/lint/typecheck scripts
  .node-version      the Node line the project pins
```

The scaffold also writes `README.md`, an `AGENTS.md` agent pointer and `.gitignore`, and initializes a git repository unless the target already lives inside one.

One URL is one file: `app/routes/hello.tsx` answers `/hello`. For a page that is mostly static text, the route module declares the component itself and wraps it in `definePage`; a page whose markup belongs in its own component module under `app/components/` imports that component instead. The shared chrome lives once in `app/layout.tsx`, and only `app/islands/` opts code into client delivery. [Core Concepts](/guide/core-concepts) explains the model behind those files; [Routing and Data](/guide/routing-and-data) covers the route contract.

The source-preview starter can mix these file types in the same app.

| Extension | What to write in it |
| --- | --- |
| `.js` | JavaScript helpers and server modules such as loaders or API handlers. Use ordinary ESM imports and re-exports. |
| `.ts` | TypeScript helpers and server modules. Use `import type` and `export type` for type-only bindings. |
| `.jsx` | JavaScript function pages and islands. Describe their props with an inline JSDoc `@param` object type, as in the island below. |
| `.tsx` | TypeScript function pages and islands. Declare props with TypeScript annotations, as in the page and badge below. |

## Build a page

A new URL is one file. A page that renders static text with no client behavior is a **server function page**: the route module exports the component itself and wraps it with `definePage`.

`app/routes/hello.tsx`:

```tsx
import { definePage } from '@openelement/router';

export const loader = async () => ({ title: 'Hello from a page' });

export function HelloPage(props: { title: string }) {
  return (
    <section>
      <h1>{props.title}</h1>
      <p>This markup is server-rendered HTML, with no client JavaScript.</p>
    </section>
  );
}

export default definePage(HelloPage, {
  head: {
    title: 'Hello — my-app',
    description: 'The first page of the tutorial app.',
  },
});
```

The component is the module's own exported function, passed to `definePage` by identifier, and the file name owns the URL. The compiler lowers it into a generative HTML constructor, so the page is server-only by construction: it produces no Part Program, no property machinery and never reaches the client, which is why this page ships no JavaScript of its own. The dev server picks the file up without a restart.

Expected result: opening `http://localhost:5173/hello` shows the heading. Open the page source (or `curl -s http://localhost:5173/hello | grep -o 'Hello from a page'`) and the heading is in the HTML the server sent — it is not injected by script. The route itself adds no island, so this page ships no client module of its own.

## Add a Custom Element

A second module is an ordinary Custom Element: a function component beside a `defineIslandConfig` sidecar that pins its tag, its root and its properties.

`app/components/my-badge.tsx`:

```tsx
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'my-badge',
  // A light root renders into the document, so the page's own styles reach the
  // badge's children with no shadow boundary in the way.
  root: 'light',
  // Page-scope: the server renders this component and the browser never
  // upgrades it, so no chunk for it exists.
  hydrate: 'none',
  ssr: true,
  properties: { label: { default: 'new' } },
});

export default function MyBadge(props: { label: string }) {
  return <span class='badge'>{props.label}</span>;
}
```

Host it in the page you already have — `app/routes/hello.tsx` becomes:

```tsx
import { definePage } from '@openelement/router';
// The side-effect import registers the tag on the route import chain, which is
// how the build learns the page reaches this component.
import '../components/my-badge.tsx';

export const loader = async () => ({ title: 'Hello from a page' });

export function HelloPage(props: { title: string }) {
  return (
    <section>
      <h1>{props.title}</h1>
      <p>This markup is server-rendered HTML, with no client JavaScript.</p>
      <my-badge label='hello'></my-badge>
    </section>
  );
}

export default definePage(HelloPage, { head: { title: 'Hello — my-app' } });
```

Two rules make that work: the page module imports the badge module (`import '../components/my-badge.tsx'`), so the route import chain reaches it and the build registers its tag; and the literal `label='hello'` on the host seeds the declared property during the server render.

Expected result: `/hello` now contains the badge's server-rendered markup — `<my-badge>` with a `<span class="badge">hello</span>` inside. Because the badge declares `hydrate: 'none'`, no client module for it ships: the browser never upgrades it, and the markup is the artifact. Anything that must react in the browser takes an island delivery strategy instead — see [Islands and SSR](/guide/islands-and-ssr).

**Try an interactive JSX island.** Save the following as `app/islands/hello-counter.jsx`.

```tsx
import { signal } from '@openelement/element';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  root: 'shadow',
  hydrate: 'load',
  ssr: true,
  properties: { label: { default: 'Clicks' } },
});

/** @param {{ label: string }} props */
export default function HelloCounter(props) {
  const count = signal(0);
  return (
    <button type='button' onClick={() => count.value++}>
      {props.label}: {count.value}
    </button>
  );
}
```

Add `<hello-counter label='Clicks'></hello-counter>` inside the `/hello` page's `<section>`. The island filename supplies the tag. Verify that the first response contains the shadow markup and that clicking the upgraded button increments the count. Each element keeps its own state while it is mounted. The same JSX grammar supports conditional markup, keyed lists and children projected through a same-file function component. Static imports of admitted hostless component recipes also compose; dynamic component selection remains outside this grammar. [Compiled Module Grammar](/guide/compiled-grammar)

## Build and deploy

```bash
npm run build  # write dist-public/ and the server build
npm start      # serve the real build, including request-time routes
```

`dist-public/` contains the prerendered HTML, files from `public/`, browser assets and island manifests. `dist/` holds the build workspace and the publish manifest. The starter also emits `dist/server/` for `/api/ping` and the request-time 404.

`npm start` is the one to check a change against, because it serves the same output production does and dispatches dynamic routes and form posts to the generated server entry. Port comes from `OPEN_ELEMENT_PORT` (falling back to `PORT`, default 4173) and host from `OPEN_ELEMENT_HOST`. For a project whose build has no request-time route, the router command also carries a static-only mode — `npm start -- --mode=preview` — which refuses a build that has a server side rather than silently hiding it.

For a local starter smoke test, run `npm test` to exercise `/api/ping`. Open `/hello` in the build served by `npm start` and click the counter to check the prerender and upgrade together. These checks cover the local starter and its build output. Verify request-time routes and assets again on your chosen host after deploying.

Run `npx oe publish --check` before uploading `dist-public/`. If the build emitted `dist/server/`, also deploy a Node or Workers runtime for `dist/server/index.js`. The full output contract — which files the build writes and what each one answers — is documented under [Deployment](/guide/deployment). Run `npm run typecheck` to check application types. Add new Node tests under `tests/` as `*.test.ts` files.

## Go deeper

- [Tutorial: Your First App](/guide/tutorial) — the same flow at full length: page, island, form action, build and serve.
- [Configuration](/guide/configuration) — the options file, routes and middleware that shape the build.
- [The compiled module grammar](/guide/compiled-grammar) — what the compiler admits, and what fails the build instead of falling back at runtime.
- [Routing and Data](/guide/routing-and-data) — loaders, actions and the props projector.
- [Islands and SSR](/guide/islands-and-ssr) — how delivery is declared, and what actually ships to the browser.
- [Deployment](/guide/deployment) — the output contract and the Nitro presets.
- [Testing](/guide/testing) — the checks worth running against a build.

The two sections below are reference material for later: the styling the starter ships, and the path for a project that wants only the element runtime. The product map beyond this guide is [Docs](/docs), the [API reference](/reference) and the [roadmap](/roadmap).

## Styling and the Tailwind preset

The scaffold ships one form, Tailwind-ON: a preset-wired `vite.config.ts`, the `app/styles/theme.css` `@theme` role sheet (semantic roles over the Tailwind default scale), and exact `tailwindcss` / `@tailwindcss/vite` dev pins. There is no flag and no second template — the styling surface is not a scaffold variant. Turning Tailwind off is a project edit rather than a flag, and the two edits it is made of do different things. Pointing `tailwind` at your own sheet KEEPS Tailwind selected: that key is what chooses the engine, so the pipeline still runs, still compiles the sources you name, and the utilities your components use still come from the engine — it is the token source that changed, not the compiler. Removing the key switches the pipeline off entirely (`false` and an absent key are the same to the plan unless an admitted package declares its own `openElement.tailwind` need): no peer is loaded and no utility sheet is emitted. A token file supplies CSS custom properties; it does not supply the utilities the starter's markup already names, so a project that removes the key either authors those styles itself or keeps them out of its markup. The `app/styles/tokens.css` convention supplies the document's tokens in that mode — it is not a substitute for the compiler.

[Styling](/guide/styling) covers where page styles live and what crosses a shadow boundary; [Configuration](/guide/configuration) documents the `tailwind` key itself.

## Using element as a library

The scaffold and Router are optional. Start with the complete [standalone Vite example](https://github.com/open-element/openelement/tree/main/examples/standalone-vite), which pins the published Alpha18 packages. With Node.js 24 and Git, copy it into a fresh project:

```bash
git clone --depth 1 --filter=blob:none --sparse https://github.com/open-element/openelement.git oe-source
git -C oe-source sparse-checkout set examples/standalone-vite
cp -R oe-source/examples/standalone-vite my-counter
cd my-counter
npm install
npm run build
npm run preview
```

Open the printed URL and click **Count: 0**; it becomes **Count: 1**. This project has no Router dependency. Its `vite.config.js` passes `generatedElementSite` to `element`: the callback matches `counter.tsx` relative to the Vite root and returns `{ tag: 'proof-counter', root: 'shadow' }`. Those values match the `openElement` sidecar. If the mapping is missing or the path does not match, the build can fail to resolve `react/jsx-runtime`; check the callback and its root-relative path.

The compiler exports the generated constructor. `register.js` explicitly calls `customElements.define('proof-counter', Counter)` and `index.html` loads that entry. On connection the element mounts in its shadow root. Disconnecting releases connection resources; reconnecting the same element restores its projection and retained instance state. A new element starts at zero.

For a **local candidate** rather than the published Alpha18 packages, first produce the candidate tarballs in a clean source checkout with `vp run --no-cache --fail-if-no-match --filter @openelement/tools-release pack`. From the copied `my-counter` directory, set `OE_REPO` to that checkout's absolute path and install all three matching tarballs:

```bash
OE_REPO=/absolute/path/to/openelement
OE_VERSION=$(node -p 'require(process.argv[1]).sourceVersion' "$OE_REPO/docs/release/release-state.json")
npm install \
  "$OE_REPO/packages/protocol/openelement-protocol-$OE_VERSION.tgz" \
  "$OE_REPO/packages/element/openelement-element-$OE_VERSION.tgz" \
  "$OE_REPO/packages/compiler/openelement-compiler-$OE_VERSION.tgz"
```

In that candidate, the example's sidecar can instead be `export const openElement = { tag: 'proof-counter', hydrate: 'only', root: 'shadow' };` while retaining the explicit `generatedElementSite` mapping and registration. Run `npm run build` and `npm run preview` again. Alpha18's published example keeps its identity helper; the plain-object form with that mapping is a candidate capability, not a claim about the published package.

The runtime package is `@openelement/element`; `@openelement/compiler` and Vite are build dependencies. Other bundlers can drive the compiler programmatically through `@openelement/compiler` and integrate the output into their own pipeline.
