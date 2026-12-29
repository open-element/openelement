---
title: '快速开始'
lede: '创建 openElement 项目，认识起步模板，改出第一个页面与交互岛，并构建生产产物。'
---

## 环境要求

Node.js 22.12 或更高版本，以及 npm。`--template=oros` 模板额外要求 Node.js 22.18 或更高版本，因为生成的文档站会安装 `@openelement/oros`。生成后的项目可以用 npm、pnpm、yarn 或 bun 运行，但安装依赖和执行脚本要使用同一个包管理器。

这些命令面向 `1.0.0-beta.3` 版本线。如果 `npm create @openelement` 安装的是较早版本，请以该版本的说明为准；想直接从源码试用当前版本，请按仓库 README 构建本地包与起步模板。

## 创建项目

在准备存放项目的目录里运行三条命令：

```sh
npm create @openelement my-app
cd my-app
npm run dev
```

CLI 会生成项目、用调用它的包管理器安装依赖，并在结束时提示后续命令。打开终端打印的地址，通常是 `http://localhost:5173/`。第一次可以顺便访问 `/about`、`/api/ping` 和一个不存在的路径，看看静态页面、JSON 响应和带样式的 404 分别由哪个文件产生。

同一个脚手架支持三种模板。默认是 `showcase` 应用；`http` 模板生成显式 HTTP 应用（由 `--http` 选择 `wintercg`、`hono` 或 `fetch` 服务端入口）；`oros` 模板生成文档站。CLI 支持 `--template=showcase`、`--template=http`、`--template=oros`，也接受空格分隔的 `--template <name>` 写法和短别名 `-t`：

```sh
npm create @openelement my-http-app -- --template http
npm create @openelement@latest my-docs -- --template oros
```

需要显式 fetch 中间件入口时使用 `npm create @openelement my-http-app -- --template http --http=fetch`；`oros` 省略项目名时会默认使用 `my-docs`。`showcase` 与 `http` 模板在 `.node-version` 中固定 Node.js 22.12，`oros` 固定 Node.js 22.18。宿主版本低于要求时，CLI 会在写入任何文件前拒绝运行。

## 认识项目结构

默认的 `showcase` 模板一次生成 21 个文件，全部属于项目本身，可以直接修改或删除：

```text
.gitignore
.node-version            # 项目固定使用的 Node.js 22.12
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

`app/routes` 里的文件路径就是 URL，文件默认导出页面函数。`app/components` 同时放普通服务器组件和带 `openElement` sidecar 的交互组件：`my-counter.tsx` 在 `styles` 中声明 `my-counter.css`，`live-timer.tsx` 则是仅客户端计时器。`app/layout.tsx` 会自动注册为 `app-layout` 元素并套在每个页面外层，它接收 `currentPath` 来标出当前导航项。`app/head.tsx` 默认导出站点级结构条目数组（或返回数组的函数），例如 `{ meta: { name: 'color-scheme', content: 'light dark' } }`。`openelement.config.ts` 保存框架选项（`tailwind.theme` 与默认 `head` 元数据），`vite.config.ts` 只负责添加 `openElement()`。

起步模板的 `package.json` 脚本如下：

| 脚本 | 命令 | 作用 |
| --- | --- | --- |
| `dev` | `oe dev` | 启动带 SSR 与 HMR 的 Vite 开发服务器（默认 `http://localhost:5173/`）。 |
| `build` | `oe build` | 执行生产扫描、客户端打包与 SSG/SSR 构建，写出 `dist/` 和经过校验的 `dist-public/` 快照。 |
| `start` | `oe start` | 提供 `dist-public/` 与 `dist/server/index.js` 中的请求时路由，运行时不依赖 Vite。 |
| `test` | `node --experimental-strip-types --test` | 用 Node 内置测试运行器执行 TypeScript 测试文件。在 Node.js 22.12 及更新版本上必须显式带上 `--experimental-strip-types`；它只剥离类型、不转换 JSX，因此起步模板测试的是 `tests/ping.test.ts` 这类 `.ts` 模块。 |
| `typecheck` | `tsc --noEmit` | 只做类型检查，不写出文件。 |
| `lint` | `oxlint` | 对项目运行 lint。 |
| `fmt` | `oxfmt` | 格式化项目。 |

## 修改第一个页面

把 `app/routes/index.tsx` 换成下面的内容。`head` 是页面级的文档元数据，默认导出函数返回页面主体：

```tsx
// app/routes/index.tsx
export const head = {
  title: '我的第一个页面',
  description: '页面在构建时生成 HTML，浏览器只需加载交互部分。',
};

export default function HomePage() {
  return (
    <main class="page-content">
      <div>
        <h1 class="headline">这段文字在 JavaScript 到达之前就已经在 HTML 里</h1>
        <p class="mt-6 max-w-[44ch] text-lg text-ink-soft">
          修改 <code class="font-mono text-brand">app/routes/index.tsx</code> 并保存，
          开发服务器会刷新这个页面。
        </p>
      </div>
      <my-counter></my-counter>
    </main>
  );
}
```

保存后开发服务器会刷新 `/`。改动 `head.title` 会更新浏览器标签页标题；`description` 会写入 `<meta name="description">`。页面不需要额外的包装，直接导出函数即可。这个页面仍然是静态页面：脚本到达前 HTML 已完整，只有 `<my-counter>` 会带来客户端 JavaScript。

## 修改第一个交互岛

首页已经使用 `<my-counter></my-counter>`。打开 `app/components/my-counter.tsx`。它的 sidecar 决定组件如何抵达浏览器，组件体则用信号保存本地状态：

```tsx
// app/components/my-counter.tsx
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
  const label = count.value === 0 ? '尚未点击' : '次点击';

  return (
    <div class="inline-flex min-h-11 items-center gap-2">
      <button
        type="button"
        class="counter-step"
        aria-label="减少计数 (-)"
        onClick={() => count.value--}
      >
        -
      </button>
      <span id="count" aria-live="polite" class="min-w-[2ch] text-center text-xl font-semibold tabular-nums">
        {count.value}
      </span>
      <button
        type="button"
        class="counter-step"
        id="increment"
        aria-label="增加计数 (+)"
        onClick={() => count.value++}
      >
        +
      </button>
      <span class="text-sm text-ink-soft">{label}</span>
      <button
        type="button"
        aria-label="重置计数"
        disabled={count.value === 0}
        onClick={({ currentTarget: reset }: Event) => {
          count.value = 0;
          (reset as HTMLElement).parentElement?.querySelector<HTMLButtonElement>('#increment')?.focus();
        }}
      >
        重置
      </button>
    </div>
  );
}
```

保存文件，试着改按钮文字或派生的 `label` 表达式。sidecar 字段决定交付方式：

- `root: 'shadow'` 使用开放的 Shadow Root；省略或写 `light` 则渲染进文档树并直接使用文档样式，写 `closed` 则向脚本隐藏 `element.shadowRoot`。
- `hydrate: 'idle'` 在浏览器空闲时激活；还可以写 `load`、`visible`、`media`、`only`、`none`，省略时回退到构建配置的 `island.upgradeStrategy`（默认 `idle`）。
- `ssr: true` 与 `dsd: true` 让服务端先输出带初始计数的声明式 Shadow DOM 模板，脚本加载前内容就可见。
- `styles` 声明相对组件模块的 CSS 文件，服务端渲染的 shadow 组件会随模板一起提供。

组件文件名 `my-counter.tsx` 推导出标签 `<my-counter>`，在 Router 应用里不需要手动注册。作为仅客户端的对照，`live-timer.tsx` 设置了 `hydrate: 'only'`、`ssr: false`、`dsd: false`，只在浏览器创建并在客户端导入 `styles`；它的 `onConnect` 回调启动定时器并返回清理函数。

## 构建与预览

先跑一遍类型检查和测试，再构建生产版本：

```sh
npm run typecheck
npm test
npm run build
npm start
```

`npm test` 通过 `node --experimental-strip-types --test` 运行 `tests/ping.test.ts`，因此 TypeScript 测试在 Node.js 22.12 及更新版本上都能运行。`npm run build` 会写出两部分产物：`dist/` 是构建工作区（其中包含 `publish-manifest.json` 与私有的 `dist/server/` 请求时入口），`dist-public/` 是经过校验、可以上传的公开快照。不要把 `dist/server/`、`dist/`、`.openElement/` 或 `publish-manifest.json` 当成静态资源上传；静态托管或 CDN 只应拿到 `dist-public/`。`npm start` 会提供 `dist-public/`，并把请求时路由交给 `dist/server/index.js`，运行时不依赖 Vite。

纯静态构建不会生成 `dist/server/`，可以用 `npx oe start --mode=preview` 在本地预览；如果构建带有请求时服务端，preview 会直接拒绝。上传前运行 `npx oe publish --check`，让 CLI 核对 `dist-public/` 是否符合发布清单。

## 常见首次运行问题

- **目标目录不是空的。** 脚手架不会合并到已有文件里，而是直接列出挡路的条目。请换一个新目录或空目录，或者在空目录里用 `.` 就地创建。
- **`node` 版本过低。** CLI 会在写入任何内容前检查 Node 版本下限。请升级到 Node.js 22.12 或更新版本（`--template=oros` 需要 22.18 或更新版本）后重试。
- **找不到 `oe` 或依赖缺失。** 脚手架默认会安装依赖。如果传了 `--no-install`，或者安装失败，请用同一个包管理器补跑一次安装，并在之后的 `dev`、`build`、`start`、`test` 中继续使用它。
- **5173 端口被占用。** 停掉另一个开发服务器，或者用 `npm run dev -- --port 5174` 换端口；加上 `--strictPort` 可以让命令在端口被占用时直接失败，而不是自动换端口。
- **页面先显示原始标记，随后才可交互。** 这是预期行为：服务端 HTML 和声明式 Shadow DOM 先完成首绘，交互岛的脚本分块再按水合策略加载。禁用 JavaScript 时，初始计数、文字和样式仍然可读。
- **`openelement.config.ts` 在启动或构建时报冲突。** 框架选项只能有一个归属：`openelement.config.ts` 里有选项时，调用不带参数的 `openElement()`；没有这个文件时，才把选项写在 `openElement()` 里。不要两边同时配置。
- **开发时 `/api/ping` 正常，只部署 `dist-public/` 后变成 404。** 文件 API 路由和表单 POST 需要请求时服务端。请把 `dist/server/index.js` 交给 `oe start` 或你自己的 WinterCG 宿主；纯静态托管只提供预构建的 GET 页面。
- **在 Node 测试运行器里导入 `.tsx` 文件失败。** `--experimental-strip-types` 只会剥离 TypeScript 类型，不会转换 JSX。请让 Node 直接运行的测试留在 `.ts` 模块里（或改为测试构建产物/浏览器）；详见 [CLI、配置与测试](/zh/guides/cli-and-config/)。

## 下一步

- 跟[教程](/zh/start/tutorial/)完成一个报价应用，串起 loader、action、表单渐进增强和交互岛。
- 读[组件](/zh/core/components/)了解 sidecar 字段、信号、生命周期钩子与上下文。
- 读[路由与数据](/zh/core/routing/)查看文件路由、动态参数、`head`、API 路由和错误边界。
- 继续阅读[表单](/zh/guides/forms/)、[样式与 DSD](/zh/guides/styling/)、[安全](/zh/guides/security/)和[部署与运行时](/zh/guides/deployment/)。
