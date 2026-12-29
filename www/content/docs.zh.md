---
title: '文档'
lede: '用普通 TSX 构建 HTML 优先的应用：默认零 JavaScript 静态页、按需激活的原生 Custom Elements 交互岛，以及基于 WinterCG 的全栈路由。'
---

openElement 把浏览器当作应用的运行时。页面和组件都是普通的 TSX 模块：页面默认导出一个函数并输出完整 HTML，交互组件只多一个 `openElement` sidecar，然后编译成原生 Custom Element。静态内容、交互岛和服务端路由共用同一套 TSX——源码和浏览器收到的 HTML 之间没有专有 DSL。

整个模型有三个部分：

- **页面**：`app/routes` 里的路由模块，默认导出页面函数，并可具名导出 `head`、`loader`、`action`/`actions`、`render`、`staticPaths` 与 `middleware`。静态页面在构建时渲染为完整 HTML，不发送页面 JavaScript；声明 `render = 'dynamic'` 的页面每次请求时渲染。
- **交互岛**：`app/components` 里带 `openElement` sidecar 的组件。它们编译成原生 Custom Element，可以选择在服务端输出声明式 Shadow DOM（DSD），并按 sidecar 的水合策略加载很小的客户端分块。
- **服务端路由**：处理请求时逻辑——loader 取数据，action 处理 HTML 表单提交、校验和 PRG 跳转，API 路由在 WinterCG 边界上以标准 `Request`/`Response` 应答。表单不依赖 JavaScript 就能提交；`Form`、客户端导航和 CSRF 检查在同一路径上渐进增强。

浏览器需要的全部是 Web 标准：HTML、CSS、Custom Elements、声明式 Shadow DOM、原生表单与 Fetch。框架运行在构建期和服务端；浏览器只收到 HTML、CSS、Custom Elements，以及交互岛或增强表单显式声明的少量 JavaScript。

## 三个包

| 包 | 负责什么 | 何时安装或导入 |
| --- | --- | --- |
| `@openelement/element` | 作者与运行时原语：`signal`、`computed`、`effect`、`batch`、`untrack`、生命周期与上下文 intrinsic、`defineElement`、`trustedHtml`、错误遥测，以及独立 Vite 插件 `@openelement/element/vite` 和 CSS 模块类型入口 `@openelement/element/css-modules`。 | 在普通 Vite 项目里独立使用 Custom Element 时直接安装；Router 应用会把它作为依赖带入，在组件中从 `@openelement/element` 导入原语即可。 |
| `@openelement/router` | 文件路由、loader、action、`Form`、`PageHead`、错误边界、Vite 构建插件 `@openelement/router/vite`、显式 HTTP 入口（`/http`、`/vite/http`、`/hono`）、Lit SSR 适配器（`/lit`、`/lit/hydrate`）、内置中间件，以及 `oe` / `openelement` CLI。 | 每个 Router 应用都依赖它。从 `@openelement/router` 导入作者类型和辅助函数，通过 `@openelement/router/vite` 配置 Vite，通过 `oe` 可执行文件运行生命周期命令。 |
| `@openelement/create` | `npm create @openelement` 背后的脚手架，提供 `showcase`、`http` 与 `oros` 模板。 | 由 `npm create` 按需下载运行，不需要加入应用依赖。 |

一个 Router 应用只需要 `@openelement/router`（组件导入还需要 `@openelement/element`），构建期再加上 Vite 和 Tailwind。不需要安装其他框架包。

## 手册地图

手册按阅读顺序包含十个页面：

- **开始**
  - [快速开始](/zh/start/getting-started/)：创建项目、认识起步结构、改出第一个页面和交互岛。
  - [教程](/zh/start/tutorial/)：做一个完整报价应用，串起静态路由、loader、原生表单、`Form` 增强和交互岛。
- **核心**
  - [组件](/zh/core/components/)：`openElement` sidecar、信号、生命周期钩子、上下文、插槽、shadow 样式与独立 `defineElement`。
  - [路由与数据](/zh/core/routing/)：文件路由、静态与动态渲染、loader、action、`head`、API 路由、中间件、错误边界和响应辅助函数。
- **指南**
  - [表单](/zh/guides/forms/)：原生表单生命周期、`Form` 增强、服务端校验、具名 action、上传与 CSRF 交互。
  - [样式与 DSD](/zh/guides/styling/)：文档 CSS、Tailwind v4、shadow 样式、DSD 首绘交付、自定义属性、`::part()`、暗色模式与表单边界。
  - [安全](/zh/guides/security/)：同源写入保护、代理、显式豁免、HTML 信任边界、CSP 与内置安全响应头。
  - [部署与运行时](/zh/guides/deployment/)：静态托管、Node.js 上的 `oe start`、WinterCG 与边缘运行时、Hono 集成、缓存与反向代理检查。
  - [Lit 与独立互操作](/zh/guides/interop/)：Lit 服务端渲染为 DSD、按需水合、共享 CSS 变量与事件，以及在 Router 之外使用 `defineElement`。
  - [CLI、配置与测试](/zh/guides/cli-and-config/)：完整的 `oe` 命令参考、`vite.config.ts` 中的框架选项、脚手架参数和测试模式。

## 第一个页面

页面就是 `app/routes` 下的一个 `.tsx` 文件。默认导出返回 JSX，`head` 用普通对象描述文档标题和描述：

```tsx
// app/routes/index.tsx
export const head = {
  title: '第一个页面',
  description: '在 JavaScript 到达之前就已经完整的 HTML。',
};

export default function HomePage() {
  return <main><h1>你好，openElement</h1><p>保存文件，开发服务器会刷新页面。</p></main>;
}
```

默认情况下，这个页面在构建时渲染成 HTML。浏览器拿到的是完整内容，即使脚本被禁用也能阅读，并且页面本身不发送 JavaScript。

## 添加一个 island

需要交互时，把组件放在 `app/components`，给它一个普通的 `openElement` sidecar，然后在页面里直接使用它推导出的标签。下面这个组件只在浏览器空闲时激活，并在服务端先通过声明式 Shadow DOM 输出初始内容：

```tsx
// app/components/site-counter.tsx
import { signal } from '@openelement/element';

export const openElement = { root: 'shadow', hydrate: 'idle' };

export default function SiteCounter() {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>已点击 {count.value} 次</button>;
}
```

在页面里写 `<site-counter></site-counter>` 即可。组件文件名决定标签名；`signal` 只更新依赖它的那段 DOM，不重建整棵组件树。需要自己的样式时，在 sidecar 的 `styles` 中声明相对的 CSS 文件。TypeScript 的基础类型 props（`string`、`number`、`boolean`）会自动推导为响应式 kebab-case 属性，默认值取类型零值或函数参数默认值，因此类型为 `props: { price?: number }` 的组件不需要写 `properties`；只有覆盖默认值、设置 `reflect: true`、用 `attribute: false` 关闭属性、改属性名，或声明非基础类型 props 时才需要 `openElement.properties`。`root: 'shadow'` 默认就使用 SSR 与声明式 Shadow DOM，因此 `ssr: true` 和 `dsd: true` 都是多余的。

## 添加一个原生表单

页面导出 `action` 后，表单在脚本加载前就能工作。action 收到提交的 `formData`，校验失败时返回 `fail(422, data)`，写入成功后返回 `redirect(location, 303)`，这样刷新页面不会重复提交。`Form` 会编译成原生 `<form method="post">`，并在脚本可用时加上渐进增强：

```tsx
// app/routes/guestbook.tsx
import { Form, fail, redirect, type ActionContext, type LoaderContext, type PageProps } from '@openelement/router';

export const render = 'dynamic';
export const head = { title: '留言' };

export function loader({ searchParams }: LoaderContext) {
  return { posted: searchParams.get('posted') ?? '' };
}

export function action({ formData }: ActionContext) {
  const note = String(formData.get('note') ?? '').trim();
  if (!note) return fail(422, { error: '请填写留言内容', note });
  return redirect(`/guestbook?posted=${encodeURIComponent(note)}`, 303);
}

export default function Guestbook({ data, actionData }: PageProps<typeof loader, typeof action>) {
  return (
    <main>
      <h1>留言</h1>
      <p>{data.posted ? `已保存：${data.posted}` : ''}</p>
      <Form method="post">
        <label>内容 <textarea name="note">{actionData?.note ?? ''}</textarea></label>
        <p role="alert">{actionData ? actionData.error : ''}</p>
        <button type="submit">提交</button>
      </Form>
    </main>
  );
}
```

禁用 JavaScript 时，浏览器直接提交表单，收到完整的 422 页面或跳转后的 HTML。脚本加载后，`<Form>` 会拦截同一次提交、发送同样的 `FormData`，并在原地替换返回的页面。两条路径共用同一个服务端 action。

## 手册结构

- **开始**：[快速开始](/zh/start/getting-started/) · [教程](/zh/start/tutorial/)
- **核心**：[组件](/zh/core/components/) · [路由与数据](/zh/core/routing/)
- **指南**：[表单](/zh/guides/forms/) · [样式与 DSD](/zh/guides/styling/) · [安全](/zh/guides/security/) · [部署与运行时](/zh/guides/deployment/) · [Lit 与独立互操作](/zh/guides/interop/) · [CLI、配置与测试](/zh/guides/cli-and-config/)
- **参考**：[API 参考](/zh/reference/) · [Element API](/zh/reference/element/) · [Router API](/zh/reference/router/) · [错误代码](/zh/errors/)
- **项目**：[博客](/zh/blog/) · [更新日志](/zh/changelog/) · [贡献指南](/zh/contributing/) · [路线图](/zh/roadmap/)

## 你能得到什么

- **默认零 JS 静态页**：页面在构建时或请求时渲染为完整 HTML；只有声明了交互的岛和需要增强的表单才会发送 JavaScript。
- **原生 Custom Elements 与声明式 Shadow DOM**：组件编译为标准标签，支持 signals、生命周期、上下文、插槽和可选 shadow root。
- **HTML 优先的表单、Action 与 CSRF**：原生 `<form>` 在禁用 JavaScript 时依然可以提交；脚本可用时由 `Form`、`action`/`actions`、校验和 CSRF 防护渐进增强。
- **基于 WinterCG 的全栈路由**：文件路由、loader、action、API 路由、重定向、错误边界，以及以标准 `(request, env, platform) => Response` 导出的服务端处理器。
- **跨框架可移植**：Custom Elements 可以独立运行在 Vite 页面、Router 应用，也能与 Lit 或其他 Web Components 库共存互操作。

## 项目与资源

- [GitHub 仓库](https://github.com/open-element/openelement)：源码与问题跟踪。
- [仓库中的示例](https://github.com/open-element/openelement/tree/main/examples)：与框架源码一起维护的可运行应用。
- [llms.txt](/llms.txt)：面向工具的站点索引，列出主要文档与参考页。

## 下一步

从[快速开始](/zh/start/getting-started/)创建项目，或直接跟[教程](/zh/start/tutorial/)写出一个能提交表单的页面。遇到构建或运行错误时，在[错误代码](/zh/errors/)中查找对应代码。框架与运行时诊断使用 `OE_` 家族（例如 `OE_CSRF_INVALID_ALLOWED_ORIGIN`、`OE_SSG_CSP_META_UNSUPPORTED`）；文件路由作者与迁移诊断使用带连字符的 `OE-ROUTE-`、`OE-MIGRATE-` 家族（例如 `OE-ROUTE-006`）。错误索引会把两种写法归在同一个列表里。
