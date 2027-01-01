---
title: '对比 openElement'
lede: '与 Astro、SvelteKit、Remix / React Router 和 Lit 的坦诚技术对比：各自适合什么模型，以及何时应该选择别的工具。'
---

openElement 是一个建立在浏览器标准之上的 HTML 优先全栈框架。页面就是普通 TSX 模块，默认渲染为完整 HTML 且不发送 JavaScript；交互部分编译为原生 Custom Elements，通过 `<template shadowrootmode>` 自愿启用声明式 Shadow DOM（DSD），并且只加载交互岛所需的 JavaScript。本文说明这种模型擅长什么、与四个成熟工具的区别，以及什么时候其他工具更合适。

## openElement 优化的是什么

- **JavaScript 到达之前就有完整 HTML**：静态路由在构建期渲染，页面 JavaScript 为 `0 B`。原生表单无需脚本即可提交；水合只负责增加交互行为。
- **浏览器原生组件**：live 组件编译为标准 Custom Element，带细粒度 signals 与编译器生成的 DOM `claim`；Shadow DOM 通过原生 DSD 语法启用，而不是框架专有模板方言。
- **编译期 TSX、无虚拟 DOM**：普通 TypeScript 函数组件默认零配置，具备存活推断、确定性标签、调用点水合（`hydrate="load" | "idle" | "visible" | "only"`）与编译期诊断。
- **基于 WinterCG 的全栈路由与表单**：文件路由、`loader`、`action`/`actions`、`Form` 渐进增强、CSRF 防护、API 路由，以及标准 `(request, env?, platform?) => Response` 处理器。
- **生产服务不依赖 Vite**：`oe build` 生成经过校验的 `dist-public/` 快照；只有在存在请求时路由时才生成纯 WinterCG 服务端入口，`oe start` 无需加载 Vite 即可提供该产物。本站生产构建使用同一套管线。
- **平台可移植性**：编译产物是标准 Custom Element；CSS 自定义属性、`::part()`、原生事件与 WCCG `context-request` 可在 Element 与 Lit 交互岛之间传递状态，无需桥接运行时。

## 一览

| 方面 | openElement | Astro | SvelteKit | Remix / React Router | Lit |
| --- | --- | --- | --- | --- | --- |
| 编写模型 | 构建期编译 TSX 函数组件；默认零配置 Light DOM | `.astro` 组件配合交互岛与内容集合；交互岛使用 React/Vue/Svelte 等 | Svelte 单文件组件、编译器与 runes；可选 SPA/SSR 适配器 | React 路由模块配合 Web 标准 `loader`/`action` 函数 | Web Component 类与带标签的 `html` 模板（或 TypeScript 装饰器） |
| 交互边界 | 自动区分静态/live；每个 live 组件都是一个交互岛，并在调用点控制水合 | 每个交互岛显式写 `client:*` 指令；其余页面是 HTML | 按路由与组件边界水合；交互 UI 默认是 Svelte | 路由级水合与渐进增强；React 组件在客户端渲染 | 自行决定每个 Custom Element 的注册与加载时机 |
| SSR / shadow 输出 | 服务端 HTML，可选原生 DSD（`<template shadowrootmode>`）与外置 shadow CSS 链接 | HTML 优先的 SSR/SSG；各框架集成输出自己的组件模型 | SSR/SSG 输出 Svelte 组件；Shadow DOM 仅在自定义元素场景使用 | SSR 与 React 流式/标记输出和水合；可用 Custom Elements，但非核心模型 | `@lit-labs/ssr` 把模板渲染进声明式 Shadow DOM |
| 全栈路由与表单 | 文件路由、loader/action、原生 PRG 表单、`Form` 增强、CSRF、API 路由、WinterCG 处理器 | 基于文件的路由、endpoint 与 action，以及大量宿主适配器 | 基于文件的路由、表单 action、load 函数，以及大量宿主适配器 | 嵌套路由、loader、action 与内置渐进增强表单 API | 不内置；需自行组合路由、服务端与表单栈 |
| 生产服务 | `oe start` 在 Node.js 上提供经过校验的构建产物，无需 Vite；也可把 WinterCG 处理器部署到任意宿主 | 按适配器输出（Node、静态托管、边缘） | 按适配器输出（Node、静态托管、边缘） | 按适配器/部署目标输出；React Router 可运行在 Node 与边缘运行时 | 静态文件或自建 SSR 宿主 |
| 默认运行时姿态 | 静态页面 `0 B` 框架 JS；每个 live 交互岛只付自身编译闭包的成本 | 不加交互岛时页面 JS 为 `0 B`；交互岛需加载其 UI 框架水合 | 每个水合应用/路由加载 Svelte 运行时 | 每个水合路由/应用加载 React 运行时 | 每个组件入口加载 Lit 运行时 |

## 何时选择 openElement

当你想在同一个框架里同时得到 HTML 优先的两半——零页面 JavaScript 的静态页，以及真正是原生 Custom Element、带声明式 Shadow DOM 的交互岛——而不想引入 SPA 框架或框架专有组件语言时，openElement 很合适。它适合：

- 需要表单 action、校验、PRG 跳转与 CSRF 防护的内容站和文档站；
- 组件必须能跨服务端、跨框架和纯 HTML 保持可移植的团队；
- 严格要求 CSP、外置 DSD 样式表，且不希望首屏带框架运行时的应用；
- 希望一个 Vite 配置、内置 Node 服务路径与 WinterCG 部署边界的项目。

## Astro

### Astro 的优势

Astro 是本文中生态最成熟的 HTML 优先交互岛框架。它的优势包括庞大的适配器与集成生态、内容集合与 MDX 支持、同一页混用 React、Vue、Svelte、Solid 和 Preact 交互岛的能力，以及许多团队熟悉的显式 `client:load` / `client:idle` / `client:visible` 指令。`.astro` 组件格式对以静态内容为主的页面很有表达力，文档与社区规模也远大于 openElement。

### openElement 的不同

- **组件模型**：Astro 的交互岛通常是另一个 UI 框架组件的实例。openElement 把 TSX 直接编译成带 signals 与 DSD 的原生 Custom Element；静态组件仍是普通函数，不生成宿主标签。
- **水合默认值**：两者都默认优先 HTML，但 openElement 会自动把组件分类为静态或 live，live 组件默认 `hydrate="load"`；Astro 要求作者在每个交互岛上写 `client:*` 指令。openElement 同样在 JSX 调用点控制水合（`hydrate="idle"`、`"visible"`、`"only"`），与 Astro 指令的思路相近。
- **Shadow DOM 与 CSS**：Astro 把 shadow root 交给 UI 库或自定义元素；openElement 把原生 `<template shadowrootmode>` 作为一等根元素，并把组件 CSS 放进 DSD 模板。
- **全栈层**：Astro 有文件路由、endpoint 与 action；openElement 的 `Form` 增强、具名 action、PRG 默认行为与 CSRF 来源策略围绕原生 HTML 表单构建，同时把 WinterCG 处理器与 `oe start` 运行时作为一等导出。
- **语言**：openElement 全程使用标准 TSX 与 TypeScript 类型；Astro 在交互岛框架语言之外还引入了自己的 `.astro` 组件语法。

### 何时改选 Astro

如果你需要成熟的内容优先生态、带丰富集成的 MDX/内容集合、多 UI 框架共存交互岛，或拥有长期生产验证的庞大适配器目录（静态托管、无服务器、边缘），选 Astro。如果团队已经熟悉 React/Vue/Svelte，并想继续用这些 UI 模型写组件，Astro 可以原样保留它们。

## SvelteKit

### SvelteKit 的优势

SvelteKit 把 Svelte 编译器（包括用 runes 表达响应式）与全栈文件路由、`load` 函数、表单 action、布局、错误边界以及 Node、无服务器和静态托管适配器结合起来。编译后的 Svelte 产物快速且顺手，单文件组件把标记、样式与逻辑放在一起，Svelte 与 SvelteKit 生态也很成熟。Svelte 同样支持把组件编译为自定义元素。

### openElement 的不同

- **目标产物**：SvelteKit 默认输出 Svelte 组件，自定义元素只是可选的编译目标。openElement 的 live 组件默认输出标准 Custom Element，带原生 DSD 和该组件独立的客户端闭包。
- **模板模型**：Svelte 是专用模板语言，有自己的响应式语法与编译器。openElement 保留普通 TSX 与 TypeScript 类型，用 signals（`signal`、`computed`、`effect`）而不用虚拟 DOM 或模板编译方言。
- **交互岛**：SvelteKit 用 Svelte 组件水合页面；openElement 按组件选择交互岛交付，可让静态 HTML 不含框架运行时，同时让单个交互岛按需懒水合。
- **表单与服务端边界**：两者都支持渐进增强与服务端 action。openElement 的表单面向原生 HTML 提交，内置同源 CSRF 策略与 WinterCG `Request`/`Response` 边界；SvelteKit 的表单与 SvelteKit 服务端层和适配器紧密集成。

### 何时改选 SvelteKit

如果你要构建完整的 Svelte 应用，需要丰富的客户端页面切换、共享布局、复杂客户端状态与庞大的 Svelte 生态，并偏好连贯的 Svelte 单文件编写体验，选 SvelteKit。团队已经熟悉 Svelte，或需要它广泛的适配器与部署生态时，SvelteKit 也更合适。

## Remix / React Router

### Remix / React Router 的优势

Remix（现由 React Router 框架模式延续）普及了 Web 标准 `loader` 与 `action` 函数、嵌套路由，以及禁用 JavaScript 仍可工作的渐进增强。它的表单处理、乐观 UI 模式、错误边界与嵌套布局非常出色，并享有庞大的 React 生态：组件库、状态管理、DevTools 与人才储备。React Router 框架模式始终把 Web Fetch 请求/响应模型放在中心。

### openElement 的不同

- **渲染模型**：Remix / React Router 渲染 React 组件并在客户端水合 React。openElement 把 TSX 编译成原生 Custom Element 或纯 HTML，没有 React 运行时，也没有虚拟 DOM。
- **渐进式表单**：两者都从原生 HTML 表单出发。openElement 的 `Form` 编译为原生 `<form>` 加增强标记，静态页面不携带框架运行时；Remix 同样通过 React 水合增强表单，因此即使页面只有表单需要交互，也会加载 React。
- **React 之外的组件**：openElement 的交互岛是标准 Custom Element，可被纯 HTML、Vue、Svelte 或其他服务端消费；Remix 的主要组件单元是 React 组件。
- **服务方式**：两者都暴露 Fetch 风格处理器。openElement 的 `oe start` 无需 Vite 即可提供经过校验的构建产物，并把静态派发与请求时路由分开；Remix / React Router 通过各自适配器部署。

### 何时改选 Remix / React Router

如果产品是 React 应用，需要复杂客户端状态、嵌套 live 布局，并依赖 React 生态（组件库、大量 Suspense 数据模式、React Native/React 工具链或庞大的 React 团队），选 Remix / React Router。如果 React 是招聘或共享 UI 的硬性要求，React 生态就是决定性优势。

## Lit

### Lit 的优势

Lit 是一个专注且成熟的 Web Components 编写库。类组件模型、`html` 标签模板、响应式属性、`static styles` 与很小的运行时，使它成为设计系统和组件库的可靠选择。Lit 的 SSR 包（`@lit-labs/ssr` 与 `@lit-labs/ssr-client`）能把组件渲染为声明式 Shadow DOM，Shoelace、Web Awesome 等库也建立在 Lit 之上。openElement 本身与 Lit 互操作：本站通过 `@openelement/router/lit` 渲染 Lit 轨道，通过 WCCG 上下文与 Element 轨道共享状态，并使用极薄的 `LitContextController` 适配器。

### openElement 的不同

- **范围**：Lit 是组件库，不是全栈框架。它不包含文件路由、loader/action、原生表单处理、CSRF 防护、静态预渲染或生产服务器。openElement 包含这些层，同时仍然可以在旁边使用 Lit 组件。
- **编写方式**：Lit 使用类、可选装饰器和带标签的模板字符串。openElement 编译带 signals 的 TSX 函数组件；`defineElement` 只作为可发布组件包与显式标签的 Layer-2 逃生舱存在。
- **水合与交付**：openElement 生成接管服务端 DOM 的 claim 代码，并提供按交互岛的水合策略与构建期样式/资源交付。用 Lit 时需要自己拼装这些部分，或使用 openElement 的 Lit 适配器获得 T2 DSD SSR 与延迟水合。
- **如何组合**：已有设计系统组件可以继续用 Lit，并用 openElement 承担全栈路由、表单与 TSX 交互岛。Lit 类模块仍通过 Router 的交互岛交付接缝加载，而同一应用里的 TSX 组件不需要 sidecar。

### 何时改选 Lit

如果你在构建设计系统或组件库，需要运行在任意框架与宿主中，或者应用已经是 Lit 代码库且不需要框架自有路由与表单层，选 Lit（或独立 Lit 加一个路由器）。对于单页组件库分发，Lit 的范围更小、更专注。

## 需要了解的 openElement 取舍

- **较年轻的生态**：openElement 仍处于 1.0 之前。Beta 4 为 Beta 3 写法（sidecar、手写交互岛标签与多余 `globalThis.` 前缀）保留双轨迁移窗口直到 Beta 5 / 1.0 RC；请运行 `oe migrate beta4` 并阅读迁移指南。集成目录和社区规模小于 React、Svelte 或 Astro 生态。
- **不是 SPA 框架**：重度客户端应用（画布编辑器、密集实时仪表盘、深度有状态的客户端路由）更适合 React、Svelte 或其他面向 SPA 的框架。openElement 面向带交互岛的 HTML 优先页面。
- **平台边界是真实的**：服务端到交互岛的 props 必须可序列化（基础类型与纯 JSON）；回调只能在 live 组件之间传递。跨 shadow 边界的样式依赖 CSS 自定义属性与 `::part()`。这些是浏览器规则而非框架补丁，会直接影响组件 API 设计。
- **Lit 类模块**：TSX 组件是零配置的，水合写在调用点。基于类的 Lit 模块通过模块级交付声明接入 Router 的交互岛交付；这是有意保留的互操作接缝，而不是应用编写模型。
- **调试模型**：没有虚拟 DOM，也没有 React DevTools 组件树；`oe explain`、`oe doctor`、带源码位置的诊断与构建账本承担这一层，生成的产物是标准 Custom Elements 与 DSD，可直接在浏览器 DevTools 检查。

## 实测数据

以下数字来自本仓库自己的生产构建与冻结的运行时体积预算。它们描述的是 openElement，而不是竞品；任何框架的运行时体积都取决于控件、打包器与构建方式。下结论前请先测量你自己的控件。

| 测量项 | Raw | gzip -9 |
| --- | ---: | ---: |
| 静态页首屏所需框架 JS | **0 B** | **0 B** |
| 基础编译交互岛夹具：light counter（`docs/architecture/runtime-size-budget.md`） | — | **5,779 B** |
| 基础编译交互岛夹具：shadow DSD scaffolder（`docs/architecture/runtime-size-budget.md`） | — | **5,973 B** |
| 官网首屏交互岛闭包（`oe-hero-island`，Shadow DSD，`load`） | **26,873 B** | **10,516 B** |
| 官网 Light DOM 报价轨道闭包（`oe-quote-lane`，`visible`） | **23,340 B** | **9,522 B** |
| 官网 Lit 轨道闭包（`oe-lit-quote`，相同控件，`visible`） | **28,067 B** | **10,829 B** |
| 官网首页初始模块图（`homepage`） | **33,911 B** | **14,153 B** |
| 官网首页加载时 JS（`homepageJs`，初始图 + 急加载 `load` 交互岛） | **46,150 B** | **18,988 B** |

两个基础夹具按文件计算的静态闭包均低于 6.0 KB gzip；官网实测数字包含站点共享运行时分块、上下文作用域与真实控件。生产环境 `oe start` 提供构建产物时不依赖 Vite 运行时，静态页面完全不发送框架 JavaScript。

## 另请参阅

- [常见问题](/zh/guides/faq/)：关于 Web Components、Light/Shadow DOM、运行时体积与迁移的简明回答。
- [文档](/zh/docs/)：三包模型、页面、交互岛与表单。
- [Lit 与独立互操作](/zh/guides/interop/)：Lit DSD SSR、共享上下文与独立使用 Element。
- [错误代码](/zh/errors/)：带锚点的诊断与修复说明。
- 想补充问题或对比？欢迎到 [GitHub Discussions](https://github.com/open-element/openelement/discussions) 发起讨论。
