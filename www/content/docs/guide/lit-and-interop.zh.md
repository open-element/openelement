---
title: 'Lit 与异构渲染'
lede: '在同一个应用中组合 0 JS 的 Router/Oros 页面、轻交互 Lit T0 岛与编译型 Element T3 组件。'
navLabel: 'Lit 与异构渲染'
order: 52
---

## 三层异构渲染模型

OpenElement 不要求应用里的每一个交互部件都绑定同一种组件运行时。由于 `@openelement/router` 按 Custom Element 标签名与水合策略调度交互岛，同一个页面可以自然组合三层能力：

| 层级 | 技术栈 | 准入等级 | 适用场景 |
| --- | --- | --- | --- |
| **0 JS 内容与结构** | `@openelement/router` + `@openelement/oros` | 静态 / SSR | 文档正文、营销区块、原生 `<details>` 折叠、原生表单与锚点导航。 |
| **轻交互增强** | `LitElement`（`lit`） | **T0** | 渐进增强型叶子组件：复制按钮、源码展开、目录滚动高亮、键盘焦点切换、移动端菜单增强。 |
| **重交互与 UI** | `@openelement/element` + `@openelement/ui` | **T3** | 需要声明式 Shadow DOM 服务端渲染、零布局偏移首屏与细粒度响应式状态的组件：搜索弹窗、符号检索、计数器与设计系统控件。 |

本站本身就是这套三层模型的实践：Oros 与 Router 将页面预渲染为纯 HTML；Lit 承担五个轻交互岛（`open-copy-button`、`open-source-toggle`、`open-layer-strip`、`open-site-menu`、`open-page-rail`）；`@openelement/element` 与 `@openelement/ui` 承担有状态重交互岛（`open-search`、`open-registry-lookup`、`open-counter`、主题切换与代码块）。

## 编写一个 Lit T0 交互岛

在 `app/islands/<tag>.ts` 中默认导出标准 `LitElement` 子类，并在同文件通过 `defineIslandConfig` 声明交互边界：

```ts
import { html, LitElement } from 'lit';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'copy-snippet',
  root: 'light',
  hydrate: 'visible',
  ssr: false,
});

export default class CopySnippet extends LitElement {
  static override properties = {
    label: { type: String },
    copied: { state: true },
  };

  declare label: string;
  declare private copied: boolean;

  constructor() {
    super();
    this.label = '复制';
    this.copied = false;
  }

  protected override createRenderRoot(): HTMLElement {
    return this;
  }

  protected override render() {
    return html`<button type="button" @click=${() => (this.copied = true)}>
      ${this.copied ? '已复制' : this.label}
    </button>`;
  }
}
```

Router 会自动扫描 `app/islands/*.ts`，生成独立的交互岛 chunk，将多个 Lit 岛共用的 `lit` 运行时拆入单一共享 chunk，并在满足 `hydrate` 条件（`'visible'`、`'idle'` 或 `'load'`）时按需加载。

## 增强已有的服务端 HTML

当 Lit T0 岛包裹的是服务端已经输出的 HTML（例如 `<details>` 移动端菜单或本页目录滚动高亮），同时覆写 `createRenderRoot()` 与 `shouldUpdate()` 即可保留服务端节点不被清空：

```ts
protected override createRenderRoot(): HTMLElement {
  return this;
}

protected override shouldUpdate(): boolean {
  return false;
}
```

在 `connectedCallback()` 中绑定事件或观察器，在 `disconnectedCallback()` 中清理。由于 `shouldUpdate()` 返回 `false`，`lit-html` 不会覆盖已有子节点；即使浏览器禁用 JavaScript，读者仍能看到完整的 HTML。

## TypeScript 类字段注意事项

在现代 TypeScript 编译目标（`ES2022+`，默认开启 `useDefineForClassFields`）下，声明 Lit 响应式属性时请使用 `declare`，并在 `constructor()` 的 `super()` 之后赋初值。直接写类字段初始化会遮蔽 Lit 原型上的响应式访问器，导致属性变更不触发重渲染。

## 如何选择 Lit 与 Element

- **优先 0 JS HTML**：原生 `<details>`、`<form>`、`<dialog>` 或 CSS 能解决的问题，不需要引入任何客户端脚本。
- **轻交互选 Lit（T0）**：适合体积小、纯客户端渐进增强、不要求声明式 Shadow DOM SSR，且希望使用完整常规 TypeScript 编写的部件。
- **重交互与 UI 选 Element（T3）**：适合需要服务端直出声明式 Shadow DOM、脚本加载前即呈现完整样式、或依赖编译期信号细粒度更新的组件。

## 另见

- [Web Component 准入等级](/zh/architecture/web-component-admission)——T0 到 T3 的兼容性契约。
- [Islands 与 SSR](/zh/guide/islands-and-ssr)——水合触发策略（`load`、`idle`、`visible`）与 SSR 边界。
- [DSD 渲染](/zh/architecture/dsd)——Element T3 组件如何在服务端输出 Shadow Root。
