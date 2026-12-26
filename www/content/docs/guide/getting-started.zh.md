---
title: '快速开始'
lede: '改一处首页标题，新增一个路由，再看看页面上的哪些功能需要 JavaScript。'
order: 1
---

## 安装

运行 `node --version`，确认 Node.js 版本为 24.2 或更高（可通过 `nvm use 24`、`fnm use 24` 或 `mise use node@24` 快速切换）。
三条命令即可创建 `my-app`、安装依赖并启动开发服务器。

```bash
{{INSTALL_COMMAND}}
cd my-app
npm run dev
```

> {{SOURCE_LINE_NOTE}}

上面的命令使用已发布的起步项目。如果生成的文件与示例不同，请先[预览当前源码](https://github.com/open-element/openelement/blob/main/README.zh.md#预览当前源码)，再用 pnpm 运行后续命令。[发布状态](/zh/changelog)

## 从已安装的包读取离线手册

在使用 Router 的项目目录里运行下面的命令。它读取这个项目实际解析到的版本，并打印一个可以离线运行的请求方法示例。需要 Node.js 和已安装的包。这里使用兼容 POSIX 的 shell。

```sh
node --input-type=module <<'JS'
import { readFileSync } from 'node:fs';
const url = import.meta.resolve('@openelement/router/agent-docs.json');
const read = file => JSON.parse(readFileSync(new URL(file, url), 'utf8'));
const { name, version, tasks } = read(url);
console.log(name, version);
const task = tasks.find(t => t.symbols?.includes('createRouteMiddleware'));
if (!task) throw Error('No matching task in this version');
console.log(read(task.file).find(section => section.anchor === task.anchor).markdown);
JS
```

让 Agent 先读项目的 `AGENTS.md`，再按 `entry`、`symbols` 或 `diagnostics` 查任务。把示例保存为项目中的 `.mjs` 并运行，预期输出为 `405 POST null`。更换依赖或进入子项目后重新解析索引。

公共 HTTP 边界是 WinterCG `Request`/`Response`。Hono 是 Router 的常规依赖，也是可替换的内部默认引擎：显式示例在内部构建 `new Hono()` 应用，并导出 `@openelement/router/hono` 的 `toFetchHandler(app)`，再用 `toHonoHandler(...)` 挂载页面处理器。上面的任务直接使用可选的纯 fetch `@openelement/router/http` 层，不需要 Hono 应用。

使用 Router 或 Compiler 的 Vite 插件需要 Vite 8.1.7 或更高版本。只处理 Fetch 请求时无需安装 Vite。

## 选择显式 HTTP 起步项目

默认的 showcase 使用 Native 文件路由，也是新 HTML 优先项目的推荐起点。如果已有服务端、Lit 渲染器或需要显式 HTTP 入口，可以生成 `http` 模板。它只有一个共享项目：页面、样式、清单和 README 完全相同，只有 `server.ts` 随 `--http=<mode>` 变化。

客户端路由跳转（`@openelement/router/router/client`）要求浏览器支持 Navigation API；不支持的浏览器会自然回退为普通的整页文档链接与原生表单提交。

| 模式 | `server.ts` 的默认导出 | 内部运行方式 |
| --- | --- | --- |
| `wintercg`（默认） | `toFetchHandler(app)` | 内部是 Hono 应用，页面通过 `toHonoHandler(createPageHandler(...))` 挂载 |
| `hono` | 直接导出 `app` | 同一个 Hono 应用，作为 escape hatch 直接导出 |
| `fetch` | 普通的 `(request, env?, platform?) => Response` 处理器 | 使用 `createRouteMiddleware` 与 `createPageHandler`，不依赖 Hono |

```bash
npm create @openelement@latest my-http-app -- --template http
npm create @openelement@latest my-http-app -- --template http --http=hono
npm create @openelement@latest my-http-app -- --http=fetch
cd my-http-app
npm run dev
```

`--http=<mode>` 会自动选择 `--template http`，只写 `--http` 时使用默认的 `wintercg`。`--http` 不能与 `--template showcase` 或 `--template oros` 同时使用。项目生成后，编辑 `page.ts` 修改页面与文档，编辑 `server.ts` 修改路由或导出的处理器。`oe build` 会把 `/` 预渲染为 `dist-public/index.html`，并把服务端入口写到 `dist/server/index.js`；按[部署指南](/zh/guide/deployment)把该入口部署到支持 WinterCG 的运行时。

## 验证

- **文件已生成。** 在新项目中打开 `app/routes/index.tsx`。
- **服务器已启动。** 打开 Vite 输出的本地地址，通常是 `http://localhost:5173/`。
- **页面可以交互。** 点击计数器的 `+`，数字会从 0 变成 1。

把 `HomePage` 中第一个 `<h1>` 的文字改为 `我的第一个网站`，保存后就能在首页 `/` 看到新标题。要同步修改浏览器标签页标题，再改文件底部 `definePage` 里的 `head.title`。

**排查启动问题**

如果 5173 端口被占用，请使用 Vite 实际输出的地址。如果依赖安装失败，检查网络和软件源设置，再进入 `my-app`，依次运行 `npm install` 和 `npm run dev`。全程使用同一个包管理器。

[返回本页目录](#page-outline)

## 认识项目结构

路由决定**何时生成 HTML**，交互岛决定**组件何时可以交互**。绝大多数页面都可以按三层渐进式模型拆分：

| 层级 | 技术栈 | 适用场景 |
| --- | --- | --- |
| **0 JS HTML** | Router + Oros | 内容页、文档、营销页与 Markdown 集合，无需任何客户端脚本。 |
| **轻交互岛** | Lit（`T0` / `@openelement/router/lit` `T2` DSD）与标准 Web Components | 轻量渐进增强部件，或直接接入 Web Awesome 等第三方组件库，无需编译耦合。 |
| **编译型 DSD 与 UI** | Element（`T3`）+ `@openelement/ui` | 有复杂交互状态的组件，自带细粒度信号、声明式 Shadow DOM 服务端渲染与无障碍原语。 |

起步项目的页面共用 `app/layout.tsx` 布局。打开下面几个地址，就能看到这些选择如何搭配。

| 打开 | 查看文件 | 生产环境中的表现 |
| --- | --- | --- |
| `/about` | `app/routes/about.tsx` | 构建时生成 HTML，浏览器无需加载 JavaScript。 |
| `/` | `app/islands/my-counter.tsx` | HTML 里已有初始数字，浏览器空闲时再绑定按钮事件。 |
| `/` | `app/islands/live-timer.tsx` | 计时器只在浏览器里挂载。 |
| 任意不存在的地址 | `app/routes/404.tsx` | 服务器收到请求后渲染 404 页面。 |
| `/api/ping` | `app/routes/api/ping.ts` | 服务器每次都返回包含 `"pong": true` 的 JSON。 |

禁用 JavaScript 后刷新首页。标题和计数器的初始数字仍然可见，点击按钮不会改变数字，计时器也不会启动。继续之前，请重新启用 JavaScript。

## 写一个页面

新建 `app/routes/hello.tsx`。文件名决定了页面地址是 `/hello`。

```tsx
import { definePage } from '@openelement/router';

export function HelloPage() {
  return (
    <div class="page-content">
      <h1>Hello from my site</h1>
    </div>
  );
}

export default definePage(HelloPage, { head: { title: 'Hello' } });
```

在开发服务器上打开 `/hello`，共享布局里会出现 **Hello from my site**。查看网页源代码，可以直接在 HTML 中找到这个标题。按起步项目的默认配置，生产构建会预渲染这一页，无需加载客户端脚本。

如果 HTML 取决于每次请求，可以参考 `app/routes/404.tsx` 里的 `renderIntent: { mode: 'dynamic' }`。按请求进行服务端渲染（SSR）本身不会给页面增加浏览器交互。

## 添加一个自定义元素

直接复用起步项目的计数器。在 `app/routes/hello.tsx` 的 `</h1>` 后面加上这一行，放在同一个 `<div>` 里。

```html
<my-counter></my-counter>
```

路由器根据文件名找到 `app/islands/my-counter.tsx`。其中 `defineIslandConfig` 的 `ssr: true` 让初始数字随 HTML 一起送达，`hydrate: 'idle'` 则让浏览器在空闲时启用交互。页面仍然可以在构建时预渲染。

刷新 `/hello`，点击 `+`。再并排放一个 `<my-counter></my-counter>`，试着只点其中一个。每个计数器都会独立保存自己的数字。

## 构建与部署

停止开发服务器，在项目根目录依次运行以下命令。

```bash
npm run typecheck
npm test
npm run build
npm start
```

`npm test` 直接调用 ping 处理函数。要验证构建产物，请打开 `npm start` 输出的地址，分别访问 `/api/ping` 和 `/hello`。在浏览器的网络面板中筛选 JS，依次刷新 `/about` 和 `/hello`。只有带计数器的页面会请求脚本。开发服务器会额外加载热更新脚本，因此请用生产构建做这个对比。

上传 `dist-public/` 前，先运行 `npx oe publish --check`。起步项目的 `/api/ping` 和动态 404 页面还需要服务器。请按[部署指南](/zh/guide/deployment)把 `dist/server/index.js` 部署到支持的运行时。

## 继续深入

- **自己写交互岛、提交表单**，跟着[第一个应用](/zh/guide/tutorial)动手做。
- **为页面加载数据**，阅读[路由与数据](/zh/guide/routing-and-data)。
- **决定何时加载 JavaScript**，阅读[交互岛与 SSR](/zh/guide/islands-and-ssr)。
- **了解组件如何组合**，阅读[核心概念](/zh/guide/core-concepts)。

## 样式与 Tailwind 预设

修改 `app/styles/theme.css` 可以调整通用配色。计数器使用影子根，要修改按钮样式，可以在 `app/islands/my-counter.css` 中添加 `button` 规则。[样式指南](/zh/guide/styling)介绍影子 DOM 的样式边界，[配置指南](/zh/guide/configuration)介绍 Tailwind 预设。

## 只把 element 当库用

如果只想给现有网站添加自定义元素，可以直接复制[独立 Vite 示例](https://github.com/open-element/openelement/tree/main/examples/standalone-vite)，无需安装路由器。在示例目录依次运行 `npm install`、`npm run build` 和 `npm run preview`。打开输出的地址，点击 **Count: 0**，按钮文字会变成 **Count: 1**。

`vite.config.js` 为 `counter.tsx` 指定 `proof-counter` 标签和影子根，`register.js` 使用 `customElements.define` 注册编译生成的类。
