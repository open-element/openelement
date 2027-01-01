---
title: '教程'
lede: '从零完成一个报价应用：静态路由、动态 loader、原生表单、Form 增强与交互岛。'
---

这一篇会一步步建一个小报价应用。`/` 在构建时生成只读报价，并带一个可交互的估价器岛；`/edit` 每次请求时读取结果，用原生表单提交数量，再用 `<Form>` 给同一张表单加渐进增强。每一步在禁用 JavaScript 时都能工作，最后用 `npm run build && npm start` 做生产验证。

从起步项目开始（`npm create @openelement my-app`），然后按下面的步骤修改或新增文件。

## 准备共享计算与服务器组件

先写一个普通计算模块，供页面和测试共用：

```ts
// app/quote.ts
export const unitPrice = 25;
export function calculate(price: number, quantity: number): number {
  return price * quantity;
}
```

再写一个只在服务端使用的条款组件。它没有信号、响应式状态或事件处理，因此会被编译成纯 HTML，不向浏览器发送组件代码：

```tsx
// app/components/terms.tsx
export default function Terms(props: { product: string }) {
  return <section><h2>配送条款</h2><p>{props.product} 在五个工作日内发货。</p></section>;
}
```

这种组件可以直接在页面里默认导入，像普通本地函数一样组合。它不能带浏览器事件，也不需要声明标签。

## 第一步：带 loader 的静态路由

替换 `app/routes/index.tsx`。页面默认导出函数，`loader` 返回页面需要的数据，`PageProps<typeof loader>` 把 `data` 推导成对应类型：

```tsx
// app/routes/index.tsx
import type { PageProps } from '@openelement/router';
import Terms from '../components/terms.tsx';
import { calculate, unitPrice } from '../quote.ts';

export const head = { title: '只读报价' };

export function loader() {
  return { product: 'Notebook', price: unitPrice, quantity: 1 };
}

export default function QuotePage({ data }: PageProps<typeof loader>) {
  const total = calculate(data.price, data.quantity);
  return (
    <main>
      <h1>只读报价</h1>
      <p>{data.product}：单价 {data.price} 元，数量 {data.quantity}；合计 {total} 元</p>
      <Terms {...data} />
      <p><a href="/edit">编辑报价</a></p>
    </main>
  );
}
```

这个路由没有导出 `render`，因此默认是静态路由：构建时执行一次 `loader`，把 HTML 写入 `dist-public/`。浏览器请求 `/` 时不需要重新计算，也不加载页面脚本。数字和条款都在 HTML 里，禁用 JavaScript 刷新页面仍然完整。`loader` 也可以从 `LoaderContext` 读取请求信息；这里的只读页用不到，所以没有写参数，下一节的编辑页会用到。

## 第二步：动态路由、原生表单与 action

新建 `app/routes/edit.tsx`。它需要处理每次 POST 提交，并在成功后从查询串读取结果，因此导出 `render = 'dynamic'`。表单就是普通的原生 `<form method="post">`：

```tsx
// app/routes/edit.tsx
import { fail, redirect } from '@openelement/router';
import type { ActionContext, LoaderContext, PageProps } from '@openelement/router';
import Terms from '../components/terms.tsx';
import { calculate, unitPrice } from '../quote.ts';

export const render = 'dynamic';
export const head = { title: '编辑报价' };

export function loader({ searchParams }: LoaderContext) {
  const result = searchParams.get('total') ?? '';
  return { product: 'Notebook', price: unitPrice, result };
}

export function action({ formData }: ActionContext) {
  const raw = String(formData.get('quantity') ?? '');
  const quantity = Number(raw);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 3) {
    return fail(422, { error: '数量必须是 1 到 3 的整数', quantity: raw });
  }
  return redirect(`/edit?total=${calculate(unitPrice, quantity)}`, 303);
}

export default function EditQuote({ data, actionData }: PageProps<typeof loader, typeof action>) {
  const error = actionData?.error;
  return (
    <main>
      <h1>编辑报价</h1>
      <p>{data.product}：单价 {data.price} 元；服务器结果：{data.result || '尚未计算'}</p>
      <Terms {...data} />
      <form method="post">
        <label>
          数量（1–3）
          <input
            name="quantity"
            inputMode="numeric"
            value={actionData?.quantity ?? '1'}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? 'quantity-error' : undefined}
          />
        </label>
        <p id="quantity-error" role="alert">{error ?? ''}</p>
        <button type="submit">计算报价</button>
      </form>
    </main>
  );
}
```

这里有四件事各司其职：

- `loader` 在每次 GET 时执行，从 `searchParams` 读取上一次计算写入的 `total`。
- `action` 只处理 POST。数量非法时返回 `fail(422, { error, quantity })`；合法时返回 `redirect('/edit?total=…', 303)`，按 PRG（提交—重定向—读取）流程跳转。
- 页面收到 `PageProps<typeof loader, typeof action>`，因此 `data` 来自 loader，`actionData` 来自失败的 action。
- `value={actionData?.quantity ?? '1'}` 在失败重渲染时回显用户输入；`aria-invalid`、`aria-describedby` 和 `role="alert"` 让辅助技术知道哪个字段出错、错误内容是什么。

`fail()` 返回预期失败对象，不抛异常。`redirect()` 既可以返回也可以抛出。POST action 中的任何允许 3xx 状态都会统一按 PRG 变成 303，所以刷新页面不会重复提交；显式写 `303` 能直接表达这个意图。目标必须是以单个 `/` 开头的根相对路径或绝对的 http(s) URL；控制字符、以 `//` 开头的协议相对地址和其他协议一律拒绝。

### 不用 JavaScript 也能提交

禁用 JavaScript 后刷新 `/edit`，输入数量并提交。浏览器会发出真实的表单 POST，服务端返回 422 页面（带错误和刚提交的值）或 303 跳转到 `/edit?total=50`。整个过程没有脚本参与，返回的 HTML 依然完整。

## 第三步：用 Form 增强同一张表单

现在把原生 `<form>` 换成 `@openelement/router` 导出的 `Form`。服务端 action 完全不变，路由在导入 `fail`、`redirect` 的同时导入 `Form`：

```tsx
import { Form, fail, redirect } from '@openelement/router';
import type { ActionContext, LoaderContext, PageProps } from '@openelement/router';
import Terms from '../components/terms.tsx';
import { calculate, unitPrice } from '../quote.ts';

export const render = 'dynamic';
export const head = { title: '编辑报价' };

export function loader({ searchParams }: LoaderContext) {
  const result = searchParams.get('total') ?? '';
  return { product: 'Notebook', price: unitPrice, result };
}

export function action({ formData }: ActionContext) {
  const raw = String(formData.get('quantity') ?? '');
  const quantity = Number(raw);
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 3) {
    return fail(422, { error: '数量必须是 1 到 3 的整数', quantity: raw });
  }
  return redirect(`/edit?total=${calculate(unitPrice, quantity)}`, 303);
}

export default function EditQuote({ data, actionData }: PageProps<typeof loader, typeof action>) {
  const error = actionData?.error;
  return (
    <main>
      <h1>编辑报价</h1>
      <p>{data.product}：单价 {data.price} 元；服务器结果：{data.result || '尚未计算'}</p>
      <Terms {...data} />
      <Form method="post">
        <label>
          数量（1–3）
          <input
            name="quantity"
            inputMode="numeric"
            value={actionData?.quantity ?? '1'}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? 'quantity-error' : undefined}
          />
        </label>
        <p id="quantity-error" role="alert">{error ?? ''}</p>
        <button type="submit">计算报价</button>
      </Form>
    </main>
  );
}
```

`Form` 会被构建插件编译成原生 `<form>`，默认带 `method="post"` 和增强标记（`data-open-enhance`，除非设置 `enhance={false}`）。它的 props 是 `method`、`action`、`enctype`、`enhance`、`class` 和 `children`；在运行时直接调用未编译的 `Form` 会抛出 `OE_FORM_UNCOMPILED`。

脚本未加载时，它仍然是一张普通表单，走上面的原生路径。脚本启用后，增强层会拦截同源 POST，发送同样的 `FormData`（包括提交按钮的 name/value），收到完整的 422 或重定向后的 HTML，并在原地替换页面内容与更新地址栏。两条路径进入同一个 `action`，因此校验与跳转逻辑只需要维护一份。

## 第四步：添加带 signal、computed 与原生 DSD 的交互岛

再添加一个交互岛，让读者在提交表单前先本地试算数量。新建 `app/components/quote-estimator.css`：

```css
/* app/components/quote-estimator.css */
:host {
  display: block;
  margin-block: 1rem;
}

:host(:not(:defined)) button {
  display: none;
}

.estimator {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.75rem;
}

.total {
  font-variant-numeric: tabular-nums;
}
```

新建 `app/components/quote-estimator.tsx`：

```tsx
// app/components/quote-estimator.tsx
import { computed, signal } from '@openelement/element';
import './quote-estimator.css';

export default function QuoteEstimator({ price = 25 }: { price?: number }) {
  const quantity = signal(1);
  const total = computed(() => quantity.value * price);

  return (
    <template shadowrootmode="open">
      <section class="estimator" part="estimator" aria-label="报价估算">
        <button
          type="button"
          aria-label="减少数量"
          onClick={() => {
            quantity.value = Math.max(1, quantity.value - 1);
          }}
        >
          -
        </button>
        <output class="total" aria-live="polite">
          {quantity.value} × {price} = ${total.value}
        </output>
        <button
          type="button"
          aria-label="增加数量"
          onClick={() => {
            quantity.value = Math.min(9, quantity.value + 1);
          }}
        >
          +
        </button>
      </section>
    </template>
  );
}
```

在只读页面 `app/routes/index.tsx` 里加入这个组件：

```tsx
// app/routes/index.tsx
import type { PageProps } from '@openelement/router';
import QuoteEstimator from '../components/quote-estimator.tsx';
import Terms from '../components/terms.tsx';
import { calculate, unitPrice } from '../quote.ts';

export const head = { title: '只读报价' };

export function loader() {
  return { product: 'Notebook', price: unitPrice, quantity: 1 };
}

export default function QuotePage({ data }: PageProps<typeof loader>) {
  const total = calculate(data.price, data.quantity);
  return (
    <main>
      <h1>只读报价</h1>
      <p>{data.product}：单价 {data.price} 元，数量 {data.quantity}；合计 {total} 元</p>
      <Terms {...data} />
      <QuoteEstimator price={data.price} hydrate="idle" />
      <p><a href="/edit">编辑报价</a></p>
    </main>
  );
}
```

这个岛的工作方式：

- 零配置组件：`quote-estimator.tsx` 默认导出普通函数，并用 `import './quote-estimator.css'` 导入样式表。组件使用了 `signal`、`computed` 和 JSX 事件处理，编译器会把它归类为存活的 Custom Element；没有客户端状态的组件则保持纯服务端 HTML 与 `0 B` JavaScript。编译器会根据模块与组件名推导出确定性标签，`oe explain app/components/quote-estimator.tsx` 会打印实际标签、存活触发点、根模式、水合策略与字节数。页面通过普通的 JSX 导入渲染组件，不需要手写标签。
- `price = 25` 是带参数默认值的类型化 prop。TypeScript 基础类型 props（`string`、`number`、`boolean`）会自动推导为响应式 kebab-case 属性，不需要属性表。`signal(1)` 保存当前数量，`computed(() => quantity.value * price)` 派生总价。模板中的读取会被编译成独立更新点，点击按钮只更新输出，不会重建整个组件。
- 默认根模式是 Light DOM。把 `<template shadowrootmode="open">` 作为根 JSX 会让这个组件选择原生声明式 Shadow DOM：服务端把初始标记和导入的 `quote-estimator.css` 一起放进模板，浏览器在解析 HTML 时、任何交互岛脚本加载前就建立 shadow 树。该样式表只作用于这棵 shadow 树（Light DOM 组件上的普通 CSS 导入则进入文档样式表），所以 `:host` 会命中这个组件，`:host(:not(:defined))` 会在元素升级前隐藏按钮。
- 水合策略写在调用点：`hydrate="idle"` 等浏览器空闲时再激活；`hydrate` 默认是 `'load'`，还支持 `'visible'`（进入视口）和 `'only'`（仅浏览器渲染，不输出服务端标记）。交互岛接管已有服务端 DOM 并启用按钮，浏览器在脚本加载前就能画出初始的 `1 × 25 = $25`。
- 禁用 JavaScript 时，初始输出和样式仍然可读，按钮继续由 `:host(:not(:defined))` 隐藏。如果组件需要参与外层的原生 `<form>`，在组件内调用 `useFormInternals()`：编译器会自动发出 `static formAssociated = true`，并返回 `ElementInternals` 实例。

## 第五步：禁用 JavaScript 验证与生产构建

在开发服务器上按顺序检查：

1. 关闭 JavaScript 打开 `/`，确认报价数字、条款、链接以及估算器的初始输出都在 HTML 中并且有样式。
2. 保持 JavaScript 关闭，打开 `/edit`，输入 `2` 提交，确认浏览器跟随 303 跳转到 `/edit?total=50`，结果中显示 50。
3. 提交 `0` 或 `4`，确认返回 422、保留刚才输入的值，并显示错误信息。
4. 开启 JavaScript 重复 `/edit` 提交，确认 `<Form>` 原地更新页面与地址栏，错误出现且输入框被标记为无效。
5. 在 `/` 上开启 JavaScript 点击估算器按钮，确认总价更新，且服务端渲染的内容没有被空白渲染替换。

然后检查生产构建。POST 需要请求时入口，只有 `dist-public/` 不够：

```sh
npm run typecheck
npm run build
npm start
```

在 `npm start` 的地址上重复第 1–5 步。`npm run build` 会写出 `dist-public/`（静态 HTML、资源与预渲染页面）和 `dist/server/index.js`（请求时的 loader/action 处理器）。两者一起用 `npm start` 或你自己的 WinterCG 宿主部署；如果只把 `dist-public/` 上传到静态托管，`/edit` 的表单 POST 无法处理。

## 下一步

- 读[表单](/zh/guides/forms/)了解具名 action、多个提交按钮、上传、无障碍错误标记和 CSRF。
- 读[路由与数据](/zh/core/routing/)了解 `head` 函数、布局、API 路由、中间件和错误边界。
- 读[组件](/zh/core/components/)了解零配置组件、信号、生命周期钩子、上下文与插槽。
- 读[样式与 DSD](/zh/guides/styling/)了解文档样式、shadow 样式、首绘交付和暗色模式。
- 在[对比](/zh/guides/compare/)中查看 openElement 与 Astro、SvelteKit、Remix、Lit 的取舍。
- 常见问题见 [FAQ](/zh/guides/faq/)，构建或运行错误可在[错误代码](/zh/errors/)中查找。
- 准备上线时，按[部署与运行时](/zh/guides/deployment/)操作。
