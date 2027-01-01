---
title: '常见问题'
lede: '直接、简短地回答开发者在采用 openElement 之前最常问的问题。'
---

## 为什么选择 Web Components？

Custom Elements 与声明式 Shadow DOM 是浏览器标准：写一次的组件可以在纯 HTML、Vite、Router 应用、Lit 页面和第三方设计系统里直接运行，无需框架专属的包装运行时。openElement 在这套平台模型周围补齐缺失的全栈层——TSX 编译、signals、文件路由、SSR/SSG、原生表单、CSRF 与 WinterCG 处理器——而不是再造一个组件运行时。取舍也很坦白：你得到的是平台边界与互操作性，而不是带虚拟 DOM 的框架自有组件生态。见[组件](/zh/core/components/)与[对比选型](/zh/guides/compare/)。

## 用 Light DOM 还是 Shadow DOM？

默认是 Light DOM：零配置组件直接渲染进文档树，继承文档样式并适配原生表单控件。需要样式隔离时，让组件根返回 `<template shadowrootmode="open">`（或 `"closed"`）即可启用 Shadow DOM；这时副作用导入的 CSS（`import './counter.css'`）会进入该 shadow root，而不是文档 head。CSS 自定义属性和 `::part()` 在开放与封闭边界上都有效。需要关联表单的自定义元素调用 `useFormInternals()` 获取平台 `ElementInternals`，并自动生成 `static formAssociated = true`；注意关联要等组件脚本加载后才生效，所以无 JavaScript 也必须可靠提交时，请把 `<form>` 和原生输入留在 Light DOM。见[样式与 DSD](/zh/guides/styling/)与[表单](/zh/guides/forms/)。

## 需要使用 `defineElement` 吗？

不需要——应用编排不使用它。组件就是普通 TSX 函数；编译器根据源码推断 static（0 B JS）还是 live（Custom Element）、推导确定性标签、默认 Light DOM，并从 ESM CSS 导入获取样式。水合在 JSX 调用点选择：`<MyCounter hydrate="visible" />`（默认 `"load"`，还支持 `"idle"`、`"visible"` 与 `"only"`）。`defineElement` 是 Layer-2 逃生舱，只用于可发布的 npm 组件包——此时必须显式声明公开 `tag`，否则构建以 `OE_COMPONENT_PACKAGE_BUILD_TAG_REQUIRED` 失败——以及独立包模块的显式 tag 覆盖。用 `oe explain` 查看组件的存活判定、标签、根模式、水合策略与实测字节数，用 `oe cem` 输出 Custom Elements Manifest。见[组件](/zh/core/components/)与 [Lit 与独立互操作](/zh/guides/interop/)。

## 可以使用 Tailwind、Lit 或现有 Web Components 吗？

三者都可以：

- **Tailwind v4** 通过 `@tailwindcss/vite` 配置，主题入口写在 `app/styles/theme.css`；框架选项统一放在 `vite.config.ts` 的 `openElement({ ... })` 调用里。
- **Lit 与 Web Awesome** 通过 `@openelement/router/lit` 服务端渲染为声明式 Shadow DOM，通过 `@openelement/router/lit/hydrate` 延迟水合，并用祖先 WCCG 上下文作用域加零依赖 `LitContextController` 适配器与 Element 交互岛共享状态。
- **现有 Custom Elements** 可以直接导入、注册并在同页使用；无需桥接运行时，必要时共享 CSS 自定义属性与事件即可。

没有导入 Lit 的路由不会加载 Lit，因此非 Lit 页面不发送任何 Lit 字节。见[样式与 DSD](/zh/guides/styling/)与 [Lit 与独立互操作](/zh/guides/interop/)。

## 运行时有多大？

静态页面发送 **0 B** 框架 JavaScript。按冻结的[运行时体积预算](https://github.com/open-element/openelement/blob/main/docs/architecture/runtime-size-budget.md)。基础编译交互岛 fixture 的静态闭包实测为 **5,779 B** gzip（Light DOM 计数器）与 **5,973 B** gzip（Shadow DSD 生成器）（每文件静态闭包口径）。特性有成本：表单、keyed 列表与上下文会按需带入各自特性模块，并单独计量。

在 `openelement.org` 当前生产构建中，编译态实时交互岛实测：Shadow DSD 首屏岛 **26,873 B** raw / **10,516 B** gzip，Light DOM 报价轨道 **23,340 B** raw / **9,522 B** gzip；Lit 轨道为 **28,067 B** raw / **10,829 B** gzip。首页初始模块图为 **33,911 B** raw / **14,153 B** gzip，加载时实际下载的 JavaScript（初始图加 `load` 策略急加载交互岛分块）为 **46,150 B** raw / **18,988 B** gzip——两者都包含搜索、主题脚本等站点外壳，而非框架运行时。体积取决于交互岛用到的特性；请用 `oe build` 记录的账本与 `oe explain` 测量自己的构建。

## 页面需要 JavaScript 吗？没有 JS 表单怎么工作？

不需要。页面在构建时或请求时渲染为完整 HTML，交互岛只按调用点策略水合。原生 `<form method="post">` 在禁用 JavaScript 时也能提交：`action` 校验 `formData`，失败返回 `fail(422, data)`，成功返回 `redirect(location, 303)`。`<Form>` 会编译成同一张原生表单，并在脚本可用时渐进增强提交：原地替换返回的页面。POST、loader 与 API 路由需要请求时服务端（`dist/server/index.js`）；纯静态托管只提供预构建的 GET 页面。见[表单](/zh/guides/forms/)与[部署与运行时](/zh/guides/deployment/)。

## openElement 是单页应用（SPA）框架吗？

不是。openElement 是 HTML 优先的多页/SSG/SSR 交互岛框架，不面向画布编辑器、密集实时仪表盘这类重客户端 SPA；强绑定 React UI 生态的团队也可以选择 React Router 或 Remix。需要 Astro 式内容站点、SvelteKit 的一体化 Svelte 模型或单独使用 Lit 组件时，它们同样是好选择。公平取舍见[对比选型](/zh/guides/compare/)。

## 可以在 React 或 Vue 中使用吗？

可以在 React、Vue 或普通静态 HTML 中消费 openElement Custom Elements：导入组件模块完成标签注册，然后渲染标签（非基础类型值通过 DOM property 设置），并监听 `CustomEvent`。openElement 不会在编译器或路由器内嵌入 React 或 Vue；React 重度应用请结合[对比选型](/zh/guides/compare/)权衡，互操作细节见 [Lit 与独立互操作](/zh/guides/interop/)。

## Beta 4 → 1.0 的稳定性与迁移路径是什么？

Beta 4 冻结统一作者契约：零配置 TSX 组件、调用点水合、原生 `<template shadowrootmode>` DSD 根、`useFormInternals()`，以及仅限组件包与显式标签的 Layer-2 `defineElement`。Beta 3 的 `export const openElement = { ... }` sidecar、手写交互岛标签和多余的 `globalThis.` 前缀在 Beta 4 双轨窗口内仍被接受并给出 `OEC9051` / `OEC9058` 警告，将在 Beta 5 / 1.0 RC 移除。迁移时先运行 `oe migrate beta4 --dry-run`，再执行 `oe migrate beta4`（幂等 AST 代码重写，支持 `--json` 报告，并对无法自动编码的语义留下 TODO 标记），最后用 `oe doctor --strict` 验证。组件包 ABI 保持 v1，预编译的 Beta 3 包在声明的运行时版本范围内仍可使用。阅读 [Beta 3 → Beta 4 迁移指南](https://github.com/open-element/openelement/blob/main/docs/architecture/beta4-migration.md)，并在[错误代码](/zh/errors/)中查找诊断。

## 在哪里提问或报告问题？

有问题、想法或作品展示请到 [GitHub Discussions](https://github.com/open-element/openelement/discussions)，可复现的 bug 请开 [GitHub issue](https://github.com/open-element/openelement/issues)，安全漏洞请按[安全策略](https://github.com/open-element/openelement/blob/main/SECURITY.md)报告。贡献流程与评审规则见[贡献指南](/zh/contributing/)。

另见：[对比选型](/zh/guides/compare/)、[文档首页](/zh/docs/)、[错误代码](/zh/errors/)与[贡献指南](/zh/contributing/)。
