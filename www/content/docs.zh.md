---
title: '文档'
lede: '用普通 TSX 构建 HTML 优先的应用：默认零 JavaScript 静态页、按需激活的原生 Custom Elements 交互岛，以及基于 WinterCG 的全栈路由。'
---

openElement 把浏览器当作应用的运行时。页面和组件都是普通的 TSX 模块：页面默认导出一个函数并输出完整 HTML，交互组件只多一个 `openElement` sidecar，然后编译成原生 Custom Element。静态内容和交互岛使用同一套 TSX——源码和浏览器收到的 HTML 之间没有专有 DSL。

手册按“先跑起来，再理解机制”的顺序组织。第一次使用，建议从[快速开始](/zh/start/getting-started/)读起；想直接看真实应用，可以浏览[示例展示](/zh/examples/)；理解模型请看[组件](/zh/core/components/)与[路由与数据](/zh/core/routing/)。

## 从这里开始

- [快速开始](/zh/start/getting-started/)：创建项目，认识起步结构，改出第一个页面。
- [教程](/zh/start/tutorial/)：写一个只读报价页和一个带校验的原生表单，理解静态与请求时渲染的差别。
- [组件](/zh/core/components/)：声明交互组件、管理信号与生命周期，理解服务器组件和编译组件的分工。
- [路由与数据](/zh/core/routing/)：文件路由、loader、action、布局、API 路由与错误边界。
- [表单](/zh/guides/forms/)：原生 HTML 提交、`Form` 增强、校验、具名 action 与 CSRF 防护。
- [示例展示](/zh/examples/)：可编辑订单岛、Cloudflare Workers 与 CloudBase 部署、独立 Vite 组件、Lit 互操作。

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
- **指南**：[样式与 DSD](/zh/guides/styling/) · [表单](/zh/guides/forms/) · [安全](/zh/guides/security/)
- **示例**：[示例展示](/zh/examples/)，源码位于 [examples 目录](https://github.com/open-element/openelement/tree/main/examples)
- **参考**：[API 参考](/zh/reference/) · [Element API](/zh/reference/element/) · [Router API](/zh/reference/router/) · [错误代码](/zh/errors/)
- **项目**：[博客](/zh/blog/) · [更新日志](/zh/changelog/) · [贡献指南](/zh/contributing/) · [路线图](/zh/roadmap/)

## 你能得到什么

- **默认零 JS 静态页**：页面在构建时或请求时渲染为完整 HTML；只有声明了交互的岛才会发送 JavaScript。
- **原生 Custom Elements 与声明式 Shadow DOM**：组件编译为标准标签，支持 signals、生命周期、插槽和可选 shadow root。
- **HTML 优先的表单、Action 与 CSRF**：原生 `<form>` 在禁用 JavaScript 时依然可以提交；脚本可用时由 `Form`、`action`/`actions`、校验和 CSRF 防护渐进增强。
- **基于 WinterCG 的全栈路由**：文件路由、loader、action、API 路由、重定向、错误边界，以及以标准 `(request, env) => Response` 导出的服务端处理器。
- **跨框架可移植**：Custom Elements 可以独立运行在 Vite 页面、Router 应用，也能与 Lit 或其他 Web Components 库共存互操作。

## 项目与资源

- [GitHub 仓库](https://github.com/open-element/openelement)：源码、示例与问题跟踪。
- [示例源码](https://github.com/open-element/openelement/tree/main/examples)：每个展示页都链接到可直接运行的示例。
- [llms.txt](/llms.txt)：面向工具的站点索引，列出主要文档与参考页。

## 下一步

从[快速开始](/zh/start/getting-started/)创建项目，或直接跟[教程](/zh/start/tutorial/)写出一个能提交表单的页面。遇到构建或运行错误时，在[错误代码](/zh/errors/)中按 `OE-` 前缀查找处理建议。
