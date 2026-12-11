---
title: '快速开始'
lede: '创建起步项目，在本地运行，再构建生产产物。'
order: 1
---

## 安装

使用 Node.js 24.2 或更新版本（用 `node --version` 确认），以及 npm、pnpm、Yarn 或 Bun 等包管理器。
三条命令可启动已发布的起步项目：

```bash
{{INSTALL_COMMAND}}
cd my-app
npm run dev
```

每一步在做什么：

- `{{INSTALL_COMMAND}}`——拉取已发布的 create CLI（未指定标签时，npm 使用 `latest`），把 showcase starter 脚手架写进 `my-app/`，并安装依赖。
- `cd my-app`——进入生成的项目。
- `npm run dev`——启动项目的 Vite 开发服务器。

> {{SOURCE_LINE_NOTE}}

下文示例使用上面标注的源码版本。若安装的版本不同，请先[预览当前源码](https://github.com/open-element/openelement/blob/main/README.zh.md#预览当前源码)，再用生成的项目继续。源码预览项目中的后续命令请用对应的 pnpm 写法。[发布状态](/zh/changelog)

## 验证

**确认起步项目运行正常**

- **文件已生成。** 脚手架为每个文件打印一行 `created <path>`，随后给出当前包管理器可用的后续命令。
- **服务器已启动。** `npm run dev` 打印本机 URL，通常是 `http://localhost:5173/`。
- **页面可以交互。** 打开本机 URL，试用计数器并确认计时器启动。编辑 `app/routes/index.tsx` 中的标题，保存后查看首页是否更新。

**排查启动问题**

- **Node 版本过低。** 若出现 `This CLI requires Node.js 24.2.0 or newer`，请用 `node --version` 检查，并在 Node 24.2+ 上重试。项目的 `.node-version` 固定使用 24.18 版本线。
- **端口被占用。** 5173 被占用时，Vite 会尝试下一个空闲端口。请打开输出中 `Local:` 后的 URL。若必须使用 5180，npm 可运行 `npm run dev -- --port 5180 --strictPort`，pnpm 可运行 `pnpm run dev --port 5180 --strictPort`（Yarn 用同样的参数）。换用包管理器可能会重新安装依赖。
- **依赖安装失败。** 项目文件已生成。先检查网络和软件包注册表配置。若出现 `No package manager found`，确认包管理器在 `PATH` 中。然后运行 `cd my-app && npm install`，或使用当前包管理器对应的命令重试。
- **需要先生成项目再安装依赖。** 运行 `npm create @openelement my-app -- --no-install`，再按 CLI 提示安装依赖。npm 仍需能够获取脚手架包。
- **升级已有应用。** 如果项目由较早版本的脚手架生成，参阅[开发服务器依赖迁移](/zh/guide/deployment#启用或升级开发服务器依赖)，按所用包管理器更新配置。

脚手架优先使用调用它的包管理器，否则按 pnpm/npm/yarn/bun 的顺序使用 `PATH` 中第一个可用的管理器。请继续使用原来的包管理器。`pnpm run dev`、`yarn dev` 和 `bun run dev` 都会启动同一个开发服务器。

[返回本页目录](#page-outline)

## 认识项目结构

脚手架写出一个小目录，每条路径只有一个职责：

```text
my-app/
  app/
    routes/          一个文件对应一个 URL——index.tsx（/）、about.tsx（/about）、
                     404.tsx、api/ping.ts（/api/ping）
    (components/     添加页面作用域组件的地方)
    islands/         选择进入客户端投递的模块（my-counter、live-timer）
    layout.tsx       自动注册、包在每个页面外的站点外框
    head.tsx         结构性 <head> 条目——这里是 color-scheme meta
    styles/theme.css 每个 utility 都会读取的 @theme token 表
  public/            构建时复制到公开目录的静态资源
  openelement.config.ts  框架选项，包括 Tailwind 入口
  vite.config.ts     Vite 配置；插件调用保持裸调用
  tsconfig.json     应用的类型检查面
  package.json      依赖 + dev/build/start/test/fmt/lint/typecheck 脚本
  .node-version     项目钉住的 Node 线
```

脚手架还会写出 `README.md`、一份 `AGENTS.md` 代理入口与 `.gitignore`，并在目标不在既有仓库内时初始化 git 仓库。

一个 URL 就是一个文件：`app/routes/hello.tsx` 回答 `/hello`。以静态文本为主的页面，由路由模块自己声明组件并包进 `definePage`；标记属于 `app/components/` 下自己那份组件模块的页面，则改为导入那个组件。共享外框只在 `app/layout.tsx` 里定义一次，只有 `app/islands/` 会把自己的代码选择进客户端投递。这些文件背后的模型见[核心概念](/zh/guide/core-concepts)；路由契约见[路由与数据](/zh/guide/routing-and-data)。

使用源码预览创建的 starter 可以在同一个应用中混用以下文件类型。

| 扩展名 | 用途 |
| --- | --- |
| `.js` | JavaScript 工具函数和 loader、API 处理函数等服务端模块。使用常规 ESM 导入和再导出。 |
| `.ts` | TypeScript 工具函数和服务端模块。仅用于类型的绑定使用 `import type` 和 `export type`。 |
| `.jsx` | JavaScript 函数页面和 island。用行内 JSDoc `@param` 对象类型声明 props，见下方的 island 示例。 |
| `.tsx` | TypeScript 函数页面和 island。用 TypeScript 类型注解声明 props，见下方的页面和徽章示例。 |

## 写一个页面

新增一个 URL 就是一个文件。渲染静态文本、不带任何客户端行为的页面是一个**服务端函数页**：路由模块自己导出组件，并用 `definePage` 把它包起来。

`app/routes/hello.tsx`：

```tsx
import { definePage } from '@openelement/router';

export const loader = async () => ({ title: 'Hello from a page' });

export function HelloPage(props: { title: string }) {
  return (
    <section>
      <h1>{props.title}</h1>
      <p>This markup is server-rendered HTML, with no client JavaScript.</p>
    </section>
  );
}

export default definePage(HelloPage, {
  head: {
    title: 'Hello — my-app',
    description: 'The first page of the tutorial app.',
  },
});
```

组件就是模块自己导出的那个函数，按标识符传给 `definePage`，而 URL 由文件名拥有。编译器把它降级为一个生成式 HTML 构造器，所以这个页面在构造上就是纯服务端的：该页面函数本身不产生客户端 JavaScript。开发服务器不用重启就会拾取该文件。

预期结果：打开 `http://localhost:5173/hello` 能看到该标题。查看页面源代码（或 `curl -s http://localhost:5173/hello | grep -o 'Hello from a page'`），标题就在服务器发出的 HTML 里——它不是由脚本注入的。这条路由本身没有引入 island，所以这个页面不携带自己的客户端模块。

## 添加一个自定义元素

第二个模块就是一个普通 Custom Element：一个函数组件，旁边配一份 `defineIslandConfig` sidecar，钉住它的标签、root 与属性。

`app/components/my-badge.tsx`：

```tsx
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'my-badge',
  // light root 渲染进文档，因此页面自己的样式能抵达 badge 的子节点，
  // 中间没有 shadow 边界。
  root: 'light',
  // 页作用域：服务端渲染这个组件，浏览器从不 upgrade 它，
  // 所以它没有对应的 chunk。
  hydrate: 'none',
  ssr: true,
  properties: { label: { default: 'new' } },
});

export default function MyBadge(props: { label: string }) {
  return <span class='badge'>{props.label}</span>;
}
```

把它宿主化进已有的页面——`app/routes/hello.tsx` 变成：

```tsx
import { definePage } from '@openelement/router';
// 副作用导入让标签在路由导入链上完成注册——构建正是通过这条链
// 得知这个页面能到达该组件。
import '../components/my-badge.tsx';

export const loader = async () => ({ title: 'Hello from a page' });

export function HelloPage(props: { title: string }) {
  return (
    <section>
      <h1>{props.title}</h1>
      <p>This markup is server-rendered HTML, with no client JavaScript.</p>
      <my-badge label='hello'></my-badge>
    </section>
  );
}

export default definePage(HelloPage, { head: { title: 'Hello — my-app' } });
```

两条规则让这件事成立：页面模块导入了 badge 模块（`import '../components/my-badge.tsx'`），于是路由导入链能到达它、构建会注册它的标签；宿主上的字面量 `label='hello'` 在服务端渲染期间给那个声明过的属性填入种子值。

预期结果：`/hello` 现在包含 badge 的服务端渲染标记——`<my-badge>` 里是 `<span class="badge">hello</span>`。因为 badge 声明了 `hydrate: 'none'`，它不携带客户端模块：浏览器永远不会 upgrade 它，标记本身就是产物。任何必须在浏览器中响应的东西都改用 island 投递策略——见 [Islands 与 SSR](/zh/guide/islands-and-ssr)。

**试用可交互的 JSX island。** 将以下代码保存为 `app/islands/hello-counter.jsx`。

```tsx
import { signal } from '@openelement/element';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  root: 'shadow',
  hydrate: 'load',
  ssr: true,
  properties: { label: { default: 'Clicks' } },
});

/** @param {{ label: string }} props */
export default function HelloCounter(props) {
  const count = signal(0);
  return (
    <button type='button' onClick={() => count.value++}>
      {props.label}: {count.value}
    </button>
  );
}
```

在 `/hello` 页面已有的 `<section>` 中添加 `<hello-counter label='Clicks'></hello-counter>`。标签名来自 island 文件名。先检查首次响应中的 Shadow DOM 标记，再点击已升级的按钮，确认计数递增。每个元素在挂载期间各自保留状态。同一套 JSX 文法也支持条件渲染、带键的列表以及通过同文件函数组件投影的子节点。静态导入的已承认无宿主组件配方也可组合；动态选择组件仍超出当前文法范围。[编译模块文法](/zh/guide/compiled-grammar)

## 构建与部署

```bash
npm run build  # 写入 dist-public/ 和服务端构建产物
npm start      # 起真实构建产物，包含请求时路由
```

`dist-public/` 包含预渲染 HTML、`public/` 中的文件、浏览器资源和 island 清单。`dist/` 保存构建中间产物和发布清单。起步项目还会为 `/api/ping` 和请求时渲染的 404 生成 `dist/server/`。

校验改动应该用 `npm start`：它起的是与生产一致的输出，并把动态路由与表单 POST 分派给生成的服务端入口。端口取自 `OPEN_ELEMENT_PORT`（回退到 `PORT`，默认 4173），host 取自 `OPEN_ELEMENT_HOST`。若构建产物没有请求时路由，router 命令还带一个纯静态模式——`npm start -- --mode=preview`——它拒绝带服务端的构建，而不是悄悄把它藏起来。

在本地对 starter 做冒烟测试时，运行 `npm test` 检查 `/api/ping`。再通过 `npm start` 打开构建后的 `/hello`，点击计数器，一并检查预渲染和元素升级。这些测试覆盖本地 starter 及其构建产物。部署后，在所选宿主上重新检查请求时路由和静态资源。

上传 `dist-public/` 前，先运行 `npx oe publish --check`。构建产出 `dist/server/` 时，还需为 `dist/server/index.js` 部署 Node 或 Workers 运行时。完整的输出契约——构建写了哪些文件、每个文件回答什么——见[部署](/zh/guide/deployment)。运行 `npm run typecheck` 检查应用类型。可以在 `tests/` 下添加新的 Node 测试，文件名使用 `*.test.ts`。

## 继续深入

- [教程：你的第一个应用](/zh/guide/tutorial)——同一套流程的完整版：页面、island、表单 action、构建与伺服。
- [配置](/zh/guide/configuration)——塑造构建产物的选项文件、路由与中间件。
- [编译模块文法](/zh/guide/compiled-grammar)——编译器承认什么，以及什么会在构建期失败而不是在运行时回退。
- [路由与数据](/zh/guide/routing-and-data)——loader、action 与 props 投影器。
- [Islands 与 SSR](/zh/guide/islands-and-ssr)——投递方式如何声明，以及真正发往浏览器的是什么。
- [部署](/zh/guide/deployment)——输出契约与 Nitro 预设。
- [测试](/zh/guide/testing)——值得对构建产物运行的检查。

下面两节是供稍后查阅的参考材料：starter 自带的样式方案，以及只想用元素运行时的项目路径。本指南之外的产品全貌见[文档](/zh/docs)、[API 参考](/zh/reference)与[路线图](/zh/roadmap)。

## 样式与 Tailwind 预设

脚手架只有一种形态：Tailwind-ON——接好 preset 的 `vite.config.ts`、`app/styles/theme.css` 这张 `@theme` 角色表（语义角色落在 Tailwind 默认尺度上），以及精确的 `tailwindcss` / `@tailwindcss/vite` 开发依赖。没有旗标，也没有第二种模板：样式面不是脚手架变体。关掉 Tailwind 是项目内改动而不是一个旗标，而它由两种不同的改动组成。把 `tailwind` 指向你自己的样式表，仍然是选择 Tailwind：这个键就是选择引擎的地方，流水线照旧运行、照旧编译你声明的来源，组件用到的工具类依旧来自引擎——换的是 token 来源，不是编译器。删掉该键则整条流水线关闭（对 plan 来说 `false` 与缺省相同，除非某个被准入的包自己声明了 `openElement.tailwind` 需求）：不加载 peer，也不产出工具样式表。token 文件提供的是 CSS 自定义属性，不提供 starter 标记里已经写好的那些工具类，所以删掉该键的项目要么自己撰写这些样式，要么别在标记里用它们。那种模式下 `app/styles/tokens.css` 这条约定为文档提供 token——它不是编译器的替代品。

[样式](/zh/guide/styling)讲页面样式放在哪里、什么会跨越 shadow 边界；[配置](/zh/guide/configuration)记录 `tailwind` 这个键本身。

## 只把 element 当库用

脚手架和 Router 都是可选的。从完整的 [独立 Vite 示例](https://github.com/open-element/openelement/tree/main/examples/standalone-vite)开始；它固定使用已发布的 Alpha18 包。安装 Node.js 24 和 Git 后，将示例复制到新项目：

```bash
git clone --depth 1 --filter=blob:none --sparse https://github.com/open-element/openelement.git oe-source
git -C oe-source sparse-checkout set examples/standalone-vite
cp -R oe-source/examples/standalone-vite my-counter
cd my-counter
npm install
npm run build
npm run preview
```

打开输出的 URL，点击 **Count: 0**，按钮应变为 **Count: 1**。项目没有 Router 依赖。`vite.config.js` 向 `element` 传入 `generatedElementSite`：回调匹配相对于 Vite 根目录的 `counter.tsx`，并返回 `{ tag: 'proof-counter', root: 'shadow' }`。这些值与 `openElement` sidecar 一致。如果缺少映射或路径不匹配，构建可能报无法解析 `react/jsx-runtime`；请检查回调和相对根目录的路径。

编译器导出生成的构造器。`register.js` 显式调用 `customElements.define('proof-counter', Counter)`，`index.html` 加载该入口。元素连接时挂载到 shadow root；断开时释放连接资源，同一个元素重新连接时恢复投影并保留实例状态。新元素从零开始。

如果要使用**本地候选**而不是已发布的 Alpha18 包，先在干净的源码检出中运行 `vp run --no-cache --fail-if-no-match --filter @openelement/tools-release pack` 生成候选 tarball。在复制出的 `my-counter` 中将 `OE_REPO` 设为该检出的绝对路径，再安装三份匹配的产物：

```bash
OE_REPO=/absolute/path/to/openelement
OE_VERSION=$(node -p 'require(process.argv[1]).sourceVersion' "$OE_REPO/docs/release/release-state.json")
npm install \
  "$OE_REPO/packages/protocol/openelement-protocol-$OE_VERSION.tgz" \
  "$OE_REPO/packages/element/openelement-element-$OE_VERSION.tgz" \
  "$OE_REPO/packages/compiler/openelement-compiler-$OE_VERSION.tgz"
```

本地候选中，可将示例 sidecar 改为 `export const openElement = { tag: 'proof-counter', hydrate: 'only', root: 'shadow' };`，仍需保留显式的 `generatedElementSite` 映射和注册。重新运行 `npm run build` 与 `npm run preview`。已发布 Alpha18 示例保留身份辅助函数；配合映射使用普通对象是候选能力，不代表已发布包支持它。

运行时包是 `@openelement/element`；`@openelement/compiler` 和 Vite 是构建依赖。其他打包器可以通过 `@openelement/compiler` 以编程方式驱动编译器，并将输出接入自己的流水线。
