---
title: 'CLI, configuration and testing'
lede: 'The complete oe command reference, where framework options live, scaffolder flags and a practical testing playbook.'
---

## The oe CLI

The `@openelement/router` package ships two bin names, `openelement` and `oe`, pointing at the same CLI entry with identical behavior. Generated projects invoke `oe` through their package scripts (`dev`, `build`, `start`). Every command checks the Node.js floor first: Node.js 22.12 or newer is required, and an older host exits 1 with an actionable message before doing any work.

Run commands from the application directory.

### Commands and flags

| Command | Supported flags | Behavior |
| --- | --- | --- |
| `oe dev` | `--port <number>` (default `5173`), `--host [host]` (bare flag listens on all addresses), `--strictPort`, `--open [path]`, `--debug`, `--help` / `-h` | Starts the Vite dev server with SSR and HMR for the app in the current directory. It loads the project's `vite.config.ts` (which registers `openElement()`) and uses Vite's own URL banner. Unknown flags fail with status 1 and name the supported flags. `--open` opens the browser; `--debug` prints a raw stack on failure. Vite must be installed (it is a dev dependency in the starter). |
| `oe build` | `--diagnostics=json`, `--diagnostics-file=<path>` | Runs the production build: route/island scan, client bundle and SSR/SSG phases. Writes the build workspace to `dist/` (including `dist/server/` when a request-time entry is needed and `publish-manifest.json`) and the verified public snapshot to `dist-public/`. Exit code 0 on success, 1 on failure. |
| `oe start` | `--mode=start` (default), `--mode=preview` (or `--mode preview`), `--debug`, `--help` / `-h` | Verifies and serves the built output. Default `start` mode serves `dist-public/` plus request-time routes from `dist/server/index.js` using the `node:http` fetch server; it needs no Vite runtime. `--mode=preview` serves a purely static build locally and refuses a build that contains `dist/server/index.js`. Both modes exit 1 when `dist/` is missing. |
| `oe publish --check` | `--check` (required; no other arguments) | Verifies `dist-public/` against `dist/publish-manifest.json` and prints the verified file count. Any other usage prints `Usage: oe publish --check` and exits 2; a verification failure prints the error and exits 1. |
| `oe version` | `--version`, `-v` | Prints the installed `@openelement/router` version. Also available as `oe --version` / `oe -v`. |
| `oe help` | `--help`, `-h` | Prints the top-level usage. Also available as `oe --help` / `oe -h`. |

`oe build --diagnostics=json` writes one JSON diagnostics report line to stderr when the build produced any diagnostics (warnings or a failure); `--diagnostics-file=<path>` writes the same report document to a file. Both channels can be combined, and a build with nothing to report writes nothing. `--diagnostics` requires `=json`, and an unsupported value fails the build with a usage error. `--publish-partial` is an internal pipeline flag used by composed site builds; application builds should not pass it.

### Start and preview modes

`oe start` reads its listen address from the environment and rejects `--port` and `--host` flags (exit status 2 with a hint pointing to the environment variables or `--mode=preview`):

- `OPEN_ELEMENT_PORT` (falls back to `PORT`, default `4173`).
- `OPEN_ELEMENT_HOST` (default `0.0.0.0` for production `start`; preview defaults to `localhost`).
- `OPEN_ELEMENT_PUBLIC_ORIGIN` and `OPEN_ELEMENT_TRUST_PROXY` configure the request origin policy (see [Security](/guides/security/)).

`oe start --mode=preview` keeps the local preview ergonomics: `--port <number>` (default `4173`), `--host [host]`, `--strictPort` (exit if the port is busy instead of probing upward), with a loopback-only default bind. Unrecognized preview flags are reported as ignored. Both modes accept `--debug` for a raw stack on failure. Bind errors (`EADDRINUSE`, `EACCES`) are reported as one actionable line.

```sh
oe dev --port 5174
oe build --diagnostics=json --diagnostics-file=oe-diagnostics.json
oe start
OPEN_ELEMENT_PORT=8080 OPEN_ELEMENT_HOST=127.0.0.1 oe start
oe start --mode=preview --port 4173 --strictPort
oe publish --check
oe version
```

## vite.config.ts versus openelement.config.ts

Framework options have exactly one home. `vite.config.ts` registers the plugin list from `@openelement/router/vite`; the optional `openelement.config.ts` default-exports a configuration object typed with `OpenElementUserConfig` from `@openelement/router`. Passing inline framework options to `openElement()` while a non-empty `openelement.config.ts` exists is a hard build error (`CONFIG_CONFLICT`); unknown config keys fail closed with `CONFIG_UNKNOWN_KEY`, and wrong value types fail with `CONFIG_INVALID`.

The starter's `vite.config.ts` keeps Vite settings and registers the plugin:

```ts
// vite.config.ts
import { openElement } from '@openelement/router/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  base: '/',
  plugins: [...openElement()],
});
```

Its `openelement.config.ts` holds the framework options:

```ts
// openelement.config.ts
import type { OpenElementUserConfig } from '@openelement/router';

export default {
  tailwind: { theme: ['app/styles/theme.css'] },
  head: {
    title: 'openElement starter',
    description: 'Start with a prerendered page and add interactivity with islands.',
    favicon: '/openelement-mark.svg',
  },
} satisfies OpenElementUserConfig;
```

`openelement.config.ts` is optional. Without the file, pass framework options directly to `openElement({ ... })`. With the file, call `openElement()` with no arguments. The table compares where each option is accepted:

| Concern | Inline `openElement({ ... })` | `openelement.config.ts` (`OpenElementUserConfig`) |
| --- | --- | --- |
| Source roots | `routesDir?`, `islandsDir?` | `dirs?: { routes?, islands?, components? }`; conventions (`styles/tokens.css`, `layout.tsx`, `head.tsx`) follow the shared base of the configured roots. |
| Layout | `layout?` (`false \| 'default' \| { tagName, import, props? }`), `layouts?` | `layout?: false \| { import, props? }` (the layout tag name is derived from the import basename). No `layouts` key. |
| Component packages | `packageIslands?: string[] \| 'auto' \| 'manual'` | Same `packageIslands` option. |
| Document head (structured) | `head?: OpenElementHeadConfig` (`title`, `description`, `lang`, `favicon`, `ogImage`, `stylesheets`, `scripts`) | Same `head` shape and keys. Structural entries (`meta`, `link`, `style`) live in `app/head.tsx`. |
| Token stylesheet | Not an inline option | `styles?: { tokens?: string }` (defaults to `app/styles/tokens.css`). |
| i18n | `i18n?: { locales: string[]; defaultLocale?: string }` | `i18n?: { locales: string[]; defaultLocale: string }` (both fields). |
| Tailwind | `tailwind?: boolean \| { theme?: string[] }` | Same `tailwind` option. |
| Renderer | `renderer?: 'native'` (the only supported value; omit it) | Same, optional. |
| View transitions | `viewTransition?: boolean` | Same `viewTransition` option. |
| Speculation rules | `speculation?: boolean \| 'headers' \| { prerender?, prefetch?, exclude?, eagerness? }` | `speculation?: boolean \| 'headers'` only. |
| Build output | `build?: { outDir?: string; manifestBudget?: { islandKB?, totalJsKB?, pageKB? } }` | `build?: { manifestBudget?: Record<string, number> }` only. |
| Middleware | `middleware?: { cors?, corsOrigin?, corsOriginModule?, requestId?, logger?, securityHeaders?, csp?: { policy?, nonce?, reportOnly? }, use? }` | `middleware?: { corsOrigin?: string \| string[] }` only. |
| CSRF | `csrf?: false \| { allowedOrigins?: readonly string[] }` | Not accepted; configure `csrf` inline (and keep all framework options there). |
| Build extras | `budgets?`, `ledger?`, `adapters?`, `criticalAssets?`, `ssg?: { dynamicRouteFailure?: 'fail' \| 'warn' }`, `ssr?: { noExternal? }`, `island?: { upgradeStrategy? }` | Not accepted. |

When `openelement.config.ts` exists but has no entries, inline options are still accepted; as soon as it carries an option, move every framework option into the file and call `openElement()` empty. The old inline `html` key is rejected by `openElement()`; use `head` or the `app/head.tsx` convention instead. Defaults owned by file conventions are: design tokens at `app/styles/tokens.css` (included in the document head unless listed in `tailwind.theme`), layout at `app/layout.tsx`, structural head at `app/head.tsx`, and site title from `package.json`'s `name`.

`head.scripts` accepts structured external script descriptors only:

```ts
// openelement.config.ts (head.scripts excerpt)
export default {
  head: {
    scripts: [
      { src: '/theme-init.js', injectsIslands: false },
      { src: '/vendor.js', defer: true, crossOrigin: 'anonymous', integrity: 'sha384-...' },
    ],
  },
} satisfies OpenElementUserConfig;
```

Each entry supports `src` (required), `defer`, `crossOrigin` (`anonymous` or `use-credentials`), `integrity` and `injectsIslands` (defaults `true`; set `false` for static chrome scripts that never create custom elements so zero-island pages stay zero-JS). Inline script code is not accepted in `head.scripts`; use a file in `public/` or `app/head.tsx` for structural head content.

## @openelement/create CLI flags

The scaffolder is published as `@openelement/create` with bins `openelement-create` and `create-openelement`. `npm create @openelement <project-name>` resolves the scope alias to it. The verified runner spellings are:

```sh
npm create @openelement my-app
npx @openelement/create my-app --no-install
pnpm dlx --package=@openelement/create openelement-create my-app
```

The CLI runs without prompts and supports these flags:

| Flag | Default | Meaning |
| --- | --- | --- |
| `<project-name>` (positional) | required for `showcase` and `http`; `my-docs` for `oros` | Target directory: a new directory, an existing empty directory, or `.` for the current directory (which must also be empty). Names must be lowercase npm package names (up to 214 characters, no `/`, `\`, `..` or drive prefixes). A non-empty target is refused and lists the conflicting entries. |
| `-t, --template <name>`, `--template=<name>` | `showcase` | `showcase`, `http` or `oros`. |
| `--http <mode>`, `--http=<mode>` | `wintercg` | HTTP server entry mode for the `http` template: `wintercg`, `hono` or `fetch`. Implies `--template http`; a bare `--http` selects `wintercg`. Cannot be combined with `--template showcase` or `--template oros`; an unknown mode fails before any files are written. |
| `--install` / `--no-install` | install | Install dependencies after scaffolding. The manager is the wrapper that invoked the CLI, or otherwise the first of `pnpm`, `npm`, `yarn`, `bun` on `PATH`. There is no `--pm` flag; choose the manager by invoking the CLI through it, or skip installation and use the manager-specific install command printed in the handoff box. |
| `--start` | off | Start the dev server after a successful install. Conflicts with `--no-install`. |
| `--git` / `--no-git` | `git init` | Initialize a git repository when the target is outside an existing repository and `.gitignore` was written. Skips with a note inside an existing checkout. |
| `-h, --help` | — | Print usage. |
| `-v, --version` | — | Print the generator version. |

`--help` and `--version` work even on an unsupported Node host. Otherwise the host floor is enforced before parsing/writing: the CLI requires Node.js 22.12 or newer, and selecting `oros` requires Node.js 22.18 or newer. `--install` and `--no-install` are mutually exclusive (same for `--git`/`--no-git`).

### Templates

| Template | Files and behavior |
| --- | --- |
| `showcase` (default) | 21 files: `.gitignore`, `.node-version` (`22.12.0`), `AGENTS.md`, `README.md`, `package.json`, `tsconfig.json`, `vite.config.ts`, `openelement.config.ts`, `app/styles/theme.css`, `app/head.tsx`, `app/layout.tsx`, `app/routes/{index,about,404}.tsx`, `app/routes/api/ping.ts`, `app/components/{my-counter,live-timer}.tsx` with their `.css` files, `public/openelement-mark.svg`, and `tests/ping.test.ts`. Scripts: `dev`, `build`, `start`, `test`, `typecheck`, `lint`, `fmt`. |
| `http` | 12 files: `.gitignore`, `.node-version` (`22.12.0`), `README.md`, `AGENTS.md`, `package.json`, `tsconfig.json`, `vite.config.ts`, `render.ts`, `page.ts`, `public/app.css`, `tests/render.test.ts`, and `server.ts`. Only `server.ts` and `package.json` differ by `--http`: `wintercg` uses `createRouteMiddleware` from `@openelement/router/http` with a lean `fetchHandler(request)` default export; `fetch` uses the same middleware plus an async three-argument `(request, env?, platform?)` handler; `hono` exports a Hono app directly and is the only mode that imports `hono` and declares it as a direct dependency. Build uses `httpApp({ server: 'server.ts', prerender: ['/'] })`, writing the prerendered page to `dist-public/` and the server entry to `dist/server/index.js`. |
| `oros` | A documentation site starter built on `@openelement/oros >=0.2.2` (the only package it declares, in `devDependencies`). Node.js 22.18+ required; `.node-version` pins `22.18.0`. Scripts: `dev`, `build`, `preview`, `manual` (run the Oros CLI). Scaffolds `docs/index.md`, `docs/guide.md`, `docs/api.md` and Chinese counterparts under `docs/zh/`, plus `oros.config.mjs` (`title`, `base`, `search`). Edit `docs/index.md` or `docs/zh/index.md` and configure `oros.config.mjs` for title, base path and search. |

## Testing patterns

The starter's `test` script is `node --experimental-strip-types --test` on Node.js 22.12 and newer. The flag strips TypeScript types but does **not** transform JSX, so files Node executes directly under this runner should be `.ts` or `.mjs`; keep JSX pages out of direct Node imports and test their logic, built output or browser behavior instead.

### Pages, loaders and actions

- Put shared calculation, parsing and validation in plain `.ts` modules (like the tutorial's `app/quote.ts`) and test those directly with `node:test` and `node:assert/strict`.
- API routes written in `.ts` can be imported and called directly; the starter's `tests/ping.test.ts` does this:

```ts
// tests/ping.test.ts
import assert from 'node:assert/strict';
import { test } from 'node:test';
import ping from '../app/routes/api/ping.ts';

test('GET /api/ping returns the JSON health response', async () => {
  const response = ping();
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^application\/json(?:;|$)/i);
  assert.deepEqual(await response.json(), {
    pong: true,
    framework: 'openElement',
    route: '/api/ping',
  });
});
```

- For request-time pages, loaders and actions, test the built server handler after `oe build`. The default export of `dist/server/index.js` is the WinterCG handler; use a `.mjs` test so TypeScript does not need a declaration for the generated file. Remember a scripted action request must satisfy the CSRF origin check by sending a matching `Origin` header:

```js
// tests/edit.integration.test.mjs — run `npm run build` first
import assert from 'node:assert/strict';
import { test } from 'node:test';
import handler from '../dist/server/index.js';

const origin = 'https://app.example';
const call = (request) =>
  typeof handler === 'function' ? handler(request) : handler.fetch(request);

test('invalid quantity returns 422 and preserves input', async () => {
  const response = await call(
    new Request(`${origin}/edit`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ quantity: '0' }),
    }),
  );
  assert.equal(response.status, 422);
  const html = await response.text();
  assert.match(html, /Quantity must be/);
  assert.match(html, /value="0"/);
});

test('valid quantity returns a 303 PRG redirect', async () => {
  const response = await call(
    new Request(`${origin}/edit`, {
      method: 'POST',
      headers: { origin, 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ quantity: '2' }),
    }),
  );
  assert.equal(response.status, 303);
  assert.equal(response.headers.get('location'), '/edit?total=50');
});
```

For static output, read the generated HTML directly with `node:fs` and assert its content, for example that `dist-public/about/index.html` contains the page text and does not reference `/client/islands/` scripts. Dynamic GET responses can be checked through the same built handler (`await call(new Request('https://app.example/edit?total=50'))`).

### Testing with JavaScript disabled and verifying custom elements

Browser automation with JavaScript disabled validates the true no-JS contract: the server HTML and DSD are visible, native forms submit, and no script is needed. If you add Playwright to the project, a minimal test looks like this:

```ts
// tests/guestbook.browser.spec.ts (Playwright)
import { test, expect } from '@playwright/test';

test('native form and DSD work without JavaScript', async ({ browser }) => {
  const context = await browser.newContext({
    javaScriptEnabled: false,
    baseURL: 'http://127.0.0.1:4173',
  });
  const page = await context.newPage();
  await page.goto('/edit');
  await expect(page.getByLabel('Quantity (1 to 3)')).toBeVisible();
  await expect(page.locator('quote-estimator').locator('output')).toContainText('$25');
  await page.getByLabel('Quantity (1 to 3)').fill('2');
  await page.getByRole('button', { name: 'Calculate quote' }).click();
  await expect(page).toHaveURL(/\/edit\?total=50$/);
  await context.close();
});
```

Playwright locators pierce open shadow roots, so `quote-estimator output` and the label inside the page are found; closed roots intentionally hide `shadowRoot` from script. DSD content is real DOM in the shadow tree, so it is visible before hydration.

With JavaScript enabled, verify registration, hydration and reactive updates on the custom element itself:

```ts
// tests/island.browser.spec.ts (Playwright)
import { test, expect } from '@playwright/test';

test('island hydrates and updates its DSD content', async ({ page }) => {
  await page.goto('/');
  await page.waitForFunction(() => customElements.get('quote-estimator') !== undefined);
  const estimator = page.locator('quote-estimator');
  await expect(estimator.locator('output')).toContainText('1 × 25 = $25');
  await estimator.getByRole('button', { name: 'Increase quantity' }).click();
  await expect(estimator.locator('output')).toContainText('2 × 25 = $50');
});
```

You can also assert the server rendered DSD markup without a browser: read `dist-public/index.html` and check for `<template shadowrootmode="open">` (or `"closed"`) and the expected initial text. Test custom element registration by checking `customElements.get('my-counter')`, and call `customElements.whenDefined('my-counter')` when a test must wait for a deferred island chunk. For the closed root mode, assert visual output and `::part()` styling instead of reading `element.shadowRoot` (which is `null` by design). Run the production build (`npm run build && npm start`) for the browser tests so they exercise the same deployable artifacts you will ship.
