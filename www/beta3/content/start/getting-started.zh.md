---
title: '快速开始'
lede: '用三条命令创建 openElement 项目，改出第一个页面，并理解起步模板里的交互岛与构建产物。'
---

## 环境要求

Node.js 22.12 或更高版本，以及 npm。生成后的项目也可以用 pnpm、yarn 或 bun 运行，但安装依赖和执行脚本要使用同一个包管理器。

这些命令面向 `1.0.0-beta.3` 版本线。Beta 3 候选版尚未发布到 npm，所以 `npm create @openelement` 目前安装的是已发布的版本；请以该版本的说明为准。想从源码试用 Beta 3 候选版，请按仓库 README 构建本地包与起步模板。

## 创建项目

在准备存放项目的目录里运行三条命令：

```sh
npm create @openelement my-app
cd my-app
npm run dev
```

CLI 会生成项目、安装依赖，并在结束时提示启动命令。打开终端打印的地址，通常是 `http://localhost:5173/`。第一次可以顺便访问 `/about`、`/api/ping` 和一个不存在的路径，看看静态页面、JSON 响应和 404 分别由哪个文件产生。

## 认识项目结构

起步模板一次生成 21 个文件，全部属于项目本身，可以直接修改或删除：

```sh
.gitignore
.node-version            # Node.js 22.12
AGENTS.md                # 编码 Agent 的项目说明
README.md                # 起步指南与自检命令
app/
  components/
    live-timer.css       # 客户端计时器的 shadow 样式
    live-timer.tsx       # 仅客户端计时器岛（hydrate: 'only'、ssr: false）
    my-counter.css       # 计数器岛的 shadow 样式
    my-counter.tsx       # DSD shadow 交互岛，空闲时水合
  routes/
    api/
      ping.ts            # /api/ping，请求时返回 JSON
    404.tsx              # 未匹配路径的动态 404 页面
    about.tsx             # /about，不含交互岛的静态页面
    index.tsx             # /，带计数器与计时器示例的静态首页
  styles/
    theme.css             # Tailwind v4 @theme 与基础样式
  head.tsx                # 站点级 <head> 条目数组（color-scheme meta）
  layout.tsx              # app-layout 外壳，接收 currentPath 与 <slot>
openelement.config.ts     # tailwind.theme 与共享 head 标题/描述/favicon
package.json              # dev/build/start/test/typecheck/lint/fmt 脚本
public/
  openelement-mark.svg    # favicon 与页头标记
tests/
  ping.test.ts            # /api/ping 的 node:test 测试
tsconfig.json
vite.config.ts            # Vite 配置，插件列表为 [...openElement()]
```

`app/routes` 里的文件路径就是 URL，文件默认导出页面函数。`app/components` 同时放普通服务器组件和带 `openElement` sidecar 的交互组件：`my-counter.tsx` 在 `styles` 中声明 `my-counter.css`，`live-timer.tsx` 则是仅客户端计时器。`app/layout.tsx` 会自动注册为 `app-layout` 元素并套在每个页面外层，它接收 `currentPath` 来标出当前导航项。`app/head.tsx` 默认导出站点级结构条目数组（或返回数组的函数），例如 `{ meta: { name: 'color-scheme', content: 'light dark' } }`。`openelement.config.ts` 保存框架选项（`tailwind.theme` 与默认 `head` 元数据），`vite.config.ts` 只负责添加 `openElement()`。`tests/ping.test.ts` 直接导入 ping 处理器，在 Node.js 22.12+ 上通过 `npm test` 运行。

## 修改第一个页面

把 `app/routes/index.tsx` 换成下面的内容。`head` 是页面级的文档元数据，默认导出函数返回页面主体：

```tsx
// app/routes/index.tsx
export const head = {
  title: '我的第一个页面',
  description: '页面在构建时生成 HTML，浏览器只需加载交互部分。',
};

export default function HomePage() {
  return <main><h1>你好，openElement</h1><p>这段文字在 JavaScript 到达之前就已经在 HTML 里。</p></main>;
}
```

保存后开发服务器会刷新 `/`。改动 `head.title` 可以同步更新浏览器标签页标题；`description` 会写入 `<meta name="description">`。页面不需要额外的包装，直接导出函数即可。

## 使用起步项目里的交互岛

`/` 已经使用了 `<my-counter></my-counter>`。把它放进你自己的页面也很直接：

```tsx
export default function HomePage() {
  return (
    <main>
      <h1>你好，openElement</h1>
      <p>下面的计数器先在 HTML 里出现初始值，脚本就绪后再接管按钮。</p>
      <my-counter></my-counter>
    </main>
  );
}
```

`app/components/my-counter.tsx` 简化后的核心结构如下（实际模板还包含 Reset 按钮与禁用状态）：

```tsx
import { signal } from '@openelement/element';

export const openElement = {
  hydrate: 'idle',
  ssr: true,
  dsd: true,
  root: 'shadow',
  styles: ['./my-counter.css'],
};

export default function MyCounter() {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>当前计数：{count.value}</button>;
}
```

几个字段分别决定这个组件如何抵达浏览器：

- `root: 'shadow'` 使用开放的 Shadow Root；省略或写 `light` 则渲染进文档树，直接使用文档样式。
- `hydrate: 'idle'` 在浏览器空闲时激活；还可以写 `load`、`visible`、`media`、`only`、`none`，省略时回退到构建配置的 `island.upgradeStrategy`（默认 `idle`）。
- `ssr: true` 与 `dsd: true` 让服务端先输出带内容的声明式 Shadow DOM，所以 JavaScript 未加载时也能看到初始计数。
- `styles` 声明相对组件模块的 CSS 文件，服务端渲染时随 shadow 模板一起提供。
- `signal(0)` 保存计数；模板里读取 `count.value` 的位置会被编译成独立的更新点，点击按钮只改这一段文本。

组件文件名 `my-counter.tsx` 推导出标签 `<my-counter>`，页面里直接写标签即可，不需要手动注册。作为对照，`live-timer.tsx` 使用 `hydrate: 'only'`、`ssr: false`、`dsd: false`，只在浏览器创建；它的 `styles` 会在客户端模块加载时导入。

## 构建与预览

先跑一遍类型检查和测试，再构建生产版本：

```sh
npm run typecheck
npm test
npm run build
npm start
```

`npm run build` 会写出两个目录：`dist-public/` 是可以上传到静态托管或 CDN 的公开文件，`dist/server/` 是请求时服务端入口，包含 `/api/ping` 和表单 POST 所需的处理逻辑。不要把 `dist/server/` 当成静态资源上传。`npm start` 同时提供公开文件与请求时路由，行为接近生产环境。只有静态输出的构建可以用 `npx oe start --mode=preview` 在本地预览，它遇到带请求时服务端的构建会直接拒绝。上传前运行 `npx oe publish --check`，让 CLI 核对公开目录是否符合发布清单。

## 下一步

- 跟[教程](/zh/start/tutorial/)完成一个带 loader、action 和原生表单校验的报价应用。
- 读[组件](/zh/core/components/)了解 sidecar 各个字段、信号与生命周期。
- 读[路由与数据](/zh/core/routing/)查看文件路由、动态参数、布局和 API 路由。
- 需要样式、表单或部署到服务端时，继续看[样式与 DSD](/zh/guides/styling/)、[表单](/zh/guides/forms/)和[安全](/zh/guides/security/)。
