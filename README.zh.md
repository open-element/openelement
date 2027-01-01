<p align="center">
  <img src="./www/public/favicon.svg" alt="openElement 标志" width="64" height="64" />
</p>

<h1 align="center">openElement</h1>

<p align="center">
  <strong>HTML 优先的渐进式 Web 框架，以标准 Web Components 按需增强交互。</strong><br />
  默认输出零 JS 页面与原生表单；仅在需要交互的局部接入 Lit、Web Awesome，或把零配置 TSX 交互岛编译为原生 Custom Elements。
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@openelement/router"><img src="https://img.shields.io/npm/v/%40openelement%2Frouter?label=npm" alt="npm 版本" /></a>
  <a href="https://www.bestpractices.dev/projects/16052"><img src="https://www.bestpractices.dev/projects/16052/badge" alt="OpenSSF Best Practices: passing" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D22.12-339933" alt="Node.js 22.12+" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT 许可证" /></a>
</p>

<p align="center">
  <a href="./README.md">English</a> ·
  简体中文 ·
  <a href="https://openelement.org/zh/">中文文档</a> ·
  <a href="https://openelement.org/zh/#home-live-demo">在线体验</a> ·
  <a href="https://openelement.org/zh/reference/">API 参考</a> ·
  <a href="./CHANGELOG.md">更新日志</a>
</p>

## 为什么选择 openElement

- **HTML 与原生表单优先**：服务端直接渲染并流式输出完整 HTML，脚本未加载前链接可跳转、表单可提交；交互岛原地增强，不丢失草稿、焦点与 DOM 节点身份。
- **同页异构 Web Components**：在同一页面自由组合零 JS HTML、轻量 Lit 组件、Web Awesome 等声明式 Shadow DOM 组件库（`@openelement/router/lit`）以及编译态响应式 Custom Element 交互岛。
- **模块化且原生兼容 WinterCG**：每一层都可独立采用——Element 可在任意 Vite 项目中脱离 Router 单独使用；Router 默认暴露标准 `(request, env?, platform?) => Response` 边界，可无缝挂载 Hono 或任意 `.fetch` 应用。

## 渐进式分层架构

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/architecture-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/assets/architecture-light.svg" />
    <img src="./docs/assets/architecture-light.svg" alt="openElement 渐进式架构示意图：零 JS HTML 与表单、Lit 与 Web Awesome 声明式 Shadow DOM 交互岛、编译态 TSX Custom Element 交互岛，共享 WinterCG HTTP 与 Vite 8 底座" width="880" />
  </picture>
</p>

为页面上的每个区域选择最轻的一层：

| 层级 | 技术组合 | 客户端 JS | 适用场景 |
| --- | --- | --- | --- |
| **0 JS · HTML 与表单** | `@openelement/router` | `0 B` | 官网、列表页、原生 PRG 表单 |
| **轻量与生态交互岛** | Lit · `@openelement/router/lit`（DSD SSR）· Web Awesome | 按标签懒加载分包 | 轻量交互控件、第三方设计系统组件（`<wa-*>`） |
| **编译态 TSX 交互岛** | `@openelement/element`（通过 `vite` 内置编译器能力） | 按调用点 `hydrate` 激活（默认 `load` / `idle` / `visible` / `only`） | 带细粒度 Signal 状态的有状态交互岛；默认 Light DOM，按需以原生 `<template shadowrootmode>` 启用 DSD |

Beta 4 把普通 TSX 函数编译为原生 Custom Elements：自动区分静态与 live 组件、调用点水合、默认 Light DOM、原生声明式 Shadow DOM 按需启用。静态页保持首屏 0 B 框架 JavaScript，shadow 样式可作为外部样式表链接交付，兼容严格的 `style-src 'self'` CSP。

## 快速开始

需要 **Node.js 22.12 或更高版本**。`1.0.0` 正式版发布前，预发布 API 仍可能调整。

```sh
npm create @openelement my-app
cd my-app
npm run dev
```

如需显式 HTTP 入口（`wintercg`、`hono` 或纯 `fetch`），可在创建命令后附加 `-- --template http`（或 `-- --http=fetch`）。如需文档站，附加 `-- --template oros`，详见 [oros.openelement.org](https://oros.openelement.org/)。阅读[文档](https://openelement.org/zh/)或[快速开始](https://openelement.org/zh/start/getting-started/)。

开发过程中，`oe explain <file-or-route> [--json]` 可查看静态/live 判定、触发点、生成标签、根模式、水合策略与实测字节；`oe doctor [--strict]` 检查项目健康；`oe cem` 导出 Custom Elements Manifest；`oe migrate beta4` 把 Beta 3 sidecar、手写交互岛标签与多余 `globalThis.` 前缀迁移到 Beta 4。

### 写一个零 JS 页面 + 独立交互岛

在新项目中创建 `app/routes/score.tsx`，复用两次自带计数器即可搭出记分牌：

```tsx
import MyCounter from '../components/my-counter';

export default function Scoreboard() {
  return (
    <section>
      <h1>Scoreboard</h1>
      <h2>Home</h2>
      <MyCounter />
      <h2>Away</h2>
      <MyCounter />
    </section>
  );
}

export const head = { title: 'Scoreboard' };
```

打开开发服务器的 `/score`，点击主队（Home）下的 **+**，客队（Away）依然保持 `0`；禁用 JavaScript 后刷新页面，两队的初始分数依然完整呈现在 HTML 中。

每个 [`<MyCounter />`](./packages/create/templates/app/components/my-counter.tsx.tmpl) 都用独立的 `signal(0)` 维护状态；水合在调用点控制（默认 `hydrate="load"`，也可写 `"idle"`、`"visible"`、`"only"`），标题部分不发送任何客户端代码。组件默认为零配置 Light DOM：样式来自 `import './my-counter.css'`，需要 Shadow DOM 时以原生 `<template shadowrootmode="open">` 作为根元素，表单关联元素调用 `useFormInternals()`。可发布 npm 组件包与显式 `tag` 覆盖使用 Layer-2 `defineElement` 逃生舱，应用代码永远不需要它。可对照起步模板中的[关于页](./packages/create/templates/app/routes/about.tsx.tmpl)，整页不含任何交互岛与客户端脚本。

## 产品与包矩阵

框架由三个发布包组成；compiler 与 protocol 是 workspace 私有包，分别内联进
`@openelement/element` 与 `@openelement/router`：

| 包名 | 职责 | 独立使用能力 |
| --- | --- | --- |
| [`@openelement/router`](./packages/router) | 文件路由 SSR/SSG/流式渲染、原生表单与默认 CSRF、WinterCG HTTP 入口、Vite 8 构建管线、`@openelement/router/lit` DSD SSR 适配器，以及 `oe` CLI（`dev`、`build`、`start`、`explain`、`doctor`、`cem`、`migrate beta4`） | 可搭配纯 HTML、Lit、Web Awesome 或任意渲染器 |
| [`@openelement/element`](./packages/element) | 零配置 TSX 组件编译为原生 Custom Elements、Signal 响应式运行时、生命周期/上下文/表单原语（`useFormInternals`）、Layer-2 `defineElement` 组件包逃生舱，以及内置编译器能力（TSX → Light DOM / 原生或手写 DSD 自定义元素与编译期诊断） | 无需 Router，可在任意 Vite / 浏览器项目或 Router 应用中使用 |
| [`@openelement/create`](./packages/create) | 项目脚手架 CLI（默认 `showcase`、`http`、`oros`） | CLI 初始化工具 |

应用作者写法遵循 Beta 4 作者契约：普通 TSX 函数、调用点 `hydrate`、`import './x.css'`、原生 `<template shadowrootmode>` 与 `useFormInternals()`，`defineElement` 仅用于发布元数据。Beta 3 sidecar、手写标签与多余 `globalThis.` 前缀在 Beta 4 兼容窗口内继续以弃用警告方式接受，可用 `oe migrate beta4` 迁移——详见 [Beta 3 → Beta 4 迁移指南](./docs/architecture/beta4-migration.md)。

`@openelement/oros` 是独立版本发布的内容引擎与离线包手册生成器，不属于三包框架发布线。详见 [Oros](./oros/README.md) 与 [oros.openelement.org](https://oros.openelement.org/)。

## 官网实测数据（`openelement.org`）

[官方站点源码](./www)由 [`www`](./www) 中的站点实现构建：Router + Oros 内容、Tailwind v4 与纯 CSS 的 Basecoat、编译态 Element 交互岛，以及可选的 Lit DSD SSR 通道。`pnpm exec vp run site:build` 将原始工作区写到 `www/dist`，并将最终部署快照写到 `www/dist-public`。

每次生产构建都会测量首页实际交付的 JavaScript、交互岛分块与两条通道的闭包字节数，写入 `oe-site-metrics.json`；若两轮构建结果不一致则直接失败。可通过 `pnpm exec vp run site:build` 复现；测量逻辑见 [`www/site-metrics.ts`](./www/site-metrics.ts)，构建驱动见 [`www/build.mjs`](./www/build.mjs)。

当前已验证的测量值：

- 基础编译交互岛测试夹具的静态闭包：**5,779 B gzip**（Light DOM 计数器）与 **5,973 B gzip**（Shadow DSD 生成器），见 [`docs/architecture/runtime-size-budget.md`](./docs/architecture/runtime-size-budget.md)；合并 gzip 分别为 5,443 B 与 5,607 B。
- 官网交互岛闭包：Shadow DSD 首屏交互岛 **26,873 B raw / 10,516 B gzip**，Light DOM 报价轨道 **23,340 B raw / 9,522 B gzip**，Lit 轨道闭包 **28,067 B raw / 10,829 B gzip**。
- 首页交付的 JavaScript：初始模块图 **33,911 B raw / 14,153 B gzip**；加载时 JavaScript **46,150 B raw / 18,988 B gzip**。两个总量都包含站点自身 chrome 资源（搜索触发器、主题脚本），不是框架运行时。
- 静态页首屏框架 JavaScript：**0 B**。
- 如需在本机对比响应式 DOM 更新耗时，可运行 [1,000 行 Keyed Chromium 基准测试](./benchmarks/keyed/README.md)。

以上均为本仓库生产构建的实测值，不是竞品基准；建议用 `oe build` 与 `oe explain` 测量你自己的组件。

## 选型定位

阅读诚实、基于证据的[技术对比](https://openelement.org/zh/guides/compare/)与 [FAQ](https://openelement.org/zh/guides/faq/)，并在[错误排查指南](https://openelement.org/zh/errors/)中查找任意诊断代码的原因与修复前后示例。

- **对比 Astro**：两者都坚持默认 0 JS HTML 与局部交互岛；openElement 直接以原生 Custom Elements、Declarative Shadow DOM 和原生 PRG 表单为底座，而非桥接 React/Vue/Svelte 组件树。若你需要 Astro 成熟的内容集合、MDX 管线、图片工具和庞大集成生态，选 Astro。
- **对比 SvelteKit**：两者都提供编译态响应式与文件式全栈应用；SvelteKit 拥有 Svelte 成熟生态、适配器与丰富 SPA 体验，openElement 则保持 Custom Element/DSD 边界与标准 TSX 的跨框架互操作。Svelte 优先、交互密集的应用选 SvelteKit。
- **对比 Remix / React Router**：两者都采用 Web 标准 `Request`/`Response`、loader/action 与渐进增强表单；Remix / React Router 运行 React 应用并依托 React 生态，openElement 不带 VDOM 或 React 运行时，静态页保持 0 B 框架 JS。团队深度投入 React、客户端状态复杂时选 Remix / React Router。
- **对比单独使用 Lit**：Lit 擅长编写可分发 Web Components 类；openElement 在其上补齐 TSX 编译器、文件路由 SSR/SSG、原生表单与 CSRF、按标签懒加载水合、兼容严格 CSP 的外置样式表 DSD 输出（`@openelement/router/lit`）、可选的编译态 TSX Signal 交互岛，以及 `LitContextController` 互操作。只需要类式组件库、不需要全栈框架时选 Lit。
- **不适合的场景**：重度客户端富应用（如在线画布、复杂协同编辑器）或强绑定 React / Svelte 庞大组件生态的团队，直接选用成熟 SPA 框架更合适。详见[文档](https://openelement.org/zh/docs/)与[对比页](https://openelement.org/zh/guides/compare/)，了解 openElement 的整体结构以及何时更适合其他工具。

## 构建与部署

```sh
npm run build
npm start
```

- **静态托管**：只需上传 `dist-public/`，请勿公开 `dist/server/`。
- **服务端与边缘运行时**：若包含请求时路由、表单 Action 或 `/api/*` 接口，直接部署标准 WinterCG 服务端入口（Node.js、Cloudflare Workers、容器）。详见[构建与预览](https://openelement.org/zh/start/getting-started/#构建与预览)。
- **诊断**：构建诊断统一使用 `openelement.diagnostics/1` 信封（`code`、`severity`、`loc`、`reason`、`fix`）；可在[错误排查指南](https://openelement.org/zh/errors/)查找任意代码。

## 示例与生态

[`examples/`](./examples/README.md) 目录是仓库内部的参考夹具，不是可直接安装的 npm 快速开始模板；每个示例都需要复制到 workspace 之外并安装本地包 tarball。

- 主教程请跟随[教程](https://openelement.org/zh/start/tutorial/)或[快速开始](https://openelement.org/zh/start/getting-started/)，也可以阅读仓库内的[快速开始源码](./www/content/start/getting-started.zh.md)。
- 服务端与浏览器共用的[路由实现](./packages/router/src/internal/router/url-pattern-router.ts)由 [URLPatternList](https://github.com/open-element/url-pattern-list) 提供 URL 规则索引。

## 参与开发

问题、想法与作品展示欢迎发到 [GitHub Discussions](https://github.com/open-element/openelement/discussions)。修改 openElement 源码前，请先阅读[开发者指南](./DEVELOPER.md)。

## 预览当前源码

当前源码预览的是 `1.0.0-beta.3`。如果你改了框架代码，可以在仓库根目录运行以下命令，将本地构建的包安装到临时示例项目中试用。

```sh
pnpm install --frozen-lockfile
export STARTER_SMOKE_WORK_DIR="$(mktemp -d)"
pnpm exec vp run --no-cache --fail-if-no-match --filter @openelement/e2e-starter-smoke setup
cd "$STARTER_SMOKE_WORK_DIR/my-blog"
pnpm run dev
```

---

<p align="center">
  <a href="./CONTRIBUTING.md">贡献指南</a> ·
  <a href="https://github.com/open-element/openelement/discussions">讨论区</a> ·
  <a href="./docs/architecture/README.md">架构说明</a> ·
  <a href="./CHANGELOG.md">更新日志</a> ·
  <a href="./SECURITY.md">安全策略</a> ·
  <a href="./LICENSE">MIT 许可证</a>
</p>
