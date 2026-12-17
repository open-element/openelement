# router-static-only

Two openElement production builds exercise static delivery at the root and
at a path prefix.

- **root build** — `app/` holds the zero-island app: no route uses
  `renderIntent: { mode: 'dynamic' }`, so the build must not produce a
  request-time server entry or any client runtime. The `.mdx` route pins
  build-time markdown prerendering (#954). `check:zero-island` asserts the
  emitted documents and assets.
- **`/sub/` build** — `app/base-path/` holds the non-root-base delivery app
  (S-C2/S-12). The home and sibling routes exercise base-prefixed assets,
  island catalogues, event replay and trusted-markup navigation. The
  `/sub/light-probe` route exercises compiled light roots (#1148 / ADR-0142),
  CSS assets and semantics, stylesheet lifetime, and delayed activation.
  One HTTP service and Playwright matrix exercise both sets of routes.

```bash
pnpm --dir tests/fixtures/router-static-only run build          # root build
pnpm --dir tests/fixtures/router-static-only run check:zero-island
pnpm --dir tests/fixtures/router-static-only run build:base-path
pnpm --dir tests/fixtures/router-static-only run e2e:browsers --project=chromium            # both sets, Chromium
pnpm --dir tests/fixtures/router-static-only run e2e:browsers   # both sets, all three engines
pnpm --dir tests/fixtures/router-static-only run gate           # typecheck, both builds and full matrix
```

The build output is gitignored. `packages/router/__tests__/static-only-build.test.ts`
rebuilds the fixture, runs `check-zero-island.ts` against its output, and checks
that the same checker rejects mutations.
