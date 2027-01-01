---
title: '组件'
lede: 'Element 把普通 TSX 函数组件编译成原生 Custom Element：静态服务器组件保持零 JavaScript，交互组件则拥有信号、调用点水合与可选的浏览器原生声明式 Shadow DOM。'
---

## 两类组件

`app/components` 里放的都是普通 TSX 函数。编译器在构建时根据源码自动对每个组件分类：

- **静态服务器组件**不使用响应式原语、生命周期或 DOM 钩子、`ref={...}` 属性或 JSX 事件处理器。编译器会把它们擦除成纯 HTML：没有宿主标签，也没有组件 JavaScript（`0 B`）。
- **交互组件（交互岛）**使用响应式状态、生命周期钩子、DOM 或交互能力，或者组合了导入的交互子组件。

| 存活触发条件 | 包含什么 |
| --- | --- |
| 响应式原语 | `signal`、`computed`、`effect`、`batch`、`untrack` |
| 生命周期与 DOM 钩子 | `onConnect`、`onDispose`、`onError`、`onPropertyChange`、`ref`、`useHost`、`useFormInternals`、`emit`、`provideContext`、`useContext` |
| 模板交互 | JSX 事件处理器（`onClick`、`onInput`、`onSubmit` 等）或 `ref={...}` 属性 |
| 组合 | 渲染一个导入的交互组件 |

存活推断是 **fail closed** 的。当编译器无法静态证明存活时——例如对未知事件处理器做动态 JSX 展开（`{...unknownProps}`）或使用动态标签表达式——它会报 [`OEC9050`](/zh/errors/#OEC9050)，并给出 `code`、`loc`、`reason` 与可操作的 `fix`，而不是静默输出失效的 HTML 或多发 JavaScript。

静态组件就是一个不含存活触发条件的普通函数：

```tsx
// app/components/price-note.tsx
export default function PriceNote({ price }: { price: number }) {
  return <p>Unit price: {price}</p>;
}
```

在页面里写成 `<PriceNote price={25} />`。它没有宿主标签，也不会发送客户端脚本；构建时会内联进 HTML。具名导出同理：`export function PriceNote(...)` 通过名称导入（`import { PriceNote } from '../components/price-note.tsx';`），再以 JSX 渲染。

## 声明交互组件

交互组件还是同一个普通 TSX 函数，只是使用了响应式状态或交互能力。它不需要配置对象，也不需要包装调用。下面这个模块就是一个完整的交互岛：

```tsx
// app/components/quote-editor.tsx
import { computed, signal } from '@openelement/element';
import './quote-editor.css';

export default function QuoteEditor({ price = 25 }: { price?: number }) {
  const quantity = signal(1);
  const total = computed(() => quantity.value * price);
  return (
    <div class="quote-editor">
      <button type="button" aria-label="Decrease quantity" onClick={() => quantity.value--}>
        -
      </button>
      <output>
        {quantity.value} × {price} = {total.value}
      </output>
      <button type="button" aria-label="Increase quantity" onClick={() => quantity.value++}>
        +
      </button>
    </div>
  );
}
```

- **零配置，默认 Light DOM。** 默认导出或具名导出的函数只要使用了上表中的触发条件就是交互组件，默认根模式是 Light DOM。
- **样式就是 ES 导入。** `import './quote-editor.css'` 相对模块解析。在 Light DOM 组件里它会贡献文档 CSS；在根为 `<template shadowrootmode="open">` 的组件里，同一导入会留在该组件的 shadow root 内（见下文“原生 Shadow DOM 与声明式 Shadow DOM”）。
- **确定性的生成标签。** 编译器根据模块名推导自定义元素标签：带连字符的名称保留短标签（`my-counter.tsx` → `my-counter`、`quote-editor.tsx` → `quote-editor`），单词或非字母开头的名称会得到规范的 `oe-` 前缀（`counter.tsx` → `oe-counter`，`index.tsx` 使用所在目录名）。通常你不需要手写标签：导入组件并以 JSX 渲染即可。两个文件推导出同一标签时会 fail closed 报 [`OEC9056`](/zh/errors/#OEC9056) 并列出两个文件；请重命名其中一个模块，或把组件包迁到 Layer-2 `defineElement` 逃生舱。
- **自动推导基础类型 props。** TypeScript 基础类型 props（`string`、`number`、`boolean`）会自动成为响应式 kebab-case 属性，默认值来自解构默认值（`price = 25`）或类型零值。只有组件包需要显式公开标签，或需要外部属性/反射元数据时，才使用下文介绍的 Layer-2 `defineElement` 逃生舱。

在页面里导入组件并传入可序列化的 props：

```tsx
// app/routes/quote.tsx
import QuoteEditor from '../components/quote-editor.tsx';

export default function QuotePage() {
  return (
    <main>
      <h1>Quote</h1>
      <QuoteEditor price={25} hydrate="visible" />
    </main>
  );
}
```

### 调用点水合

每个交互组件默认使用 `hydrate: 'load'`。调用方直接在 JSX 调用点上控制某个交互岛实例何时水合：

| 取值 | 行为 |
| --- | --- |
| `'load'`（默认） | 随页面一起加载。 |
| `'idle'` | 浏览器空闲时加载。 |
| `'visible'` | 交互岛进入视口时加载。 |
| `'only'` | 仅浏览器渲染：跳过该组件的服务端标记（请在它外围保留稳定的 HTML 或 `<noscript>` 占位，并把浏览器专用逻辑放进 `effect()`）。 |

`hydrate` 是交互组件 JSX 调用点上的编译器保留 prop。在交互组件里声明名为 `hydrate` 的用户 prop 会在编译期报 [`OEC9053`](/zh/errors/#OEC9053)；传入四种策略之外的值会报 [`OEC9054`](/zh/errors/#OEC9054)。静态组件发送 `0 B` JavaScript，永远不会水合。

### 组件边界上的 props

props 校验取决于调用方位于交互岛边界的哪一侧：

1. **服务器页面或静态父组件 → 交互岛：** props 要跨 HTML 传输，必须可以静态序列化——基础类型、普通 JSON 对象与数组。函数、`Map`/`Set`、类实例、symbol 和循环引用会在 JSX 调用点编译失败，报 [`OEC9055`](/zh/errors/#OEC9055)。
2. **交互组件 → 交互子组件：** props 在内存里通过 DOM property 传递；回调、对象以及 `Signal`/`ReadonlySignal` 值都允许，并照常做类型检查。

静态组件之间的组合只是服务端内联的普通 JSX，不跨任何运行时边界。

### 解释、检查与文档化组件

用 CLI 查看编译器为组件或路由推导出的确切结果：

```sh
oe explain app/components/quote-editor.tsx --json
oe cem --out custom-elements.json
oe doctor --strict
```

`oe explain <file-or-route> [--json]` 会报告静态或存活判定、确切的触发行与符号、生成的标签、根模式、默认水合策略、挂载的样式表、驱动层级（direct 或拆分特性）以及实测闭包字节数。`oe cem [--out <path>] [--json]` 为项目的交互组件输出标准 Custom Elements Manifest。`oe doctor [--json] [--strict]` 检查包健康状况、peer 依赖、目录约定、路由与组件。在非 TTY 的标准输入下，所有 CLI 命令都非交互运行，并支持 `--json`。

## 原生 Shadow DOM 与声明式 Shadow DOM

Shadow DOM 通过标准 HTML 声明式 Shadow DOM 语法按需启用：让组件根 JSX 元素返回 `<template shadowrootmode="open">`（或 `"closed"`）：

```tsx
// app/components/hero-island.tsx
import { computed, signal } from '@openelement/element';
import './hero-island.css';

export default function HeroIsland() {
  const name = signal('my-app');
  const valid = computed(() => /^[a-z0-9][a-z0-9._-]{0,39}$/.test(name.value));

  return (
    <template shadowrootmode="open">
      <input
        value={name.value}
        aria-invalid={!valid.value}
        onInput={(event) => {
          name.value = (event.currentTarget as HTMLInputElement).value;
        }}
      />
      {valid.value ? null : <p role="alert">请输入 1–40 个小写字母、数字或 ._-</p>}
    </template>
  );
}
```

- **平台 DSD 根。** `<template shadowrootmode="open">` 与 `"closed"` 是声明 shadow root 的原生方式。不带 `shadowrootmode` 的 `<template>` 仍是普通 HTML 模板。标准 DSD 属性——`shadowrootdelegatesfocus`、`shadowrootclonable`、`shadowrootserializable`——会原样转发。`@openelement/element/jsx-runtime` 为这些模板属性提供了类型。
- **fail closed 的根声明。** 动态或畸形的 DSD 根声明会让构建以 [`OEC9052`](/zh/errors/#OEC9052) 失败，而不是猜测根模式。
- **局部样式。** shadow 组件中的副作用 CSS 导入会挂到该组件的 shadow root（DSD `<link>` 或共享 `CSSStyleSheet`），绝不会污染文档 `<head>`。Light DOM 的 CSS 导入则是文档 CSS。外部文档样式表不会进入 shadow root，但 CSS 自定义属性和可继承属性仍会穿过边界。
- **无 JavaScript 首绘。** 服务端渲染的 shadow 组件会以声明式 Shadow DOM 输出其 shadow root，浏览器在任何交互岛脚本加载前就能解析并绘制初始模板。水合时，生成的 `claim` 原地接管已有 DOM，而不是清空重建；不需要写 `ssr` 或 `dsd` 标志。
- **封闭根。** `shadowrootmode="closed"` 向 JavaScript 隐藏 `element.shadowRoot` 与内部节点，而 `::part()` 钩子和可继承的自定义属性仍然有效。需要穿过 shadow 边界的自定义事件在两种模式下都应设置 `composed: true`（通常同时设置 `bubbles: true`）。

## 表单与 useFormInternals

在组件内调用 `useFormInternals()`，把宿主关联到外层原生表单：

```tsx
// app/components/quantity-stepper.tsx
import { signal, useFormInternals } from '@openelement/element';

export default function QuantityStepper({ label = 'Quantity' }: { label?: string }) {
  const internals = useFormInternals();
  const qty = signal(1);
  const update = (next: number) => {
    qty.value = next;
    internals.setFormValue(String(next));
  };

  return (
    <template shadowrootmode="open">
      <label>
        {label}
        <button type="button" onClick={() => update(qty.value - 1)}>
          -
        </button>
        <output>{qty.value}</output>
        <button type="button" onClick={() => update(qty.value + 1)}>
          +
        </button>
      </label>
    </template>
  );
}
```

调用 `useFormInternals()` 会把组件标记为交互组件，并让编译器在生成的 Custom Element 类上输出 `static formAssociated = true`，无需额外包装声明。它返回平台的 `ElementInternals` 对象，因此可以直接使用 `internals.setFormValue(...)`、`internals.setValidity(...)`、`internals.form` 等原生 API。值变化时调用 `setFormValue`（如果初始值必须在第一次交互前提交，则在 `onConnect` 或 `effect()` 中同步初始值）。

整个 `<form>` 及其原生控件都在同一个 Shadow Root 内时，无 JavaScript 也能原生提交。如果外层 Light DOM 有一个 `<form>`，而控件藏在自定义元素内部，那么宿主必须是表单关联的——`useFormInternals()` 正好提供这一点——但依赖 `ElementInternals` 的控件在脚本加载前无法完成关联。表单必须在无 JavaScript 环境下可靠提交时，应把 `<form>` 和原生输入留在 Light DOM。`<Form>` 增强层会扫描开放的 shadow root，因此开放 shadow 组件里的表单也能得到增强，同时原生提交始终是回退路径。

Layer-2 `defineElement` 上的旧 `formAssociated` 选项在 Beta 4 兼容窗口期间仍以已弃用状态被接受；请优先使用 `useFormInternals()`。

## 信号、生命周期与 DOM 引用

`signal` 是可写状态，`computed` 从其他信号派生值。模板中的读取会被编译成独立更新点，而不是重新执行整个组件函数。`@openelement/element` 导出的响应式原语包括：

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
- `onPropertyChange(callback)` 在组件的某个**已声明**属性通过 attribute 写入或 property 写入提交新值后运行，初始化阶段不会运行。TypeScript 基础类型 props 会自动成为已声明的响应式属性，因此下面的 `step` 会被观察到。回调事件包含 `{ host, signal, name, value }`。
- `onError(callback)` 是单个元素的错误边界，捕获从该元素自身工作逃逸的值——连接/接管阶段，以及更新阶段的写入或 DOM 事件处理器——收到 `{ host, signal, states, error }`，其中 `error` 就是原样抛出的值。处理错误只阻止它继续向外逃逸，不会回滚已经写出的部分 DOM；如果处理函数自己抛错，新抛出的错误会替换原错误。它仅在客户端运行，服务端渲染时不会触发。
- `emit(name, detail?, options?)` 在宿主元素上派发原生 `CustomEvent`，并返回 `dispatchEvent` 的布尔结果。默认 `bubbles: true`、`composed: true`；`options` 接受 `EmitOptions`（`bubbles`、`composed`、`cancelable`）并可覆盖这些默认值。编译器会把调用擦除成 `host.dispatchEvent(new CustomEvent(...))`，不引入共享运行时辅助代码；在编译代码之外调用会 fail closed。
- `ref<T>(callback?)` 为模板里的一个原生元素创建稳定句柄，作为 `ref={input}` 传给 JSX。挂载时 `.current` 指向元素，脱离时清空；可选回调在挂载时收到元素，在脱离时（返回的清理函数执行后）收到 `null`。句柄不是响应式的：读取 `.current` 不会建立追踪，只能作为模板 `ref` 使用。`ref` 受直接驱动支持，因此使用它不再会退回更大的通用驱动，也不需要 `querySelector` 变通。
- `useHost()` 返回组件实例的宿主 `HTMLElement`。读取不是响应式的，也不需要清理；当表达式需要直接访问宿主而不是通过回调参数时使用。
- `useFormInternals()` 返回组件的 `ElementInternals` 并让宿主成为表单关联元素（见上文“表单与 useFormInternals”）。

### 全局变量白名单与 SSR 安全访问

编译器维护一份分层标准全局变量白名单，让普通 JavaScript 与 DOM 代码保持自然写法：

- **第 1 层——通用 ECMAScript 与 WinterCG 全局变量（随处可用）：** `Math`、`Number`、`String`、`Boolean`、`BigInt`、`Array`、`Object`、`JSON`、`Intl`、`Date`、`RegExp`、`Map`、`Set`、`WeakMap`、`WeakSet`、`Promise`、`Symbol`、`Error`、`TypeError`、`RangeError`、`URL`、`URLSearchParams`、`TextEncoder`、`TextDecoder`、`AbortController`、`AbortSignal`、`Headers`、`Request`、`Response`、`FormData`、`crypto`、`structuredClone`、`console`、`isNaN`、`isFinite`、`parseInt`、`parseFloat`、`encodeURIComponent` 与 `decodeURIComponent`。
- **第 2 层——浏览器与 DOM 全局变量（只允许在客户端作用域内使用：事件处理器、`effect`、`onConnect`、`onDispose`）：** `window`、`document`、`navigator`、`location`、`history`、`localStorage`、`sessionStorage`、`performance`、`setTimeout`、`clearTimeout`、`setInterval`、`clearInterval`、`requestAnimationFrame`、`cancelAnimationFrame`、`queueMicrotask`、`customElements`、`CustomEvent`、`Event`、`HTMLElement`、`Element`、`Node`、`ResizeObserver`、`IntersectionObserver`、`MutationObserver`、`matchMedia` 与 `getComputedStyle`。

在组件顶层初始化或 SSR 渲染表达式中引用第 2 层全局变量会在构建期 fail closed 报 [`OEC9043`](/zh/errors/#OEC9043)，并提示你把它移进 `effect()`、`onConnect()`、`onDispose()`、`ref()` 或事件处理器。在允许的作用域里直接写 `Math.min(...)`、`setInterval(...)`、`document.title` 和 `localStorage.getItem(...)` 即可，不需要前缀间接引用。

```tsx
// app/components/draft-recorder.tsx
import {
  effect,
  emit,
  onConnect,
  onDispose,
  onPropertyChange,
  ref,
  signal,
  useHost,
} from '@openelement/element';

export default function DraftRecorder({ step = 1 }: { step?: number }) {
  const quantity = signal(1);
  const input = ref<HTMLInputElement>((element) => element?.focus());
  const host = useHost();

  effect(() => {
    localStorage.setItem('quote:quantity', String(quantity.value));
    emit('quantity-change', { quantity: quantity.value });
    return () => localStorage.removeItem('quote:quantity');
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
      <input ref={input} type="number" min="1" step={step} aria-label="Quantity" />
      <button type="button" onClick={() => quantity.value++}>
        Quantity: {quantity.value}
      </button>
    </div>
  );
}
```

频繁变化的状态用本地信号，父页面传入的值用 props。跨服务器到交互岛边界的 props 必须是可序列化的普通数据（见上文“组件边界上的 props”）；函数和对象图用事件或上下文传递。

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

export default function ThemeProvider({ theme = 'light' }: { theme?: string }) {
  provideContext(ThemeContext, () => theme);
  return (
    <template shadowrootmode="open">
      <slot />
    </template>
  );
}
```

```tsx
// app/components/theme-pill.tsx
import { useContext } from '@openelement/element';
import { ThemeContext } from '../theme-context.ts';

export default function ThemePill() {
  const theme = useContext(ThemeContext);
  return <span>{theme.value}</span>;
}
```

```tsx
// app/routes/index.tsx (excerpt)
import ThemeProvider from '../components/theme-provider.tsx';
import ThemePill from '../components/theme-pill.tsx';

export default function HomePage() {
  return (
    <main>
      <ThemeProvider theme="dark">
        <ThemePill />
      </ThemeProvider>
    </main>
  );
}
```

把消费方包在提供方组件里；提供方的 shadow `<slot>` 把消费方投影进自己的 shadow 树，而 `context-request` 会穿过边界。与 Lit 通过 `LitContextController` 共享同一 token 的方式见 [Lit 与独立互操作](/zh/guides/interop/)。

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

默认的 Light DOM 组件直接渲染进文档树，继承文档样式，也最适合依赖原生表单语义的控件。需要封装样式或隔离外部选择器时再选择 Shadow Root：返回原生 `<template shadowrootmode="open">`（或 `"closed"`）根，用副作用 CSS 导入样式表，编译器会把这份 CSS 留在 shadow root 内。外部文档样式表不会进入根内，但 CSS 自定义属性和可继承属性仍能穿过边界；带 `part` 属性的元素可以从外部用 `::part()` 定位。

原生 `<slot>` 把调用方传入的 Light DOM 子节点投影进来，具名插槽用 `slot="footer"` 对应 `<slot name="footer">`：

```tsx
// app/components/info-card.tsx
import './info-card.css';

export default function InfoCard() {
  return (
    <template shadowrootmode="open">
      <article part="card">
        <slot></slot>
        <slot name="footer"></slot>
      </article>
    </template>
  );
}
```

调用时把内容留在标签内：`<InfoCard><p>Body</p><span slot="footer">含税价</span></InfoCard>`。模块名 `info-card.tsx` 推导出标签 `info-card`（任意生成标签可用 `oe explain` 或 `oe cem` 确认），因此外部 CSS 写 `info-card::part(card) { border: 1px solid var(--color-line); }`，组件内部用 `padding: var(--card-padding, 1rem)` 接受变量。`shadowrootmode="open"` 和 `"closed"` 都会把带 `part` 的元素暴露给 `::part()`，可继承的 CSS 自定义属性也同样穿过；`closed` 只是向 JavaScript 隐藏 `element.shadowRoot` 与内部节点。需要穿过 shadow 边界的自定义事件在两种模式下都应设置 `composed: true`（通常同时设置 `bubbles: true`）。

## 组合指南

按以下顺序选择能实现交互的最小机制：

1. **优先使用纯 HTML/CSS 零 JS 控件（P1/P4）。** 如果原生元素加 CSS 状态选择器就能表达行为——`<details>`/`<summary>` 做展开收起，`<input type="radio">` + `<label>` + `:checked` 做标签页式视图切换，`<input type="checkbox">` + `<label>` 做开关，原生 `<form>` 提交——就用普通 HTML/CSS 交付，保持 `0 B` JavaScript。输入控件要保留键盘可达性（用 `sr-only`，不要用 `display: none`）；单选组放在带 `sr-only` `<legend>` 的 `<fieldset>` 里（或使用带 `aria-label` 的 `role="radiogroup"`）；用 `:checked` 与 `:focus-visible` 给可见的 `<label>` 做选中态和焦点环，不要给非标签页控件套用 `tab`/`tablist` 这类 ARIA 角色。首页检查器的四个视图和它的 No-JS 快照开关就是这个模式。
2. **声明式 `<slot>` 组合。** 组件负责布局、样式或语义、内容由调用方提供时，用原生 `<slot>` 投影 Light DOM 子节点，并用子节点上的 `slot="footer"` 匹配具名 `<slot name="footer">`。插槽是平台能力，在 SSR 与声明式 Shadow DOM 下同样可用，而且不需要 JavaScript 来分发内容。
3. **组合子组件与 Context。** 标记需要共享状态时，向子组件传递可序列化的 props，或用 `provideContext`/`useContext`（WCCG `context-request`）为后代交互岛提供响应式状态。优先使用组件本地状态和显式 props；跨边界共享状态用 Context，而不是文档级事件总线。
4. **命令式 `<slot>` 控制器是逃生舱，不是推荐模式。** 如果组件只做一件事——对投影子节点执行 `querySelectorAll`，再用 `addEventListener`/`setAttribute` 接线——就像首页之前的 X-Ray 标签页控制器——它只是在重复平台已经提供的行为，还会额外增加一个交互岛 chunk 和水合依赖，并在禁用 JavaScript 时让控件失效。只有在第三方组件或不透明的平台 API 确实需要命令式 DOM 控制时才这样写；保持它小而孤立，并说明为什么声明式方案不适用。

## Layer-2 逃生舱：可发布组件包

`defineElement(Component, options)` 仍是唯一的显式包装 API，但范围收窄到无法放在调用点或 `<template>` 上的外部 Web Component 契约元数据：已发布 npm 组件包的稳定公开标签、默认水合策略、属性/反射映射以及显式存活标记。**应用代码永远不需要 `defineElement`。** 应用用零配置组件即可；只有发布组件包（必须声明显式公开 `tag`），或在独立模块里需要显式标签覆盖时，才使用 `defineElement`。

```tsx
// src/stepper.tsx — 可发布的组件包模块
import { defineElement, signal, useFormInternals } from '@openelement/element';
import './stepper.css';

function AcmeStepper({ disabled = false }: { disabled?: boolean }) {
  const internals = useFormInternals();
  const qty = signal(1);
  return (
    <template shadowrootmode="open">
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          qty.value++;
          internals.setFormValue(String(qty.value));
        }}
      >
        {qty.value}
      </button>
    </template>
  );
}

export default defineElement(AcmeStepper, {
  tag: 'acme-stepper',
  props: { disabled: { reflect: true } },
});
```

选项参数必须是静态字面量对象：

| 选项 | 作用 |
| --- | --- |
| `tag` | 公开自定义元素标签（小写 ASCII、带连字符、不能是保留名）。已发布的交互组件包模块必须声明它：构建包时缺少显式标签会以 [`OE_COMPONENT_PACKAGE_BUILD_TAG_REQUIRED`](/zh/errors/#OE_COMPONENT_PACKAGE_BUILD_TAG_REQUIRED) 失败。独立模块里如果接受确定性生成标签，可以省略。 |
| `hydrate` | 调用方未在调用点传入 `hydrate` 时的默认水合策略：`'load'`（默认）、`'idle'`、`'visible'` 或 `'only'`。调用点 `hydrate` 会覆盖它。 |
| `props` | 可选的逐属性覆盖 `{ attribute?: string \| false; reflect?: boolean }`。TypeScript 基础类型 props 会自动推导为响应式 kebab-case 属性；只有字符串、数字和布尔值映射到 attribute，组件的 props 类型必须是本地 interface 或 type literal，默认值从声明推导。只有需要 `reflect: true`、`attribute: false` 或自定义属性名时才写这个表。 |
| `island` | 显式存活标记，只接受静态布尔值，用于不透明或第三方命令式桥接。独立 `defineElement` 模块本来就会生成活的 custom element，因此对普通组件不会改变交付策略。 |
| `root`（已弃用） | `'light' \| 'shadow' \| 'closed'`。仅在 Beta 4 兼容窗口内接受；请改用 `<template shadowrootmode="open">` 或 `"closed"` 声明根。 |
| `formAssociated`（已弃用） | 仅在 Beta 4 兼容窗口内接受；请在组件内调用 `useFormInternals()`。 |

`styles` 永远不是 `defineElement` 选项——连空数组也不行。请在模块里用副作用导入样式表（`import './stepper.css'`）；编译器会内联并把它应用到元素根（Light DOM 根进入文档，开放/封闭 shadow 根进入对应的 Shadow Root），同时保留非 CSS 的副作用导入。任何显式 `styles` 字面量都会让构建以 [`OEIR_DEFINED_ELEMENT_STYLES_UNSUPPORTED`](/zh/errors/#OEIR_DEFINED_ELEMENT_STYLES_UNSUPPORTED) 失败。也可以使用 `::part()`、CSS custom properties 等平台 CSS。

组件必须是本地具名函数声明，选项必须是静态字面量；动态选项、命名空间/桥接导入或单模块里多次声明都会得到带位置的编译诊断。导入模块时会自动注册元素；如果同名标签已经由不同的构造函数注册，导入模块会在注册时抛错。在同时默认导出页面的混合模块中，请按自定义元素标签渲染（`<acme-stepper>`）；若在 JSX 中引用被 `defineElement` 提升为元素的函数，构建会给出带位置并指明标签的诊断。

## 在 Router 之外使用 Element

Element 不依赖 Router。独立 Vite 项目安装 `@openelement/element` 和 Vite，挂载 `element()`，配置 JSX 运行时，并在浏览器入口导入组件。这里同样默认使用零配置组件：`element()` 会自动推断存活并推导确定性标签（`counter.tsx` → `oe-counter`），无需包装调用。

```ts
// vite.config.ts
import { element } from '@openelement/element/vite';
import { defineConfig } from 'vite';

export default defineConfig({ plugins: [element()] });
```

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

```tsx
// src/counter.tsx
import { signal } from '@openelement/element';
import './counter.css';

export default function Counter({ label = 'Count' }: { label?: string }) {
  const count = signal(0);
  return (
    <button type="button" onClick={() => count.value++}>
      {label}: {count.value}
    </button>
  );
}
```

TypeScript 基础类型 props 会自动推导为响应式 kebab-case 属性；独立模块或已发布包需要显式公开标签或属性/反射元数据时，再使用 Layer-2 `defineElement` 逃生舱。导入一次模块即可注册元素，然后在普通 HTML、React 或 Vue 中渲染标签：

```html
<oe-counter label="Count"></oe-counter>
<script type="module" src="/src/main.ts"></script>
```

```ts
// src/main.ts
import './counter.tsx';
```

```tsx
// React：导入一次模块，然后渲染已注册的标签
import { createElement } from 'react';
import './counter.tsx';

export function App() {
  return createElement('oe-counter', { label: 'Count' });
}
```

```ts
// Vue：在应用入口导入一次模块
import { createApp } from 'vue';
import App from './App.vue';
import './counter.tsx';

createApp(App).mount('#app');
```

```html
<!-- src/App.vue template -->
<oe-counter label="Count"></oe-counter>
```

数组、对象或函数请在元素连接后通过 DOM 引用设置 property，并用 `addEventListener` 监听 `CustomEvent`；非基础类型不要写进 attribute。当稳定公开标签属于包契约的一部分时，用 Layer-2 `defineElement(Component, { tag: 'proof-counter' })` 显式声明，这样 HTML、React 与 Vue 消费者都不会依赖推导出的名称。

## 从 Beta 3 升级

Beta 3 项目在 `export const openElement = { ... }` sidecar 中声明组件元数据，并在页面里手写 `<my-counter>` 标签。Beta 4 弃用这两种写法：它们在 Beta 5 / 1.0 RC 之前仍可工作，但会分别给出 `OEC9051` / `OEC9058` 警告，同时可以移除多余的 `globalThis.` 前缀。先运行 `oe migrate beta4 --dry-run` 检查差异，再运行 `oe migrate beta4` 自动改写组件、调用点与 CSS 导入。详见 [Beta 3 → Beta 4 迁移指南](https://github.com/open-element/openelement/blob/main/docs/architecture/beta4-migration.md)、[`OEC9051`](/zh/errors/#OEC9051) 与 [`OEC9058`](/zh/errors/#OEC9058)。

## 编译组件与服务器组件

| 方面 | 服务器组件 | 交互编译组件 |
| --- | --- | --- |
| 写法 | 普通函数，无存活触发条件 | 普通函数，使用存活触发条件：信号、钩子、事件处理器、`ref={...}`、DSD 根或导入的交互子组件 |
| 输出 | 服务端 HTML，无宿主标签，0 B 组件 JavaScript | 确定性自定义元素标签；可选服务端 HTML 与 DSD；按调用点水合策略加载客户端分块 |
| Props | 页面传入的普通 JSX props；在服务端内联 | 基础类型 props 推导为响应式属性；服务器到交互岛的 props 必须可静态序列化；交互组件之间的 props 可以包含回调与信号 |
| 状态 | 无 | `signal` / `computed`，以及已声明的响应式属性 |
| 样式 | 副作用 CSS 导入是文档 CSS | Light DOM 的 CSS 导入是文档 CSS；`<template shadowrootmode>` 的 CSS 导入留在 shadow root |
| 表单关联 | Light DOM 中的原生 `<form>` 控件 | `useFormInternals()` 输出 `static formAssociated = true` |
| 组合 | 导入并以 JSX 渲染（`<PriceNote price={25} />`） | 导入并以 JSX 渲染（`<QuoteEditor price={25} hydrate="visible" />`）；已发布包与显式标签可选 Layer-2 `defineElement` |
| 客户端 JavaScript | `0 B` | 只有该交互岛的编译闭包，在它的水合触发条件满足时加载 |

完整导出与类型说明见 [Element API 参考](/zh/reference/element/)。错误原因与修复方法请在[错误代码](/zh/errors/)中按代码查询，包括 [`OEC9043`](/zh/errors/#OEC9043)、[`OEC9050`](/zh/errors/#OEC9050)、[`OEC9052`](/zh/errors/#OEC9052)、[`OEC9053`](/zh/errors/#OEC9053)、[`OEC9054`](/zh/errors/#OEC9054)、[`OEC9055`](/zh/errors/#OEC9055)、[`OEC9056`](/zh/errors/#OEC9056) 与 [`OEC9058`](/zh/errors/#OEC9058)。继续阅读[表单](/zh/guides/forms/)、[样式与 DSD](/zh/guides/styling/)、[Lit 与独立互操作](/zh/guides/interop/)、[安全](/zh/guides/security/)以及[常见问题](/zh/guides/faq/)。
