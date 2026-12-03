# router-static-only

Minimal openElement app with **only static routes**, built twice. One fixture
package covers two delivery modes (Alpha18 fixtures reducibility S3 merged the
former `router-base-path` package here):

- **root build** — `app/` holds the zero-island app: no route uses
  `renderIntent: { mode: 'dynamic' }`, so the build must not produce a
  request-time server entry or any client runtime. The `.mdx` route pins
  build-time markdown prerendering (#954). `check:zero-island` asserts the
  emitted documents and assets.
- **`/sub/` build** — `app/base-path/` holds the non-root-base delivery app
  (S-C2/S-12): a static page with light-root and DSD shadow sheets, island
  activation, and a trusted-markup route. `vite.base-path.config.ts` builds it
  at `base: '/sub/'`, and `e2e/base-path.spec.ts` asserts the base-prefixed
  URLs, marked links, DSD carriers and three-engine no-JS computed styles over
  real HTTP.

The second build exists because a root build and a non-root base are different
delivery contracts over different app shapes: the zero-island app would fail
its own check the moment the base-path app's islands were part of it.

```bash
pnpm --dir tests/fixtures/router-static-only run build          # root build
pnpm --dir tests/fixtures/router-static-only run check:zero-island
pnpm --dir tests/fixtures/router-static-only run build:base-path
pnpm --dir tests/fixtures/router-static-only run e2e:browsers
pnpm --dir tests/fixtures/router-static-only run gate           # all of the above, in order
```

The build output is gitignored; `packages/router/__tests__/static-only-build.test.ts`
rebuilds the fixture on demand and asserts both zero-island contracts, and
`packages/router/__tests__/v044-delivery/static-only-zero-runtime.test.ts`
imports `check-zero-island.ts` against a rebuild.
