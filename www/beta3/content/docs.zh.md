---
title: '文档'
lede: 'openElement 1.0.0-beta.3 中文手册：从第一个页面到交互岛、路由、表单与安全边界。'
---

这份手册对应 openElement 的 `1.0.0-beta.3` 候选版本。Beta 3 把页面和组件都收敛为普通的 TSX 模块：路由文件默认导出一个页面函数，交互组件用一个 `openElement` sidecar 声明交付方式。你不需要先学一套专有 DSL，再回头理解浏览器实际收到的 HTML。

手册按“先跑起来，再理解机制”的顺序组织。第一次使用，建议从[快速开始](/zh/start/getting-started/)读起；已经有一个 Beta 2 项目，直接看[从 Beta 2 迁移](/zh/guides/migration/)。

## 从这里开始

- [快速开始](/zh/start/getting-started/)：创建项目，认识起步结构，改出第一个页面。
- [教程](/zh/start/tutorial/)：写一个只读报价页和一个带校验的原生表单，理解静态与请求时渲染的差别。
- [组件](/zh/core/components/)：声明交互组件、管理信号与生命周期，理解服务器组件和编译组件的分工。
- [路由与数据](/zh/core/routing/)：文件路由、loader、action、布局、API 路由与错误边界。
- [表单](/zh/guides/forms/)：原生提交、`Form` 增强、校验与具名 action。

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

默认情况下，这个页面在构建时渲染成 HTML。浏览器拿到的是完整内容，即使脚本被禁用也能阅读。

## 添加一个 island

需要交互时，把组件放在 `app/components`，给它一个普通的 `openElement` sidecar，然后在页面里直接使用它推导出的标签。下面这个组件只在浏览器空闲时激活，并在服务端先输出初始内容：

```tsx
// app/components/site-counter.tsx
import { signal } from '@openelement/element';

export const openElement = { root: 'shadow', hydrate: 'idle', ssr: true, dsd: true };

export default function SiteCounter() {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>已点击 {count.value} 次</button>;
}
```

在页面里写 `<site-counter></site-counter>` 即可。组件文件名决定标签名；`signal` 只更新依赖它的那段 DOM，不重建整棵组件树。需要自己的样式时，在 sidecar 的 `styles` 中声明相对的 CSS 文件。

## 手册结构

- **开始**：[快速开始](/zh/start/getting-started/) · [教程](/zh/start/tutorial/)
- **核心**：[组件](/zh/core/components/) · [路由与数据](/zh/core/routing/)
- **指南**：[样式与 DSD](/zh/guides/styling/) · [表单](/zh/guides/forms/) · [安全](/zh/guides/security/) · [从 Beta 2 迁移](/zh/guides/migration/)
- **参考**：[API 参考](/zh/reference/) · [Element API](/zh/reference/element/) · [Router API](/zh/reference/router/) · [错误代码](/zh/errors/)
- **项目**：[博客](/zh/blog/) · [更新日志](/zh/changelog/) · [贡献指南](/zh/contributing/) · [路线图](/zh/roadmap/)

## Beta 3 的新变化

- **直接页面函数**：页面默认导出函数，用 `head`、`render`、`loader`、`action`、`actions`、`staticPaths`、`middleware` 等具名导出声明能力，不再需要额外的页面定义包装。
- **组件与岛屿同目录**：`app/components` 同时容纳服务器组件和交互组件，非空的 `app/islands` 目录会报 `OE-MIGRATE-002`。
- **`_error.tsx` 错误边界**：最近的边界捕获 loader、action 与渲染异常；`redirect()`、`notFound()` 不进入边界。未匹配路径由 `404.tsx` 渲染。
- **Oros 0.2.2 与内置 Basecoat 默认主题**：文档生成器现以内置 Basecoat（纯 CSS）+ Tailwind v4 文档主题作为默认样式，可用 `theme` 覆盖，也可用 `theme: false` 退出。本站仍使用自己的 TSX 页面外壳和主题入口；Basecoat 与 Tailwind v4 不是 Router 应用的必需依赖。
- **Element 与 Lit**：Element 把 TSX 函数组件编译为原生 Custom Element，并支持声明式 Shadow DOM；Router 仍提供可选的 Lit DSD SSR 适配器（`@openelement/router/lit`）。

## 项目与资源

- [GitHub 仓库](https://github.com/open-element/openelement)：源码、示例与问题跟踪。
- [Agent contract](https://github.com/open-element/openelement/blob/main/docs/agent-contract.md)：仓库对编码代理的工作约定，以及构建与测试入口。
- [llms.txt](/llms.txt)：面向工具的站点索引，列出主要文档与参考页。
- [Oros 0.2.2 更新日志](https://github.com/open-element/openelement/blob/main/oros/CHANGELOG.md)：内容管线与离线手册生成器的本版变化。

## 下一步

从[快速开始](/zh/start/getting-started/)创建项目，或直接跟[教程](/zh/start/tutorial/)写出一个能提交表单的页面。遇到构建或运行错误时，在[错误代码](/zh/errors/)中按 `OE-` 前缀查找处理建议。
