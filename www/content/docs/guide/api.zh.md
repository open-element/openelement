---
title: 'API 路由'
lede: 'API routes 使用平台 request 与 response 原语。Route handlers 保持显式、有类型，并贴近应用边界。'
order: 60
section: 'Core'
---

## Request 边界

路由目录中 `api/` 下的文件使用 Web `Request` 和 `Response` 处理请求。它们在服务端运行，不会预渲染。本地 Alpha19 候选版支持只有 API 的应用，无需添加占位页面。此时静态页面列表为空，请部署服务端入口来提供接口。

## Handler 形态

API 路由默认导出两种形态之一：一个接收 `{ request, params, env, platform }` 的函数 `(ctx) => Response`（路径选中后，所有方法都进入该函数），或 method-keyed 的 WinterCG handlers `{ GET: (request, context) => Response, ... }`——即 `@openelement/router/http` 的 `HttpRouteRecord` 形态，以 405/`Allow` 语义派发，`context` 为 `{ params, searchParams, url }`。输入解析、校验与响应序列化在 route 中保持可见。

**Alpha18 路由优先级提示。** 如果 `api/new.ts` 导出 `{ GET: ... }`，而 `api/[id].ts` 导出函数，`GET /api/new` 可能进入动态函数，`POST /api/new` 也可能返回 200 而不是 405。在修复版本发布之前，可将这两条重叠路由都改为方法对象，并列出各自接受的方法。两者都只声明 `GET` 时，Alpha18 的 `GET /api/new` 返回静态路由响应，`POST /api/new` 返回 405 和 `Allow: GET, HEAD`。这个规避方式会改变动态路由接受的方法，请显式列出它需要的每个方法。修复目前在本地 Alpha19 候选中，尚未发布。

### app/routes/api/hello.ts

```ts
// Files under an api/ directory are API routes. Default-export a
// function (ctx) => Response (handles every method after path selection) or method-keyed
// WinterCG handlers (dispatched with 405/Allow semantics).
export default function hello(ctx: {
  request: Request;
  params: Record<string, string>;
  env: Record<string, string | undefined>;
  platform?: unknown;
}) {
  const url = new URL(ctx.request.url);
  return Response.json({ hello: url.searchParams.get('name') ?? 'world' });
}
```

### app/routes/api/items/[id].ts

```ts
// Method-keyed handlers: one entry per method; unsupported methods
// answer 405 with an Allow header. Handlers may also be arrays
// (onion chain, like HttpRouteRecord in @openelement/router/http).
export default {
  GET: (_request: Request, context: { params: Record<string, string> }) =>
    Response.json({ id: context.params.id }),
  POST: async (request: Request, context: { params: Record<string, string> }) =>
    Response.json({ id: context.params.id, saved: await request.json() }, { status: 201 }),
};
```

同一默认导出契约适用于任意深度：`app/routes/api/items/[id].ts` 伺服 `/api/items/:id`，`params` 从路径中解析填充。

## 另见

- [路由与数据](/zh/guide/routing-and-data)——这些 handler 旁边的页面侧契约。
- [安全](/zh/guide/security)——自定义路由周围的 CSRF、CORS 与 CSP 默认值。
- [测试](/zh/guide/testing)——在 `npm test` 中直接调用 handler。
