---
title: '路由与数据'
lede: '文件路径决定 URL，具名导出决定数据与渲染方式：路由、loader、action、布局、API 与错误边界。'
---

## 文件路由

`app/routes` 下的文件就是路由。路径里的方括号表示参数，下划线开头的文件有特殊含义：

| 文件 | URL 或作用 |
| --- | --- |
| `app/routes/index.tsx` | `/` |
| `app/routes/posts/[id].tsx` | `/posts/:id`，`params.id` 为路径段 |
| `app/routes/docs/[...path].tsx` | `/docs/...`，`params.path` 匹配剩余路径 |
| `app/routes/api/ping.ts` | API 路由，见下文 |
| `app/routes/_layout.tsx` | 包裹所在目录子树的布局 |
| `app/routes/**/_error.tsx` | 最近的错误边界 |

静态段优先于参数段，参数段优先于通配段。页面与 API 声明同一路径，或同一路径同时存在 `.tsx` 与 `.ts` 时，构建会以 `OE-ROUTE-006` 失败，而不是按文件系统顺序猜测。其他下划线开头的文件是私有模块，不参与路由；历史命名 `_app`、`_404`、`_500`、`_middleware` 会触发 `OE-MIGRATE-001` 并给出替代写法。

## 静态与请求时渲染

路由默认是静态的：构建时执行一次 `loader`，把结果渲染成 HTML 写入输出目录。需要每次请求都重新计算时，导出 `render = 'dynamic'`：

`render` 必须在路由模块内本地声明（`export const render = 'dynamic'` 或 `'static'`）；从其他模块 re-export（含 `export { render as render } from './mode'` 等别名形式）会让构建报带文件位置的 `OE-ROUTE-010`。`head` 仍可从其他模块 re-export；`export *` 不会被解析为 `render` 声明。

```tsx
// app/routes/posts/[id].tsx
import type { LoaderContext, PageProps } from '@openelement/router';

export function staticPaths() {
  return [{ id: 'one' }, { id: 'two' }];
}

export function loader({ params }: LoaderContext) {
  return { id: params.id, title: `文章 ${params.id}` };
}

export default function Post({ data }: PageProps<typeof loader>) {
  return <main><h1>{data.title}</h1></main>;
}
```

带参数的路由默认是静态路由，必须导出 `staticPaths()` 返回参数对象数组，为每个参数生成一个页面；缺少时构建报 `OE-ROUTE-007`，返回重复参数集报 `OE-ROUTE-008`。如果参数空间无法在构建时枚举，改成请求时路由：

```tsx
export const render = 'dynamic';
export const head = { title: '文章' };
```

此时删掉 `staticPaths`，`loader` 会对每次 GET 执行。`loader` 可以 `return redirect(...)` / `throw redirect(...)`，或 `throw notFound(...)` 来短路渲染。GET loader 返回原始 `301`/`302`/`303`/`307`/`308` `Response` 时也会短路，并经过与 `redirect()` 相同的 `Location` 安全校验；其他返回的 `Response` 不会短路，而是作为 loader 数据传给页面。静态路由仍可以导出 `action`：GET 在构建时生成，POST 在请求时由服务端处理，因此需要表单提交时部署必须保留 `dist/server/` 或自己的请求时入口。

## loader、action 与 PageProps

服务端路由上下文包含 `request`、`url`、`params`、`searchParams`、`env`、`platform`、`locale` 和可写的 `responseHeaders`；action 额外拿到 `formData`。类型从 Router 根入口导入：

`url` 与 `request.url` 都是公开请求 URL（包含配置的 Vite `base`）；路由匹配和 `params` 仍保持路由相对路径。例如在 `base: '/shop/'` 下，`/shop/items/42` 匹配 `/items/:id`，loader 看到的 `url.pathname === '/shop/items/42'`。

```tsx
import type { LoaderContext } from '@openelement/router';

export function loader({ params, searchParams }: LoaderContext) {
  return { id: params.id, view: searchParams.get('view') ?? 'full' };
}
```

页面函数从 `PageProps` 读取四个字段：`data`（loader 返回值）、`actionData`（失败 action 返回的数据）、`params` 和 `locale`。泛型通常不用手写，写成 `PageProps<typeof loader>` 或 `PageProps<typeof loader, typeof action>`，`data` 和 `actionData` 会从函数返回值推导。`action` 与 `actions` 不能同时导出，否则报 `OE-ROUTE-002`；具名 action 和表单细节见[表单](/zh/guides/forms/)。

## 布局与 head

`app/layout.tsx` 是所有页面共用的外壳，由框架自动注册。起步模板把它写成带 `currentPath` 属性的元素，用 `<slot>` 投影页面内容，因此导航高亮能跟随当前路由。如果页面树里还需要分区包裹，在对应目录放 `_layout.tsx`，默认导出接收 `children` 的函数：

```tsx
// app/routes/posts/_layout.tsx
export default function PostsLayout({ children }: { children: string }) {
  return <section>{children}</section>;
}
```

布局可以导出 `middleware`，但它只会被包含进子树中请求时页面的处理器（页面需导出 `render = 'dynamic'`），不会作用于作为静态文件提供的页面。布局自身抛错时由上一级 `_error.tsx` 处理，同目录的错误边界不会接住失败布局。`app/layout.tsx` 是约定文件，删除时框架会使用内置文档外壳。

页面用 `head` 声明文档元数据。它可以是静态对象，也可以是接收 `params`、`locale` 的函数，返回同样的 `PageHead`：

```tsx
export const head = {
  title: '关于',
  description: '介绍这个站点。',
  meta: [{ property: 'og:title', content: '关于' }],
};
```

动态页面的 `head` 也可以写成接收页面上下文（`params`、`locale`、`data`、`actionData`、`request`、`route`、`meta`）、返回同样对象的函数。`PageHead` 支持 `title`、`description`、`lang`、`canonical`、`alternates`、`meta` 和 `structuredData`。站点级的结构性条目放在 `app/head.tsx`，默认导出 `{ meta }`、`{ link }`、`{ style }` 条目数组（或返回数组的函数）；标题、描述和 favicon 也可以写在 `openelement.config.ts` 的 `head` 中。`structuredData` 只接受普通 JSON 数据，不接受 HTML 字符串。

## API 路由

`app/routes/api` 下的 `.ts` 文件是 API 路由。最简单的是默认导出一个函数，返回 `Response`：

```ts
// app/routes/api/ping.ts
export default function ping() {
  return Response.json({ pong: true, route: '/api/ping' });
}
```

默认函数接收 `{ request, params, env, platform }`。需要按方法区分时，可以导出大写的 HTTP 方法（如 `export function GET(request)`），或默认导出 `{ GET, POST }` 方法映射；每个方法收到 `(request, { params, searchParams, url })`。其中 `url` 是公开请求 URL（包含配置的 Vite `base`），与 `request.url` 一致，而匹配仍使用路由相对路径：

未声明的方法返回 405 并在 `Allow` 中列出可用方法；`HEAD` 复用 `GET` 后剥离响应体，`OPTIONS` 返回允许列表。API 写请求与非 GET/HEAD 的页面 action 一样受 CSRF 同源策略保护，详见[安全](/zh/guides/security/)。

## 中间件与组合路由

在文件路由里，作者中间件只有两个位置：全局的 `app/middleware.ts`，以及路由或 `_layout.tsx` 上导出的 `middleware` 数组。它们都使用 WinterCG 形状 `(request, next) => Promise<Response>`，按“全局 → 外层布局 → 内层布局 → 页面 → 处理器”的顺序包裹；返回响应而不调用 `next()` 即可短路。路由级中间件只允许出现在请求时路由上，静态页面导出 `middleware` 会报 `OE-ROUTE-009`，因为静态文件直接由托管服务返回，不经过请求链。布局中间件遵循同样的实际约束：它只会包裹请求时页面处理器，因此只有静态页面的子树永远不会执行它（也不会为此报错）。

```ts
// app/middleware.ts
import { securityHeaders } from '@openelement/router/middleware';

export default [securityHeaders()];
```

在框架路由之外，还可以用 `createRouteMiddleware` 在一个普通 `fetch` 入口里声明标准 `Request`/`Response` 路由。它支持逐方法处理器、405 与 `Allow`、以及路由级 CSRF 配置：

```ts
import { createRouteMiddleware } from '@openelement/router/http';
const routes = createRouteMiddleware([
  { path: '/quotes/:id', handlers: { GET: (_, { params }) => Response.json({ id: params.id }) } },
]);
export default (request: Request) => routes(request, () => Promise.resolve(new Response(null, { status: 404 })));
```

这条路径不依赖 Router 的文件扫描，适合显式 HTTP 应用；签名的 webhook 可以在对应记录上写 `csrf: false`，由自己的凭据校验接管写保护。`@openelement/router/middleware` 还导出 `composeMiddleware`、`cors`、`csp`、`securityHeaders`、`requestId` 和 `logger`，可直接组合进 `app/middleware.ts`。

## 错误边界、404 与重定向

`app/routes/**/_error.tsx` 是最近的错误边界，默认导出接收 `{ status, error }`，捕获该作用域内 loader、action 和渲染抛出的异常；静态构建阶段也会走边界，但非 200 页面仍会让构建失败：

```tsx
// app/routes/_error.tsx
import type { ErrorBoundaryProps } from '@openelement/router';

export default function RouteError({ status }: ErrorBoundaryProps) {
  return <main><h1>页面暂时不可用（{status}）</h1><p>请稍后重试。</p></main>;
}
```

边界按目录就近匹配，嵌套目录的边界优先于根边界。`redirect()`、`notFound()` 不进入错误边界。带 `x-openelement-action: true` 的 JSON action 通道上，`fail()` 返回 `application/json` 的 `{ type: 'failure', status, data }`，协议错误（CSRF、未知 action、畸形请求体）与未捕获的 action 异常返回 `application/problem+json`；两条路径都不会切换成 HTML 错误页。错误边界自身失败时回退到内置 500 页面，根布局失败也走同一个兜底。存在 `app/routes/404.tsx` 时，未匹配任何路由的路径由它渲染并带上 404 状态；没有该文件时使用内置 404 页面：

```tsx
// app/routes/404.tsx
export const head = { title: '404 — 页面未找到' };
export const render = 'dynamic';
export default function NotFoundPage() {
  return <main><h1>404</h1><p>没有匹配这个地址的页面。</p></main>;
}
```

`notFound(message)` 用于在 loader 或 action 中主动结束请求，返回普通 404 状态页并显示消息，不进入 `_error.tsx`，也不会套用自定义的 `404.tsx`。`redirect(location, status)` 可以返回也可以抛出，状态只允许 301、302、303、307、308；POST action 中的 3xx 一律按 303 处理。目标必须是以单个 `/` 开头的根相对路径（不能是 `//host` 或 `/\host`），或绝对的 `http`/`https` URL；控制字符和其他 URL 协议一律拒绝。目标来自用户输入时，先在业务代码里做白名单校验，避免开放重定向。
