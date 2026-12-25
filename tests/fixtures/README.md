# Fixture dependencies

Each fixture has a `package.json`, is a pnpm workspace member, and shares the
root `pnpm-lock.yaml`. Run any fixture task through the canonical
`vp run --no-cache --fail-if-no-match --filter <package name> <task>` form.

Each fixture's `package.json` declares the dependency universe its sources
plus build tasks invoke. `router-native-framework` and `router-request-time`
are behavioral twins in app flow, not in dependencies: both build on
`@openelement/element` + `@openelement/router` + hono, while native pins `lit`
and request-time pins the `@zag-js/*`/`valibot`/`zod` request-time stack.

## Layout

| fixture | dependency universe |
| --- | --- |
| `router-native-framework` | app-flow source fixture: SSR, dynamic routes, islands |
| `router-request-time` | request-time rendering source fixture (native app-flow twin) |
| `router-ui-dogfood` | UI dogfood (adds `@openelement/ui` subpaths) |
| `router-nitro` | real Nitro node-server + cloudflare_module proof |
| `router-static-only` | zero-island SSG and base-path island activation, light-root CSS and assets |
| `third-party-web-components` | third-party custom-element interop qualification |
| `web-component-interop` | third-party custom-element interop corpus |
