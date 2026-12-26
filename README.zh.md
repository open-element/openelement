<p align="center">
  <img src="./www/public/favicon.svg" alt="openElement 标志" width="64" height="64" />
</p>

<h1 align="center">openElement</h1>

<p align="center">
  <strong>HTML 优先的渐进式 Web 框架，以标准 Web Components 按需增强交互。</strong><br />
  默认输出零 JS 页面与原生表单；仅在需要交互的局部接入 Lit、Web Awesome 或编译态 Shadow DOM 交互岛。
</p>

<p align="center">
  <a href="https://www.npmjs.com/package/@openelement/router"><img src="https://img.shields.io/npm/v/%40openelement%2Frouter?label=npm" alt="npm 版本" /></a>
  <a href="https://www.bestpractices.dev/projects/16052"><img src="https://www.bestpractices.dev/projects/16052/badge" alt="OpenSSF Best Practices: passing" /></a>
  <img src="https://img.shields.io/badge/node-%3E%3D24.2-339933" alt="Node.js 24.2+" />
  <a href="./LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue" alt="MIT 许可证" /></a>
</p>

<p align="center">
  <a href="./README.md">English</a> ·
  简体中文 ·
  <a href="https://openelement.org/zh/guide/getting-started/">中文文档</a> ·
  <a href="https://openelement.org/zh/#home-live-demo">在线体验</a> ·
  <a href="https://openelement.org/zh/reference/">API 参考</a> ·
  <a href="./CHANGELOG.md">更新日志</a>
</p>

## 为什么选择 openElement

- **HTML 与原生表单优先**：服务端直接渲染并流式输出完整 HTML，脚本未加载前链接可跳转、表单可提交；交互岛原地增强，不丢失草稿、焦点与 DOM 节点身份。
- **同页异构 Web Components**：在同一页面自由组合零 JS HTML、轻量 Lit 组件、Web Awesome 等声明式 Shadow DOM 组件库（`@openelement/router/lit`）以及编译态响应式 Shadow DOM 交互岛。
- **模块化且原生兼容 WinterCG**：每一层都可独立采用——Element 可在任意 Vite 项目中脱离 Router 单独使用；Router 默认暴露标准 `(request, env?, platform?) => Response` 边界，可无缝挂载 Hono 或任意 `.fetch` 应用。

## 渐进式分层架构

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="./docs/assets/architecture-dark.svg" />
    <source media="(prefers-color-scheme: light)" srcset="./docs/assets/architecture-light.svg" />
    <img src="./docs/assets/architecture-light.svg" alt="openElement 三层渐进架构示意图：0 JS HTML、Lit 与 Web Awesome T2 DSD 交互岛、编译态 Element T3 Shadow DOM 交互岛，共享 WinterCG HTTP 与 Vite 8 底座" width="880" />
  </picture>
</p>

为页面上的每个区域选择最轻的一层：

| 层级 | 技术组合 | 客户端 JS | 适用场景 |
| --- | --- | --- | --- |
| **0 JS · HTML 与表单** | `@openelement/router` + `@openelement/oros` | `0 B` | 官网、文档、列表页、原生 PRG 表单 |
| **轻量与生态交互岛** | Lit（T0）· `@openelement/router/lit`（T2 DSD SSR）· Web Awesome | 按标签懒加载分包 | 轻量交互控件、第三方设计系统组件（`<wa-*>`） |
| **编译态 DSD 与 UI** | `@openelement/element` + `@openelement/compiler` + `@openelement/ui` | 按岛激活（`idle` / `visible` / `load`） | 带细粒度 Signal 状态与 Shadow DOM 隔离的复杂交互岛 |

## 快速开始

需要 **Node.js 24.2 或更高版本**。`1.0.0` 正式版发布前，预发布 API 仍可能调整。

```sh
npm create @openelement my-app
cd my-app
npm run dev
```

如需显式 HTTP 入口（`wintercg`、`hono` 或纯 `fetch`），可在创建命令后附加 `-- --template http`（或 `-- --http=fetch`）。想免安装直接在浏览器体验独立组件岛？可打开 [StackBlitz 上的 `examples/standalone-vite`](https://stackblitz.com/github/open-element/openelement/tree/main/examples/standalone-vite)。

### 写一个零 JS 页面 + 独立交互岛

在新项目中创建 `app/routes/score.tsx`，复用两次自带计数器即可搭出记分牌：

```tsx
import { definePage } from '@openelement/router';

export function Scoreboard() {
  return (
    <section>
      <h1>Scoreboard</h1>
      <h2>Home</h2>
      <my-counter></my-counter>
      <h2>Away</h2>
      <my-counter></my-counter>
    </section>
  );
}

export default definePage(Scoreboard, { head: { title: 'Scoreboard' } });
```

打开开发服务器的 `/score`，点击主队（Home）下的 **+**，客队（Away）依然保持 `0`；禁用 JavaScript 后刷新页面，两队的初始分数依然完整呈现在 HTML 中。

每个 [`<my-counter>`](./packages/create/templates/app/islands/my-counter.tsx.tmpl) 都用独立的 `signal(0)` 维护状态并通过 `hydrate: "idle"` 空闲水合，标题部分不发送任何客户端代码。可对照起步模板中的[关于页](./packages/create/templates/app/routes/about.tsx.tmpl)，整页不含任何交互岛与客户端脚本。

## 产品与包矩阵

既可以全栈组合使用，也可以按需单独引入：

| 包名 | 职责 | 独立使用能力 |
| --- | --- | --- |
| [`@openelement/router`](./packages/router) | 文件路由 SSR/SSG/流式渲染、WinterCG HTTP 入口、Vite 8 构建管线与 `@openelement/router/lit` T2 DSD SSR 适配器 | 可搭配纯 HTML、Lit、Web Awesome 或任意渲染器 |
| [`@openelement/element`](./packages/element) | Signal 响应式运行时与 Custom Element 原语 | 无需 Router，可在任意 Vite / 浏览器项目中使用 |
| [`@openelement/compiler`](./packages/compiler) | 将 TSX 编译为声明式 Shadow DOM 与自定义元素，提供编译期诊断（`OEC*`） | 与 `@openelement/element` 配套使用 |
| [`@openelement/ui`](./packages/ui) | 无障碍、Shadow DOM 隔离的基础 UI 组件（dialog、disclosure、tabs、switch、checkbox、toast） | 标准 Custom Elements |
| [`@openelement/create`](./packages/create) | 交互式项目脚手架（`default`、`http`、`showcase`、`oros`） | CLI 初始化工具 |
| [`@openelement/protocol`](./packages/protocol) | 编译器、运行时与路由器共享的协议、诊断与清单契约 | 类型与契约层 |
| [`@openelement/oros`](./oros) | 内容管线与离线包手册生成器（Markdown、Markdoc、MDX、Pagefind） | 独立版本发布（[更新日志](./oros/CHANGELOG.md)） |

## 官网实测数据（`openelement.org`）

[官方站点源码](./www)在生产环境同时验证了全部分层能力（0 JS Router + Oros 页面、Lit T0 轻量岛、外置样式表的 Web Awesome T2 DSD SSR 组件，以及 Element T3 状态岛）。

基于 `1.0.0-beta.2` 生产构建，在 **Mobile 4G（4 Mbps / 150 ms RTT）+ 4 倍 CPU 限速**、冷缓存、3 次取中位数条件下的实测基线（[`www/e2e/perf-baseline.json`](./www/e2e/perf-baseline.json)）：

| 路由 | LCP | CLS | INP |
| --- | --- | --- | --- |
| `/`（首页 + 实时交互岛） | `1,068 ms` | `0.0028` | `112 ms` |
| `/reference`（API 包总览） | `1,048 ms` | `0` | `120 ms` |
| `/guide/core-concepts`（核心概念文档） | `1,084 ms` | `0` | `112 ms` |
| `/changelog`（更新日志） | `1,044 ms` | `0` | `104 ms` |

- 共享压缩后的 Shadow DSD 组件样式表：**18.5 KB**（支持严格 CSP，无需内联 `<style>`）。
- 如需在本机对比响应式 DOM 更新耗时，可运行 [1,000 行 Keyed Chromium 基准测试](./benchmarks/keyed/README.md)。

## 选型定位

- **对比 Astro**：两者都坚持默认 0 JS HTML 与局部交互岛；openElement 直接以浏览器原生 Custom Elements、Declarative Shadow DOM 和原生 PRG 表单为底座，而非桥接 React/Vue/Svelte 组件树。
- **对比 Fresh**：两者都追求极简、贴近 Web 标准的服务端 HTML 与按需水合；openElement 基于 Node.js 24.2+ 与 Vite 8，暴露标准 WinterCG Fetch 边界，并内置 Lit / Web Awesome T2 DSD SSR。
- **对比单独使用 Lit**：Lit 擅长编写 Web Components；openElement 在其上补齐文件路由 SSR/SSG、按标签懒加载水合、兼容严格 CSP 的外置样式表 DSD 输出（`@openelement/router/lit`）以及可选的编译态 TSX Signal 交互岛。
- **不适合的场景**：重度客户端富应用（如在线画布、复杂协同编辑器）或强绑定 React 庞大组件生态的团队，直接选用成熟 SPA 框架更合适。详见[架构对比](https://openelement.org/zh/architecture/)。

## 构建与部署

```sh
npm run build
npm start
```

- **静态托管**：只需上传 `dist-public/`，请勿公开 `dist/server/`。
- **服务端与边缘运行时**：若包含请求时路由、表单 Action 或 `/api/*` 接口，直接部署标准 WinterCG 服务端入口（Node.js、Cloudflare Workers、容器）。详见[部署指南](https://openelement.org/zh/guide/deployment/)。

## 示例与生态

- **[Standalone Vite](./examples/standalone-vite/README.md)** — 不装 Router，在已有 Vite 页面嵌入一个编译态 Custom Element。
- **[Quote](./examples/quote/README.md)** — 零 JS 只读报价页 + 渐进增强原生 PRG 编辑表单。
- **[Mixed Quote](./examples/mixed-quote/README.md)** — Lit 与编译态 Element 双向嵌套 + 流式 SSR。
- **[Lit Quote](./examples/lit-quote/README.md)** — 服务端渲染的 Lit 表单，禁用 JS 仍可提交。
- **[Worker Orders](./examples/worker-orders/README.md)** & **[CloudBase Orders](./examples/cloudbase-orders/README.md)** — 基于 Cloudflare Workers / Node 容器的原生表单应用。
- 更多示例见 [`examples/README.md`](./examples/README.md)，跟着教程[从零写一个表单](https://openelement.org/zh/guide/tutorial/)，或查阅仓库内[离线手册](./www/content/docs/guide/getting-started.zh.md)。
- 服务端与浏览器共用的[路由实现](./packages/router/src/internal/router/url-pattern-router.ts)由 [URLPatternList](https://github.com/open-element/url-pattern-list) 提供 URL 规则索引。

## 参与开发

修改 openElement 源码前，请先阅读[开发者指南](./DEVELOPER.md)。

## 预览当前源码

当前源码预览的是 `1.0.0-beta.2`。如果你改了框架代码，可以在仓库根目录运行以下命令，将本地构建的包安装到临时示例项目中试用。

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
  <a href="./docs/architecture/README.md">架构说明</a> ·
  <a href="./CHANGELOG.md">更新日志</a> ·
  <a href="./SECURITY.md">安全策略</a> ·
  <a href="./LICENSE">MIT 许可证</a>
</p>
