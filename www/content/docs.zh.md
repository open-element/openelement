---
title: '文档'
lede: '用普通 TSX 构建 HTML 优先的应用：默认零 JavaScript 静态页、按需激活的原生 Custom Elements 交互岛，以及基于 WinterCG 的全栈路由。'
---

openElement 把浏览器当作应用的运行时。页面和组件都是普通的 TSX 模块：页面默认导出一个函数并输出完整 HTML；组件函数只有在编译器证明存在响应式状态或浏览器事件处理器时才会变成可交互的原生 Custom Element。静态内容、交互岛和服务端路由共用同一套 TSX——源码和浏览器收到的 HTML 之间没有专有 DSL。

整个模型有三个部分：

- **页面**：`app/routes` 里的路由模块，默认导出页面函数，并可具名导出 `head`、`loader`、`action`/`actions`、`render`、`staticPaths` 与 `middleware`。静态页面在构建时渲染为完整 HTML，不发送页面 JavaScript；声明 `render = 'dynamic'` 的页面每次请求时渲染。
- **交互岛**：`app/components` 里的零配置 TSX 函数。编译器在构建期对每个函数分类：静态组件会擦除为纯服务端 HTML、`0 B` JavaScript；live 组件编译为原生 Custom Element。默认使用 Light DOM，通过 `<template shadowrootmode="open">`（或 `"closed"`）选择 Shadow DOM；样式用标准的 `import './x.css'` 副作用导入声明；水合策略在 JSX 调用点选择（默认 `hydrate="load"`，另有 `"idle"`、`"visible"` 与 `"only"`）。表单关联元素调用 `useFormInternals()`。
- **服务端路由**：处理请求时逻辑——loader 取数据，action 处理 HTML 表单提交、校验和 PRG 跳转，API 路由在 WinterCG 边界上以标准 `Request`/`Response` 应答。表单不依赖 JavaScript 就能提交；`Form`、客户端导航和 CSRF 检查在同一路径上渐进增强。

浏览器需要的全部是 Web 标准：HTML、CSS、Custom Elements、声明式 Shadow DOM、原生表单与 Fetch。框架运行在构建期和服务端；浏览器只收到 HTML、CSS、Custom Elements，以及交互岛或增强表单显式声明的少量 JavaScript。

## 三个包

| 包 | 负责什么 | 何时安装或导入 |
| --- | --- | --- |
| `@openelement/element` | 作者与运行时原语：`signal`、`computed`、`effect`、`batch`、`untrack`、生命周期与上下文 intrinsic、`ref`、`useFormInternals`、`trustedHtml`、错误遥测、面向可发布组件包与显式 `tag` 覆盖的 Layer-2 `defineElement` 逃生舱、独立 Vite 插件 `@openelement/element/vite`，以及 CSS 模块类型入口 `@openelement/element/css-modules`。 | 在普通 Vite 项目里独立使用 Custom Element 时直接安装；Router 应用会把它作为依赖带入，在组件中从 `@openelement/element` 导入原语即可。 |
| `@openelement/router` | 文件路由、loader、action、`Form`、`PageHead`、错误边界、Vite 构建插件 `@openelement/router/vite`、显式 HTTP 入口（`/http`、`/vite/http`、`/hono`）、Lit SSR 适配器（`/lit`、`/lit/hydrate`）、内置中间件，以及 `oe` / `openelement` CLI（包含 `oe explain`、`oe doctor`、`oe cem` 与 `oe migrate beta4`）。 | 每个 Router 应用都依赖它。从 `@openelement/router` 导入作者类型和辅助函数，通过 `@openelement/router/vite` 配置 Vite，通过 `oe` 可执行文件运行生命周期命令。 |
| `@openelement/create` | `npm create @openelement` 背后的脚手架，提供 `showcase`、`http` 与 `oros` 模板。 | 由 `npm create` 按需下载运行，不需要加入应用依赖。 |

一个 Router 应用只需要 `@openelement/router`（组件导入还需要 `@openelement/element`），构建期再加上 Vite 和 Tailwind。不需要安装其他框架包。

## 手册地图

手册按阅读顺序包含十二个页面：

- **开始**
  - [快速开始](/zh/start/getting-started/)：创建项目、认识起步结构、改出第一个页面和交互岛。
  - [教程](/zh/start/tutorial/)：做一个完整报价应用，串起静态路由、loader、原生表单、`Form` 增强和交互岛。
- **核心**
  - [组件](/zh/core/components/)：零配置组件、自动静态/live 推断、调用点水合、原生声明式 Shadow DOM、信号、生命周期钩子、上下文、插槽、`useFormInternals()` 表单关联，以及面向发布包的 Layer-2 逃生舱。
  - [路由与数据](/zh/core/routing/)：文件路由、静态与动态渲染、loader、action、`head`、API 路由、中间件、错误边界和响应辅助函数。
- **指南**
  - [表单](/zh/guides/forms/)：原生表单生命周期、`Form` 增强、服务端校验、具名 action、上传、表单关联元素与 CSRF 交互。
  - [样式与 DSD](/zh/guides/styling/)：文档 CSS、Tailwind v4、ESM CSS 导入、原生 DSD 首绘交付、自定义属性、`::part()`、暗色模式与表单边界。
  - [安全](/zh/guides/security/)：同源写入保护、代理、显式豁免、HTML 信任边界、CSP 与内置安全响应头。
  - [部署与运行时](/zh/guides/deployment/)：静态托管、Node.js 上的 `oe start`、WinterCG 与边缘运行时、Hono 集成、缓存与反向代理检查。
  - [Lit 与独立互操作](/zh/guides/interop/)：Lit 服务端渲染为 DSD、按需水合、共享 CSS 变量与上下文，以及在 Router 之外运行 Element。
  - [CLI、配置与测试](/zh/guides/cli-and-config/)：完整的 `oe` 命令参考（含 `explain`、`doctor`、`cem`、`migrate beta4`）、`vite.config.ts` 中的框架选项、脚手架参数和测试模式。
  - [对比](/zh/guides/compare/)：与 Astro、SvelteKit、Remix / React Router 和 Lit 的诚实技术对比，以及在什么情况下应该选择其他工具。
  - [常见问题](/zh/guides/faq/)：关于 Web Components、Light 与 Shadow DOM、Tailwind 与 Lit 互操作、运行时体积和 Beta 4 → 1.0 稳定性故事的简短回答。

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

需要交互时，把组件放在 `app/components`。它就是普通函数：不需要包装调用，也不需要配置对象。组件需要独立 shadow 树时，把 `<template shadowrootmode="open">` 作为根 JSX 元素，并像平常一样导入样式表：

```tsx
// app/components/site-counter.tsx
import { signal } from '@openelement/element';
import './site-counter.css';

export default function SiteCounter({ start = 0 }: { start?: number }) {
  const count = signal(start);
  return (
    <template shadowrootmode="open">
      <button type="button" onClick={() => count.value++}>已点击 {count.value} 次</button>
    </template>
  );
}
```

在页面里导入它，并在调用点选择该实例何时水合：

```tsx
// app/routes/index.tsx
import SiteCounter from '../components/site-counter';

export default function HomePage() {
  return (
    <main>
      <h1>你好，openElement</h1>
      <SiteCounter start={3} hydrate="idle" />
    </main>
  );
}
```

模型的工作方式：

- **静态还是 live 由编译器推断，不需要手动声明。** 没有响应式状态、生命周期钩子、`ref`、表单 internals 或 JSX 事件处理器的函数保持为静态服务端组件，发送 `0 B` JavaScript。使用 `signal`、`computed`、`effect`、`onConnect`、`ref`、`useFormInternals`、事件处理器或 live 子组件，就会成为 live Custom Element 交互岛。无法静态证明的动态展开或动态标签会以带位置的编译器诊断 fail closed。
- **默认 Light DOM，Shadow DOM 使用原生 HTML DSD。** 普通函数直接渲染进文档树并使用文档样式。以 `<template shadowrootmode="open">`（或 `"closed"`）为根即可选择 Shadow DOM；`shadowrootdelegatesfocus` 等标准 DSD 属性会原样转发，该模块中的副作用 CSS 导入会挂到 shadow root，而不是进入文档 `<head>`。没有 `shadowrootmode` 的普通 `<template>` 仍然是标准模板元素。
- **水合是调用点的选择。** 每个 live 组件默认 `hydrate="load"`。写 `hydrate="idle"` 等浏览器空闲，写 `hydrate="visible"` 等进入视口，写 `hydrate="only"` 表示跳过 SSR 标记的纯客户端组件。`hydrate` 是编译器在 live JSX 调用点上保留的 prop；组件若声明同名用户 prop 会 fail closed。
- **样式就是 ESM 导入。** 应用代码里 `import './site-counter.css'` 是唯一的样式声明通道；shadow 组件的样式留在 shadow root 内，Light DOM 组件的样式进入文档样式表。
- **标签是确定性的，也可检查。** 编译器根据组件模块/名称推导出确定性的 kebab-case 标签并记录进构建账本。`oe explain app/components/site-counter.tsx`（脚本与 Agent 可加 `--json`）会打印静态/live 判定、触发点、生成的标签、根模式、水合策略、关联样式表、驱动层级与实测字节。`oe cem` 为项目的 live 组件输出 Custom Elements Manifest，`oe doctor` 检查项目健康与配置。应用组件不需要显式包装；Layer-2 包逃生舱见[组件](/zh/core/components/)。
- **表单关联使用 `useFormInternals()`。** 在组件内调用 `const internals = useFormInternals()`，编译器会自动生成 `static formAssociated = true`；使用 `internals.setFormValue(...)` 和平台 `ElementInternals` 的其余 API。见[组件](/zh/core/components/)与[表单](/zh/guides/forms/)。
- **Props 边界会被编译期检查。** 基础 TypeScript props 自动推导为响应式 kebab-case 属性，默认值取自解构参数。从服务端页面或静态父组件传入 live 交互岛的 props 必须静态可序列化（基础类型与普通 JSON 对象/数组）；回调或 signal 只在 live 组件之间传递。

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

## 术语表

下面这些术语描述模型的组成部分，链接的指南里有完整展开与示例。

- **交互岛（Island）**：一个自行水合的交互组件；页面其余部分已经可读，不必等它。静态页面发送 `0 B` 框架 JavaScript，只有 live 交互岛会增加客户端分块，调用点的 `hydrate` 策略决定它何时加载。见[组件](/zh/core/components/)。
- **声明式 Shadow DOM（DSD）**：浏览器在解析 HTML 时、任何 JavaScript 运行之前，就能建立并给 shadow 树应用样式的原生 `<template shadowrootmode="open">`（或 `"closed"`）语法。openElement 组件把该模板作为根 JSX 即完成选择。见[样式与 DSD](/zh/guides/styling/)与[组件](/zh/core/components/)。
- **水合（Hydration）**：浏览器把服务端已经渲染好的 HTML 升级为可交互 Custom Element，同时编译器生成的 `claim` 直接把事件监听和响应式绑定挂到已有 DOM 上，而不是重建整棵树。输入草稿、焦点与节点身份都能保留。见[组件](/zh/core/components/)。
- **静态组件与 live 组件**：编译器的构建期分类——静态函数渲染为纯 HTML、`0 B` JavaScript；live 函数（使用 signals、生命周期钩子、`ref`、`useFormInternals()`、事件处理器或 live 子组件）会变成原生 Custom Element 交互岛。

## 手册结构

- **开始**：[快速开始](/zh/start/getting-started/) · [教程](/zh/start/tutorial/)
- **核心**：[组件](/zh/core/components/) · [路由与数据](/zh/core/routing/)
- **指南**：[表单](/zh/guides/forms/) · [样式与 DSD](/zh/guides/styling/) · [安全](/zh/guides/security/) · [部署与运行时](/zh/guides/deployment/) · [Lit 与独立互操作](/zh/guides/interop/) · [CLI、配置与测试](/zh/guides/cli-and-config/) · [对比](/zh/guides/compare/) · [常见问题](/zh/guides/faq/)
- **参考**：[API 参考](/zh/reference/) · [Element API](/zh/reference/element/) · [Router API](/zh/reference/router/) · 带锚点的[错误指南](/zh/errors/)
- **项目**：[博客](/zh/blog/) · [更新日志](/zh/changelog/) · [贡献指南](/zh/contributing/) · [路线图](/zh/roadmap/)

## 你能得到什么

- **默认零 JS 静态页**：页面在构建时或请求时渲染为完整 HTML；只有 live 交互岛和需要增强的表单才会发送 JavaScript。
- **零配置原生 Custom Elements 与声明式 Shadow DOM**：普通 TSX 函数编译为标准标签——默认 Light DOM，用原生 `<template shadowrootmode>` 选择 Shadow DOM，支持调用点水合（`load` / `idle` / `visible` / `only`）、signals、生命周期钩子、上下文、插槽与 `useFormInternals()` 表单关联。
- **HTML 优先的表单、Action 与 CSRF**：原生 `<form>` 在禁用 JavaScript 时依然可以提交；脚本可用时由 `Form`、`action`/`actions`、校验和 CSRF 防护渐进增强。
- **基于 WinterCG 的全栈路由**：文件路由、loader、action、API 路由、重定向、错误边界，以及以标准 `(request, env, platform) => Response` 导出的服务端处理器。
- **跨框架可移植**：Custom Elements 可以独立运行在 Vite 页面、Router 应用，也能与 Lit 或其他 Web Components 库共存互操作。

运行时体积经过实测，而不是估算。首屏框架 JavaScript 为 **0 B**。仓库运行时体积预算中的基础交互岛固件静态闭包分别为 **5,779 B gzip**（light counter）与 **5,973 B gzip**（shadow DSD scaffolder）。在官网当前的生产构建里，Shadow DSD 首屏岛闭包为 **26,873 B raw / 10,516 B gzip**，Light DOM 报价轨道为 **23,340 B raw / 9,522 B gzip**，Lit 轨道为 **28,067 B raw / 10,829 B gzip**；首页初始模块图为 **33,911 B raw / 14,153 B gzip**，首页加载时 JavaScript 为 **46,150 B raw / 18,988 B gzip**（包含站点自身脚本，不是框架运行时）。

## 从 Beta 3 升级

Beta 4 双轨兼容窗口内，Beta 3 写法仍可编译：`export const openElement = { ... }` sidecar、手写交互岛标签和多余的 `globalThis.` 前缀会给出 `OEC9051` / `OEC9058` 弃用警告，并在 Beta 5 / 1.0 RC 移除。先运行 `oe migrate beta4 --dry-run` 预览 AST 代码重写，再执行 `oe migrate beta4` 完成迁移，最后用 `oe doctor --strict` 确认没有残留 sidecar。详见 [Beta 3 → Beta 4 迁移指南](https://github.com/open-element/openelement/blob/main/docs/architecture/beta4-migration.md)与[错误指南](/zh/errors/#OEC9051)。

## 项目与资源

- [GitHub 仓库](https://github.com/open-element/openelement)：源码与问题跟踪。
- [GitHub Discussions](https://github.com/open-element/openelement/discussions)：提问、想法、作品展示与设计讨论。
- [仓库中的示例](https://github.com/open-element/openelement/tree/main/examples)：与框架源码一起维护的可运行应用。
- [llms.txt](/llms.txt)：面向工具的站点索引，列出主要文档与参考页。

## 下一步

从[快速开始](/zh/start/getting-started/)创建项目，或直接跟[教程](/zh/start/tutorial/)写出一个能提交表单的页面。在[对比](/zh/guides/compare/)里了解框架取舍，在[常见问题](/zh/guides/faq/)里查看开发者常问的问题。遇到构建或运行错误时，在带锚点的[错误指南](/zh/errors/)中查找对应代码与 `#CODE` 锚点：运行时与框架诊断使用 `OE_` 家族（例如 [`OE_CSRF_INVALID_ALLOWED_ORIGIN`](/zh/errors/#OE_CSRF_INVALID_ALLOWED_ORIGIN)、[`OE_SSG_CSP_META_UNSUPPORTED`](/zh/errors/#OE_SSG_CSP_META_UNSUPPORTED)）；文件路由作者诊断使用 `OE-ROUTE-`（例如 [`OE-ROUTE-006`](/zh/errors/#OE-ROUTE-006)）；编译器使用 `OEC####`（例如 [`OEC9043`](/zh/errors/#OEC9043)、[`OEC9051`](/zh/errors/#OEC9051)）；组件包构建使用 `OE_COMPONENT_PACKAGE_BUILD_`；CLI 使用 `OE_DOCTOR_`、`OE_EXPLAIN_` 与 `OE_SCAN`。运行 `oe explain <file-or-route> [--json]` 查看组件存活性与字节，运行 `oe doctor [--strict]` 检查项目健康。
