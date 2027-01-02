# router-static-only

Two clean-slate Beta 4 production builds exercise static delivery at the root
and at a path prefix.

- **root build** — `app/` holds the zero-island app: plain server-rendered
  routes with no live components, authored browser scripts, or enhanced forms.
  `check:zero-island` asserts that the `dist-public/` documents carry no
  script tags or client asset references, every route island manifest records
  an empty islands list, and the Vite client graph contains only the framework
  loader entries (no per-component island entries or CSS assets).
- **`/sub/` build** — `app/base-path/` holds the non-root-base delivery app.
  The home and sibling routes exercise base-prefixed asset/link delivery,
  light-root Vite CSS declared in the document head, shadow-root DSD templates
  with marked `client/assets/oe-<tag>.css` links, per-route JSON island
  catalogues, opaque native modules with Vite CSS, and trusted-markup
  navigation. The `/sub/light-probe` route exercises light-root in-place
  activation after a delayed interaction upgrade, CSS asset resolution and
  semantics, stylesheet lifetime, and no-JS computed styles. One HTTP service
  (built on `packages/router/src/cli/static-serve.ts` + the publish cache
  manifest) and the Playwright matrix exercise both sets of routes.

```bash
pnpm --dir tests/fixtures/router-static-only run build          # root build
pnpm --dir tests/fixtures/router-static-only run check:zero-island
pnpm --dir tests/fixtures/router-static-only run build:base-path
pnpm --dir tests/fixtures/router-static-only run e2e:browsers --project=chromium
pnpm --dir tests/fixtures/router-static-only run e2e:browsers   # all three engines
pnpm --dir tests/fixtures/router-static-only run gate           # typecheck, both builds and full matrix
```

Build output is gitignored: `dist-public/` (prerendered HTML, client assets,
island manifests, publish manifest), `dist/client/.vite/manifest.json`,
`dist/server/entry.js`, and `dist/server/start.js`.
