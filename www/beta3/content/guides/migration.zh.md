---
title: '从 Beta 2 迁移'
lede: 'Beta 3 移除了页面、组件和配置上的包装函数，并调整了目录、中间件与错误边界的位置。'
---

Beta 3 对作者面做了一次收敛：页面、岛屿和框架配置都去掉包装函数，改用普通函数、普通对象和具名导出；组件目录、错误处理与中间件位置也统一了。迁移时按下面的清单逐项核对，旧文件路径和旧 API 会给出带 `OE-MIGRATE-*` 的构建错误或明确的移除提示，而不是被静默忽略。

## 发布线与包

在 npm 发布线上，`@openelement/element`、`@openelement/router` 与 `@openelement/create` 继续作为需要安装的包。`@openelement/compiler` 与 `@openelement/protocol` 已改为 workspace 私有的源码包，内联进 Element 的 JavaScript 与类型声明：不要再在 `package.json` 里直接依赖它们，也没有可导入的独立子路径。`@openelement/ui` 从这条版本线起不再发布新版本。`1.0.0-beta.3` 目前是源码候选版本，尚未发布到 npm；验证迁移结果时，请给 Element、Router 与 Create 使用同一次构建的包。

Router 的 CLI 保留 `oe` 与 `openelement` 两个可执行名，`dev`、`build`、`start` 与 `publish --check` 通过 bin 调用。旧的公开 `./cli/*` 子路径已删除，脚本和工具应解析包的 `bin` 字段后启动子进程，不要 `import` CLI 模块。

## 页面：从包装函数到直接导出

Beta 2 用 `definePage` 把组件和配置包在一起。Beta 3 里页面默认导出函数，能力通过具名导出声明：

```tsx
// Beta 2
import { definePage } from '@openelement/router';
function HomePage() { return <main><h1>你好</h1></main>; }
export default definePage(HomePage, { head: { title: '首页' } });
```

```tsx
// Beta 3
export const head = { title: '首页' };
export default function HomePage() { return <main><h1>你好</h1></main>; }
```

`head`、`render`、`loader`、`action`、`actions`、`staticPaths` 和 `middleware` 都是页面模块的具名导出。`render` 是字符串 `'static'` 或 `'dynamic'`，不再放在 `renderIntent` 对象里；静态参数路由必须导出 `staticPaths()` 返回参数对象数组；`action` 与 `actions` 互斥；`definePage` 出现在源码中会直接报“Beta 3 已退役”。页面、布局和错误边界也遵循同一原则：默认导出函数，不再需要 `definePage` 或描述符对象。

## 组件：app/components 与普通 sidecar

岛屿目录从 `app/islands` 改为 `app/components`。旧目录会以 `OE-MIGRATE-002` 失败；若配置了 `dirs`，把 `islands` 与 `components` 指向新的组件根即可。sidecar 的包装函数也移除了：

```tsx
// Beta 2: app/islands/my-counter.tsx
import { defineIslandConfig } from '@openelement/router';
export const openElement = defineIslandConfig({
  tag: 'my-counter', root: 'shadow', hydrate: 'idle', ssr: true,
});
export default function MyCounter() { return <button type="button">计数</button>; }
```

```tsx
// Beta 3: app/components/my-counter.tsx
export const openElement = {
  tag: 'my-counter', root: 'shadow', hydrate: 'idle', ssr: true, dsd: true,
};
export default function MyCounter() { return <button type="button">计数</button>; }
```

`openElement` 现在是构建时静态读取的普通对象，字段包括 `tag`、`root`、`hydrate`、`ssr`、`dsd`、`media`、`styles`、`properties`、`formAssociated` 等；具体语义见[组件](/zh/core/components/)。文件名已经能推导标签时，`tag` 可以省略。`defineElement(Component, options)` 保留为第二层逃生舱，适合独立 Vite 项目或需要显式声明宿主的组件；在 Router 应用里仍推荐 sidecar。服务器组件不需要任何声明，普通函数组件会被编译成 HTML。

## 中间件与错误边界

嵌套的 `app/routes/_middleware.ts` 和根级 `_middleware.ts` 全部删除，出现时统一报 `OE-MIGRATE-001`。全局中间件只有一个位置：`app/middleware.ts` 的默认导出，可以是单个函数或函数数组；路由和布局上的中间件写成 `export const middleware = [...]`：

```ts
// Beta 3: app/middleware.ts
export default [
  async (request: Request, next: () => Promise<Response>) => {
    const response = await next(); response.headers.set('X-Site', '1'); return response;
  },
];
```

只在请求时执行、需要读取用户信息的中间件逻辑，放在动态路由或其 `_layout.tsx` 的 `middleware` 数组里。静态页面导出 `middleware` 会在编译期以 `OE-ROUTE-009` 失败：静态文件由托管服务直接返回，中间件根本不会运行，所以要么把页面改成 `render = 'dynamic'`，要么把安全头交给宿主层。

错误页也换了位置：`_app.tsx` 改为 `_layout.tsx`，`_404.tsx` 由 `app/routes/404.tsx` 与 `notFound()` 取代，`_500.tsx` 由最近的 `_error.tsx` 取代。错误边界默认导出接收 `{ status, error }` 的函数：

```tsx
// Beta 3: app/routes/_error.tsx
import type { ErrorBoundaryProps } from '@openelement/router';
export default function RouteError({ status }: ErrorBoundaryProps) {
  return <main><h1>页面暂时不可用（{status}）</h1></main>;
}
```

边界按目录就近匹配，捕获 loader、action 与渲染异常；`redirect()`、`notFound()` 以及 JSON action 通道不进入边界。具体规则见[路由与数据](/zh/core/routing/)。

## 配置与 Oros 0.2.2

`defineConfig` 已从 Router 移除，`openelement.config.ts` 默认导出普通对象，用 `OpenElementUserConfig` 约束类型：

```ts
// Beta 3: openelement.config.ts
import type { OpenElementUserConfig } from '@openelement/router';
export default { head: { title: '我的站点', favicon: '/favicon.svg' } } satisfies OpenElementUserConfig;
```

`openPipeline()`（包括 `@openelement/router/vite` 的默认导出）也已删除，Vite 配置改用具名 `openElement()`。旧选项 `routes.dir`、`island.dir`、`output.outDir` 对应改成 `routesDir`、`islandsDir`、`build.outDir`。框架选项只有一处归属：`openelement.config.ts` 非空时，`openElement()` 不再接受内联框架选项；要迁移，把二者合并到一处。

如果站点用 Oros 生成文档，注意 Oros 0.2.2 的主题约定：Oros 会把内置的 Basecoat Nova 文档主题编译成 `oros-theme.css`，并在每个页面中默认链接。站点可在配置里声明 `theme: './theme.css'` 覆盖它（先 `@import "@openelement/oros/theme.css"` 可保留并扩展默认主题），或用 `theme: false` 退出，输出无样式的语义化 HTML，同时不再加载默认样式表及其 `color-scheme` meta。主题入口可直接 `@import` Tailwind 或现成 CSS，旧写法 `@reference "oros-theme"` 已删除；`@openelement/oros/highlight.css` 仍可用于独立主题的代码高亮 token。Oros 默认的 `buildSite` 外壳、导航与模板仍然保留，供直接使用它们的站点；本站通过 `buildArticles` 和自己的 TSX 文档壳渲染文档。

## Beta 2 归档

旧手册仍保留在站点的归档区，顶部会显示 Beta 2 提示，说明它描述的是旧 API。迁移时对照阅读，不要直接把示例复制进新项目：

- [Beta 2 快速开始](/zh/guides/migration/beta2/guide/getting-started/)
- [编译语法与组件模型](/zh/guides/migration/beta2/guide/compiled-grammar/)
- [路由与数据](/zh/guides/migration/beta2/guide/routing-and-data/)
- [配置](/zh/guides/migration/beta2/guide/configuration/)
- [安全](/zh/guides/migration/beta2/guide/security/)
