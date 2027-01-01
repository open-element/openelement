---
title: 'Lit 与独立互操作'
lede: '把 Lit 组件服务端渲染为声明式 Shadow DOM 并按需水合，让 Element Custom Element 与任意框架在没有桥接运行时的情况下共存。'
---

## 共享浏览器平台契约

Element 组件和 Lit 组件都是标准 Custom Element，互操作不需要框架桥接或胶水运行时。共享浏览器契约即可：

- **样式**：`:root` 上的 CSS 自定义属性会继承进两棵 shadow 树；`light-dark()` 与 `color-scheme` 在两边都有效。
- **状态**：跨框架状态默认使用祖先 WCCG `context-request` 作用域，提供一个按子树隔离的 OpenElement Signal，再加极薄的 Lit `ReactiveController` 适配器。带 `bubbles: true, composed: true` 的原生 DOM 事件仍是无法共享 token 的黑盒第三方元素的逃生舱；`detail` 载荷使用普通数据。
- **组合**：原生 `<slot>` 投影以及 attribute/property 遵循平台规则。
- **上下文**：`createContext` 以 `Symbol` 为键定义 Community Context Protocol token（冒泡且 composed 的 `context-request` 事件）。`attachContextProvider(host, token, value)` 可从命令式元素或作用域发布同一协议，Lit 等框架消费者无需导入提供方即可共享 token。

`@openelement/router/lit` 在这份契约之上提供可选的 Lit SSG/SSR，`@openelement/router/lit/hydrate` 提供延迟客户端水合。没有使用 Lit 的页面不会导入它们，因此 Lit 运行时不会进入非 Lit 路由和首屏。

## 把 Lit 服务端渲染为 DSD

只在用到 Lit 适配器的应用里安装可选 peer：`lit`、`@lit-labs/ssr` 和 `@lit-labs/ssr-client`（Router 把它们声明为可选 peer 依赖）。`@openelement/router/lit` 会懒加载 `@lit-labs/ssr`；如果它缺失或 SSR 抛错，调用会明确失败，除非传入显式 `fallback` 字符串，此时返回 `tier: 'T0'` 与 `fallbackReason`，不会静默降级。

该子路径导出：

- `renderLitSsr(template, options?)`：异步，把 Lit `html` 模板渲染成 `LitSsrResult`（`{ html, tier: 'T2' | 'T0', fallbackReason? }`）。
- `renderLitSsrSync(template, options?)`：同步版本；要求运行时已预加载（或传入带 `collectResultSync` 的自定义 `runtime`），否则在没有 `fallback` 时 fail closed。
- `renderLitTrustedHtml(template, options?)`：异步，返回可直接用于 JSX `innerHTML` 接收点（带 `trustedHtml` 标记）的 `TrustedHtml` 值。
- `createLitSsrAdapter(defaults?)`：创建可复用适配器并缓存预加载的元素模块；提供 `preload(loaders)`、异步/同步 `render`/`renderSync`、`renderTrustedHtml`/`renderTrustedHtmlSync`，以及 `renderElement`/`renderElementSync`/`renderElementTrustedHtml`/`renderElementTrustedHtmlSync(tag, attrs?, innerHtml?, options?)`。

`LitSsrOptions` 控制渲染行为：

| 选项 | 默认值 | 含义 |
| --- | --- | --- |
| `deferHydration` | `true` | 在 SSR 自定义元素宿主上输出 `defer-hydration`，让浏览器水合等待你的释放调用。 |
| `trimOuterMarkers` | `true` | 去掉最外层 `<!--lit-part ...-->` 注释包装。 |
| `minifyStyles` | `true` | 压缩 DSD `<style>` 块内的注释与多余空白。 |
| `externalStyleHref` | 未设置 | 接收 CSS 文本并返回样式表 URL 的回调；用于严格 CSP 交付，把 DSD 里的内联 `<style>` 换成 `<link rel="stylesheet" href="...">`；不安全 URL 会被拒绝。 |
| `requireDsd` | `false` | 要求输出中至少包含一个 `<template shadowrootmode=...>`，否则失败（或返回 fallback）。 |
| `fallback` | 未设置 | 当 Lit SSR 不可用或抛错时返回的显式 light-DOM `T0` 回退 HTML。 |
| `renderInfo` | 未设置 | 转发给 Lit 服务端渲染器的额外渲染信息。 |
| `runtime` | 默认 SSR 运行时 | 可注入的运行时覆盖，主要用于测试或自定义加载器。 |

服务端模块预加载一次组件定义，然后按标签渲染自定义元素：

```ts
// app/lit/lit-quote-ssr.ts
import { trustedHtml, type TrustedHtml } from '@openelement/element';
import { createLitSsrAdapter } from '@openelement/router/lit';

const litSsr = createLitSsrAdapter({
  deferHydration: true,
  trimOuterMarkers: true,
  minifyStyles: true,
  requireDsd: true,
});

await litSsr.preload([() => import('./lit-quote-widget.ts')]);

export interface LitQuoteOptions {
  quantity?: number;
  price?: number;
}

export function renderLitQuote(options: LitQuoteOptions = {}): TrustedHtml {
  const result = litSsr.renderElementSync('lit-quote', {
    quantity: options.quantity ?? 3,
    price: options.price ?? 24,
  });
  if (result.tier !== 'T2') {
    throw new Error(`Lit SSR did not reach DSD T2: ${result.fallbackReason ?? 'unknown reason'}`);
  }
  return trustedHtml(result.html);
}
```

Lit 组件本身仍是普通的 `LitElement`；在模块求值时注册：

```ts
// app/lit/lit-quote-widget.ts
import { LitElement, css, html } from 'lit';

export class LitQuoteWidget extends LitElement {
  static properties = {
    quantity: { type: Number },
    price: { type: Number },
  };

  static styles = css`
    :host {
      display: block;
      color: var(--quote-foreground, #151515);
      background: var(--quote-card, #fff);
    }
  `;

  quantity = 3;
  price = 24;

  override render() {
    return html`
      <section part="card">
        <output aria-live="polite">${this.quantity} × ${this.price} = ${this.quantity * this.price}</output>
        <button type="button" @click=${() => (this.quantity = this.quantity + 1)}>+</button>
      </section>
    `;
  }
}

if (!customElements.get('lit-quote')) {
  customElements.define('lit-quote', LitQuoteWidget);
}
```

然后在路由或服务器组件里注入可信标记；Router 的页面渲染器会原样输出 Lit SSR 宿主与 DSD 模板：

```tsx
// app/routes/index.tsx (excerpt)
import { renderLitQuote } from '../lit/lit-quote-ssr.ts';

export default function QuotePage() {
  const litHtml = renderLitQuote({ quantity: 3, price: 24 });
  return (
    <main>
      <h1>报价</h1>
      <div innerHTML={litHtml} trustedHtml></div>
    </main>
  );
}
```

`renderElement` 的属性值接受 `string | number | boolean | null | undefined`，会转义属性值，拒绝非法/不安全属性名与危险 URL 协议；`true` 输出布尔属性，`null`/`undefined`/`false` 省略。标签必须是包含连字符的小写自定义元素名。严格 CSP 场景可传 `externalStyleHref`，把 Lit 的内联 shadow 样式改成外部样式表链接；记得在构建时产出这些资源并做好缓存。

## 浏览器中的延迟水合

`@openelement/router/lit/hydrate` 会副作用导入 `@lit-labs/ssr-client/lit-element-hydrate-support.js`，并导出：

- `hydrateLitElements(tagName, root?)`：移除 `root`（默认 `document`）内匹配实例上的 `defer-hydration`，遍历时递归进入开放 shadow root；返回释放的元素数量。
- `hydrateLitTags(tagNames, root?)`：在一次 DOM/shadow 遍历中释放多个标签名。
- `whenLitDefined(tagName, root?)`：等待 `customElements.whenDefined(tagName)` 后释放所有带 `defer-hydration` 的实例；返回释放数量。
- `LitContextController`：零依赖的 Lit `ReactiveController` 适配器，用于 WCCG 上下文 token。它向最近的祖先提供方请求 token，订阅 OpenElement `Signal`（或跟踪普通值），在变更时调用 `host.requestUpdate()`，并在 `hostDisconnected()` 中释放订阅。见[跨框架状态：三层决策](#跨框架状态三层决策)。

必须在导入任何 `LitElement` 或 Lit 组件库模块**之前**导入 hydrate 模块，让水合补丁在组件类注册前安装。把 Lit SSR 与 Router 的选择性交互岛交付配合起来：首屏不加载 Lit 分块，只在交互岛激活时释放 `defer-hydration`。

TSX 组件遵循 Beta 4 零配置模型，在调用点声明水合，例如从 `../components/quote-lane.tsx` 导入后写 `<QuoteLane hydrate="visible" />`。`LitElement` 类是类而不是 TSX 函数组件，因此下面这个可运行的 Lit 客户端模块保留模块级交付声明（`tag`、`root: 'shadow'`、`hydrate: 'visible'`、`ssr: false`），告诉 Router 何时拉取这个类模块。请把它理解为 Lit 类模块的交付接缝，而不是应用编写模型。对于 TSX 组件，`export const openElement` sidecar 在 Beta 4 中已废弃（`OEC9051`，[错误指南](/zh/errors/#OEC9051)）；`oe migrate beta4` 会把它改写为 ESM CSS 导入、原生 `<template shadowrootmode>` 根节点与调用点 `hydrate`（见 [Beta 3 → Beta 4 迁移指南](https://github.com/open-element/openelement/blob/main/docs/architecture/beta4-migration.md)）。

```ts
// app/components/lit-quote.ts — Lit 类模块交付接缝
import '@openelement/router/lit/hydrate';
import { hydrateLitElements } from '@openelement/router/lit/hydrate';
import { LitQuoteWidget } from '../lit/lit-quote-widget.ts';

export const openElement = {
  tag: 'lit-quote',
  root: 'shadow',
  hydrate: 'visible',
  ssr: false,
};

hydrateLitElements('lit-quote');

export default LitQuoteWidget;
```

为什么这个类模块写 `ssr: false`？宿主标记来自 Lit 的服务端渲染（`renderLitQuote`），不是 Router 的页面渲染器。该模块的职责是按声明的 `hydrate` 触发时机发送 Lit 客户端分块并原地释放水合；`ssr: false` 防止 Router 为同一个标签再输出一份宿主。保持 `root: 'shadow'`，因为 Lit SSR 默认生成开放 shadow root，而 `hydrateLitElements` 只遍历开放 shadow root（`element.shadowRoot`）。如果标签是延迟注册的，用 `await whenLitDefined('lit-quote')` 代替立即调用 `hydrateLitElements`。

在 SSR Lit 宿主带有 `defer-hydration` 期间，用 `:host(:not(:defined))` 与 `:host([defer-hydration])` 隐藏尚未就绪的控件，同时保留服务端绘制的只读内容；不要隐藏服务端输出本身，它应该在任何 Lit JavaScript 到达前完成首绘。

## 跨框架状态：三层决策

按状态的归属与生命周期选择通道，而不是按框架选择。跨框架与多实例 UI 优先使用第 1 层。

| 层级 | 适用场景 | 模式 | 原因 / 警告 |
| --- | --- | --- | --- |
| **1. 祖先 WCCG `context-request` + OE Signal + Lit `ReactiveController`**（默认） | Element ↔ Lit 状态、可重复出现的组件、多实例隔离、SSR/SSG 页面 | 祖先作用域元素为每个实例拥有一个 `Signal<T>`，用 `attachContextProvider` 提供 `createContext` token；消费者用 `context-request` 请求 token；Lit 使用 `LitContextController` | 最近的祖先胜出，兄弟作用域互不可见，signal 生命周期归提供方所有。断开/重连同时释放提供方桥接与信号订阅。没有可变的模块级状态，因此 SSR 安全。 |
| **2. 仅客户端共享的 signal 模块** | 仅存在于浏览器、全应用单例的状态（例如命令面板开关） | 从普通 `.ts` 模块导出一个 `signal(...)`，只由客户端代码导入 | 明确警告：**绝不要在 SSR 请求之间共享可变的模块级 signal。** 服务器进程会并发处理多个请求，模块级可变 signal 会在请求与用户之间泄漏状态。只在纯客户端代码中导入，绝不要在 SSR 渲染期间读取或写入。 |
| **3. `CustomEvent` 逃生舱** | 无法导入你的 token、也不实现 WCCG `context-request` 的不透明第三方黑盒元素 | 派发冒泡且 composed 的事件，`detail` 使用可序列化普通数据（例如用 `emit`）；在元素本身、局部祖先或所属表单上监听 | 监听器应限定在所属子树，避免对第一方组件使用 document 级事件总线或 `source` 回声过滤。双方能共享 token 时优先第 1 层。 |

### 第 1 层：祖先上下文作用域

只定义一次 token。默认值刻意设为 `undefined`，而不是可变的模块级 signal，这样没有提供方的消费者可以回退到自己的局部状态：

```ts
// app/quote-context.ts
import { createContext, type WritableSignal } from '@openelement/element';

export const QuoteContext = createContext<WritableSignal<number> | undefined>(
  Symbol.for('app.quote.quantity'),
  undefined,
);
```

祖先作用域组件为每棵子树拥有一个 signal，并通过 `attachContextProvider` 发布（在编译态提供方组件里，编译器上下文 intrinsic 也以 `provideContext` 暴露同一概念）。在 Beta 4 中这个作用域是零配置 TSX 组件：不需要 sidecar，`onConnect` 负责发布 signal，原生 `<template shadowrootmode="open"><slot /></template>` 通过声明式 Shadow DOM 影子根把 Light DOM 子节点投影回来。同页两个作用域就是两个彼此独立的 signal：

```tsx
// app/components/quote-scope.tsx
import { attachContextProvider, onConnect, signal } from '@openelement/element';
import { QuoteContext } from '../quote-context.ts';

export default function QuoteScope() {
  const quantity = signal(3);
  onConnect((env) => attachContextProvider(env.host, QuoteContext, quantity));
  return (
    <template shadowrootmode="open">
      <slot />
    </template>
  );
}
```

导入它，并在调用点声明水合，把两条轨道作为子节点放进去：

```tsx
// app/routes/index.tsx（片段）
import QuoteScope from '../components/quote-scope.tsx';
import QuoteLane from '../components/quote-lane.tsx';

export default function QuotePage() {
  return (
    <QuoteScope hydrate="load">
      <QuoteLane price={24} hydrate="visible" />
    </QuoteScope>
  );
}
```

编译器会从模块名推导该作用域的自定义元素标签并写入构建账本（`oe explain` 会显示它）；`QuoteScope` 像普通 JSX 一样导入和调用，不需要手写标签或 sidecar。

消费者通过 Community Context Protocol 请求 token。Lit 侧适配器是极薄的 `ReactiveController`，对 `lit` 与 `@openelement/element` 都没有运行时依赖：

```ts
// app/lit/quote-widget.ts（片段）
import { LitElement, html } from 'lit';
import { LitContextController } from '@openelement/router/lit/hydrate';
import { QuoteContext } from '../quote-context.ts';

class QuoteWidget extends LitElement {
  quantity = 3;
  readonly #quote = new LitContextController(this, QuoteContext, {
    fallback: () => this.quantity,
  });

  render() {
    const quantity = this.#quote.value ?? this.quantity;
    return html`
      <button type="button" @click=${() => this.#quote.set(quantity + 1)}>+</button>
      <output>${quantity}</output>
    `;
  }
}
```

`LitContextController` 同时接受 `Context<Signal<T>>`（订阅 `.subscribe(...)`，每次变更触发 `host.requestUpdate()`，并用 `.set(...)` 支持双向写入）和普通的 `Context<T>`。独立渲染或服务端 SSR 时没有提供方应答，`.value` 返回回退值，Lit 组件仍可由自己的属性渲染。`hostDisconnected()` 会取消信号订阅与提供方桥接；之后重连会重新请求最近的作用域，不会泄漏订阅。Element 消费者可以请求同一 token（或在编译态零配置组件里使用 `useContext(QuoteContext)`），两条轨道随后读写同一个 signal。

### 样式 token 仍放在 `:root`

CSS 自定义属性仍然是共享主题值的正确方式。在 `:root` 上定义一次，两棵 shadow 树都会继承：

```css
/* app/styles/theme.css */
:root {
  --quote-card: light-dark(#ffffff, #191919);
  --quote-foreground: light-dark(#151515, #f2f2f2);
  color-scheme: light dark;
}
```

Element 组件的 shadow CSS 与 Lit 的 `static styles` 都读取 `var(--quote-card)` 和 `var(--quote-foreground)`。切换 `data-theme` 或系统配色方案时，两个组件会一起更新，因为自定义属性会跨 shadow 边界继承，`light-dark()` 跟随计算后的 `color-scheme`。

### 第 3 层：不透明元素的 `CustomEvent` 逃生舱

当第三方元素无法共享你的上下文 token 时，使用原生冒泡、composed 事件并携带可序列化的普通数据。在编译态零配置 Element 组件里，`emit` 是一行完成派发的 intrinsic（在事件处理器或顶层 `effect()` 中调用）：

```ts
// Element 组件（放在事件处理器或顶层 effect 中）
import { emit } from '@openelement/element';

emit('quote-change', {
  quantity: quantity.value,
  total: quantity.value * price,
});
```

`emit(name, detail?, options?)` 会降级为 `host.dispatchEvent(new CustomEvent(name, { detail, bubbles: true, composed: true, ...options }))`，返回 `dispatchEvent` 的布尔结果，并且不引入共享运行时辅助代码。只有需要覆盖默认的 `bubbles: true` 与 `composed: true` 时才传 `EmitOptions`（`bubbles`、`composed`、`cancelable`）。接收方在元素本身或局部祖先上挂监听（命令式代码在断开时移除）；只要对端能导入 token，就优先使用第 1 层的祖先上下文作用域。

## 在 Vite、React、Vue 与静态 HTML 中独立使用 Element

`@openelement/element` 不依赖 Router。安装 `@openelement/element` 和 Vite，并挂载独立 Vite 插件：

```ts
// vite.config.ts
import { element } from '@openelement/element/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [element()],
});
```

在使用方项目里配置 TypeScript 的 JSX 运行时：

```json
{
  "compilerOptions": {
    "jsx": "react-jsx",
    "jsxImportSource": "@openelement/element"
  },
  "include": ["src"]
}
```

需要让 TypeScript 把导入的 `.css` 样式表类型化为 `StyleSheetLike` 时，把 `@openelement/element/css-modules` 加进 `compilerOptions.types`；它是仅类型的 `*.css` 环境声明，不解析任何运行时模块。

独立的 Vite 应用同样默认使用零配置组件：挂载 `element()` 后会运行同一套编译期存活分析（静态组件擦除为 0 B JS 的 HTML；活组件编译为 Custom Element），Light DOM 是默认根模式，编译器会从模块推导确定性标签。独立组件就是带 ESM 样式表导入的普通函数：

```tsx
// src/counter.tsx
import { computed, signal } from '@openelement/element';
import './counter.css';

export default function Counter({ label = 'Count' }: { label?: string }) {
  const count = signal(0);
  const double = computed(() => count.value * 2);
  return (
    <button type="button" onClick={() => count.value++}>
      {label}: {count.value} (×2 = {double.value})
    </button>
  );
}
```

导入这个模块会按其确定性标签注册元素（例如 `src/counter.tsx` 推导为 `oe-counter`；项目安装 Router 时，`oe explain` 与 `oe cem` 会报告生成的标签）。TypeScript 基础类型 props（`string`、`number`、`boolean`）会自动推导为响应式 kebab-case 属性，默认值取自函数参数。Shadow DOM 需要显式开启：把 `<template shadowrootmode="open">`（或 `"closed"`）用作组件根 JSX 元素，该模块里的副作用 CSS 导入会挂到生成的 shadow root，而不是文档 head。

### 第 2 层逃生舱：用于已发布组件包的 `defineElement`

`defineElement(Component, options)` 是第 2 层逃生舱，面向可发布的 npm 组件包（公开标签属于外部 Web Component 契约）以及显式覆盖 `tag` 的场景。已发布的活模块**必须**显式声明 `tag`；活包模块缺少显式标签时，组件包构建会以 `OE_COMPONENT_PACKAGE_BUILD_TAG_REQUIRED` 失败（[错误指南](/zh/errors/#OE_COMPONENT_PACKAGE_BUILD_TAG_REQUIRED)）。options 参数始终必填，并且必须是静态字面量：

```tsx
// src/acme-counter.tsx — 已发布组件包模块
import { defineElement, signal, useFormInternals } from '@openelement/element';
import './acme-counter.css';

function AcmeCounter({ label = 'Count' }: { label?: string }) {
  const internals = useFormInternals();
  const count = signal(0);
  return (
    <template shadowrootmode="open">
      <button
        type="button"
        onClick={() => {
          count.value++;
          internals.setFormValue(String(count.value));
        }}
      >
        {label}: {count.value}
      </button>
    </template>
  );
}

export default defineElement(AcmeCounter, {
  tag: 'acme-counter',
  hydrate: 'visible',
  props: { label: { reflect: true } },
});
```

模块求值时会注册 `acme-counter`。`DefineElementOptions` 接受：

| 选项 | 作用 |
| --- | --- |
| `tag` | 公开自定义元素标签（小写 ASCII、带连字符）。已发布组件包必须声明；应用里可作为显式覆盖，省略时使用确定性的 `oe-<模块名>-<hash>` 合成标签。 |
| `hydrate` | 调用方未在调用点传 `hydrate` 时的默认策略：`load`、`idle`、`visible` 或 `only`。 |
| `props` | 逐属性覆盖 `{ attribute?: string \| false; reflect?: boolean }`。TypeScript 基础类型 props 会自动推导为响应式 kebab-case 属性；只在需要 `reflect: true`、`attribute: false` 或自定义属性名时才写这个表。 |
| `island` | 面向不透明桥接的显式存活标记，只接受静态布尔值；独立 `defineElement` 模块本来就会生成活的 custom element。 |

`root` 与 `formAssociated` 仅作为 Beta 4 兼容期已废弃选项继续接受：Shadow DOM 请改用 `<template shadowrootmode="open">`（或 `"closed"`）根元素，表单关联请改用 `useFormInternals()`。`styles` 永远不是 `defineElement` 选项：用副作用导入样式表（`import './acme-counter.css'`），编译器会把它应用到元素根。组件必须是同一模块内的本地具名函数声明；如果同名标签已经由不同的构造函数注册，求值时会抛错。完整第 2 层规则见[组件](/zh/core/components/)，旧包装的迁移见 [Beta 3 → Beta 4 迁移指南](https://github.com/open-element/openelement/blob/main/docs/architecture/beta4-migration.md)。

在普通静态 HTML 中，从浏览器入口脚本导入一次模块，然后使用标签：

```html
<acme-counter label="Count"></acme-counter>
<script type="module" src="/src/main.ts"></script>
```

```ts
// src/main.ts
import './acme-counter.tsx';
```

在 React 应用里，从应用入口或组件文件导入模块完成注册，然后渲染自定义元素标签（JSX 不认识内置自定义元素类型时，可用 `createElement` 或补充标签类型声明）：

```tsx
import { createElement } from 'react';
import './counter.tsx';

export function App() {
  return createElement('acme-counter', { label: 'Count' });
}
```

在 Vue 应用里，在应用入口导入同一模块一次，并在模板中使用标签；如果编译器给出警告，把 `acme-counter` 声明为自定义元素：

```ts
// src/main.ts
import { createApp } from 'vue';
import App from './App.vue';
import './acme-counter.tsx';

createApp(App).mount('#app');
```

```html
<!-- src/App.vue template -->
<acme-counter label="Count"></acme-counter>
```

基础类型 props 会自动推导为响应式 kebab-case 属性；数组、对象或函数请在元素连接后通过 DOM 引用设置 property，并用 `addEventListener` 监听 `CustomEvent`。非基础类型不要写进 attribute。

## 部署提示

把 `lit`、`@lit-labs/ssr` 与 Lit 组件 bundle 留在服务端图里，只通过岛策略（例如 `<QuoteLane hydrate="visible" />` 或 Lit 类模块的 `hydrate: 'visible'` 声明）加载客户端水合分块。没有 Lit 岛的页面就不会发送任何 Lit 字节。服务端/客户端拆分与缓存清单见[部署与运行时](/zh/guides/deployment/)，共享 token 与暗色模式见[样式与 DSD](/zh/guides/styling/)。

另见：[组件](/zh/core/components/)、[样式与 DSD](/zh/guides/styling/)、[表单](/zh/guides/forms/)、[选型对比](/zh/guides/compare/)、[常见问题](/zh/guides/faq/) 与带锚点的[错误指南](/zh/errors/)。
