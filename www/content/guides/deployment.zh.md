---
title: '部署与运行时'
lede: '交付经过校验的静态快照、用 oe start 运行请求时路由，或把 WinterCG 处理器挂到边缘与 Hono 宿主。'
---

## 构建产物与发布契约

`oe build` 会在项目目录写出两棵树：

- `dist/` 是构建工作区，保存 Vite 与 SSR 产物、需要时的私有请求时服务端 `dist/server/`，以及 `publish-manifest.json`。
- `dist-public/` 是由构建生成并经过校验的公开快照，包含 HTML 文档、客户端资源、`public/` 文件、错误文档和预渲染页面。只有这个目录应该上传到静态托管或 CDN。

不要发布 `dist/`、`dist/server/`、`.openElement/` 或 `publish-manifest.json`。请求时服务端入口是 `dist/server/index.js`，SSR bundle 与它放在一起；框架把 `server` 视作保留的顶层命名空间，即使有人把它放进了公开目录，静态请求也会拒绝访问。

纯静态构建（没有动态渲染、页面 action 或文件 API 路由）会从输出中移除 `dist/server/`，剩下的就是公开快照。只要存在请求时页面、页面 action 或 API 路由，构建就会保留 `dist/server/index.js`，其默认导出是标准的 WinterCG fetch 处理器：

```ts
export default async function handler(
  request: Request,
  env?: Record<string, unknown>,
  platform?: unknown,
): Promise<Response>;
```

上传公开文件前运行：

```sh
npx oe publish --check
```

该命令会核对 `dist-public/` 是否与 `dist/publish-manifest.json` 中记录的文件清单、大小和 SHA-256 摘要一致，以及记录是否完整、是否属于当前项目。缺失、过期、外来或不完整的快照都会 fail closed 并以非零状态退出；请重新 `oe build`，不要上传未校验目录。

构建前先运行 `oe doctor`，检查 Node 版本下限、包版本一致性、目录约定、可选 peer 与已弃用的 Beta 3 写法；`oe build --diagnostics=json` 会为 CI 写出机器可读的诊断报告；`oe explain <file-or-route>` 可以解释组件的 static/live 判定、生成标签、水合策略以及构建账本中测得的闭包字节数。任何诊断代码都可以在[错误代码](/zh/errors/)中查找。

构建会把静态缓存策略记录进发布清单，`oe start` 与静态 preview 也按同一套值响应：

| 文件类别 | `Cache-Control` |
| --- | --- |
| `client/assets/` 与 `client/islands/` 下的内容哈希客户端资源（以及哈希命名的 view-transition 样式表） | `public, max-age=31536000, immutable` |
| HTML 文档与作者提供的公开文件 | `no-cache` |

当 CDN 或反向代理位于静态托管前面时，请保留这个划分：哈希资源用长期不可变缓存，HTML 与稳定 URL 需要重新校验。切换版本时先上传新的哈希资源，再一起切换 HTML 与服务端入口，避免缓存文档引用缺失或不匹配的分块。

## 静态托管（SSG）

只有预渲染页面的站点：

1. 运行 `oe build`。
2. 运行 `oe publish --check`。
3. 把 `dist-public/` 的内容上传到静态托管（例如 Cloudflare Pages、Netlify、GitHub Pages、带 CDN 的对象存储或 nginx）。

简洁 URL 会映射到目录索引（`/about/` 对应 `about/index.html`），构建也会生成 `404.html`（包括语言副本）。请让宿主在未匹配路径时返回最近的 `404.html` 和 404 状态码。不要配置把未知路径全部回退到 `index.html` 的单页应用回退：它会用 200 掩盖缺失页面，也与框架的 404 契约不一致。

纯静态输出不会经过 `app/middleware.ts` 或请求时内置安全响应头，因此响应头要在宿主层配置：Cloudflare Pages 与 Netlify 支持 `_headers` 文件，nginx、Fastly 或 CDN 规则同理。至少配置你需要的完整策略和响应头，尤其是带 `frame-ancestors` 的 `Content-Security-Policy`、`Strict-Transport-Security`、`X-Content-Type-Options: nosniff`、`Referrer-Policy` 和防嵌入策略。

也可以在构建时给预渲染 HTML 写入 `<meta http-equiv="Content-Security-Policy">`：在 `openElement()` 里设置 `middleware.csp.policy` 即可。`<meta>` 形式无法执行 `frame-ancestors`、`report-uri`、`report-to` 与 `sandbox`，`reportOnly` 也没有对应的 meta 形式，因此这类配置会让构建以 [OE_SSG_CSP_META_UNSUPPORTED](/zh/errors/#OE_SSG_CSP_META_UNSUPPORTED) 失败；`nonce` 在静态输出中会被忽略并给出警告。纯静态部署优先在宿主响应头里配置完整策略；详细信息见[安全](/zh/guides/security/)。

本地验证纯静态构建可以使用：

```sh
npx oe start --mode=preview
```

preview 通过与生产相同的静态派发路径提供经过校验的 `dist-public/`（简洁 URL、404 文档状态、拒绝访问私有 `server`），并保留本地预览参数 `--port <number>`（默认 `4173`）、`--host [host]`（默认 `localhost`）和 `--strictPort`。如果构建包含 `dist/server/index.js`，preview 会拒绝并提示使用 `oe start`。生产 `oe start` 改用环境变量配置监听地址（见下文）。

## 在 Node.js 上使用 oe start

`npm start` 运行 `oe start`（`openelement start` 的短别名），即内置的 Node 生产服务器。它要求 Node.js 22.12 或更新版本，并只提供已经构建好的产物；同一工具链构建出的输出在运行时不导入 Vite，因此 Vite 可以继续只放在开发/构建依赖里。

`oe start` 会：

- 校验 `dist/` 及其发布清单，为静态 GET/HEAD 请求提供 `dist-public/` 文件；
- 当构建包含请求时入口时加载 `dist/server/index.js`，把动态页面、表单 POST 和文件 API 请求派发过去；
- 缺少 `dist/` 时拒绝启动（`Run oe build first`），保持 `dist/server/` 私有，并保留记录的 `Cache-Control` 策略；
- 默认监听 `0.0.0.0`，适合放在容器端口映射或反向代理后面。

`start` 模式通过环境变量配置，不接受 `--port` 或 `--host` 参数（传入会以状态码 2 退出并给出提示）：

| 环境变量 | 默认值 | 含义 |
| --- | --- | --- |
| `OPEN_ELEMENT_PORT` | `4173`（回退到 `PORT`） | 监听端口；非法值会在绑定前失败。 |
| `OPEN_ELEMENT_HOST` | `0.0.0.0` | 绑定主机名；在本地反向代理后面可设为 `127.0.0.1`。 |
| `OPEN_ELEMENT_PUBLIC_ORIGIN` | 未设置 | 浏览器实际使用的裸源（`https://app.example.com`）；严格校验，格式错误时警告并忽略，优先级高于转发头。 |
| `OPEN_ELEMENT_TRUST_PROXY` | 未设置 | 只有精确值 `1` 才信任 `Forwarded`、`X-Forwarded-Proto` 与 `X-Forwarded-Host`；`0` 关闭，其他值警告并忽略。 |

```sh
OPEN_ELEMENT_HOST=127.0.0.1 \
OPEN_ELEMENT_PORT=4173 \
OPEN_ELEMENT_PUBLIC_ORIGIN=https://app.example.com \
OPEN_ELEMENT_TRUST_PROXY=1 \
npm start
```

`--debug` 在启动失败时打印原始堆栈；默认情况下只打印一条可操作的信息和 cause 链。如果构建清单显示 `middleware.corsOrigin` 从未配置，`oe start` 会给出警告，因为生成的内置 CORS 中间件默认只反射 localhost 来源。生产环境需要跨域访问时，在构建前配置 `middleware.corsOrigin`（或内联配置 `middleware.corsOriginModule` 模块）并重新构建。

Node 生产环境受支持的服务端就是 `oe start`。如果确实要把构建好的应用嵌入自己的 Node HTTP 服务器，请导入生成的 WinterCG 处理器并在宿主边界适配：`dist/server/index.js` 的默认导出接受 `(request, env?, platform?) => Promise<Response>`，`dist/server/entry.js` 具名导出 `openElementHandler(request, { env, platform })`，其中已经包含配置的 `middleware.use` 链。用你选用的宿主库把 Node 收到的请求桥接成标准 `Request`，再把返回的 `Response` 写回 HTTP 响应，并确保传给 CSRF 检查的公网源正确（见[安全](/zh/guides/security/)）。`dist/server/index.js` 还具名导出 `isRequestTimePath(pathname)`，用于宿主在派发前判断某个路径名是否可能属于请求时处理。

## WinterCG 与边缘运行时

每个生成的请求时入口和显式 HTTP 应用都暴露同一条公共边界：默认导出接收标准 `Request` 并返回 `Response`（或 `Promise<Response>`），可选携带 `env` 与 `platform`：

```ts
export default function handler(
  request: Request,
  env?: Record<string, unknown>,
  platform?: unknown,
): Response | Promise<Response>;
```

在框架应用里，`env` 与 `platform` 会通过上下文对象传给 loader、action 和 API 路由处理器。部署到边缘运行时（Cloudflare Workers、Deno Deploy、Vercel Edge、Fastly Compute，或 Bun/Node fetch 服务器）时，把构建出的服务端入口与 `dist-public/` 静态资源一起部署。`@openelement/router/http` 在运行时缺少原生 `URLPattern` 时会安装 URLPattern polyfill 边界；已经提供标准 Fetch 与 URLPattern 的运行时无需 shim。

不使用文件路由的应用，可以通过 `@openelement/router/vite/http` 的 `httpApp` 使用显式 HTTP 模式：

```ts
// vite.config.ts
import { httpApp } from '@openelement/router/vite/http';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    httpApp({
      server: 'server.ts',
      stylesheet: 'app/styles.css',
      prerender: ['/'],
    }),
  ],
});
```

`HttpAppOptions` 字段：

| 选项 | 含义 |
| --- | --- |
| `server` | 必填，相对 Vite root 的 HTTP 入口模块路径。默认导出普通 WinterCG 处理器 `(request, env?, platform?) => Response`，或带 `.fetch` 的框架应用对象。该入口不会进入浏览器 bundle，且必须放在 `publicDir` 之外。 |
| `client` | 可选浏览器入口，或一组由 SSR `?url` 导入引用的页面模块。单个字符串会输出为 `/client.js`；数组条目会输出为 `client/assets/` 下的哈希文件，SSR `?url` 导入会解析到这些实际输出 URL。 |
| `stylesheet` | 可选 CSS 入口，构建为 `/style.css`；需要样式的文档（包括无 JavaScript 的文档）都要链接它。 |
| `prerender` | 可选公开 HTML 路径列表（例如 `['/']`）。构建时通过构建后的 GET 处理器渲染并写成静态页面；处理器必须返回 200 HTML、`Cache-Control: public`，且除 `Content-Type` 与 `Cache-Control` 外不能带其他响应头。 |

显式入口通过 `@openelement/router/http` 的 `createRouteMiddleware` 负责 HTTP 派发：

```ts
// server.ts
import { createRouteMiddleware } from '@openelement/router/http';

const routes = createRouteMiddleware([
  {
    path: '/',
    handlers: {
      GET: () =>
        new Response('<!doctype html><title>Hello</title><h1>Hello from an HTTP entry</h1>', {
          headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'public' },
        }),
    },
  },
  {
    path: '/api/hello',
    handlers: { GET: () => Response.json({ message: 'hello' }) },
  },
]);

export default function handler(
  request: Request,
  _env?: Record<string, unknown>,
  _platform?: unknown,
): Promise<Response> {
  return routes(
    request,
    async () =>
      new Response('Not found', {
        status: 404,
        headers: { 'content-type': 'text/plain; charset=utf-8' },
      }),
  );
}
```

`--template=http` 脚手架生成的就是这种结构（由 `--http` 选择 `wintercg`、`hono` 或 `fetch` 入口变体）。它的构建会把预渲染的 `/` 写入 `dist-public/`，把处理器写入 `dist/server/index.js`，可直接交给 `oe start` 或边缘运行时。未匹配路径会 `next()` 交给宿主；匹配到的路由自行处理 405/`Allow`、HEAD 响应体释放和 CSRF 策略。

## Hono 集成

Hono 是 `@openelement/router` 的常规依赖，也是生成框架应用的内部引擎，但公共边界仍是 WinterCG `Request`/`Response`。如果应用直接导入 `hono`，请在应用依赖里声明 `hono`（`--template=http --http=hono` 脚手架会这样做；默认的 `wintercg` 与 `fetch` 模板不导入 Hono）。

`@openelement/router/hono` 子路径导出三个适配器和两个类型：

| 导出 | 签名 | 用途 |
| --- | --- | --- |
| `toFetchHandler` | `(app: FetchApplication) => WinterCgHandler` | 把 Hono 应用（或任何带 `.fetch` 的对象）变成默认 HTTP 入口导出的薄 `(request, env?, platform?) => Promise<Response>` 处理器。 |
| `toHonoHandler` | `(handler: HttpHandler) => Handler` | 把与框架无关的 openElement `HttpHandler` 挂到 Hono 路由；从 Hono 推导 `c.req.raw`、`c.req.param()`、`url` 与 `searchParams`，并保留 HEAD 响应体释放。 |
| `createHonoAdapter` | `(handler: WinterCgHandler) => Promise<Hono>` | 把已有 WinterCG 处理器 `(request, env, platform) => Promise<Response>` 包装进 Hono 应用；`app.all('*')` 把每个方法和路径委托给它，并转发 `env` 与宿主执行上下文。 |
| `FetchApplication` | 接口 | 暴露 `fetch(request, env?, platform?)` 的框架应用对象。 |
| `WinterCgHandler` | 类型 | `(request: Request, env?: Record<string, unknown>, platform?: unknown) => Promise<Response>`。 |

通过普通 fetch 门面导出 Hono 应用：

```ts
// server.ts
import { Hono } from 'hono';
import { toFetchHandler } from '@openelement/router/hono';

const app = new Hono();
app.get('/api/hello', (c) => c.json({ message: 'hello' }));
app.notFound((c) => c.text('Not found', 404));

export default toFetchHandler(app);
```

把 OpenElement 中立的路由处理器挂到 Hono：

```ts
// server.ts
import { Hono } from 'hono';
import { toHonoHandler } from '@openelement/router/hono';
import type { HttpHandler } from '@openelement/router/http';

const status: HttpHandler = () => Response.json({ ok: true });

const app = new Hono();
app.get('/health', toHonoHandler(status));
export default toFetchHandler(app);
```

把生成的框架处理器包进自己的 Hono 应用（需要构建产出了请求时输出）：

```ts
// hono-entry.ts
import { createHonoAdapter } from '@openelement/router/hono';
import { openElementHandler } from './dist/server/entry.js';

export default await createHonoAdapter((request, env, platform) =>
  openElementHandler(request, { env, platform }),
);
```

如果无法解析 `hono`，适配器会抛出可分类的 `OpenElementError`，错误码 [OE_ADAPTER_HONO_MISSING](/zh/errors/#OE_ADAPTER_HONO_MISSING) 并给出重装提示；如果依赖能解析但在加载时抛错，则报 [OE_ADAPTER_HONO_LOAD_FAILED](/zh/errors/#OE_ADAPTER_HONO_LOAD_FAILED)。两者都会把原始失败保留在 `cause` 上。

## 缓存、反向代理与部署检查清单

上线前按这张清单检查：

- **校验快照：** 先运行 `oe doctor`，再运行 `oe build` 与 `npx oe publish --check`；只上传 `dist-public/`，有请求时路由或 action 时把 `dist/server/` 私有部署。
- **检查并记录组件：** 用 `oe explain <file-or-route>` 确认组件的 static/live 判定、生成标签、根模式、水合策略与测得的闭包字节数；用 `oe cem --out custom-elements.json` 为 live 组件生成标准 Custom Elements Manifest。任何诊断代码都可以在[错误代码](/zh/errors/)中查找。
- **保持缓存划分：** 哈希命名的 `/client/assets/*` 与 `/client/islands/*` 文件缓存一年不可变；HTML 与稳定公开文件是 `no-cache`。不要把 HTML 的 TTL 设成与哈希资源一样长。
- **一起部署 HTML 与服务端：** 新 HTML 可能引用新的哈希分块和匹配的 `dist/server/entry.js`；先上传资源，再切换文档与服务端，并在回滚窗口内保留上一代产物供已打开的标签页使用。
- **在可信代理处终止 TLS：** 设置 `OPEN_ELEMENT_HOST=127.0.0.1`，让代理监听公网接口，并配置 `OPEN_ELEMENT_PUBLIC_ORIGIN`（优先）或仅在代理是访问该端口的唯一路径时设置 `OPEN_ELEMENT_TRUST_PROXY=1`。绝不要在可直接访问的端口上开启代理信任。
- **显式配置 CORS 与 CSRF：** 跨域浏览器 API 访问要设置 `middleware.corsOrigin`（或 `corsOriginModule`），避免 `oe start` 警告以及内置 CORS 中间件回退到仅 localhost 反射；`csrf.allowedOrigins` 只加入明确信任的合作方。
- **在服务层配置安全响应头：** 请求时响应会带 11 个内置响应头和可选 CSP；静态文件需要宿主层 `_headers`/nginx 规则，尤其是带 `frame-ancestors` 的 `Content-Security-Policy`、HSTS 和防嵌入策略。
- **限制上传与 action：** 页面 action 接受上限 10 MiB 的请求体，超出返回 413；更大的上传放进带明确上限与流式处理的 API 路由。
- **健康检查与日志：** 暴露轻量的静态或 API 健康路径，监控进程输出（CLI 会打印可操作的启动与请求错误），启动失败诊断时可加 `--debug` 查看原始堆栈。
- **错误文档与 404：** 让 `404.html` 作为 404 响应处理，不要做单页应用回退，也不要把未知路径重写到 `index.html`。

来源策略细节见[安全](/zh/guides/security/)，全部 CLI 参数与配置选项见 [CLI、配置与测试](/zh/guides/cli-and-config/)，部署中包含 Lit 或独立组件时见[Lit 与独立互操作](/zh/guides/interop/)，架构取舍见[与其他框架对比](/zh/guides/compare/)，常见部署问题见 [FAQ](/zh/guides/faq/)。
