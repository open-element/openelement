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
  styles: ['./quote-editor.css'],
  properties: { price: { default: 25 } },
};

export default function QuoteEditor(props: { price: number }) {
  const quantity = signal(1);
  const total = computed(() => quantity.value * props.price);
  return (
    <div>
      <button type="button" aria-label="减少数量" onClick={() => quantity.value--}>-</button>
      <output>{quantity.value} × {props.price} = {total.value}</output>
      <button type="button" aria-label="增加数量" onClick={() => quantity.value++}>+</button>
    </div>
  );
}
```

组件文件名推导出 `<quote-editor>` 标签；页面里写 `<quote-editor price={25}></quote-editor>` 即可，不需要手动导入或注册。这里的 `properties.price` 只用来设置非零默认值。TypeScript 的基础类型 props（`string`、`number` 与 `boolean`）会自动推导为响应式 kebab-case 属性，默认值取类型零值或函数参数默认值，因此类型为 `props: { price?: number; max?: number }` 的组件无需 `properties` 表也会暴露 `price` 与 `max`。只有在覆盖默认值、设置 `reflect: true`、用 `attribute: false` 关闭属性通道、自定义属性名，或声明非基础类型 props 时才需要写 `openElement.properties`（数组、对象和 `trustedHtml` 必须设 `attribute: false` 并给显式默认值）。

### sidecar 选项

sidecar 必须是静态字面量对象，构建器无需执行模块就能读取。公开字段如下：

| 字段 | 作用 |
| --- | --- |
| `tag` | 显式指定自定义元素标签。文件名能按路径推导时通常省略；需要放在约定目录之外或换标签名时填写。路径约定已经把该模块映射到某个标签时，声明的 `tag` 必须与推导结果一致。 |
| `root` | `light`（默认）渲染进文档树；`shadow` 创建开放 Shadow Root；`closed` 创建封闭 Shadow Root。启用服务端渲染时，两种 shadow 模式都使用声明式 Shadow DOM。 |
| `hydrate` | 浏览器加载模块的时机：`load`、`idle`、`visible`、`media`、`only` 或 `none`。省略时回退到构建配置的 `island.upgradeStrategy`，默认 `idle`。`media` 必须在 sidecar 里同时写 `media`；`only` 表示仅浏览器渲染，会强制关闭 `ssr` 与 `dsd`；`none` 不发送客户端分块，只保留服务端输出。 |
| `media` | `media` 交付策略所需的媒体查询。 |
| `ssr` | 服务端是否渲染组件内容。本地岛默认在服务端渲染；`ssr: false` 表示只在浏览器渲染。 |
| `dsd` | 服务端渲染 shadow root 时是否输出声明式 Shadow DOM。开启 SSR 时，`root: 'shadow'` 与 `root: 'closed'` 默认就使用 DSD，因此 `dsd: true` 是冗余的；需要关闭时写 `dsd: false`。Light 根上 `dsd` 不起作用。 |
| `styles` | 相对组件模块解析的静态 `.css` 路径数组。服务端渲染的 shadow 组件把样式随 DSD 模板提供；仅客户端的 shadow 组件在模块加载时导入；Light 根组件也可以声明 `styles`，样式会以 `@scope (<tag>)` 包裹后进入文档。拼接字符串或展开表达式会被拒绝。 |
| `properties` | 可选的 `openElement.properties` 逐 prop 覆盖声明：`default` 初始值、`attribute` 属性名或 `false`、`reflect` 是否把属性写回 attribute。TypeScript 基础类型 props 会自动推导为响应式 kebab-case 属性；只有覆盖默认值、设置 `reflect: true`、用 `attribute: false` 关闭属性通道、自定义属性名，或声明非基础类型 props 时才需要条目（数组、对象和 `trustedHtml` 必须设 `attribute: false` 并给显式默认值）。`reflect: true` 要求存在属性通道。 |
| `formAssociated` | 把宿主关联到外层原生表单（`static formAssociated = true` 与 `ElementInternals`）。表单值是名为 `value` 的字符串声明属性；可选的布尔属性 `required` 和 `disabled` 支持校验与 fieldset 禁用状态镜像。 |
| `delegatesFocus` | 把焦点委托给 shadow root（DSD 上输出 `shadowrootdelegatesfocus`，客户端创建根时调用 `attachShadow({ delegatesFocus: true })`）。要求 `root: 'shadow'`。 |
| `scopedElements` | 仅在本 shadow island 内使用的构造函数映射，无需全局注册（局部自定义元素注册表）。 |
| `tags`、`tagNames`、`exportNames` | 生成产物与包组件使用的交付元数据；本地组件通常不需要。`tags` 列出一个能力模块交付的自定义元素标签，`tagNames` 是接受过的别名，`exportNames` 把标签映射到具名构造函数导出。 |

## 信号、生命周期与 DOM 引用

`signal` 是可写状态，`computed` 从其他信号派生值；模板中对它们的读取会被编译成独立更新点，而不是重新执行整个组件函数。`@openelement/element` 导出的响应式原语包括：

| 原语 | 约定 |
| --- | --- |
| `signal<T>(initialValue)` | 创建 `WritableSignal<T>`：读写 `.value`，`.subscribe(fn)` 在后续变化时调用 `fn` 并返回取消订阅函数。公开类型有 `WritableSignal`、`ReadonlySignal` 和联合类型 `Signal`。 |
| `computed<T>(fn)` | 创建 `ReadonlySignal<T>`，其 `.value` 从 `fn` 内读取的信号派生。 |
| `effect(fn)` | 运行会追踪依赖的副作用，并在依赖变化时重新执行，返回停止函数（`Unsubscribe`）。编译组件内顶层的 `effect(fn)` 语句会自动限定在连接期：SSR 不运行，连接时启动，断开时清理，重连时重启。写在 `onConnect` 内部或普通模块中的用法保持原有行为。 |
| `batch(fn)` | 执行 `fn`，把它内部的所有信号写入作为一次响应式事务发布，并返回 `fn` 的返回值。 |
| `untrack(fn)` | 执行 `fn`，且不把内部读取到的信号记录为外层 effect 或 computed 的依赖，返回 `fn` 的返回值。 |

### 生命周期与宿主钩子

生命周期、错误、事件与 DOM 钩子都是从 `@openelement/element` 导入的编译器 intrinsic。编译器会把它们擦除进生成元素；在编译管线之外调用运行时占位实现会 fail closed。组件顶层的 `effect(fn)` 语句也会自动限定在连接期；`onConnect` 仍用于命令式宿主设置和 DOM 监听器。

- `onConnect(callback)` 在元素每次连接时运行（首次挂载与每次重新连接）。`callback` 可接收可选的 `env` 参数 `{ host, signal, states }`，并可返回清理函数；清理函数在该次连接断开时执行，`env.signal` 在断开开始时、清理函数运行前中止。重新连接会得到新的信号。
- `onDispose(callback)` 在元素实例真正销毁时恰好运行一次，晚于该次连接的清理函数；它的 `env.signal` 是实例生命周期的销毁信号，进入回调时已经中止。
- `onPropertyChange(callback)` 在组件的某个**已声明**属性通过 attribute 写入或 property 写入提交新值后运行，初始化阶段不会运行。回调事件包含 `{ host, signal, name, value }`。
- `onError(callback)` 是单个元素的错误边界，捕获从该元素自身工作逃逸的值——连接/接管阶段，以及更新阶段的写入或 DOM 事件处理器——收到 `{ host, signal, states, error }`，其中 `error` 就是原样抛出的值。处理错误只阻止它继续向外逃逸，不会回滚已经写出的部分 DOM；如果处理函数自己抛错，新抛出的错误会替换原错误。它仅在客户端运行，服务端渲染时不会触发。
- `emit(name, detail?, options?)` 在宿主元素上派发原生 `CustomEvent`，并返回 `dispatchEvent` 的布尔结果。默认 `bubbles: true`、`composed: true`；`options` 接受 `EmitOptions`（`bubbles`、`composed`、`cancelable`）并可覆盖这些默认值。编译器会把调用擦除成 `host.dispatchEvent(new CustomEvent(...))`，不引入共享运行时辅助代码；在编译代码之外调用会 fail closed。
- `ref<T>(callback?)` 为模板里的一个原生元素创建稳定句柄，作为 `ref={input}` 传给 JSX。挂载时 `.current` 指向元素，脱离时清空；可选回调在挂载时收到元素，在脱离时（返回的清理函数执行后）收到 `null`。句柄不是响应式的：读取 `.current` 不会建立追踪，只能作为模板 `ref` 使用。
- `useHost()` 返回组件实例的宿主 `HTMLElement`。读取不是响应式的，也不需要清理；当表达式需要直接访问宿主而不是通过回调参数时使用。

```tsx
import { effect, emit, onConnect, onDispose, onPropertyChange, ref, signal, useHost } from '@openelement/element';

export const openElement = {
  root: 'shadow', hydrate: 'load', ssr: false,
  properties: { step: { default: 1, reflect: true } },
};

export default function DraftRecorder(props: { step: number }) {
  const quantity = signal(1);
  const input = ref<HTMLInputElement>((element) => element?.focus());
  const host = useHost();

  effect(() => {
    globalThis.localStorage.setItem('quote:quantity', String(quantity.value));
    emit('quantity-change', { quantity: quantity.value });
    return () => globalThis.localStorage.removeItem('quote:quantity');
  });

  onConnect(() => {
    host.dataset.ready = 'true';
    return () => {
      delete host.dataset.ready;
    };
  });

  onPropertyChange((event) => {
    if (event.name === 'step') quantity.value += Number(event.value) - 1;
  });

  onDispose(() => host.removeAttribute('data-ready'));

  return (
    <div>
      <input ref={input} type="number" min="1" step={props.step} aria-label="数量" />
      <button type="button" onClick={() => quantity.value++}>数量：{quantity.value}</button>
    </div>
  );
}
```

频繁变化的状态用本地信号，宿主页面从标记或脚本传入的值用声明的 `properties`。跨组件边界传入的属性应使用可序列化的普通值；函数和对象图用事件或上下文传递。

### 上下文

Element 的上下文 API 使用 Community Context Protocol：一个冒泡且 composed 的 `context-request` 事件，以 `Symbol` 作为键，因此提供方与消费方通过普通 DOM 传播即可跨 shadow 边界找到彼此。

- `createContext<T>(key, defaultValue)` 用 `Symbol` 和默认值创建冻结的 token `{ key, defaultValue }`。
- `provideContext(context, read)` 是组件提供方的编译器 intrinsic。第二个参数是取值 thunk；编译器在连接时与声明属性提交后重新读取，因此提供方跟随属性变化，不引入第二套响应式模型。最近的提供方获胜；注册与清理跟随连接和断开。
- `useContext(context)` 是消费方的编译器 intrinsic，返回绑定到最近提供方（没有提供方时使用上下文默认值）的持久 `ReadonlySignal<T>`。在模板中读取 `.value` 会随提供方更新；在事件处理器里读取也能看到当前值。
- `attachContextProvider(host, context, value)` 是运行时辅助函数（同样从根入口导出），供非编译组件的命令式元素使用；它把同一个协议监听器挂到 `host` 上，并返回取消订阅函数。

```ts
// app/theme-context.ts
import { createContext } from '@openelement/element';
export const ThemeContext = createContext(Symbol('theme'), 'light');
```

```tsx
// app/components/theme-provider.tsx
import { provideContext } from '@openelement/element';
import { ThemeContext } from '../theme-context.ts';

export const openElement = {
  root: 'shadow', hydrate: 'idle',
  properties: { theme: { default: 'light' } },
};

export default function ThemeProvider(props: { theme: string }) {
  provideContext(ThemeContext, () => props.theme);
  return <slot></slot>;
}
```

```tsx
// app/components/theme-pill.tsx
import { useContext } from '@openelement/element';
import { ThemeContext } from '../theme-context.ts';

export const openElement = { root: 'shadow', hydrate: 'idle' };

export default function ThemePill() {
  const theme = useContext(ThemeContext);
  return <span>{theme.value}</span>;
}
```

把提供方元素套在消费方外面：`<theme-provider theme="dark"><theme-pill></theme-pill></theme-provider>`。

### 错误遥测

`setErrorTelemetryHook(hook)` 安装进程级的运行时错误钩子。它只有一个归属槽：后一次安装会替换当前钩子而不是叠加，返回的取消函数只移除自己注册的那一次。没有钩子时，`reportError(error)` 回退到 `console.error`。钩子收到 `RuntimeErrorEvent`，包含 `code`、`phase`（`ssr`、`claim`、`mount`、`update` 或 `navigation`）、`message`、可选 `cause` 和 `recoverable`。`formatError(error)` 格式化错误及其 cause 链，`OpenElementError` 是框架共享的错误类。

```ts
import { setErrorTelemetryHook } from '@openelement/element';

const stop = setErrorTelemetryHook((event) => {
  console.error('[client error]', event.code, event.phase, event.message);
});

// 之后可以移除这次注册，例如在热更新清理时。
stop();
```

### 可信 HTML

普通 JSX 文本和属性会自动转义。已经审核或消毒过的 HTML 字符串需要作为标记输出时，用 `trustedHtml()` 包装，并且只通过带 `trustedHtml` 标记的 `innerHTML` 接收点渲染：

```tsx
import { trustedHtml } from '@openelement/element';

// 只传入已经审核或消毒过的 HTML。
const reviewed = trustedHtml('<strong>已审核</strong>');

export default function ReviewedNote() {
  return <p innerHTML={reviewed} trustedHtml></p>;
}
```

`trustedHtml()` 是信任边界而不是消毒器：普通字符串和伪造的 `{ html: '…' }` 对象会以 `OE_UNTRUSTED_HTML_SINK` 失败，品牌标记也不会随 JSON 序列化保留。完整边界说明见[安全](/zh/guides/security/)。

## Light DOM、Shadow DOM 与插槽

默认的 Light DOM 组件直接渲染进文档树，继承文档样式，也最适合依赖原生表单语义的控件。需要封装样式或隔离外部选择器时再选择 Shadow Root：shadow 内样式由 sidecar 的 `styles` 提供，外部样式表不会自动进入，但 CSS 自定义属性和可继承属性可以穿过边界；带 `part` 属性的元素可以从外部用 `::part()` 定位。

原生 `<slot>` 把调用方传入的 Light DOM 子节点投影进来，具名插槽用 `slot="footer"` 对应 `<slot name="footer">`：

```tsx
// app/components/info-card.tsx
export const openElement = { root: 'shadow', hydrate: 'idle' };

export default function InfoCard() {
  return <article part="card"><slot></slot><slot name="footer"></slot></article>;
}
```

调用时把内容留在标签内：`<info-card><p>正文</p><span slot="footer">含税价</span></info-card>`。外部用 `info-card::part(card) { border: 1px solid var(--color-line); }` 调整卡片，组件内部用 `padding: var(--card-padding, 1rem)` 接受变量。`root: 'shadow'`（开放）和 `root: 'closed'`（封闭）都会把带 `part` 的元素暴露给 `::part()`，可继承的 CSS 自定义属性也同样穿过；`closed` 只是向 JavaScript 隐藏 `element.shadowRoot` 与内部节点。需要穿过 shadow 边界的自定义事件在两种模式下都应设置 `composed: true`（通常同时设置 `bubbles: true`）。

## 组合指南

按以下顺序选择能实现交互的最小机制：

1. **优先使用纯 HTML/CSS 零 JS 控件（P1/P4）。** 如果原生元素加 CSS 状态选择器就能表达行为——`<details>`/`<summary>` 做展开收起，`<input type="radio">` + `<label>` + `:checked` 做标签页式视图切换，`<input type="checkbox">` + `<label>` 做开关，原生 `<form>` 提交——就用普通 HTML/CSS 交付，保持 `0 B` JavaScript。输入控件要保留键盘可达性（用 `sr-only`，不要用 `display: none`）；单选组放在带 `sr-only` `<legend>` 的 `<fieldset>` 里（或使用带 `aria-label` 的 `role="radiogroup"`）；用 `:checked` 与 `:focus-visible` 给可见的 `<label>` 做选中态和焦点环，不要给非标签页控件套用 `tab`/`tablist` 这类 ARIA 角色。首页检查器的四个视图和它的 No-JS 快照开关就是这个模式。
2. **声明式 `<slot>` 组合。** 组件负责布局、样式或语义、内容由调用方提供时，用原生 `<slot>` 投影 Light DOM 子节点，并用子节点上的 `slot="footer"` 匹配具名 `<slot name="footer">`。插槽是平台能力，在 SSR 与声明式 Shadow DOM 下同样可用，而且不需要 JavaScript 来分发内容。
3. **组合子组件与 Context。** 标记需要共享状态时，向子组件传递可序列化的 props，或用 `provideContext`/`useContext`（WCCG `context-request`）为后代交互岛提供响应式状态。优先使用组件本地状态和显式 props；跨边界共享状态用 Context，而不是文档级事件总线。
4. **命令式 `<slot>` 控制器是逃生舱，不是推荐模式。** 如果组件只做一件事——对投影子节点执行 `querySelectorAll`，再用 `addEventListener`/`setAttribute` 接线——就像首页之前的 X-Ray 标签页控制器——它只是在重复平台已经提供的行为，还会额外增加一个交互岛 chunk 和水合依赖，并在禁用 JavaScript 时让控件失效。只有在第三方组件或不透明的平台 API 确实需要命令式 DOM 控制时才这样写；保持它小而孤立，并说明为什么声明式方案不适用。

## 在 Router 之外使用 Element

Element 不依赖 Router。独立 Vite 项目安装 `@openelement/element` 和 Vite，在配置里挂载 `element()`，并在浏览器入口导入组件值：

```ts
// vite.config.ts
import { element } from '@openelement/element/vite';
import { defineConfig } from 'vite';
export default defineConfig({ plugins: [element()] });
```

独立项目用 `defineElement(Component, options)` 声明宿主和属性。它始终需要**两个参数**：组件函数和选项对象（不需要选项时也要传 `{}`）：

```tsx
// counter.tsx
import { defineElement, signal } from '@openelement/element';
function Counter(props: { label: string }) {
  const count = signal(0);
  return <button type="button" onClick={() => count.value++}>{props.label}：{count.value}</button>;
}
export const CounterElement = defineElement(Counter, {
  tag: 'proof-counter',
  root: 'shadow',
  props: { label: { reflect: true } },
});
```

在浏览器入口导入 `CounterElement`；编译后的模块会按 `tag` 注册元素，并把 `label` 反射为属性。带类型的 `label: string` prop 会自动推导为响应式 `label` 属性；`props.label` 只是额外加上 `reflect: true`。第二个参数必须是静态字面量对象，支持：

| 选项 | 作用 |
| --- | --- |
| `tag` | 自定义元素标签（小写 ASCII、带连字符、不能是保留名）。省略时编译器会合成确定性的 `oe-<模块名>-<hash>` 标签；需要稳定的公开名称时请显式声明。 |
| `root` | `'light' \| 'shadow' \| 'closed'`。默认 `'light'`；`'shadow'` 创建开放 Shadow Root，`'closed'` 创建封闭 Shadow Root。 |
| `formAssociated` | 通过 `ElementInternals` 把宿主关联到外层表单。 |
| `island` | 显式存活标记，只接受静态布尔值。独立 `defineElement` 模块本来就会生成活的 custom element，因此它不会改变交付策略。 |
| `props` | 可选的逐属性覆盖 `{ attribute?: string \| false; reflect?: boolean }`。TypeScript 基础类型 props 会自动推导为响应式 kebab-case 属性；只有字符串、数字和布尔值映射到 attribute，组件的 props 类型必须是本地 interface 或 type literal，默认值从声明推导。只有需要 `reflect: true`、`attribute: false` 或自定义属性名时才写这个表。 |

组件必须是本地具名函数声明，选项必须是静态字面量；动态选项、命名空间/桥接导入或单模块里多次声明都会得到带位置的编译诊断。独立 `defineElement` 的公开选项不包含 `styles`：任何显式 `styles` 字面量（包括空数组 `[]`）都会在构建期以 `OEIR_DEFINED_ELEMENT_STYLES_UNSUPPORTED` fail closed，而不是被忽略或静默丢弃 CSS。`styles` 只属于 Router `openElement` sidecar。独立项目请在组件模块中显式导入样式表（`import './counter.css'`）：编译器会内联模块中的 CSS 导入，并把样式表应用到元素根（Light 根进入文档，Shadow/closed 根进入对应的 Shadow Root），同时保留非 CSS 的副作用导入；也可以使用 `::part()`、CSS custom properties 等平台 CSS。[样式与 DSD](/zh/guides/styling/) 介绍了仅类型的 `@openelement/element/css-modules` 入口。

导入模块时会自动注册元素；如果同名标签已经由另一个构造函数注册，导入模块会在注册时抛错。在同时默认导出页面的混合模块中，请按自定义元素标签渲染（`<proof-counter>`）；若在 JSX 中用 `<Counter />` 引用被 `defineElement` 提升为元素的函数，构建会给出带位置并指明标签的诊断，请改用标签字符串。

## 编译组件与服务器组件

| 方面 | 服务器组件 | 编译组件 |
| --- | --- | --- |
| 写法 | 默认导出函数，无 sidecar、无信号与事件 | 默认导出函数，加 `openElement` sidecar 或 `defineElement` |
| 输出 | 服务端 HTML，无宿主标签，0 B 组件 JavaScript | 自定义元素标签；可选服务端 HTML 与 DSD，按策略加载客户端分块 |
| 状态 | 无，由页面传入 props | `signal` / `computed`，以及 `properties` 声明的响应式属性 |
| 组合 | 由页面或其他组件默认导入 | 在页面中按标签使用，或由其他组件渲染 |

跨组件边界传入的属性应使用可序列化的普通值，例如字符串、数字、布尔、数组和普通对象；不要依赖函数、`Map`、`Set` 或自定义类实例作为跨边界属性，改用事件或上下文。完整导出与类型说明见 [Element API 参考](/zh/reference/element/)。
