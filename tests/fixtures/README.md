# Fixture dependencies

Since the B2 manifest conversion each fixture has its own `package.json`;
dependency resolution is the workspace's single root `pnpm-lock.yaml`. There
are no per-fixture Deno locks anymore (the former `fixtures:locks:*` mechanism
retired with the deno.json files).

Eight of the eleven fixtures are pnpm workspace members. Three are excluded on
purpose in `pnpm-workspace.yaml` and are never linked by the workspace, so they
cannot be reached through the canonical
`vp run --no-cache --fail-if-no-match --filter <package name> <task>` form:
`abi-matrix` and `abi-package` are harness-only trees that stage artifacts into
temporary directories outside the repository, and `url-pattern-list-audit` has
its own `npm ci` and audit-signature universe with its own `package-lock`.

Each fixture's `package.json` declares the dependency universe its sources
plus build tasks invoke. `router-native-framework` and `router-request-time`
are behavioral twins in app flow, not in dependencies: both build on
`@openelement/element` + `@openelement/router` + hono, while native pins `lit`
and request-time pins the `@zag-js/*`/`valibot`/`zod` request-time stack.

## Layout

| fixture                   | dependency universe                                                |
| ------------------------- | ------------------------------------------------------------------ |
| `abi-matrix`              | exact-version ABI matrix harness (not a workspace member)          |
| `abi-package`             | component-package staging harness (not a workspace member)         |
| `router-native-framework` | app-flow source fixture: SSR, dynamic routes, islands              |
| `router-request-time`     | request-time rendering source fixture (native app-flow twin)       |
| `router-ui-dogfood`       | UI dogfood (adds `@openelement/ui` subpaths)                       |
| `router-nitro`            | real Nitro node-server + cloudflare_module proof                   |
| `router-static-only`      | static routes only (no dynamic renderIntent, no request-time entry) |
| `site-light-probe`        | compiled light-root rendering acceptance probe                     |
| `third-party-web-components` | third-party custom-element interop qualification                |
| `url-pattern-list-audit`  | lockfile-only provenance/signature audit for the url-pattern-list fork (not a workspace member) |
| `web-component-interop`   | third-party custom-element interop corpus                          |
