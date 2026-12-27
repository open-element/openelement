---
title: '路由'
---

## 文件路由

`app/routes/about.tsx` 对应 `/about`。目录首页使用 `index.tsx`，参数使用 `[id].tsx`，通配使用 `[...path].tsx`。静态段优先于参数和通配段。

## 渲染

路由默认静态渲染。需要服务端处理每次 GET 时导出 `render = 'dynamic'`。静态参数路由导出返回参数对象数组的 `staticPaths()`。action 需要请求期服务器。

## HTTP

从 `@openelement/router/http` 使用 `createRouteMiddleware`，处理标准 Request 和 Response。client 与 middleware 入口提供导航和可组合的请求中间件。
