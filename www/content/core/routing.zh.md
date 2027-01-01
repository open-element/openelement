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
| `app/routes/404.tsx` | 未匹配路径的动态 404 页面 |
| `app/layout.tsx` | 可选的根外壳，自动注册为 `app-layout` |

静态段优先于参数段，参数段优先于通配段。每个页面模块都必须默认导出页面组件；缺少默认导出或名称接近的导出会以 [`OE-ROUTE-001`](/zh/errors/#OE-ROUTE-001) 失败。页面与 API 声明同一路径，或同一路径同时存在 `.tsx` 与 `.ts` 时，构建会以 [`OE-ROUTE-006`](/zh/errors/#OE-ROUTE-006) 失败，而不是按文件系统顺序猜测。其他下划线开头的文件是私有模块，不参与路由；历史命名 `_app`、`_404`、`_500`、`_middleware` 会触发 [`OE-MIGRATE-001`](/zh/errors/#OE-MIGRATE-001) 并给出替代写法，历史 `app/islands/` 目录会触发 [`OE-MIGRATE-002`](/zh/errors/#OE-MIGRATE-002)（请把组件移到 `app/components/`）。路由树里导出 HTTP 方法（或没有默认导出）的 `.ts` 模块会按 API 路由处理，未导出任何 HTTP 方法的 `.ts` API 路由会以 [`OE-ROUTE-003`](/zh/errors/#OE-ROUTE-003) 失败；`.tsx` 模块是页面。

## 静态与请求时渲染

路由默认是静态的：构建时执行一次 `loader`，把结果渲染成 HTML 写入输出目录。需要每次请求都重新计算时，导出 `render = 'dynamic'`：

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

`render` 必须在路由模块内本地声明（`export const render = 'dynamic'` 或 `'static'`）；从其他模块 re-export（含 `export { render as render } from './mode'` 等别名形式）会让构建报带文件位置的 [`OE-ROUTE-010`](/zh/errors/#OE-ROUTE-010)。`head` 可以从其他模块 re-export；`export *` 不会被解析为 `render` 声明。

带参数的路由默认是静态路由，必须导出 `staticPaths()` 返回参数对象数组，为每个参数生成一个页面；缺少时构建报 [`OE-ROUTE-007`](/zh/errors/#OE-ROUTE-007)，返回重复参数集报 [`OE-ROUTE-008`](/zh/errors/#OE-ROUTE-008)。如果参数空间无法在构建时枚举，改成 `render = 'dynamic'` 并删掉 `staticPaths`，此时 `loader` 会对每次 GET 执行。

`loader` 可以 `return redirect(...)` / `throw redirect(...)`，或 `throw notFound(...)` 来短路渲染。GET loader 返回原始 `301`/`302`/`303`/`307`/`308` `Response` 时也会短路，并经过与 `redirect()` 相同的 `Location` 安全校验；其他返回的 `Response` 不会短路，而是作为 loader 数据传给页面。

静态路由仍可以导出 `action`：GET 在构建时生成，POST 在请求时由服务端处理。因此这种混合页面会让构建输出 `dist/server/index.js`，只部署静态文件无法处理表单提交。静态页面导出 `middleware` 会报 [`OE-ROUTE-009`](/zh/errors/#OE-ROUTE-009)，因为静态文件直接由托管服务返回，不经过请求链。

## loader、action 与 PageProps

`LoaderContext`（以及继承它的 `ActionContext`）包含：

| 字段 | 类型与含义 |
| --- | --- |
| `request` | Web `Request`。 |
| `url` | 公开请求 `URL`（包含配置的 Vite `base`）。 |
| `params` | 匹配到的路由参数，以方括号里的名称为键。 |
| `searchParams` | 请求 URL 的查询参数。 |
| `env` | 传给 fetch 处理器的宿主环境绑定（例如 Worker bindings），默认是空对象。 |
| `platform` | 可选的宿主执行上下文 / 平台对象。 |
| `locale` | 本次渲染解析出的语言（配置的 i18n locale；未配置时是 `'en'`）。 |
| `responseHeaders` | 可写的 `Headers` 通道，最终会合并进响应；设置响应头应写这里，而不是修改返回值。 |

`ActionContext` 额外提供 `formData: FormData`，即解析后的表单提交内容。`url` 与 `request.url` 都是公开请求 URL（包含配置的 Vite `base`）；路由匹配和 `params` 仍保持路由相对路径。例如在 `base: '/shop/'` 下，`/shop/items/42` 匹配 `/items/:id`，loader 看到的 `url.pathname === '/shop/items/42'`。

```tsx
import type { LoaderContext } from '@openelement/router';

export function loader({ params, searchParams }: LoaderContext) {
  return { id: params.id, view: searchParams.get('view') ?? 'full' };
}
```

页面函数从 `PageProps` 读取四个字段：`data`（loader 返回值）、`actionData`（失败 action 返回的数据）、`params` 和 `locale`。泛型通常不用手写，写成 `PageProps<typeof loader>` 或 `PageProps<typeof loader, typeof action>` 即可。辅助类型 `LoaderData<L>` 与 `ActionData<A>` 用于提取这些值：`LoaderData` 从 loader 返回类型中剔除 `Response` 短路分支，`ActionData` 解开 `fail(status, data)` 的 payload（具名 action 会合并成联合类型）。根入口还复导出线路类型 `Loader`、`Action`、`ActionResult`、`ProblemDetails`、`ServerRouteContext`、`ServerRouteMetadata`。

`action` 与 `actions` 不能同时导出，否则报 [`OE-ROUTE-002`](/zh/errors/#OE-ROUTE-002)；具名 action 和表单细节见[表单](/zh/guides/forms/)。

## 布局与 head

`app/layout.tsx` 是可选的根外壳约定：存在时会自动注册为 `app-layout` 元素，接收 `currentPath`（属性或 property），并在以元素布局编写时用 `<slot>` 投影页面内容，因此导航高亮能跟随当前路由。showcase 起步模板不包含 `app/layout.tsx`，而是使用每个页面导入的共享静态 `SiteShell` 组件。layout 约定与共享静态外壳都受支持；删除 `app/layout.tsx` 时框架会回退到内置文档外壳。

如果页面树里还需要分区包裹，在对应目录放 `_layout.tsx`，默认导出接收 `children`（已渲染 HTML 字符串）的函数：

```tsx
// app/routes/posts/_layout.tsx
export default function PostsLayout({ children }: { children: string }) {
  return <section>{children}</section>;
}
```

布局可以导出 `middleware`，但它只会被包含进子树中请求时页面的处理器（页面需导出 `render = 'dynamic'`），不会作用于作为静态文件提供的页面。布局自身抛错时由上一级 `_error.tsx` 处理，同目录的错误边界不会接住失败布局。

页面用 `head` 声明文档元数据，可以是静态对象，也可以是接收页面上下文并返回同样 `PageHead` 的函数：

```tsx
export const head = {
  title: '关于',
  description: '介绍这个站点。',
  meta: [{ property: 'og:title', content: '关于' }],
};
```

动态 `head` 函数接收页面渲染上下文的全部七个字段：

| 上下文字段 | 含义 |
| --- | --- |
| `params` | 匹配到的路由参数。 |
| `locale` | 本次渲染解析出的语言。 |
| `data` | loader 数据；没有执行 loader 时为 `undefined`。 |
| `actionData` | 422 重渲染时 `fail(status, data)` 的失败 payload，其余情况为 `undefined`。 |
| `request` | 请求时的 `Request` 对象。 |
| `route` | 当前路由的 `{ path?: string; filePath?: string }`。 |
| `meta` | 构建提供的路由元数据对象。 |

```tsx
import type { PageHead } from '@openelement/router';

export function head(context: {
  params: Record<string, string>;
  locale: string;
  data: { title: string } | undefined;
  actionData: unknown;
  request?: Request;
  route: { path?: string; filePath?: string };
  meta: Record<string, unknown>;
}): PageHead {
  return {
    title: context.data?.title ?? `文章 ${context.params.id ?? ''}`,
    description: `阅读这篇 ${context.locale} 文章。`,
  };
}
```

`PageHead` 的字段：

| 字段 | 含义 |
| --- | --- |
| `lang` | 页面未配置 i18n 时使用的 BCP 47 文档语言（例如 `en`、`zh-CN`）；非法标签会导致 head 校验失败。 |
| `title` | 文档 `<title>` 文本。 |
| `description` | 文档描述元数据。 |
| `meta` | 属性记录数组（`Record<string, string \| number \| boolean>`），输出为 `<meta>` 条目，属性值会被转义。路由 `meta` 不能设置 `http-equiv` 为 `refresh`、`content-security-policy`、`set-cookie` 或 `location`；请改用响应头或 `redirect()`。 |
| `canonical` | 规范 URL，输出为 `<link rel="canonical" href="...">`。 |
| `alternates` | `{ href: string; hreflang?: string }` 数组，按作者顺序输出为 `<link rel="alternate" hreflang="...">`。 |
| `structuredData` | 纯 JSON-LD 文档数组（`readonly Record<string, unknown>[]`），每份文档输出为一个 `<script type="application/ld+json">`。只接受 JSON 数据：函数、`undefined`、非有限数字、非普通对象和循环引用都会让渲染失败。 |
| `dangerouslyHeadFragments` | 原始 head 片段字符串数组。只允许顶层 `<meta>`、`<link>`、`<style>` 元素和空白；脚本（包括格式正确的 `ld+json` 字符串）、事件属性和 `meta refresh` 都会被拒绝。优先使用上面的结构化字段；`PageHead` 没有 `link` 字段。 |

站点级的结构性 head 内容放在 `app/head.tsx`。该模块默认导出条目数组（或返回数组的函数），每个条目只能包含以下之一：

- `{ meta: { ... } }`：一个 `<meta>` 元素，属性值都是字符串。
- `{ link: { rel: '...', href: '...', ... } }`：一个 `<link>` 元素，必须提供 `rel` 与 `href`，`href` 会做安全 URL 校验。
- `{ style: 'css text' }`：一个内联 `<style>` 元素，CSS 必须是非空字符串（不允许脚本、`@import` 或 `javascript:` URL）。

该模块会在构建期编译进应用的模块图，因此可以导入本地辅助模块或 `?inline` CSS，但运行时不得使用宿主 API。`app/head.tsx` 用来放 `{ meta: { name: 'color-scheme', content: 'light dark' } }`、预加载提示、图标和 feed 链接等结构内容。共享的 `title`、`description`、`lang`、`favicon`、`ogImage`、`stylesheets`、`scripts` 属于 `vite.config.ts` 中 `openElement({ head })` 调用的 `head` 选项；详见 [CLI、配置与测试](/zh/guides/cli-and-config/)。

## API 路由

`app/routes/api` 下的 `.ts` 文件是 API 路由。最简单的是默认导出一个函数，返回 `Response`：

```ts
// app/routes/api/ping.ts
export default function ping() {
  return Response.json({ pong: true, route: '/api/ping' });
}
```

默认函数接收一个上下文对象 `{ request, params, env, platform }`。需要按方法区分时，可以导出大写的 HTTP 方法（`GET`、`POST`、`PUT`、`PATCH`、`DELETE`、`HEAD`、`OPTIONS`），或默认导出 `{ GET, POST }` 方法映射；每个方法处理器收到 `(request, { params, searchParams, url })`，并可使用可选的第三个参数 `next` 继续传递。其中 `url` 是公开请求 URL（包含配置的 Vite `base`），与 `request.url` 一致，而匹配仍使用路由相对路径：

```ts
// app/routes/api/items/[id].ts
export default {
  GET: (_request: Request, { params }: { params: Record<string, string> }) =>
    Response.json({ id: params.id }),
  PUT: async (request: Request, { params }: { params: Record<string, string> }) =>
    Response.json({ id: params.id, updated: await request.json() }),
  DELETE: (_request: Request, { params }: { params: Record<string, string> }) =>
    new Response(null, { status: 204 }),
};
```

具名导出写法同理：

```ts
// app/routes/api/items/index.ts
export function GET() {
  return Response.json({ items: [] });
}

export async function POST(request: Request) {
  const input = await request.json();
  return Response.json({ created: input }, { status: 201 });
}
```

默认函数会接管命中该路径的所有方法；具名导出或方法映射按 HTTP 方法分发。未声明的方法返回 405 并在 `Allow` 中列出可用方法；`HEAD` 复用 `GET` 后剥离响应体；`OPTIONS` 默认返回 204 与允许列表，除非显式导出了 `OPTIONS`。API 写请求与页面 action 一样受 CSRF 同源策略保护，详见[安全](/zh/guides/security/)。

## 中间件与组合路由

在文件路由里，作者中间件只有两个位置：全局的 `app/middleware.ts`，以及路由或 `_layout.tsx` 上导出的 `middleware` 数组。它们都使用 WinterCG 形状 `(request, next) => Promise<Response>`，按“全局 → 外层布局 → 内层布局 → 页面 → 处理器”的顺序包裹；返回响应而不调用 `next()` 即可短路。路由级中间件只允许出现在请求时路由上，静态页面导出 `middleware` 会报 [`OE-ROUTE-009`](/zh/errors/#OE-ROUTE-009)。布局中间件遵循同样的实际约束：它只会包裹请求时页面处理器，因此只有静态页面的子树永远不会执行它（也不会为此报错）。

```ts
// app/middleware.ts
import { securityHeaders } from '@openelement/router/middleware';

export default [securityHeaders()];
```

在框架路由之外，还可以用 `createRouteMiddleware` 在普通 fetch 入口里声明标准 `Request`/`Response` 路由。它支持逐方法处理器、405 与 `Allow`、HEAD/OPTIONS 处理、路由级 CSRF 配置（`csrf: false` 或 `CsrfOptions` 对象），以及 `csrf`、`csrfForRoute`、`methodNotAllowed`、`deploymentBase` 选项：

```ts
import { createRouteMiddleware } from '@openelement/router/http';

const routes = createRouteMiddleware([
  { path: '/quotes/:id', handlers: { GET: (_, { params }) => Response.json({ id: params.id }) } },
]);

export default (request: Request) =>
  routes(request, () => Promise.resolve(new Response(null, { status: 404 })));
```

这条路径不依赖 Router 的文件扫描，适合显式 HTTP 应用；签名的 webhook 可以在对应记录上写 `csrf: false`，由自己的凭据校验接管写保护。`@openelement/router/middleware` 还导出 `composeMiddleware`、`cors`、`csp`、`securityHeaders`、`requestId` 和 `logger`，可直接组合进 `app/middleware.ts`。显式 HTTP 应用见[部署与运行时](/zh/guides/deployment/)，CSRF 豁免见[安全](/zh/guides/security/)。

## 错误边界、404 与响应辅助函数

`app/routes/**/_error.tsx` 是最近的错误边界，默认导出接收 `ErrorBoundaryProps`（`{ status, error }`）的函数，捕获该作用域内 loader、action 和渲染抛出的异常。未捕获的 loader、action、渲染失败传入的状态是 500。静态构建阶段也会走边界，但非 200 页面仍会让构建失败：

```tsx
// app/routes/_error.tsx
import type { ErrorBoundaryProps } from '@openelement/router';

export default function RouteError({ status }: ErrorBoundaryProps) {
  return <main><h1>页面暂时不可用（{status}）</h1><p>请稍后重试。</p></main>;
}
```

边界按目录就近匹配，嵌套目录的边界优先于根边界。布局抛错时由上一级边界处理；根布局或根边界自身抛错时回退到内置 500 页面。`_error.tsx` 缺少默认导出或默认导出非法时构建报 [`OE-ROUTE-005`](/zh/errors/#OE-ROUTE-005)。`redirect()`、`notFound()` 不进入错误边界。带 `x-openelement-action: true` 的 JSON action 通道上，`fail()` 返回 `application/json` 的 `{ type: 'failure', status, data }`，协议错误（CSRF、未知 action、畸形请求体）与未捕获的 action 异常返回 `application/problem+json`；两条路径都不会切换成 HTML 错误页。

存在 `app/routes/404.tsx` 时，未匹配任何路由的路径由它渲染并带上 404 状态；没有该文件时使用内置 404 页面。起步模板把 404 页面标记为动态，以便在请求时渲染：

```tsx
// app/routes/404.tsx
export const head = { title: '404 — 页面未找到' };
export const render = 'dynamic';

export default function NotFoundPage() {
  return <main><h1>404</h1><p>没有匹配这个地址的页面。</p></main>;
}
```

`notFound(message)` 抛出 not-found 信号，用于在 loader 或 action 中直接以普通 404 状态页结束请求并显示消息；它不进入 `_error.tsx`，也不会套用自定义 `404.tsx`。

## 响应辅助函数

`@openelement/router` 导出四个响应辅助函数，供 loader、action 与 API 处理器使用：

| 辅助函数 | 返回或抛出 | 行为 |
| --- | --- | --- |
| `redirect(location, status?)` | 返回 `Response` | 设置 `Location` 与空响应体。状态默认为 `302`，只允许 `301`、`302`、`303`、`307`、`308`。POST action 中任何允许的 3xx 都会变成 `303`（PRG）。`location` 必须是以单个 `/` 开头的根相对路径（不能是 `//host` 或 `/\host`）或绝对的 `http`/`https` URL；控制字符和其他协议一律拒绝。`return redirect(...)` 与 `throw redirect(...)` 都支持。 |
| `fail(status, data)` | 返回 `OpenElementActionFailure` | action 的预期失败通道，永远不抛出。`status` 必须是 4xx（`400`–`499`），否则抛出 `INVALID_FAIL_STATUS`。页面以该状态重新渲染，`data` 进入 `actionData`；JSON action 通道收到 `{ type: 'failure', status, data }`。 |
| `notFound(message?)` | 抛出 `OpenElementNotFound` | 让 loader 或 action 以普通 404 状态页短路并显示 `message`（默认 `Not Found`）。不使用 `_error.tsx`，也不套用自定义 `404.tsx`。 |
| `json(data, init?)` | 返回 `Response` | 返回 `Response.json(data, init)`，可传 `ResponseInit`（状态码、响应头等），适合 API 路由和自定义处理器。 |

```ts
import { fail, json, notFound, redirect } from '@openelement/router';

// action 中：校验失败或 PRG 跳转。
return fail(422, { error: '数量无效' });
return redirect('/items/42', 303);

// loader 中：缺少记录时短路。
if (!record) notFound('找不到该条目');

// API 路由中：返回 JSON 响应。
return json({ items: [] }, { status: 200 });
```

库还导出 `isActionFailure`、`isOpenElementRedirect`、`isOpenElementNotFound` 守卫与 `classifyActionResult` 分类器，供需要自行检查 action 结果的宿主使用。重定向目标来自用户输入时，请在业务代码里做白名单校验；辅助函数只校验目标形状，不判断业务上是否该跳转。

## 检查路由与组件

运行 `oe explain <file-or-route> [--json]` 可以查看某个路由或组件是静态还是实时（live）、生成的标签、水合策略、驱动与实测字节数。`oe doctor [--strict]` 检查项目配置与健康状态，`oe cem` 为实时组件导出 Custom Elements Manifest。完整命令参考（包括 Beta 3 → Beta 4 迁移的 `oe migrate beta4`）见 [CLI、配置与测试](/zh/guides/cli-and-config/)，更完整的模型说明见[常见问题](/zh/guides/faq/)与[对比](/zh/guides/compare/)。

更多签名见 [Router API](/zh/reference/router/)；表单与 CSRF 背景见[表单](/zh/guides/forms/)和[安全](/zh/guides/security/)。
