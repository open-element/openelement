---
title: '组件'
lede: 'Element 把 TSX 函数组件编译成原生 Custom Element，用 openElement sidecar 声明根模式、样式与交付策略。'
---

## 两类组件

`app/components` 里有两种组件，由编译器根据源码推导，不需要手动切换开关：

- **服务器组件**：普通函数组件，不含信号和浏览器事件，只在服务端渲染成 HTML，不发送组件 JavaScript。
- **编译组件（交互岛）**：带 `openElement` sidecar，并使用 `signal`、`onClick` 等客户端能力；编译为原生 Custom Element，按策略在浏览器水合。

服务器组件可以直接导入到页面里组合：

```tsx
// app/components/price-note.tsx
export default function PriceNote(props: { price: number }) {
  return <p>单价：{props.price} 元</p>;
}
```

页面默认导入后写成 `<PriceNote price={25} />`。它没有 sidecar，也没有标签名，构建时直接变成 HTML，浏览器不会收到任何脚本。

## 声明一个交互组件

交互组件默认导出一个函数，并导出一个普通的 `openElement` 对象。这个对象不是运行时调用，而是构建时读取的静态 sidecar：

```tsx
// app/components/quote-editor.tsx
import { computed, signal } from '@openelement/element';
export const openElement = {
  root: 'shadow',
  hydrate: 'load',
  ssr: true,
  dsd: true,
  properties: { price: { default: 25 } },
};

export default function QuoteEditor(props: { price: number }) {
  const quantity = signal(1);
  const total = computed(() => quantity.value * props.price);
  return (
    <div>
      <button type="button" onClick={() => quantity.value--}>-</button>
      <output>{quantity.value} × {props.price} = {total.value}</output>
      <button type="button" onClick={() => quantity.value++}>+</button>
    </div>
  );
}
```

组件文件名推导出标签 `<quote-editor>`；页面里写 `<quote-editor price={25}></quote-editor>` 即可，不需要手动导入或注册。如果组件不放在约定目录，或需要不同标签，在 sidecar 里显式写 `tag`。

| 字段 | 作用 |
| --- | --- |
| `tag` | 显式指定自定义元素标签。文件名已能按路径推导时通常省略；需要在约定目录之外使用，或想换一个标签名时填写。 |
| `root` | `light`（默认）渲染进文档树；`shadow` 创建开放 Shadow Root；`closed` 创建封闭 Shadow Root。 |
| `hydrate` | 浏览器加载时机：`load`、`idle`、`visible`、`media`、`only`、`none`。省略时回退到构建配置的 `island.upgradeStrategy`，默认 `idle`；`media` 需同时写 `media` 查询。 |
| `ssr` / `dsd` | 本地组件默认走服务端渲染；`ssr: true` 输出 HTML，`root: 'shadow'` 时配 `dsd: true` 生成声明式 Shadow DOM。`ssr: false` 让服务端不输出组件 HTML；`hydrate: 'only'` 还会强制把 `ssr` 与 `dsd` 都设为 `false`。 |
| `styles` | 相对组件模块的 `.css` 文件数组。服务端渲染的 shadow 组件把样式随模板提供；仅客户端的 shadow 组件在模块加载时导入。Light DOM 组件也可以声明 `styles`，样式会以 `@scope (<tag>)` 包裹后进入文档。 |
| `properties` | 每个响应式 prop 的声明：`default` 初始值、`attribute` 属性名或 `false`、`reflect` 是否写回属性。基础类型默认映射到属性；数组、对象和 `trustedHtml` 必须设 `attribute: false` 并给默认值。 |

## 信号、生命周期与 DOM 引用

`signal` 是可写状态，`computed` 从其他信号派生值；模板中对它们的读取会被编译成独立更新点，不只是重新执行整个组件函数。`effect` 用于无法直接写进模板的副作用，返回停止函数；`onConnect` 在元素每次连接时运行，它返回的函数在该次连接断开时执行：

```tsx
import { effect, onConnect, signal } from '@openelement/element';

export const openElement = { root: 'shadow', hydrate: 'load', ssr: false };

export default function DraftRecorder() {
  const quantity = signal(1);
  onConnect(() => {
    const stop = effect(() => localStorage.setItem('quote:quantity', String(quantity.value)));
    return stop;
  });
  return <button type="button" onClick={() => quantity.value++}>数量：{quantity.value}</button>;
}
```

`effect`、`onConnect` 只在浏览器运行，服务端渲染会跳过。`onDispose` 在元素实例真正销毁时运行一次，晚于那次连接的清理函数，适合释放跨连接保留的资源。`ref` 取得模板内某个原生元素的稳定句柄，同一实例重连后身份不变，`current` 在元素脱离时清空：

```tsx
import { ref } from '@openelement/element';

export const openElement = { root: 'shadow', hydrate: 'load', ssr: true, dsd: true };

export default function SearchBox() {
  const input = ref<HTMLInputElement>((element) => { element?.focus(); });
  return <input ref={input} type="search" aria-label="搜索" />;
}
```

`ref` 只作为模板里的 `ref` 属性值，不参与响应式追踪。`trustedHtml()` 则用于标记已经审核过的 HTML，只应交给带 `trustedHtml` 标记的 `innerHTML` 接收点，与普通文本严格分开，细节见[安全](/zh/guides/security/)。

## Light DOM、Shadow DOM 与插槽

默认的 Light DOM 组件直接渲染进文档树，继承文档样式，也最适合依赖原生表单语义的控件。需要封装样式或隔离外部选择器时再选择 Shadow Root：shadow 内样式由 sidecar 的 `styles` 提供，外部样式表不会自动进入，但 CSS 自定义属性和可继承属性可以穿过边界；带 `part` 属性的元素可以用 `::part()` 定位。

原生 `<slot>` 把调用方传入的 Light DOM 子节点投影进来，具名插槽用 `slot="footer"` 对应 `<slot name="footer">`：

```tsx
// app/components/info-card.tsx
export const openElement = { root: 'shadow', hydrate: 'idle', ssr: true, dsd: true };
export default function InfoCard() {
  return <article part="card"><slot></slot><slot name="footer"></slot></article>;
}
```

调用时把内容留在标签内：`<info-card><p>正文</p><span slot="footer">含税价</span></info-card>`。外部用 `info-card::part(card) { border: 1px solid var(--color-line); }` 调整卡片，组件内部用 `padding: var(--card-padding, 1rem)` 接受变量。`closed` 根会向脚本隐藏 `shadowRoot` 与内部节点，但显式带 `part` 属性的元素仍可通过 `::part()` 设置样式。

## 在 Router 之外使用 Element

Element 不依赖 Router。独立 Vite 项目安装 `@openelement/element` 和 Vite，在配置里挂载 `element()`，并在浏览器入口导入组件值：

```ts
// vite.config.ts
import { element } from '@openelement/element/vite';
import { defineConfig } from 'vite';
export default defineConfig({ plugins: [element()] });
```

独立项目用 `defineElement(Component, options)` 声明宿主和属性；它是 Router 编译链路之外的第二层入口：

```tsx
// counter.tsx
import { defineElement, signal } from '@openelement/element';
function Counter(props: { label: string }) {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>{props.label}：{count.value}</button>;
}
export const CounterElement = defineElement(Counter, {
  tag: 'proof-counter',
  shadow: true,
  props: { label: { reflect: true } },
});
```

在浏览器入口导入 `CounterElement`；模块加载时会按 `tag` 注册元素，并把 `label` 反射为属性。上面的代码只依赖 `@openelement/element/vite` 与 Vite 即可构建。在 Router 应用里优先使用 sidecar，由构建统一发现标签和客户端分块。

独立 `defineElement` 的公开选项不包含 `styles`：任何显式 `styles` 字面量（包括空数组 `[]`）都会在构建期以 `OEIR_DEFINED_ELEMENT_STYLES_UNSUPPORTED` fail closed，而不是被忽略或静默丢弃 CSS。`styles` 只属于 Router `openElement` sidecar。独立项目请在组件模块中显式导入样式表（`import './counter.css'`）：编译器会内联模块中的 CSS 导入，并把样式表应用到元素根（Light 根进入文档，Shadow/closed 根进入对应的 Shadow Root），同时保留非 CSS 的副作用导入；也可以使用 `::part()`、CSS custom properties 等平台 CSS。

在同时默认导出页面的混合模块中，请按自定义元素标签渲染（`<proof-counter>`）。若在 JSX 中用 `<Counter />` 引用被 `defineElement` 提升为元素的函数，构建会给出带位置并指明标签的诊断；请改用标签字符串。`island` 可作为显式存活标记传入，但独立 `defineElement` 模块本来就产出活的 custom element，因此它不会改变交付策略。

## 编译组件与服务器组件

| 方面 | 服务器组件 | 编译组件 |
| --- | --- | --- |
| 写法 | 默认导出函数，无 sidecar、无信号与事件 | 默认导出函数，加 `openElement` sidecar 或 `defineElement` |
| 输出 | 服务端 HTML，无宿主标签，0 B 组件 JavaScript | 自定义元素标签；可选服务端 HTML 与 DSD，按策略加载客户端分块 |
| 状态 | 无，由页面传入 props | `signal` / `computed`，以及 `properties` 声明的响应式属性 |
| 组合 | 由页面或其他组件默认导入 | 在页面中按标签使用，或由其他组件渲染 |

跨组件边界传入的属性应使用可序列化的普通值，例如字符串、数字、布尔、数组和普通对象；不要依赖函数、`Map`、`Set` 或自定义类实例作为跨边界属性。完整导出与类型说明见 [Element API 参考](/zh/reference/element/)。
