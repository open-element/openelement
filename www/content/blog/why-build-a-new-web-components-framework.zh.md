---
title: '为什么构建一个新的 Web Components 框架：openElement'
lede: 'Web Components 已经进入浏览器标准，缺的是一层 HTML 优先的全栈框架：openElement 用首屏 0 B 框架 JavaScript 和比 Lit 更轻的交互岛补上了这层。'
order: 1
---

Web Components 早已不是缺失的拼图。Custom Elements、Shadow DOM、`<template>` 和声明式 Shadow DOM 都已成为现代浏览器的标准能力。真正缺失的是上一层：一个原生的、HTML 优先的全栈框架，把 Web Components 当作应用模型，而不是只当作小组件格式。这正是 openElement 要占据的位置。

## Web Components 缺失的那一层

Lit、Stencil 和 FAST 都是优秀的组件编写工具，但它们不是全栈框架，也从未以此为目标。团队想用它们交付完整产品时，会撞上四个长期存在的缺口：

- **缺少原生、HTML 优先的全栈框架。** 文件路由、静态预渲染与请求时 SSR、零 JavaScript 静态页、带 PRG 跳转/校验/CSRF 的原生 `<form>` action，以及基于 WinterCG `(request, env, platform) => Response` 的部署，都在组件层之外。团队只能自己拼接路由器、元框架、表单库和宿主适配器，每一层都带来自己的运行时和约定。
- **SSR、DSD 与水合彼此割裂。** 把 Custom Element 渲染到服务端只是第一步。真实部署还需要脚本到达前零 FOUC 的 shadow CSS、按岛懒加载 `hydrate` 并走浏览器原生 `upgrade` 而不是单一急加载 bundle、升级前的点击捕获与回放以免丢失早期交互、不用虚拟 DOM 原地接管服务端 DOM 的编译器生成 `claim`，以及扩展或密码管理器篡改服务端 HTML 时按需加载的生产 `claim-recovery`。组件库把整条管线都留给了应用胶水代码。
- **类、装饰器与模板字符串的摩擦。** 类字段、装饰器和带标签的 `html` 模板让简单的有状态控件读起来像框架管道。属性类型通常要声明两次——一次在 TypeScript，一次在装饰器或静态属性表里——模板边界的类型安全也大多靠手工维护。
- **静态内容与未用特性的运行时税。** 组件运行时终究还是运行时。静态页面经常为根本用不到的组件或水合机制付费，交互岛也会携带本可以在构建期擦除的特性代码。

openElement 用同一套编译器优先模型补上这些缺口：普通 TSX 页面编译为零页面 JavaScript 的静态 HTML；交互组件编译为标准 Custom Elements，带细粒度 Signals、声明式 Shadow DOM 和按需水合；Router 负责路由、原生表单、CSRF 与 WinterCG 交付。

## 比 Lit 更轻——用同一个实时控件实测

体积结论只有放在同一页面上实测才算数。本站 `openelement.org` 由仓库自身的 Vite/Rolldown 生产构建生成。构建会测量每个交互岛 chunk 及其完整静态导入闭包的 raw 与 `gzip -9` 字节数，在首页用同一个实时报价控件分别渲染两条轨道，并用两轮构建互相校验，结果不一致就直接失败。

Element 轨道（`<oe-quote-lane>`）是编译出的 Light DOM 组件，包含范围滑块、步进按钮、Signals，并读取祖先 WCCG 上下文作用域里的共享 `Signal<number>`。Lit 轨道（`<oe-lit-quote>`）使用 `@openelement/router/lit` 与 `@lit-labs/ssr-client` 水合，并通过零依赖 `LitContextController` 适配器消费同一个 signal，承载完全相同的控件。Shadow DSD 首屏岛（`<oe-hero-island>`）则是一个服务端渲染的 shadow 组件，带有可切换模板与包管理器的交互式生成器、带校验的项目名输入和行内复制按钮。首屏旁侧的 X-Ray 检查器由原生 HTML/CSS 单选与复选框控件实现，发送 **0 B** JavaScript，禁用 JavaScript 也能正常工作。**这组对比只针对 SSR/DSD 水合交互岛**：两条轨道都从服务端渲染的 HTML 出发并原地水合，因此真正有意义的是接管这份 HTML 所需的完整闭包，而不是纯客户端小组件。

| 浏览器实际交付 | Raw | gzip -9 |
| --- | ---: | ---: |
| 首屏绘制前所需的框架 JS | **0 B** | **0 B** |
| Element 轨道（`oe-quote-lane`，Light DOM，`visible`） | **23,722 B**（23.7 kB） | **9,640 B**（9.6 kB） |
| Shadow DSD 首屏岛（`oe-hero-island`，交互式生成器） | **28,080 B**（28.1 kB） | **10,866 B**（10.9 kB） |
| 报价上下文作用域（`oe-quote-scope`，共享 signal 提供方） | **1,816 B**（1.8 kB） | **933 B**（0.9 kB） |
| 纯 HTML/CSS X-Ray 检查器（原生单选 + 复选框，无交互岛） | **0 B** | **0 B** |
| Lit 轨道（`oe-lit-quote`，相同控件，`visible`） | **28,407 B**（28.4 kB） | **10,902 B**（10.9 kB） |
| 首页初始模块图（`homepage`，脚本 + modulepreload + 静态 import） | **34,482 B**（34.5 kB） | **14,398 B**（14.4 kB） |
| 首页加载时 JS（`homepageJs`，初始图 + 急加载 `load` 岛） | **47,928 B**（47.9 kB） | **19,583 B**（19.6 kB） |
| 站内搜索触发器（属初始图；对话框与 Pagefind 在打开时加载） | **1,029 B** | **643 B** |
| 懒加载搜索对话框模块（首次打开时加载） | 5,651 B（5.7 kB） | 2,351 B（2.4 kB） |
| 首绘前主题脚本（站点自身，不属于框架运行时） | 434 B | 270 B |

禁用 JavaScript 时，页面仍以 0 B 框架 JavaScript 完整呈现 HTML 与声明式 Shadow DOM。434 B 的主题脚本是站点自己的首绘偏好引导，不是框架依赖。生产环境 `oe start` 提供构建产物时不需要任何 Vite 运行时依赖。

首页的两个总量分开计算，不应混用。`homepage`（**34,482 B raw / 14,398 B gzip -9**）是脚本、modulepreload 及其静态 import 组成的初始模块图，其中包含站点自身的 1,029 B（643 B gzip -9）搜索触发器（5,651 B / 2,351 B gzip -9 对话框在打开时加载） 与 434 B（270 B gzip -9）首绘前主题脚本，两者都不是框架运行时。`homepageJs`（**47,928 B raw / 19,583 B gzip -9**）是首页加载时实际下载的 JavaScript：初始模块图加上按 `load` 策略急加载的交互岛 chunk（`oe-hero-island` 11,630 B raw / 4,252 B gzip -9 与 `oe-quote-scope` 上下文提供方 1,816 B raw / 933 B gzip -9，合计 13,446 B raw / 5,185 B gzip -9），也就是首页证据条展示的数字。X-Ray 检查器由原生 HTML/CSS 实现，不产生交互岛 chunk；两条 `visible` 策略轨道位于首屏之下，不计入这两个总量。

对比的优势来自 **SSR/DSD 水合交互岛**。openElement 的编译器生成 `claim` 直接把事件和绑定挂到已有 DOM 上，因此 Element 闭包不需要水合框架。Lit 轨道则必须在 `lit` 运行时（13,812 B raw / 4,942 B gzip -9）之外再加载 `@lit-labs/ssr-client`、`lit-html` 与极薄 `LitContextController` 适配器的 14,469 B raw / 5,839 B gzip -9 水合块（14.5 kB / 5.8 kB），而且 Lit 会把 `static styles` CSS 内嵌在客户端 JS chunk 里。openElement 的 Shadow CSS 通过 DSD `<template>` 中的外部链接加载，不进入交互岛 JS chunk。对 Lit 公平地说：不进行 SSR 水合的纯客户端 Lit 岛不需要这层 `@lit-labs/ssr-client` 水合运行时，体积可能更小；openElement 在这里的胜出范围是 SSR/DSD 水合岛。

**关键结论：在 SSR/DSD 水合交互岛上，openElement 在 Light DOM 与 Shadow DSD 两条路径上都实测比 Lit 更轻——同时仍然给你 TSX 编译器、细粒度 Signals、全栈路由、原生表单、CSRF，以及零 Vite 运行时依赖的生产服务。**

这不是空白组件的微基准。Element 轨道实测 23,722 B raw / 9,640 B gzip，对比 Lit 的 28,407 B raw / 10,902 B gzip——原始体积少 4,685 B，gzip 少 1,262 B——二者使用相同的滑块、步进按钮和祖先 WCCG 上下文 signal。Shadow DSD 首屏岛为 28,080 B raw / 10,866 B gzip，同样低于 Lit 轨道的 28,407 B raw / 10,902 B gzip。首页检查器的四个视图与 No-JS 快照开关由原生 HTML/CSS 控件实现，不发送任何 JavaScript。编译器只生成直接 DOM 配方和信号绑定；不携带虚拟 DOM，不携带模板字符串运行时，也不为静态组件生成任何 JavaScript。静态页保持 0 B，每个岛只为其自身的编译闭包付费。

## 不需要 VDOM 和 `$` 魔法的 10/10 TSX 开发体验

Beta 4 作者契约去掉了冗余仪式，却没有引入虚拟 DOM 或编译器私有魔法语法。一个 `vite.config.ts` 同时管理 Vite 与框架选项；组件就是普通的零配置 TSX 函数与 TypeScript props 类型，应用代码不需要任何包装对象。

```ts
// vite.config.ts
import { openElement } from '@openelement/router/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [
    openElement({
      tailwind: { theme: ['app/styles/theme.css'] },
      head: {
        title: 'Seat picker',
        description: 'A native Custom Element compiled from TSX.',
      },
    }),
  ],
});
```

```tsx
// app/components/seat-picker.tsx
import { computed, effect, emit, signal } from '@openelement/element';
import './seat-picker.css';

export default function SeatPicker({ price = 24, max = 12 }: { price?: number; max?: number }) {
  const seats = signal(1);
  const total = computed(() => seats.value * price);

  effect(() => {
    document.title = `${seats.value} seats · $${total.value}`;
    emit('seat-change', { seats: seats.value, total: total.value });
    return () => {
      document.title = 'Seat picker';
    };
  });

  return (
    <template shadowrootmode="open">
      <section part="picker" aria-label="Seat picker">
        <button
          type="button"
          aria-label="Remove one seat"
          onClick={() => {
            seats.value = Math.max(1, seats.value - 1);
          }}
        >
          −
        </button>
        <output aria-live="polite">
          {seats.value} × ${price} = ${total.value}
        </output>
        <button
          type="button"
          aria-label="Add one seat"
          onClick={() => {
            seats.value = Math.min(max, seats.value + 1);
          }}
        >
          +
        </button>
      </section>
    </template>
  );
}
```

在页面里导入组件并在调用点选择水合策略即可：

```tsx
// app/routes/index.tsx
import SeatPicker from '../components/seat-picker';

export default function HomePage() {
  return <SeatPicker price={24} max={12} hydrate="visible" />;
}
```

- **只有一个配置文件。** `openElement({ tailwind, head })` 写在 `vite.config.ts` 里，不再有第二个需要同步的框架配置文件。
- **零配置组件，平台优先。** 编译器在构建期逐个函数分类：没有客户端交互的模块成为静态服务器组件（0 B JS），使用 signal、生命周期钩子、事件或 ref 的模块成为 live 原生 Custom Element 交互岛。默认是 Light DOM；返回 `<template shadowrootmode="open">`（或 `"closed"`）即选择 Shadow DOM，`import './seat-picker.css'` 会把样式表挂进该 shadow root，而不是文档 head。
- **自动推导基础类型 props。** TypeScript 的 `props: { price?: number; max?: number }` 会自动生成响应式 `price`、`max` 属性，使用 kebab-case 属性名、基础类型转换与解构参数默认值。应用组件不需要属性表；可发布包只在需要外部契约元数据（如显式公开 `tag`、默认 `hydrate` 策略或 `reflect`/`attribute` 覆盖）时才使用 Layer-2 `defineElement` 逃生舱。
- **调用点水合。** 每个 live 组件默认 `hydrate="load"`；调用方可以在单个 JSX 调用点传 `hydrate="idle"`、`"visible"` 或 `"only"`，无需改动组件。`hydrate` 是编译器保留属性，同名用户 prop 会 fail closed；确定性生成标签记录在构建账本中，并可通过 `oe explain` 查看。
- **自动作用域化的 effect，不需要包一层。** 编译组件内顶层的 `effect()` 会自动跳过 SSR、在连接时启动，并在断开时清理订阅和返回的清理函数。`onConnect` 仍然保留给命令式宿主设置和 DOM 监听器。
- **一行原生事件。** `emit('seat-change', { seats: seats.value, total: total.value })` 会编译成宿主元素上的 `host.dispatchEvent(new CustomEvent(...))`，默认 `bubbles: true`、`composed: true`，不增加任何共享运行时辅助代码。需要覆盖默认值时再传 `EmitOptions`（`bubbles`、`composed`、`cancelable`）。
- **表单关联与可解释性。** 在组件内调用 `useFormInternals()` 会自动输出 `static formAssociated = true`，并返回平台 `ElementInternals`。`oe explain <file-or-route>` 报告静态/存活判定、触发点、生成标签、根模式、水合策略、样式、驱动层与字节数；`oe doctor` 检查项目健康；`oe cem` 输出 Custom Elements Manifest。

新应用代码不再使用 sidecar：Beta 3 的 `export const openElement = { ... }` 对象与手写交互岛标签在 Beta 4 已弃用，在双轨窗口内仍会编译但会给出 `OEC9051`/`OEC9058` 警告，并可由 `oe migrate beta4` 自动重写（见 [Beta 3 → Beta 4 迁移指南](https://github.com/open-element/openelement/blob/main/docs/architecture/beta4-migration.md)）。

## `hydrate` → `upgrade` → `claim` → `signal` 如何工作

整条生命周期沿着浏览器原语走，而不是另起一套框架运行时：

1. **`hydrate` 安排交付时机。** 调用点策略决定浏览器何时拉取并执行该岛的模块 chunk：`load`（默认）、`idle`、`visible` 或 `only`（仅浏览器，跳过 SSR 标记）。此时 HTML 与原生声明式 Shadow DOM 已经完成首绘；`visible` 与 `idle` 让 chunk 不进入首屏，静态组件则完全不发送 chunk。
2. **`upgrade` 就是浏览器自己的 Custom Element 升级。** 岛模块执行时调用 `customElements.define`，通过原生生命周期原地升级已有宿主。升级前的文档级捕获会记录早期点击，并在元素连接后回放，避免脚本加载期间的交互丢失。
3. **`claim` 全程不用 VDOM 接管已有 DOM。** 编译器为每个组件生成 claim 函数：先校验服务端渲染的结构与节点身份，再把事件监听和响应式绑定挂到现有 DOM 上，而不是清空重建。节点从未被替换，因此输入草稿、焦点和选区都能保留。
4. **`signal` 驱动细粒度更新。** claim 之后，信号读取被编译成具体的 DOM 写入。没有组件级重渲染，也没有序列化的框架状态树——DOM 本身就是状态。如果结构被篡改，生产环境的正常路径会对不安全形态 fail closed；只有可恢复的中间位置错位才会动态加载 `claim-recovery` chunk，清理半成品订阅并安全恢复。

这也解释了为什么 openElement 不需要围墙花园式的 resumability 格式。resumability 通常要把框架自有的事件图和应用状态序列化进 HTML，再依赖框架运行时重放。openElement 改用原生 `customElements.define` 升级和编译器生成的 claim，同时与更广的平台生态互操作：`:root` CSS 自定义属性可以跨 shadow 边界继承，原生 `CustomEvent` 无需桥接即可传递普通数据，原生 Shadow DOM 使用 `<template shadowrootmode>`，独立组件可作为标准 Custom Elements 运行在任何地方。Lit 组件、编译态 Element 交互岛和普通 HTML 可以同页共存，无需共享同一套运行时。

## 开始使用

Beta 4 作者契约随当前的 `1.0.0-beta.3` 版本线提供：

```sh
npm create @openelement my-app
cd my-app
npm run dev
```

- [快速开始](/zh/start/getting-started/)：认识起步模板、写出第一个页面和编译态交互岛。
- [组件](/zh/core/components/)：零配置组件、调用点水合、原生 DSD、自动推导 props、信号、自动作用域 effect、`emit`、上下文，以及面向可发布包的 Layer-2 `defineElement` 逃生舱。
- [Lit 与独立互操作](/zh/guides/interop/)：共享 token、原生事件、Lit DSD SSR，以及在 Router 之外运行 Element。
- [对比 openElement](/zh/guides/compare/)与 [FAQ](/zh/guides/faq/) 说明取舍与常见问题；[错误排查指南](/zh/errors/) 列出所有诊断代码。
