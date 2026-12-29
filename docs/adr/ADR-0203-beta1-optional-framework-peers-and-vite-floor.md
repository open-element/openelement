# ADR-0203: Optional Element/Compiler peers, built-in dev server and the Vite 8.1.7 floor

> **PARTIALLY SUPERSEDED（Beta 3，2026-12-27）**：Compiler/Element 可选 peer
> 部分已被 [ADR-0205](./ADR-0205-beta3-three-package-topology.md) 取代；
> 内置 dev listener 与 Vite floor 继续有效。
>
> **Vite optional peer amendment（2026-12-29）**：Router 的 Vite floor
> `>=8.1.7` 继续有效，但 Router 不再需要 Vite 作为运行时依赖。
> `@openelement/router` 将 Vite 声明回 **optional peer**（`peerDependencies`
> `>=8.1.7` + `peerDependenciesMeta.vite.optional = true`，并保留在
> `devDependencies` 供 monorepo 开发测试）：`oe dev`/`oe build` 和 TS
> app-config 加载在项目拥有 Vite 时使用它，而生产启动 `oe start` 不再执行
> `openelement.config.ts` 或 `import('vite')`。`oe build` 在
> `publish-manifest.json` 中记录布尔字段 `corsOriginConfigured`（由构建期
> 已解析的 `middleware.corsOrigin !== undefined` 得出），`oe start` 优先读取
> 该字段决定是否输出 `middleware.corsOrigin` 告警；只有旧 manifest 缺少该字段
> 时才做尽力而为的兼容检查，运行时缺少 Vite 也不崩溃。打包策略只在包没有显式
> runtime dependency 时才把 optional peer 从 `dependencies` 中裁掉，因此打包后的
> Router manifest 中 Vite 位于 optional peer 而非 `dependencies`；Compiler 的
> Vite 仍按构建期 optional peer 处理。下方 "Vite floor" 的历史措辞（把 Router
> 与 Compiler 一并称为 optional peer）继续有效。

- Status: ACCEPTED
- Date: 2026-12-22

## Decision — optional framework peers

Packaged `@openelement/router` lists `@openelement/element` and
`@openelement/compiler` in `peerDependencies` with
`peerDependenciesMeta.<name>.optional = true`, and does not list them in
`dependencies`. Generic HTTP and Lit applications use Route Mode or the explicit
`@openelement/router/vite/http` entry with Protocol, Router (which brings
Hono) and Vite only, and must not need to install or load the Native compiler
or Element. The Native
`/vite` plugin path still requires both peers; the Router build reports the
existing missing-peer diagnostic when they are absent.

The `@openelement/create` starter adds `@openelement/compiler` to its generated
`devDependencies` beside the existing framework dependencies. Existing Native
applications must add Compiler before upgrading. Hono is a regular dependency
of `@openelement/router` (`5.0.0` in the workspace manifest, `>=5.0.0` in the
packed manifest, derived from the workspace resolution), not an optional peer:
the generated Framework Mode runtime composes on Hono internally behind its
WinterCG facade, and the documented explicit HTTP examples use Hono as a
replaceable internal engine. Hono is not part of the core public contract
(only the opt-in `@openelement/router/hono` adapter subpath carries Hono
types): the public boundary stays WinterCG `Request`/`Response`. The default export of
`httpApp` is a plain `(request, env?, platform?) => Response` handler (for a
Hono app, `toFetchHandler(app)` from `@openelement/router/hono`);
`createPageHandler` returns the framework-neutral `HttpHandler`; a framework
app object with `.fetch` may be exported directly as an escape hatch.
`@openelement/router/hono` also provides `toHonoHandler(handler)` for mounting
an OpenElement handler on a Hono route and keeps `createHonoAdapter(handler)`
for wrapping a plain WinterCG handler in a host Hono app. The `hono`
optional-peer entry and its `peerDependenciesMeta` are removed; applications
that import `hono` directly declare it in their own dependencies.

## Decision — built-in development listener

`@hono/vite-dev-server` is removed from Router's dependencies, peers,
`peerDependenciesMeta`, starter templates, workspace overrides and lockfile.
The built-in development listener (`packages/router/src/vite/dev-server.ts`,
using the same `fetchListener` and streaming/abort handling as Node serving)
loads the live route entry through Vite's module graph and dispatches
`openElementHandler` directly for Native applications; the HTTP entry passes its
application default export directly — a plain WinterCG handler or a `.fetch`
framework app, called as `(request, env, platform)` — with the process
environment as `env`. The generated Native request-time entry default-exports
the same standard `(request, env?, platform?) => Response` fetch handler, so
dev, Node/start and Nitro all use one callable contract. Vite's own asset
handling and HMR remain in front of the listener.

The dev-only `GeneratedApp.devFetch` field on
`@openelement/router/server-runtime` and the generated `openElementDevFetch`
export are removed. `GeneratedApp.handler` / `openElementHandler` is the handler
shared by dev, Node and Nitro paths. Consumers that imported the dev-only bridge
must use `handler` or `openElementHandler` instead.

## Decision — Vite floor

Router and Compiler require Vite `>=8.1.7` (previously `>=8.0.0`) as an optional
peer; the workspace root and starter pin `8.1.7`. The dependency check requires
exactly one resolved `vite@8.1.7` in the lockfile and keeps rejecting retired
bundlers and second first-party bundler orchestration. The floor matches the
public Vite APIs the adapters use; older 8.0.x installations are not supported.

## Consequences

- Install and pack checks must prove both sets: without Element/Compiler for
  Route Mode and `/vite/http`, and with both peers for Native Framework Mode and
  `@openelement/router/vite`. The published consumer qualification must include
  Compiler wherever it exercises the `/vite` entry.
- The scaffolded Native starter and existing Native applications declare the
  Compiler they need; generic HTTP/Lit apps do not. Rollback restores the
  manifest fields, starter template/lockfile, dev listener and exports together;
  a mixed Router/Element/Compiler/Protocol version set is outside the minimums in
  [ADR-0199](./ADR-0199-published-minimums.md).
- Removing the Hono dev-server package removes a dev-only bridge and its
  pin/override maintenance. Hono is installed as a regular Router dependency
  instead of an optional peer: the generated runtime and the documented
  explicit HTTP examples use it internally, while the public HTTP boundary
  stays WinterCG and `@openelement/router/http` stays framework-free.
  `@openelement/router/hono` remains the thin adapter subpath. Nitro and Node
  serving are unchanged.
- `GeneratedApp` consumers have one fewer dev-only member; `handler` and
  `openElementHandler` remain the supported interfaces.
