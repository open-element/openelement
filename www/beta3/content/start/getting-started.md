---
title: 'Getting started'
lede: 'Create an openElement project, change its first page, use the starter island and build the production output.'
---

## Requirements

Use Node.js 22.12 or newer and npm. The generated project also runs with pnpm, yarn or bun; keep one package manager for installs and scripts.

These commands target the `1.0.0-beta.3` line. The Beta 3 candidate is not yet published to npm, so `npm create @openelement` currently installs the published release; follow that release's notes for the exact version. To try the Beta 3 candidate from source, build the local packages and starter as described in the repository README.

## Create a project

Run these three commands in the directory where you keep projects:

```sh
npm create @openelement my-app
cd my-app
npm run dev
```

The CLI scaffolds the project, installs dependencies and prints the start command. Open the URL from the terminal, usually `http://localhost:5173/`. Before changing anything, visit `/about`, `/api/ping` and an unknown path to see a static page, a JSON response and the styled 404.

## Explore the starter

The generated project has a small, explicit layout:

```sh
app/
  routes/
    index.tsx        # /
    about.tsx        # /about
    404.tsx          # styled page for unmatched paths
    api/ping.ts      # /api/ping, a request-time JSON route
  components/
    my-counter.tsx   # server-rendered island that hydrates on idle
    live-timer.tsx   # client-only timer
  styles/theme.css   # Tailwind theme and design tokens
  layout.tsx         # shared shell for every page
  head.tsx           # site-wide <head> entries
openelement.config.ts
vite.config.ts
public/
tests/
```

Files in `app/routes` map to URLs, and each page module default-exports a page function. `app/components` holds both plain server components and interactive components with an `openElement` sidecar. `app/layout.tsx` is registered automatically and wraps each page; the starter layout receives `currentPath` so navigation can mark the active link. `app/head.tsx` default-exports structured head entries such as `color-scheme`. `openelement.config.ts` holds framework options, while `vite.config.ts` only configures Vite.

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

The development server reloads `/`. Changing `head.title` changes the browser tab title; `description` becomes `<meta name="description">`. No wrapper call is needed: a route module exports its page function directly, and `head` is a plain object.

## Use the starter island

The home page already renders `<my-counter></my-counter>`. `app/components/my-counter.tsx` declares its delivery and state with an `openElement` sidecar and `signal`:

```tsx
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
  return (
    <div class="inline-flex min-h-11 items-center gap-2">
      <button type="button" class="counter-step" aria-label="Decrease count (-)" onClick={() => count.value--}>-</button>
      <span id="count" aria-live="polite">{count.value}</span>
      <button type="button" class="counter-step" aria-label="Increase count (+)" onClick={() => count.value++}>+</button>
    </div>
  );
}
```

Fields decide how the component reaches the browser:

- `root: 'shadow'` uses an open Shadow Root; omit it or use `'light'` to render into the document tree with document styles.
- `hydrate: 'idle'` activates the component when the browser is idle. Other values are `load`, `visible`, `media`, `only` and `none`; omitted, it falls back to the build's `island.upgradeStrategy`, which defaults to `idle`.
- `ssr: true` and `dsd: true` make the server emit a Declarative Shadow DOM template with the initial count, so it is visible before scripts load.
- `styles` lists CSS files relative to the component module; server-rendered shadow components deliver them with the template.
- `signal(0)` stores the count. Places that read `count.value` compile to individual update points, so a click changes only the text, not the whole tree.

The filename `my-counter.tsx` derives the `<my-counter>` tag; no manual registration is needed in a Router app. For contrast, `live-timer.tsx` sets `hydrate: 'only'`, `ssr: false` and `dsd: false`, so it exists only in the browser and imports `styles` on the client. Its `onConnect` callback starts an interval and returns a cleanup.

## Build and preview

Run the type check and tests, then build the production output:

```sh
npm run typecheck
npm test
npm run build
npm start
```

`npm run build` writes two directories: `dist-public/` contains the uploadable public files, and `dist/server/` is the request-time server entry that handles `/api/ping` and form POSTs. Do not upload `dist/server/` as static assets. `npm start` serves the public files and request-time routes; verify it before deploying. A static-only build can be previewed locally with `npx oe start --mode=preview`, which refuses a build that has a request-time server. Before uploading public files, run `npx oe publish --check` to compare `dist-public/` with the publish manifest.

## Next steps

- Follow the [tutorial](/start/tutorial/) to build a quote application with loaders, actions and native form validation.
- Read [Components](/core/components/) for the sidecar fields, signals and lifecycle hooks.
- Read [Routing](/core/routing/) for file routes, dynamic parameters, layouts, API routes and error boundaries.
- Continue with [Styling and DSD](/guides/styling/), [Forms](/guides/forms/) and [Security](/guides/security/) when you need styles, submissions or deployment details.
