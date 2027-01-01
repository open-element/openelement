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

默认的 `showcase` 模板一次生成 19 个文件，全部属于项目本身，可以直接修改或删除：

```text
.gitignore
.node-version            # 项目固定使用的 Node.js 22.12
AGENTS.md                # 编码 Agent 的项目说明
README.md                # 起步指南与自检命令
app/
  components/
    live-timer.tsx       # 使用顶层 effect() 的仅客户端计时器交互岛
    my-counter.css       # 计数器组件导入的样式
    my-counter.tsx       # 零配置的 Light DOM 计数器交互岛
    site-shell.tsx       # 共享静态外壳（页头、主体、页脚）
  routes/
    api/
      ping.ts            # /api/ping，请求时返回 JSON
    404.tsx               # 未匹配路径的动态 404 页面
    about.tsx             # /about，不含交互岛的静态页面
    index.tsx             # /，带计数器与计时器示例的静态首页
  styles/
    theme.css             # Tailwind v4 @theme 与基础样式
  head.tsx                # 站点级 <head> 条目数组（color-scheme meta）
package.json              # dev/build/start/test/typecheck/lint/fmt 脚本
public/
  openelement-mark.svg    # favicon 与页头标记
tests/
  ping.test.ts            # /api/ping 的 node:test 测试
tsconfig.json
vite.config.ts            # Vite 配置；openElement({...}) 保存框架选项
```

`app/routes` 里的文件路径就是 URL，文件默认导出页面函数。`app/components` 同时放普通服务器组件和交互组件：两者都是零配置 TSX 函数，编译器根据源码自动分类为静态组件或交互岛。`my-counter.tsx` 是导入 `./my-counter.css` 的 Light DOM 组件，使用 `signal` 和 `ref` 句柄；`live-timer.tsx` 是由顶层 `effect()` 驱动的仅浏览器计时器。页面通过普通 JSX 导入组合组件——`import MyCounter from '../components/my-counter'` 后写 `<MyCounter />`——因此 TypeScript 能在调用点校验 props，也不需要手写自定义元素标签。`site-shell.tsx` 是被各页面导入的静态组件；可选的 `app/layout.tsx` 仍会按框架约定注册为 `app-layout`。`app/head.tsx` 默认导出站点级结构条目数组（或返回数组的函数），例如 `{ meta: { name: 'color-scheme', content: 'light dark' } }`。`vite.config.ts` 的 `openElement({...})` 调用是框架选项的唯一归属（`tailwind.theme` 与默认 `head` 元数据）。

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

把 `app/routes/index.tsx` 换成下面的内容。`head` 是页面级的文档元数据，默认导出函数返回页面主体，计数器按普通 JSX 组件导入：

```tsx
// app/routes/index.tsx
import MyCounter from '../components/my-counter';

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
      <MyCounter />
    </main>
  );
}
```

保存后开发服务器会刷新 `/`。改动 `head.title` 会更新浏览器标签页标题；`description` 会写入 `<meta name="description">`。页面不需要额外的包装，直接导出函数即可。这个页面仍然是静态页面：脚本到达前 HTML 已完整，只有 `<MyCounter />` 会带来客户端 JavaScript。

## 修改第一个交互岛

首页已经使用 `<MyCounter />`。打开 `app/components/my-counter.tsx`。这是一个零配置组件：没有元数据对象，也没有包装调用。编译器在源码里看到 `signal`、`ref` 和点击处理器，就会把它分类为交互岛、编译成原生 Custom Element，并默认使用 Light DOM：

```tsx
// app/components/my-counter.tsx
import { ref, signal } from '@openelement/element';
import './my-counter.css';

export default function MyCounter() {
  const count = signal(0);
  const incBtn = ref<HTMLButtonElement>();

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
      <output aria-live="polite" class="min-w-[2ch] text-center text-xl font-semibold tabular-nums">
        {count.value}
      </output>
      <button
        ref={incBtn}
        type="button"
        class="counter-step"
        aria-label="增加计数 (+)"
        onClick={() => count.value++}
      >
        +
      </button>
      <button
        type="button"
        aria-label="重置计数"
        disabled={count.value === 0}
        onClick={() => {
          count.value = 0;
          incBtn.current?.focus();
        }}
      >
        重置
      </button>
    </div>
  );
}
```

保存文件，试着改按钮文字或派生值。下面几条 Beta 4 规则解释了组件如何抵达浏览器：

- **自动推断存活状态。** 组件只要使用信号、生命周期钩子、`ref`、`useFormInternals`、`emit`、上下文钩子或 JSX 事件处理器，就会编译为活的 Custom Element；完全不使用这些能力的组件会编译为纯服务端 HTML，不发送任何组件 JavaScript（`0 B`）。
- **默认 Light DOM。** 宿主直接渲染进文档树并继承文档样式，所以 `import './my-counter.css'` 就是普通的组件 CSS。需要 Shadow DOM 时，把 `<template shadowrootmode="open">`（或 `"closed"`）作为组件根 JSX 返回；该组件里的 CSS 导入会挂到它的 shadow root，而不会污染文档 `<head>`。
- **在调用点选择水合策略。** 水合时机写在组件使用处，而不是组件内部。`<MyCounter />` 默认 `hydrate="load"`；可以传 `hydrate="idle"`、`hydrate="visible"` 或 `hydrate="only"` 改变分块加载时机。`hydrate="only"` 只在浏览器渲染，不输出服务端标记，因此要提供占位内容或 `<noscript>` 回退。
- **直接使用 DOM API。** `ref<T>()` 为模板里的单个元素创建稳定句柄；顶层的 `effect(fn)` 自动限定在连接期：跳过 SSR、连接时启动、断开时清理、重连时重启。在 `effect()`、`onConnect()` 或事件处理器里直接调用 `Math`、`setInterval`、`window`、`document`、`localStorage` 即可，不需要写 `globalThis.` 前缀。
- **表单关联元素。** 在组件里调用 `useFormInternals()` 会自动在生成的 Custom Element 上声明 `static formAssociated = true`，并返回 `ElementInternals` 实例，用于 `setFormValue()` 与校验；不需要手动声明 `formAssociated`。
- **确定性标签。** 编译器根据组件/模块名推导确定性标签并记录进构建账本。请使用 JSX 导入而不是手写标签；标签冲突会让构建以带位置的诊断失败，`oe explain` 会报告生成的标签。

作为仅客户端的对照，`live-timer.tsx` 用顶层 `effect()` 启动定时器并返回清理函数，直接在这个仅客户端作用域里使用浏览器全局对象：

```tsx
// app/components/live-timer.tsx
import { effect, signal } from '@openelement/element';

export default function LiveTimer() {
  const elapsed = signal('0.0');

  effect(() => {
    const id = setInterval(() => {
      elapsed.value = (performance.now() / 1000).toFixed(1);
    }, 100);
    return () => clearInterval(id);
  });

  return (
    <div role="timer">
      <span>{elapsed.value}</span> 秒
    </div>
  );
}
```

起步模板用 `<LiveTimer hydrate="only" />` 渲染它，因此页面先输出静态占位内容，只有这个交互岛会加载计时器脚本。在项目目录里可以用 CLI 检查任意组件：

```sh
npx oe explain app/components/my-counter.tsx   # 存活判定、触发点、标签、根模式、水合、样式与字节数
npx oe doctor --strict                         # 项目健康检查；已弃用声明会失败
npx oe cem --out custom-elements.json          # 为活的组件导出 Custom Elements Manifest
```

**从 Beta 3 升级。** `export const openElement = { ... }` sidecar、手写的活组件标签以及冗余的 `globalThis.` 前缀在 Beta 4 已废弃；在 Beta 5 / 1.0 RC 之前仍可运行，但会给出 `OEC9051`/`OEC9058` 警告。请运行 `oe migrate beta4`（先用 `--dry-run` 查看差异）完成迁移，完整的兼容窗口与回滚矩阵见 [Beta 3 → Beta 4 迁移指南](https://github.com/open-element/openelement/blob/main/docs/architecture/beta4-migration.md)。

## 构建与预览

先跑一遍类型检查和测试，再构建生产版本：

```sh
npm run typecheck
npm test
npm run build
npm start
```

`npm test` 通过 `node --experimental-strip-types --test` 运行 `tests/ping.test.ts`，因此 TypeScript 测试在 Node.js 22.12 及更新版本上都能运行。`npm run build` 会写出两部分产物：`dist/` 是构建工作区（其中包含 `publish-manifest.json` 与私有的 `dist/server/` 请求时入口），`dist-public/` 是经过校验、可以上传的公开快照。不要把 `dist/server/`、`dist/`、`.openElement/` 或 `publish-manifest.json` 当成静态资源上传；静态托管或 CDN 只应拿到 `dist-public/`。`npm start` 会提供 `dist-public/`，并把请求时路由交给 `dist/server/index.js`，运行时不依赖 Vite。

纯静态构建不会生成 `dist/server/`，可以用 `npx oe start --mode=preview` 在本地预览；如果构建带有请求时服务端，preview 会直接拒绝。上传前运行 `npx oe publish --check`，让 CLI 核对 `dist-public/` 是否符合发布清单。用 `npx oe explain <文件或路由>` 查看组件或路由的静态/存活判定、生成标签、根模式、水合策略、附带样式、driver 层级与实测字节数；`npx oe doctor` 检查项目的 Node 版本下限、包版本、可选 peer、约定目录、已弃用声明以及扫描诊断。

## 常见首次运行问题

- **目标目录不是空的。** 脚手架不会合并到已有文件里，而是直接列出挡路的条目。请换一个新目录或空目录，或者在空目录里用 `.` 就地创建。
- **`node` 版本过低。** CLI 会在写入任何内容前检查 Node 版本下限。请升级到 Node.js 22.12 或更新版本（`--template=oros` 需要 22.18 或更新版本）后重试。
- **找不到 `oe` 或依赖缺失。** 脚手架默认会安装依赖。如果传了 `--no-install`，或者安装失败，请用同一个包管理器补跑一次安装，并在之后的 `dev`、`build`、`start`、`test` 中继续使用它。
- **5173 端口被占用。** 停掉另一个开发服务器，或者用 `npm run dev -- --port 5174` 换端口；加上 `--strictPort` 可以让命令在端口被占用时直接失败，而不是自动换端口。
- **页面先显示原始标记，随后才可交互。** 这是预期行为：服务端 HTML 和声明式 Shadow DOM 先完成首绘，交互岛的脚本分块再按水合策略加载。禁用 JavaScript 时，初始计数、文字和样式仍然可读。
- **浏览器或 DOM 全局对象导致构建失败（`OEC9043`）。** 顶层 setup 与 SSR 渲染表达式不能读取浏览器全局对象。请把 `window`、`document`、`setInterval` 等调用移到 `effect()`、`onConnect()`、`onDispose()` 或 JSX 事件处理器中，并直接书写，不要通过 `globalThis.`。诊断详情见[错误指南](/zh/errors/#OEC9043)。
- **手写标签或已弃用的 Beta 3 声明给出警告。** `OEC9058` 表示路由里使用了手写的活组件标签，请改为导入组件并渲染 `<MyComponent />`；`OEC9051` 表示组件仍带有已弃用的 Beta 3 声明，请运行 `oe migrate beta4` 并参考[迁移指南](https://github.com/open-element/openelement/blob/main/docs/architecture/beta4-migration.md)。
- **框架选项在启动或构建时被拒绝。** 框架选项只能有一个归属：`vite.config.ts` 里的 `openElement({ ... })` 调用。未知键会报错并列出可接受的键；已退役的 inline `html` 键需要改写为 `head`。
- **开发时 `/api/ping` 正常，只部署 `dist-public/` 后变成 404。** 文件 API 路由和表单 POST 需要请求时服务端。请把 `dist/server/index.js` 交给 `oe start` 或你自己的 WinterCG 宿主；纯静态托管只提供预构建的 GET 页面。
- **在 Node 测试运行器里导入 `.tsx` 文件失败。** `--experimental-strip-types` 只会剥离 TypeScript 类型，不会转换 JSX。请让 Node 直接运行的测试留在 `.ts` 模块里（或改为测试构建产物/浏览器）；详见 [CLI、配置与测试](/zh/guides/cli-and-config/)。

## 下一步

- 跟[教程](/zh/start/tutorial/)完成一个报价应用，串起 loader、action、表单渐进增强和交互岛。
- 读[组件](/zh/core/components/)了解存活推断、调用点水合、原生 DSD 根、信号、生命周期钩子、上下文与表单。
- 读[路由与数据](/zh/core/routing/)查看文件路由、动态参数、`head`、API 路由和错误边界。
- 在[对比](/zh/guides/compare/)中查看 openElement 与其他框架的取舍，并阅读[常见问题](/zh/guides/faq/)。
- 继续阅读[表单](/zh/guides/forms/)、[样式与 DSD](/zh/guides/styling/)、[安全](/zh/guides/security/)和[部署与运行时](/zh/guides/deployment/)。
- 构建或请求失败时，在[错误指南](/zh/errors/)中查找对应代码。
