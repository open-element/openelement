---
title: '配置'
lede: '配置贴近它所影响的 route、build 或 package 表面。'
order: 70
---

## openPipeline()

精简的 Vite 插件入口，在 `vite.config.ts` 中配置：`openPipeline({ routes: { dir }, island: { dir, upgradeStrategy }, output: { outDir }, viewTransition })`。默认值：routes 为 `app/routes`，islands 为 `app/islands`，`viewTransition` 开启。

### vite.config.ts

```ts
import { defineConfig } from 'vite';
import { openPipeline } from '@openelement/router/vite';

export default defineConfig({
  plugins: [
    openPipeline({
      routes: { dir: 'app/routes' },
      island: { dir: 'app/islands', upgradeStrategy: 'visible' },
      output: { outDir: 'dist' },
      viewTransition: true,
    }),
  ],
});
```

## openElement() 伞入口

起步项目在 `vite.config.ts` 中调用 `plugins: [...openElement()]`，把框架选项放在 `openelement.config.ts` 中。需要直接配置插件时，可以改用 `openElement(options)`，同时移除配置文件中的框架选项。两处同时配置会导致构建失败。低层入口 `openPipeline()` 有独立的参数格式。

用 `head` 配置文档元数据、样式表和外部脚本。要预加载字体或内联首屏 CSS，可直接向 Vite 插件传入 `criticalAssets`。每个样式对象只能提供 `href` 或 `css` 其中之一。以下示例会预加载 `public/ui.woff2` 中的字体，并将 CSS 写入文档头。

```ts
import { defineConfig } from 'vite';
import { openElement } from '@openelement/router/vite';

export default defineConfig({
  plugins: [
    ...openElement({
      head: { title: '订单' },
      criticalAssets: {
        fonts: [{ href: '/ui.woff2' }],
        styles: [{ css: 'body { margin: 0 }' }],
      },
    }),
  ],
});
```

## openelement.config.ts

从 `@openelement/router` 导入 `defineConfig`，用 `export default defineConfig({ ... })` 导出配置。文件可以省略。默认路径随 `dirs` 变化。

| 选项 | 省略时的约定 |
| --- | --- |
| `dirs` | routes `app/routes`、islands `app/islands`、components `app/components` |
| 设计 token | `<共享基目录>/styles/tokens.css`（内联进每个文档 `<head>`） |
| layout | `<共享基目录>/layout.tsx`（自动注册；删除该文件是受支持的） |
| 文档头内容 | `<共享基目录>/head.tsx` |
| 站点标题 | `package.json` 的 `name` 字段 |

共享基目录是三个根的公共前缀：`dirs: { routes: 'src/routes', islands: 'src/islands', components: 'src/components' }` 会把 token 文件移到 `src/styles/tokens.css`、layout 移到 `src/layout.tsx`、head 模块移到 `src/head.tsx`。部分覆盖的 `dirs` 不再与默认的 `app/*` 共享前缀（例如只写 `src/pages`），因此它只移动自己点名的根，约定仍留在 `app`。

### tokens.css 与 theme.css

起步项目只使用 `theme.css`。如果项目同时提供以下两张表，两者都会生效。

- `tokens.css` 存在时，框架会把其中的普通 CSS 内联到每个文档的 `<head>`，无需 Tailwind。用 `styles.tokens` 可以指定其他文件。若引擎的主题列表已包含约定的 token 文件，则由引擎编译该文件，框架跳过自动内联。
- 起步项目在 `openelement.config.ts` 中通过 `tailwind: { theme: ['app/styles/theme.css'] }` 指定主题文件。开发时文档链接到编译后的样式表，生产构建将样式表写入 `client/assets/` 并自动生成链接。

### 一条策略，两条样式表通道

以起步项目为例，Tailwind 分别为文档和服务端渲染的 Shadow DOM 生成样式表。

| 通道 | 承载什么 | 如何交付 |
| --- | --- | --- |
| document | 主题变量、Preflight 重置和 light DOM 使用的工具类 | 页面在 `<head>` 中链接这张样式表。 |
| component | 主题变量和工具类，省去 Preflight 重置 | `my-counter` 等组件在声明式 Shadow DOM（DSD）模板中链接这张表。 |

纯客户端组件没有 DSD 模板，无法自动获得这张共享工具类样式表。像 `live-timer` 一样，在 `styles` 中声明组件自己的 CSS 文件。详见[样式指南](/zh/guide/styling)。

只启用一个样式引擎。两项都省略时，只有应用引入的组件包在 `openElement.tailwind` 中声明了样式源或编译要求，框架才会自动启用 Tailwind。包内的 `sources` 路径相对于该包，构建时按实际文件去重，先加载包的样式，再加载应用的主题。若没有启用其他引擎，显式设置 `false` 会关闭自动编译。此时若组件包声明了 `required: true`，构建会报错。

配置文件支持以下键。未知键会触发错误。

- `renderer`——原生渲染后端，接受 `'native'`（默认值）。
- `dirs`——`{ routes, islands, components }`。
- `layout`——`false` 表示退出约定，或 `{ import, props }`。标签名由 import 的文件名推导，因此不可配置。
- `packageIslands` 控制 Router 如何发现组件包。默认值为 `'auto'`，构建时会跟踪路由、布局、岛和组件里的导入。组件包必须导出 `./manifest` 模块，并在其中提供描述自定义元素的有效 `manifest`。Router 直接读取该模块，并将符合要求的包打入 SSR 产物。传入 `['@openelement/ui']` 这样的数组可以额外指定组件包。遇到同名标签时，显式指定的包优先。设为 `'manual'` 可关闭自动发现。
- `head`——结构化文档头通道：`title`、`description`、`lang`、`favicon`、`ogImage`、`stylesheets: string[]` 与 `scripts: { src, defer?, crossOrigin?, integrity? }[]`。`lang` 设置 `<html lang>`，默认 `en`；配置了 `i18n` 时，按请求路径推导出的 locale 会覆盖它（ADR-0172）。
- `styles`——`{ tokens }`，把 token 约定指向另一个文件。
- `tailwind` 可设为布尔值或 `{ theme: ['app/styles/theme.css'] }`。设为 `true` 时使用默认主题和组件包声明的样式源。
- `unocss` 可设为布尔值或 `{ config: 'uno.config.ts', theme: ['app/styles/tokens.css'] }`。两个字段均可省略。建议为 `theme` 提供普通 CSS 文件。
- `i18n`——`{ locales, defaultLocale }`；构建会在每个额外 locale 前缀下展开所有路由。
- `viewTransition`——布尔值（默认 `true`）。
  这里的 `viewTransition` 是构建侧开关（客户端导航是否携带 View Transition 元信息）。它与客户端路由的 `viewTransitions` 选项（`createRouter`，默认关）是两个不同的旋钮——后者把每次导航的渲染包进 `document.startViewTransition`，因输入抑制问题保持 opt-in（其 JSDoc 记录了原因）。
- `speculation`——`false`、`true` 或 `'headers'`（省略即关闭）。`true` 把推测规则内联进每个 HTML 页面；`'headers'` 为根路径部署的静态构建生成共享的 `/speculation-rules.json` 和 Pages `_headers` 规则：保留这两个文件名、在开启响应头处理的已验证公开产物上部署，其他宿主需在 HTML 响应中发送 `Speculation-Rules: "/speculation-rules.json"`，并以 `application/speculationrules+json` 提供规则文件。该模式要求根路径 `base` 且至少有一个静态页面。

- `build`——`{ manifestBudget }`，以 KB 为单位的建议性 manifest 预算。
- `middleware`——`{ corsOrigin }` 静态白名单数据；来源**回调**放在模块里（`middleware.use` / `middleware.corsOriginModule`），永远不进配置文件。

### app/head.tsx

URL 列表无法表达的结构性 head 内容——站点 meta 标签、字体预加载、图标与 feed 链接、内联关键 CSS——属于 head 约定模块，而不是配置文件。它会被编译进应用的模块图，因此可以按 URL 导入 CSS、从本地模块取常量；它不得使用宿主 API，因为它的产物是构建产物而不是运行时读取。

```tsx
// app/head.tsx —— 条目都是数据；由框架序列化。
export default [
  { meta: { property: 'og:site_name', content: 'My App' } },
  { link: { rel: 'preload', href: '/assets/inter.woff2', as: 'font', crossorigin: 'anonymous' } },
  { style: 'html{visibility:visible!important}' },
];
```

每个条目是 `{ meta }` 记录、`{ link }` 记录（`rel` 与 `href` 必填）或 `{ style }` CSS 字符串，按书写顺序输出。属性名、URL 协议与内联 CSS 都经过与其他 head 片段完全相同的 fail-closed 检查：不安全的属性名、`javascript:` URL、`@import` 或提前闭合的 `</style>` 会让构建失败，而不是被静默丢弃。需要文件字节原样进入文档时用 `?raw` 导入 CSS（`?inline` 会让它过一遍 Vite 的 CSS 管线）。

## 内容 collection 归站点所有

参考站点在 [`www/lib/markdown.ts`](https://github.com/open-element/openelement/blob/main/www/lib/markdown.ts) 定义指南和架构文档的 frontmatter schema。构建先校验并渲染 Markdown，再为每份指南生成共享的服务端文章视图所用的数据。传入 `trustedHtml` 的外部内容需要先经过清理。

## 代码块语法高亮

参考站点在构建期间使用 Shiki 高亮有语言标签的代码块。高亮后的 HTML 和主题样式随页面交付。向 Markdown 围栏添加语言标签，例如 `tsx` 或 `bash`，即可启用高亮。

## middleware.use

`middleware.use` 注册 WinterCG 形态的 fetch 中间件：`(request, next) => Promise<Response>`——作者契约不含任何 HTTP 框架方言。公共 HTTP 边界保持 WinterCG `Request`/`Response`；Hono 是生成运行时与文档中显式 HTTP 示例可替换的内部默认引擎，内置 `requestId`/`logger`/`cors`/`securityHeaders`/`csp` 中间件使用 Hono 上游实现，同时保留原有名称与请求时语义。`middleware.use` 链在生成的 handler 边界按洋葱序组合（`use[0]` 最外层：最先看到请求，最后看到响应），位于内置中间件之外。中间件语义仅作用于请求时路径：静态 GET/HEAD 由构建产物直接给出（`tryStatic`），不经过 `middleware.use` 链与内置中间件，因此不要用中间件守卫预渲染页面。在请求时派发路径（dynamic 路由、POST 与非静态回退）上，dev server、`start` CLI、e2e fixture server 与 Nitro 生产入口运行同一条中间件链（由 request-time parity 契约测试锁定）。中间件可以不调用 `next()` 直接返回 `Response` 来短路。每一项是一个**模块路径**（解析方式与 `layout.import` 相同）：模块默认导出中间件，生成的 server entry 直接 import 该模块——因此中间件可以闭包引用模块作用域，也可以 import 本地 helper 和第三方包。路由级 `_middleware.ts` 文件使用同一 WinterCG 形态：根级或嵌套的 `_middleware.ts` 默认导出 `(request, next) => Promise<Response>`，作用于其路由子树。

### vite.config.ts —— middleware.use

`openelement.config.ts` 中的 `middleware` 只接受 `corsOrigin`。使用 `middleware.use` 时，请将框架选项移到 `openElement(...)`，避免与配置文件冲突。

```ts
import { defineConfig } from 'vite';
import { openElement } from '@openelement/router/vite';

export default defineConfig({
  plugins: [
    ...openElement({
      // Onion order: responseTime wraps guard wraps the app handler.
      middleware: {
        use: ['./app/middleware/response-time.ts', './app/middleware/guard.ts'],
      },
    }),
  ],
});
```

### app/middleware/response-time.ts

```ts
import type { Middleware } from '@openelement/element';

// A real module: close over module scope, import helpers and packages.
const started = () => performance.now();

const responseTime: Middleware = async (_request, next) => {
  const begin = started();
  const response = await next();
  response.headers.set('x-response-time', String(started() - begin));
  return response;
};

export default responseTime;
```

### app/middleware/guard.ts

```ts
import type { Middleware } from '@openelement/element';

const guard: Middleware = (request, next) => {
  // Short-circuit: skip next() and return a Response directly.
  if (new URL(request.url).pathname.startsWith('/internal')) {
    return Promise.resolve(new Response('Forbidden', { status: 403 }));
  }
  return next();
};

export default guard;
```

### middleware.corsOrigin / middleware.corsOriginModule

`middleware.corsOrigin` 接受静态白名单数据（`string | string[]`），以 JSON 形式序列化进生成的 entry。当白名单需要逻辑判断时，用 `middleware.corsOriginModule` 指向一个默认导出 `(origin: string) => string | undefined` 的模块——entry 会 import 该模块并引用这个回调，因此它可以像 `middleware.use` 模块一样 import 依赖、闭包引用模块作用域。两个选项互斥（同时配置会在构建期报配置错误）。

## 另见

- [部署](/zh/guide/deployment)——配置好的产物如何生成与伺服。
- [安全](/zh/guide/security)——中间件、CORS 与 CSP 选项的上下文。
- [路由与数据](/zh/guide/routing-and-data)——路由、渲染模式与数据边界。
