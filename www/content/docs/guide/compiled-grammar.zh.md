---
title: '编译模块文法'
lede: '生成元素范式的创作文法：编译器允许什么进入一个组件模块，以及它拒绝什么，而不是在运行时回退。'
navLabel: '模块文法'
order: 15
section: 'Core'
---

本页介绍用于生成原生自定义元素的模块。默认导出定义宿主组件。它可以组合本地或导入的函数组件，子组件无需单独注册标签。不支持的写法会在构建时收到诊断。

本页以 Alpha19 为基准，标有「Alpha20 预览」的写法需要新版编译器。Router 示例使用 `defineIslandConfig`。在显式配置 `generatedElementSite` 映射的[独立 Vite 项目](/zh/guide/getting-started)中，Alpha19 也接受普通对象形式的 `openElement`。

## 从 Alpha19 迁移 TSX 到 Alpha20

TypeScript 负责类型检查。组件编译器还要确定如何更新 DOM。以下四种写法在 Alpha19 中无法编译，Alpha20 预览版已经支持。

| 可以怎样写 | 运行时行为和限制 |
| --- | --- |
| 嵌套解构对象参数，使用别名、默认表达式和剩余属性 | setup 时读取一次。只有 `undefined` 会触发默认值。 |
| 在原生标签上展开局部变量引用的条件对象 | 两个分支必须具有相同的键集，后写的属性覆盖前面的值。 |
| 在会返回 JSX 的分支内声明带提前返回的辅助函数 | 把需要响应更新的值作为参数传入。 |
| 在列表的 `map` 回调内声明函数 | 可以读取当前行索引，按键重排后也能得到新的索引。 |

如果属性会在 setup 之后变化，请在 JSX 中直接读取 `props.label`。嵌套解构和 setup 时复制的对象保留初始值。客户端可以用稀疏数组更新列表，但服务端传给浏览器的属性初值必须能用 JSON 无损表示。传递数组前请先补齐空位。

## 法则一览

| 法则 | 编译器承认 | 编译器拒绝 |
| --- | --- | --- |
| 每个模块一个宿主 | 一个默认导出的函数组件加上它的 `openElement` sidecar | 类的默认导出，或没有默认导出函数的模块（本范式不接纳它）；默认导出的函数不是组件（`OEC9040`） |
| sidecar 就是身份 | `tag`、`root: 'light' \| 'shadow' \| 'closed'` | 无效的 root 取值（`OEIR_GENERATED_ELEMENT_ROOT_INVALID`） |
| props 是一张声明的表 | 带类型的 props 形参（命名记录或一层解构，含 rest 绑定或与类型匹配的原语字面量默认值），其成员与 `properties` 一一对应 | 没有 sidecar 行的类型成员，或没有类型成员的 sidecar 行（`OEIR_GENERATED_ELEMENT_PROPERTY_MISMATCH`） |
| 只有原语走 attribute 通道 | `string`、`number` 与 `boolean` 行 | 未声明 `attribute: false` 的数组、对象或 `trustedHtml` 行（`OEIR_GENERATED_ELEMENT_PROPERTY_INVALID`） |
| 模块作用域与绑定 | import、sidecar、组件，以及下文显式 standalone Vite site 中提升的局部函数辅助声明 | 未解析或不受支持的模块绑定（`OEIR_GENERATED_ELEMENT_UNBOUND_BINDING`） |
| setup 与守卫 | setup 资源、普通局部值、有限的 setup 赋值与条件提前 return | 不受支持的副作用或守卫后的资源声明（`OEC9041`） |
| 正文具有结构化根 | JSX 根及已准入的守卫返回值，包括分支中的文本 | 没有 JSX 结构的纯文本根（`OEC9040`） |
| JSX 按标签组合 | 内置标签、自定义元素宿主、同一模块内声明的组件，以及从已承认配方模块静态绑定的默认或具名函数组件（支持别名与 barrel 重导出，ADR-0185） | 不支持的动态组件值、来自本次构建未编译模块的组件，或子模块未承认的导出（`OEIR_LEAF_UNKNOWN_COMPONENT`、`OEIR_GENERATED_ELEMENT_COMPONENT_*`） |
| 属性是 JSX 表达式 | 字面量值、动态的 `attribute` / `boolean` / `property` / `class` / `event` / `ref` 通道，以及键集静态可确定的展开（类型化 props 记录或 setup 对象字面量） | 内置元素上键集不可证明的展开（`OEC9042`）；动态的 `style` 通道，或字面量 class 与动态 class 并存（`OEIR_LEAF_UNSUPPORTED_ATTRIBUTE`、`OEC9042`） |
| 分支可包含 JSX、文本或 null | 受支持的条件 JSX 与文本分支 | 不支持的动态形态会给出源码位置诊断 |
| `innerHTML` 不在本范式内 | 什么都不承认——见下文 | 任何 `innerHTML` sink（`OEC9044`） |
| 生命周期是根 setup 里的内置调用 | 根正文里的 `onConnect`、`onDispose`、`onPropertyChange`、`onError` | 没有保留正文持有的 hook（`OEIR_LEAF_INVALID_ARTIFACT`） |
| 页面是服务端函数 | 由 `definePage` 包裹的路由组件，可使用局部值、守卫及静态准入的导入子组件 | 事件处理器或不支持的动态组件值（`OEC9031`、`OEC9032`） |

## 每个模块一个宿主

默认导出宿主函数，将同一模块的配置命名为 `openElement`。共享的辅助函数、表与常量可以从普通模块导入。下文的独立 Vite 示例也支持提升的局部函数声明。

```tsx
// app/islands/my-card.tsx
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'my-card',
  root: 'shadow',
  hydrate: 'idle',
  ssr: true,
  properties: { title: { default: '' } },
});

export default function MyCard(props: { title: string }) {
  return (
    <article>
      <h2>{props.title}</h2>
      <slot></slot>
    </article>
  );
}
```

```text
// 编译器要求模块默认导出函数。
export function MyCard() { return <article></article>; }

// 拒绝：默认导出的函数返回非 JSX 值 —— OEC9040
export default function MyCard() { return 'not a component'; }
```

## sidecar 声明身份与 root

sidecar 的 `tag` 命名自定义元素，`root` 选择它的内容渲染到哪里。`'shadow'` 是一个开放的声明式 shadow root，`'closed'` 是封装起来的那一个，`'light'` 则渲染进文档树。

```tsx
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  // 身份住在这里，而不是某个装饰器上：本范式把这张表当作
  // 这个元素的完整声明来读。
  tag: 'my-badge',
  root: 'light',
  properties: { tone: { default: 'neutral' } },
});

export default function MyBadge(props: { tone: string }) {
  return <span class='badge'>{props.tone}</span>;
}
```

当编译器获得显式的 generated-element site 时，`export const openElement` 也可以是用括号、`as const` 或 `satisfies` 包裹的直接对象字面量。底层值仍必须是静态对象字面量。Router 自动发现继续使用现有的策略辅助函数。动态配置值仍不受支持。

`root` 还决定构建能为这个模块产出什么。shadow root 会得到一份编译器自有的宿主生成器（`<Name>__ssrHost`），服务端把它渲染进 `<template shadowrootmode>`；light root 则什么都没有，因为没有模板可产出。正是这种不对称，使得 light root 组件可以被嵌套进页面、却不能自己充当生成的页面根——light 的*页面*要使用下文的服务端函数形态。

```text
// 产出的形态，shadow root：一个只含内容的 <Name>__ssr 加一个宿主生成器
export function MyCard__ssrHost(props, lightChildren) { … }

// 产出的形态，light root：根本没有宿主生成器
// （没有什么可包裹——子节点就是普通的文档节点）
```

## props 是一张声明的表

组件的输入经过带类型的 `props` 通道：每个类型成员都必须在 sidecar 中有对应的 `properties` 行，每行也必须点名一个类型成员。就地书写的非泛型对象类型可以用命名记录（`props: { start: number }`）或一层解构。简单解构（`{ start }: { start: number }`）保留既有的实时 props 读取语义；用它初始化的局部值仍是 setup 快照。

带 rest 的模式，例如 `{ label, ...rest }: { label: string; count: number }`，则在 setup 时执行一次原生解构。具名绑定与 `rest` 都是快照，`rest` 排除 `label`；之后属性更新不会刷新它们。

**Alpha20 预览 · 嵌套解构。** 对于声明了 `attribute: false` 的对象属性 `data`，可以写 `{ data: { name: alias, title = alias.toUpperCase(), ...rest } }`。这些绑定在 setup 时取一次快照。仅当 `title` 为 `undefined` 时才计算默认值，传入 `null` 或空字符串会保留原值。

不含 rest 的一层解构可以使用类型匹配的字符串、数字或布尔字面量默认值。在 JSX 中直接读取仍会响应更新。例如 `{ count = 0 }: { count?: number }` 的初始值为零，写入属性后 `<span>{count}</span>` 会更新。sidecar 中的默认值优先。两处都未声明默认值时，必填原语从类型零值开始，可选字符串在传值前保持 `undefined`，可选数字或布尔值则会导致构建失败。

在 JavaScript 的 `.jsx` 组件中，可以在函数上方用 JSDoc 声明相同的 props，例如 `/** @param {{ label: string }} props */`。sidecar 中仍需声明 `label` 行。

在显式 standalone Vite generated-element site 中，相对路径的 `import type` 可以提供能够解析的 props 类型别名，而不会产生运行时导入。本地类型也可以通过具名导出列表显式导出，并以导出名（包括别名）导入；仅作默认导出的类型不能通过具名导入使用。解析遵循适用的 TypeScript 项目选项；无法安全确定所属项目时（包括无法解析的项目引用），构建会拒绝该类型，不会悄悄选择后备声明。这并不承诺原始编译器调用、任意导入类型或泛型类型也能这样解析。

```tsx
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'my-counter',
  root: 'shadow',
  properties: {
    // 服务端和浏览器使用同一个显式初始值。
    start: { default: 0 },
  },
});

export default function MyCounter(props: { start: number }) {
  return <div class='counter-row'><span id='count'>{props.start}</span></div>;
}
```

解构写法直接读取同一批成员；编译器把它降到同一个记录上，因此 sidecar 表与更新语义都不变：

```tsx
export default function MyCounter({ start }: { start: number }) {
  const initial = start; // setup 快照（普通局部）
  return <div class='counter-row'><span id='count'>{start}</span><i>{initial}</i></div>;
}
```

```text
// 拒绝：类型成员 `other` 没有 sidecar 行 —— PROPERTY_MISMATCH
export default function MyCounter(props: { start: number; other: number }) { … }

// 拒绝：props 形参从未声明的 sidecar 行 —— 同一个诊断
export const openElement = defineIslandConfig({
  tag: 'my-counter',
  properties: { start: { default: 0 }, extra: { default: '' } },
});
```

### 哪些行带 attribute

一行的 `attribute` 通道就是该属性的 attribute 侧：`reflect: true` 会写回，`attribute: false` 声明一个完全没有 attribute 的属性，省略 `attribute` 则推导出 kebab-case 的名字。只有 `string`、`number` 与 `boolean` 被承认——没有 converter，也没有数组或对象的线上格式——所以非原语行必须显式写出 `attribute: false`，而不是让构建去猜一种 JSON 编码。

```tsx
import { defineIslandConfig } from '@openelement/router';

interface Row {
  id: string;
  label: string;
}

export const openElement = defineIslandConfig({
  tag: 'my-list',
  properties: {
    heading: { default: '' },
    // 没有任何 attribute 或 JSON 线上格式承载行列表：值经
    // props 投影器抵达，所以这一行声明自己是纯 property 的。
    rows: { attribute: false, default: [] },
  },
});

export default function MyList(props: { heading: string; rows: Row[] }) {
  return (
    <section>
      <h2>{props.heading}</h2>
      <ul>
        {props.rows.map((row) => <li key={row.id}>{row.label}</li>)}
      </ul>
    </section>
  );
}
```

```text
// 拒绝：非原语行没有显式的 attribute: false —— PROPERTY_INVALID
export const openElement = defineIslandConfig({
  tag: 'my-list',
  properties: { rows: { default: [] } },
});
```

## 模块作用域与绑定

状态、context 与共享表可以放在普通 `.ts` 模块中并导入。组件正文读取不受支持的模块局部值时，会以未绑定绑定诊断拒绝。

```ts
// app/lib/lab-context.ts —— 普通模块持有模块级状态、令牌，
// 以及编译组件自己无法携带的绑定表
import { createContext, signal } from '@openelement/element';

export const labA = signal(0);
export const LabCtx = createContext<string>(Symbol('lab-ctx'), 'lab-default');
```

```tsx
// app/islands/element-lab.tsx
import { defineIslandConfig } from '@openelement/router';
import { labA } from '../lib/lab-context.ts';

export const openElement = defineIslandConfig({
  tag: 'element-lab',
  root: 'shadow',
  properties: { summary: { default: '' } },
});

export default function ElementLab(props: { summary: string }) {
  // `labA` 是导入的，因此这个引用落在模块作用域；在本文件里声明的
  // `const` 会成为未绑定绑定并让构建失败。
  return <p>{props.summary} — lab A at {labA.value}</p>;
}
```

```text
// 拒绝：组件模块里的顶层状态——正文对 `count` 的读取
// 会变成未绑定的宿主绑定，OEIR_GENERATED_ELEMENT_UNBOUND_BINDING
const count = signal(0);

```

对提供显式 generated-element site 的 standalone Vite 插件，若使用直接对象策略和一个直接默认导出的函数根组件，原本未绑定的引用可以解析到同模块中提升的函数声明。插件保留原始 TypeScript 前置代码，以及相对 import 顺序、副作用和模块求值顺序。Vite 处理保留的 TypeScript。此准入要求前置代码安全，且不与生成名称冲突。动态函数值、对已消费的根组件或策略的不安全引用、运行时 JSX 和 `eval` 仍不属于此形式。原始编译器调用及跨模块角色不会因此获得这项 standalone site 行为。

## setup 声明状态、提前 return 守卫，最后只有一个输出

组件正文是一个 setup 函数，而不是一个通用方法。它可以声明 `signal` 与 `computed` 值、普通 `const` 绑定、箭头辅助函数，以及生命周期内置函数。然后它要么以一个 `return` 结束、返回一个 JSX 元素，要么写出业务组件常见的提前 return 形态：

```tsx
export default function CustomerList(props: { denied: boolean; empty: boolean; label: string }) {
  const label = props.label;
  if (props.denied) return <p class="denied">No access</p>;
  if (props.empty) return <p class="empty">None yet</p>;
  return <p class="full">{label}</p>;
}
```

每个 `if (<条件>) return <JSX/>;` 都是一个守卫：条件按书写顺序求值，第一个为真的守卫渲染自己的分支，最后的 `return` 是兜底分支。`else if` / `else return <JSX/>` 链同样被承认；当所有路径都 return 时，链可以是完备的（不再需要最后的 `return`）；只含一个 return 的块（`if (x) { return <jsx/>; }`）是同一种形态加了花括号。守卫会被降级为内联 `{cond ? <A/> : <B/>}` 已经在用的同一个条件块，因此 SSR 渲染出所书写的分支，claim 原地接管它，之后条件变化会替换分支并释放前一个分支的 DOM 与订阅。

返回的守卫块，或提前 return 后以 return 结束的后续路径，可以声明普通 `let`，紧接着对同一个局部变量直接赋值，然后返回。初始化与赋值的输入必须是快照。例如：

```tsx
if (props.active) {
  let label = String('re');
  label += 'ady';
  return <span>{label}</span>;
}
return <p>waiting</p>;
```

这些操作在进入路径时按书写顺序执行，并保留赋值运算符的短路语义。它们产生 setup 快照。对外层局部变量赋值、不相邻的赋值、响应式输入、嵌套赋值，以及之后在处理器或渲染中捕获或写入该变量，仍不支持。

不返回的 `if` 也可以在最终 JSX return 前更新 setup 局部快照，例如 `let label = props.label; if (label === 'x') label = 'y';`。条件和赋值在 setup 中按源码顺序运行，不会让局部值变成响应式。逃逸出 setup 的写入（包括事件回调内的写入）仍会被拒绝。

边界：派生的局部值仍然是**快照**（对 props 的 `const` 读取在每次 setup 中只求值一次，更新时不会重跑——需要响应式派生请用 `computed`）；守卫之后的普通局部声明仅在后续路径求值；守卫之后的资源声明和独立副作用仍会被拒绝；守卫返回值也可以是受支持的文本表达式；完备链之后的 `return` 会被当作不可达而拒绝。嵌套的 `function` 声明仍在被承认的语句文法之外，组件守卫式的 `if` 不能写进 JSX 内部（JSX 里只承认表达式）。

```tsx
import { computed, signal } from '@openelement/element';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: 'my-profile', properties: { name: { default: '' } } });

export default function MyProfile(props: { name: string }) {
  // 信号住在 setup 作用域：运行时在整个元素生命周期里保留这份记录，
  // 所以重新连接会重读同一个来源。
  const visits = signal(0);
  const greeting = computed(() => `Hello, ${props.name}`);

  return (
    <section>
      <h2>{greeting.value}</h2>
      <p>visits: {visits.value}</p>
    </section>
  );
}
```

```text
// 拒绝：嵌套的函数声明 —— OEC9041
export default function MyProfile() { function fmt(v: number) { return String(v); } return <p>{fmt(1)}</p>; }

// 承认：守卫之后的声明在后续路径求值
export default function P(props: { ok: boolean }) { if (props.ok) return <b>a</b>; const x = props.ok; return <p>{x}</p>; }

// 拒绝：守卫分支里的副作用 —— OEC9041（分支就是一个 return）
export default function P(props: { ok: boolean }) { if (props.ok) { props.ok; return <b>a</b>; } return <i>b</i>; }

// 拒绝：根本没有 JSX 返回 —— OEC9040
export default function MyProfile() { return 'hello'; }
```

注意这里*没有*被限制的东西：守卫之前由 props 算出的 `const` 是被承认的（`const text = props.label + '!'`），箭头辅助函数也被承认，而 `function` 声明不被承认。两条前端在这里是有意不同的——函数前端承认表达式形态的 setup，而不是语句形态的 setup。

**Alpha20 预览 · 局部辅助函数。** 在提前返回的分支或列表的 `map` 回调里，可以声明带提前返回的函数。例如，在分支内声明 `function display(value: string) { if (value) return value; return 'empty'; }`，再用 `{display(props.label)}` 渲染。显式传入需要响应更新的值。列表辅助函数也可以读取当前回调的索引。

## JSX 按标签组合

有限的 setup 选择可以在两个同模块、无参数的被动函数组件之间取一个：`const View = condition ? A : B;`，之后写 `<View />`。包含这两个组件的两项内联普通对象也可使用：索引必须是选择两个不同字面量键的条件表达式，例如 `({ a: A, b: B })[condition ? 'a' : 'b']`。键必须对应这两个自有成员；任意动态查找及 `__proto__` 等特殊原型名称不被接纳。两种选择都在 setup 时求值一次，绑定只能作为 JSX 标签使用。它不会让任意组件值、导入组件选择或之后的响应式重新选择自动受支持；分支需要更新时，请使用已准入的 JSX 条件表达式。

标记里写的是 HTML 标签、自定义元素宿主和同模块组件。自定义元素宿主按它注册的标签查找，所以宿主模块要导入子组件的模块来完成注册；同一文件里声明的兄弟组件按标识符被承认。

从*另一个*模块导入的组件走跨模块函数组件这一片（ADR-0185）：导入必须静态解析到已承认的函数组件导出，支持默认和具名导入、别名及 barrel 重导出，并且该子模块必须是本次构建编译的组件配方模块。子模块随后导出冻结的 mount/claim/SSR 条目，且没有元素类——自定义元素的唯一所有者仍然是岛模块。子组件本身留在配方子语法内：具名或一层解构的 props 形参、原语文本与属性槽、由调用方拥有的 `props.children` 投射，以及对其他已承认配方模块的 JSX 引用（没有固定组合深度限制）。它仍然没有 `context`/`host` 资源、条件、列表、生命周期内置调用或可复用 JSX 值；但它可以拥有每次投射一份的 `signal`/`computed`/`local`/`ref` 资源（以及让这些状态可被观察的 `event`/`ref` DOM 写入通道，见下文*自身状态*）。动态组件值、未解析的模块、未被承认的导出、一个模块被承认为两种角色、循环的配方图，以及子组件投射 `props.children` 但引用没有传入 JSX children，都会在创作位置（标签或导入）以编码诊断失败关闭。

例如在 island 中，barrel 可以为同一子组件导出默认绑定与具名别名：

```tsx
// card.tsx
export default function Card(props: { label: string }) { return <strong>{props.label}</strong>; }
// barrel.ts
export { default, default as NamedCard } from './card.tsx';
// island 模块（在其 JSX 内使用）
import Card from '../components/barrel.ts';
import { NamedCard as AliasCard } from '../components/barrel.ts';
// <Card label='Default' /><AliasCard label='Named' />
```

这里是 island 的静态配方绑定；服务端函数页有自己的准入规则，不能假设所有 barrel 形式在那里都可用。

**自身状态。** 配方子组件可以声明自己的 `signal`、`computed`、`local` 快照与 `ref` 句柄资源，以及让这些状态可被观察的客户端 DOM 写入通道（`onClick` 一类事件属性、`ref={handle}`）。子组件没有 shell 实例，调用方也不会传入 bindings 记录，因此每个资源都在子组件自己的 mount/claim 体开头**按投射创建一次**、并在其 SSR 生产者中按每次渲染创建一次——这与已有的 setup 本地快照在非保留子组件中“只求值一次”的位置相同——其追踪槽在父组件创建的投射 scope 上订阅。因此更新只重渲染子组件自己的槽，父组件的 `dispose` 会连同自身订阅一起释放子组件的订阅。claim 用*同一*初始化表达式重新创建状态，所以值无法在服务端复现的初始化式（`Math.random()`、`Date.now()`、零参数的 `new Date()`/`Date()` 调用）会以 `OEIR_GENERATED_ELEMENT_RECIPE_COMPONENT_NONDETERMINISTIC` 拒绝——渲染字节与被 claim 的状态必须描述同一个值。这一形态**不新增 setup 成员**：冻结条目仍是四成员 ABI v1 对象，父组件侧不变（一条静态导入、原有的 `{ bindings, propDeps }` 子 host 记录）。父 props 更新仍通过既有的逐读 getter/`propDeps` 通道刷新子组件的 props 槽，与子组件自身状态相互独立。`context`/`host` 资源、生命周期内置调用、条件、列表与可复用 JSX 值仍在本片之外，预编译包生产者继续沿用对自身状态的拒绝。

**在 dev 中编辑共享子组件。** 子模块编辑会重新推导宿主的配方图。当编辑改变了推导出的事实（例如被引用的导出消失）时，所有基于旧事实编译的消费者岛与配方模块会在两个 dev 环境里失效，页面以编译器带编码、带创作位置的诊断失败关闭，直到编辑被还原——不会保留过期导入，也不需要重启。当编辑没有改变事实时，子模块会被重新编译并走有界的整页刷新路径，消费者岛用新的子组件字节重新渲染，服务端与客户端模块图保持一致（不会出现 claim 不匹配）。热更新形状比较用与 transform 相同的承认事实编译该模块（`props.children`、配方解析器与自身状态），所以产物文本未变化的编辑会保留普通 Vite HMR，而不是强制刷新。

`props.children` 是**调用方拥有**的值。父组件的 JSX children 被下降为一个 mount 配方；子组件在每个 `{props.children}` 投射点插入它、原地接管服务端字节（节点身份与内联 JSX children 相同），父组件的所有权树在销毁时释放子组件拥有的范围。SSR 把父组件生成的 children 渲染函数同步渲染进子组件字节，投射内容内部的更新是 children 配方体自己的订阅工作。该通道走普通的 `props.children` 槽：冻结条目仍然是四成员 ABI v1 对象，`ssr(props, host)` 签名不变，不引入第三个阶段参数。children 属性值（`children={…}`）不是投射通道，会被拒绝。

```tsx
import { defineIslandConfig } from '@openelement/router';
import './my-counter.tsx';

/** 同模块的子组件：就声明在这里，因此本范式能读到它的 props 形状。 */
function ChildCard(props: { label: string }) {
  return <b class='child'>{props.label}</b>;
}

export const openElement = defineIslandConfig({ tag: 'my-dashboard', properties: { label: { default: '' } } });

export default function MyDashboard(props: { label: string }) {
  return (
    <section>
      <ChildCard label={props.label} />
      <my-counter count={3}></my-counter>
    </section>
  );
}
```

```text
// child-card.tsx —— 子模块：一个**具名**函数组件导出，没有元素类。
// 编译器为它发出冻结的配方条目。
export function ChildCard(props) { return <p class="card">{props.label}</p>; }
export default ChildCard;

// 承认：对该导出的具名导入。岛模块发出**一条**静态 import，并调用条目的
// mount/claim/SSR 阶段函数。
import { ChildCard } from './child-card.tsx';
export default function MyDashboard() { return <div><ChildCard label="x" /></div>; }

// 子模块有默认组件导出时，也承认默认导入：
import ChildCard from './child-card.tsx';
export default function MyDashboard() { return <div><ChildCard label="x" /></div>; }
```

```tsx
// app/islands/customer-form.tsx —— 一个带 JSX children 的跨模块子组件
import { defineIslandConfig } from '@openelement/router';
import { CustomerFields } from '../components/customer-fields.tsx';

export const openElement = defineIslandConfig({ tag: 'crm-customer-form', properties: { name: { default: '' } } });

export default function CustomerForm(props: { name: string }) {
  return (
    <CustomerFields label='Customer'>
      <input name='name' value={props.name} />
    </CustomerFields>
  );
}
```

```text
// app/components/customer-fields.tsx —— 子组件在创作位置投射 children 通道，
// 节点身份由调用方持有；该模块也可以组合另一个已承认的配方模块
// （它自己对该冻结条目的静态导入，图闭包会承认孙模块）。
import { FieldGroup } from './field-group.tsx';
export function CustomerFields(props: { label: string }) {
  return <fieldset class='fields'><FieldGroup label={props.label} />{props.children}</fieldset>;
}

// 父组件侧拒绝 —— OEIR_LEAF_MISSING_CHILDREN：子组件投射 props.children 但该
// 引用没有传入 JSX children。
// 配方子组件侧拒绝 —— OEIR_GENERATED_ELEMENT_RECIPE_COMPONENT_UNSUPPORTED：条件、
// 列表、自有响应式资源、可复用 JSX 值、同模块组件引用；预编译包组件不得投射
// children（冻结的包 ABI v1 没有调用方拥有的 children 通道）。
// 图事实拒绝 —— OEIR_GENERATED_ELEMENT_COMPONENT_MODULE_CYCLE 落在创作导入处；
// 目标是岛时 OEIR_GENERATED_ELEMENT_MODULE_ROLE_CONFLICT。
```

## `innerHTML` 不在本范式内

生成元素范式没有 `innerHTML` sink。`trustedHtml` 能力契约本是类创作的机制，函数前端则直接拒绝这个 sink，而不是发出一条更弱的信任规则。必须注入第一方标记的组件属于服务端函数页面范式——那一个范式确实承认这个 sink。

```tsx
// app/routes/post.tsx —— 服务端函数页面，承认 innerHTML 的唯一形态
import { definePage } from '@openelement/router';
import { type TrustedHtml } from '@openelement/element';

export function PostPage(props: { title: string; html: TrustedHtml }) {
  return (
    <main>
      <h1>{props.title}</h1>
      {/* post.html 是本仓库里撰写的 markdown —— 信任决定做在
          值被产出的地方，而不是在 sink 上。 */}
      <article class='post-body' innerHTML={props.html} trustedHtml></article>
    </main>
  );
}

export default definePage(PostPage, { head: { title: 'Post' } });
```

```text
// 在生成组件里被拒绝 —— OEC9044，那里的 sink 不被承认
export default function MyArticle(props: { body: TrustedHtml }) {
  return <div innerHTML={props.body} trustedHtml></div>;
}
```

## 文本是一个表达式

文本位置承认一个表达式：属性读取、信号读取、方法调用、算术。编译器把它降级为一个跟踪槽位，于是它读取的值一变就刷新，而别的东西一概不刷新。请让这个表达式既便宜又处处有定义——它在它所读之物每次更新时都会运行，而且它不能抛出，因为更新阶段写入中的抛出会逃逸到 `onError`。

```tsx
import { signal } from '@openelement/element';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: 'my-total', properties: { label: { default: '' }, price: { default: 0 } } });

export default function MyTotal(props: { label: string; price: number }) {
  const quantity = signal(1);
  return (
    <p>
      {props.label.trim()}: {props.price * quantity.value}
    </p>
  );
}
```

文本表达式创建一个响应式 slot，可独立于周围 DOM 更新。在不止一处使用的派生值仍然更适合做成 `computed`，好让派生只跑一次。

## 分支是 JSX、文本或 null

同一套条件分支语法服务于函数组件的每一个位置：子节点槽位 `{…}`、守卫分支（`if (…) return X;`）、`switch` 分支、简洁表达式主体（`const P = (props) => X;`）以及直线 `return`。分支是一个 JSX 元素、自闭合元素或 fragment；空（`null`、`undefined` 或 `false`）；或一个文本值——字符串字面量、数字、`true` 或文本读取（声明过的 prop、信号读取、局部值，或文本操作数的拼接与插值）。三元分支也可以是一个嵌套的条件或 `&&`，其自身分支遵循同一条规则。在 `a && b` 中，`a` 是测试，`b` 是 JSX 元素或空。其他任何分支——函数调用、对象字面量——会以 `OEC9042` 被拒绝。守卫以及 JSX 与文本混合的返回保留书写顺序；没有 JSX 结构的纯文本根仍不属于此元素范式。

```tsx
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: 'my-status', properties: { ready: { default: false } } });

export default function MyStatus(props: { ready: boolean }) {
  return (
    <div>
      {props.ready ? <b data-state='ready'>Ready</b> : <i data-state='waiting'>Waiting</i>}
    </div>
  );
}
```

```text
// 承认：每个分支都是文本值的子节点槽位条件是一个文本表达式
export default function MyStatus(props: { ready: boolean }) { return <div>{props.ready ? 'yes' : 'no'}</div>; }

```

```text
// 拒绝：取值为函数调用的分支 —— OEC9042
export default function MyStatus(props: { ready: boolean }) { return <div>{props.ready ? <b data-state='ready'>Ready</b> : String(props.ready)}</div>; }
```

## 处理器是函数

事件属性接收函数，例如 `onClick={props.on}` 或 `onClick={() => props.on()}`。写成 `onClick={props.on()}` 会在绑定时调用函数。原生事件的内联回调可以直接调用全局 `fetch`。在组件体内用 `function` 或 `const` 箭头函数声明的同步和异步处理器也可以调用它，前提是编译器能确认该函数仅用作原生事件监听器。此规则不适用于模块级处理器、setup 执行阶段或 SSR。

```tsx
import { signal } from '@openelement/element';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: 'my-toggle', properties: { enabled: { default: false } } });

export default function MyToggle(props: { enabled: boolean }) {
  const clicks = signal(0);

  const toggle = () => {
    clicks.value = clicks.value + 1;
  };

  return (
    <button type='button' onClick={toggle}>{props.enabled ? <b>on</b> : <i>off</i>}</button>
  );
}
```

键控列表中的原生元素可以使用 `onClick={row.handler}` 或内联回调。复用节点时，监听器保留，处理器随行数据更新。可以修改 `row.label` 等属性。为让多个处理器读到一致的值，编译器禁止给回调捕获的行参数、索引或行内局部变量重新赋值。行模板不支持 `ref`。自定义元素宿主和组件引用不支持事件与 `ref` 绑定。服务端函数页面不能绑定事件。

## 属性是字面量或受承认的通道

内置元素支持字面量以及 `attribute`、`boolean`、`property`、`class`、`event` 和 `ref` 六种动态通道。样式类使用 `class`。字符串和数字会转为文本，数组按顺序展开，对象则选出值为真的键并按键名排序。`null`、`undefined` 和 `false` 不产生类名。结果为空时，运行时会移除 `class` 属性。同一元素上，字面量 `class` 与动态或展开传入的 `class` 冲突会触发 `OEC9042`。`style` 仅支持字面量。

在 Alpha19 中，JSX 展开只有在 JSX 位置的键集静态可确定时才被承认：组件的类型化 props 记录（`<input {...props} />`），或组件内 `const attrs = { … }` 对象字面量（`<input {...attrs} />`）。展开会按源码顺序降级为逐通道的显式写入，因此 SSR、认领与更新走与显式写法完全相同的逐属性规则；后面的显式属性（或展开键）覆盖前面同名的条目——写在 `name="fixed"` 之前的展开不会赢，写在它之后则会。属性值保留各自的通道移除规则（`undefined`/`null` 的展开成员移除该属性；布尔成员保持 presence 语义，绝不渲染 `"false"`），`class` 沿用上面的值形态规则，函数值的展开成员与显式 event 通道一样安装处理器（不产生 SSR 字节）。其余情况以既有编码拒绝：键集不可证明的内置元素展开来源（调用、导入对象、解构后的 props 成员、rest/命名空间成员）、计算属性/方法/嵌套展开的成员，以及保留的 `key`/`ref` 通道。

**Alpha20 预览 · 条件展开。** 编译器可以沿局部别名追踪属性。两个分支必须具有相同的键集。下面的 `attrs` 在 setup 时确定，后写的 `title` 始终覆盖展开值。通过别名修改对象会触发 `OEC9042`。

```tsx
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'proof-spread',
  root: 'shadow',
  hydrate: 'load',
  properties: { active: { default: true } },
});

export default function Proof(props: { active: boolean }) {
  const base = { title: 'first', id: 'one' };
  const alias = base;
  const attrs = props.active ? alias : { title: 'other', id: 'two' };
  return <p {...attrs} title="last">ok</p>;
}
```

- `{...attrs}`（setup 对象字面量）是 setup 快照：之后成员值变化不会重写该属性；需要实时值请使用类型化 `props` 记录。
- island/page root 的 `properties` 键必须是标识符，因此连字符属性（如 `aria-describedby`）不能声明为 island prop；响应式 aria 转发请使用 shared recipe child（带引号的类型成员 + props 展开）或既有显式属性通道。

```tsx
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'my-link',
  properties: { href: { default: '/' }, active: { default: false } },
});

export default function MyLink(props: { href: string; active: boolean }) {
  return (
    // 响应式 class 通道：本例只需要字符串。
    // 数组（`[props.tone, props.active && 'is-active']`）与记录
    // （`{ link: true, 'link-active': props.active }`）都是受承认的值形态。
    <a class={props.active ? 'link link-active' : 'link'} title={`See ${props.href}`}
       href={props.href} data-active={props.active}>
      Docs
    </a>
  );
}
```

```text
// 承认：带类型的 props 展开具有静态已知的键
export default function MyLink(props: { href: string }) { return <a {...props}>Docs</a>; }

// 拒绝：`style` 只取字面量——动态值在 leaf 切片之外，
// OEIR_LEAF_UNSUPPORTED_ATTRIBUTE
export default function MyLink(props: { color: string }) {
  return <a style={props.color}>Docs</a>;
}

// 拒绝：每个元素只有一个 class 值——同一元素上字面量 class 与动态 class
// 并存会产生歧义，OEC9042
export default function MyLink(props: { active: boolean }) {
  return <a class='link' class={props.active ? 'link-active' : undefined}>Docs</a>;
}
```

```text
// 拒绝：展开需要静态可确定的键集——未标注类型的 props 参数、调用、导入对象或
// 解构成员都是 OEC9042
export default function MyLink(props) { return <a {...props}>Docs</a>; }

// 承认：静态解析的组件可以接收 props 展开
export default function MyLink(props) { return <Child {...props} />; }
```

## 生命周期是根 setup 里的内置调用

从 `@openelement/element` 导入生命周期内置函数，并在组件正文顶层调用。编译器会将这些调用降级到保留的实例工厂。每次连接时，`onConnect` 在生成的正文挂载新 DOM 或认领服务端标记之前运行，其返回的清理函数在断开时运行。`onDispose` 在保留的实例销毁时运行。编译器接纳保留的无宿主组件正文中的嵌套 hook，缺少保留所有者的 hook 会报 `OEIR_LEAF_INVALID_ARTIFACT`。

```tsx
import { onConnect, onDispose, useHost } from '@openelement/element';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: 'my-probe', root: 'shadow', hydrate: 'visible', ssr: true });

export default function MyProbe() {
  // 宿主元素本身取代了类范式的 `this`。
  const host = useHost();

  onConnect((env) => {
    host.setAttribute('data-ready', '1');
    // 断开时，每次连接的信号先中止，再运行该次连接的清理函数。
    env.signal.addEventListener('abort', () => host.removeAttribute('data-ready'));
  });

  onDispose(() => {
    host.removeAttribute('data-ready');
  });

  return <span class='probe'>probe</span>;
}
```

`onPropertyChange(cb)` 在已声明属性提交新值后运行，`onError(cb)` 处理该元素的错误。通过 setup 绑定（`const host = useHost()`）读取所属元素。若要在回调中访问 DOM 节点，请将 `ref()` 句柄传给该节点的 JSX `ref` 属性。节点附着时设置 `current`，分离时清空。在回调中读取 `current` 不会建立响应式订阅。

```tsx
import { onPropertyChange, ref } from '@openelement/element';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: 'my-field', properties: { value: { default: '' } } });

export default function MyField(props: { value: string }) {
  const input = ref<HTMLInputElement>();

  onPropertyChange((event) => {
    // `name` 与 `value` 就是被提交的那一行——类范式写成属性 setter 的
    // 那条变更通道。
    if (event.name === 'value' && input.current) input.current.value = String(event.value);
  });

  return <input ref={input} value={props.value} />;
}
```

### 错误边界是元素作用域的

`onError(cb)` 是**一个生成元素**面向作者的边界。当某个值逃出该元素自己的工作范围时它运行：连接/认领过程（挂载、认领、setup 与 `onConnect` 重放），或一次更新阶段的写入（一次跟踪槽位刷新，或编译正文内派发的一次 DOM 事件处理器）。各个生成元素分别处理自身的错误。

```tsx
import { onError } from '@openelement/element';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({ tag: 'my-widget', hydrate: 'idle', ssr: true });

export default function MyWidget() {
  onError((env) => {
    // `env.error` 就是被抛出的那个值本身，从不包装；一个自己抛出的
    // 处理器会取代它，成为最终浮出的那个错误。
    env.host.setAttribute('data-failed', '1');
  });

  return <p>widget</p>;
}
```

会捕获的处理器只改变错误是否逃逸。连接阶段的失败仍然让元素停在它定义好的失败后状态（没有投影、没有监听器），之后的重连会从头重试；更新阶段的失败保留已经写下的 DOM，订阅依然存活。没有注册处理器时，抛出原样浮出。该回调由客户端所有：它被擦进编译模块，在服务端渲染期间从不运行。

## 页面是服务端函数

对页面而言，路由模块自己声明组件，再用 `definePage` 把它包起来。这个函数从本模块导出、以标识符传入，并由服务端函数范式降级为一个生成式 HTML 构造器——因此它在构造上就是纯服务端的，不发布任何组件状态。这正是 light root 页面使用的形态，因为 light 生成组件没有可作为页面根的 DSD 宿主生成器。

```tsx
// app/routes/about.tsx
import { definePage } from '@openelement/router';

export const loader = async () => ({ title: 'About' });

export function AboutPage(props: { title: string }) {
  return (
    <main>
      <h1>{props.title}</h1>
    </main>
  );
}

export default definePage(AboutPage, { head: { title: 'About' } });
```

参数可命名为 `p`、`props` 等受支持的标识符。请避开辅助函数保留名 `__h`、`__t` 和 `__ssr`。以 `p` 为参数时，`{p.claim ? <form title={p.title}>{p.label}</form> : null}` 只在条件成立时渲染表单。服务端分别按属性和文本的规则转义标题与标签。`null` 分支不输出标记。

服务端页面的 JSX 子节点可以用嵌套三元表达式选择元素或 `null`。例如在 `{p.hidden ? null : p.closed ? <b>Closed</b> : <i>Open</i>}` 中，若 `p.hidden` 为真，服务端不会读取 `p.closed`。

带 key 的列表可以组合当前行的字段和字面量，结果按文本转义。例如 `{p.rows.map(row => <li key={row.id}>{row.channel + ' · ' + (row.status ?? 'Unknown')}</li>)}`。行内文本支持 `+`、`??`、`===`、`!==` 和三元表达式。若文案依赖外部变量或函数调用，请在渲染前算好并放入行数据。

映射函数仍需返回带 key 的根元素。根元素内可以用三元表达式选择元素、转义文本或 `null`，例如 `{row.href ? <a href={row.href}>{row.title}</a> : row.hidden ? null : <span>{row.title}</span>}`。只执行选中的分支。条件与行内文本遵循相同的表达式规则，动态属性需直接绑定当前行的字段。

```ts
// 描述符是数据，不是标记：head、renderIntent、props 与 error 就是
// 全部表面——没有 render() 字段。
export default definePage(AboutPage, {
  head: { title: 'Hello — my-app' },
});
```

```text
// 承认：return 之前的局部值
export function AboutPage(props: { title: string }) { const t = props.title + '!'; return <main>{t}</main>; }

// 拒绝：事件处理器是纯客户端构造——交互性属于
// island 模块（OEC9031）
export function AboutPage() { return <button onClick={() => {}}>x</button>; }

// 承认：Child 从其服务端组件模块静态导入
import Child from '../components/child.tsx';
export function AboutPage() { return <main><Child /></main>; }
```

异步服务端组件可以对完整的 JSX 文本子项或完整的嵌套服务端组件 prop 使用 await。属性、条件或局部初始化式中的 await 仍不支持。服务端组合需要准入的静态绑定；barrel 不会自动获得准入。

需要状态、处理器或生命周期的页面不是服务端函数页面：那是一个包着编译组件的路由模块，而那个组件如果必须在浏览器里运行，就是一个 island。[Islands 与 SSR](/zh/guide/islands-and-ssr) 说明了每种形态买到的交付契约。

## 另见

- [核心概念](/zh/guide/core-concepts)——这些法则降级到其上的元素与槽位模型。
- [错误处理](/zh/guide/error-handling)——上文各错误码及其契约的目录。
- [错误码](/zh/errors)——全部 `OEC9xxx` 诊断的生成参考表。

### 跨模块 children 与组合边界

本地候选支持跨更深的已承认配方图使用静态默认和具名绑定、别名与重导出。JSX children 仍由调用方持有；经 `props.children` 静态可证明的转发保留其所有权和清理。未知投射值与任意一等 JavaScript 组件值仍不支持。条件生命周期调用和键集未知的内置 DOM 展开仍以带源码位置的诊断失败。例如在独立示例的 `counter.tsx` 第 11 行添加 `if (count.value > 0) onConnect(() => {});` 可通过类型检查，但候选构建会在 `counter.tsx:11:24` 报 `OEC9042`：提前返回守卫分支必须是单个 JSX return。
