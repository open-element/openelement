---
title: '教程'
lede: '从只读报价页到可校验的原生表单：在同一项目里体会静态预渲染、请求时渲染、loader、action 与渐进增强。'
---

这一篇会建一个小报价应用：`/` 在构建时生成只读报价；`/edit` 每次请求时读取结果，并用原生表单提交数量。表单在禁用 JavaScript 时照样能提交，脚本加载后则由 `<Form>` 在原页面内增强。

## 准备共享计算与服务器组件

先写一个普通计算模块，供页面和服务器共用：

```ts
// app/quote.ts
export const unitPrice = 25;
export function calculate(price: number, quantity: number): number {
  return price * quantity;
}
```

再写一个只在服务端使用的条款组件。它没有 `openElement` sidecar，也没有信号或事件处理，因此会被编译成纯 HTML，不向浏览器发送组件代码：

```tsx
// app/components/terms.tsx
export default function Terms(props: { product: string }) {
  return <section><h2>配送条款</h2><p>{props.product} 在五个工作日内发货。</p></section>;
}
```

这种组件可以直接在页面里默认导入，像普通本地函数一样组合。它不能带浏览器事件，也不需要声明标签。

## 只读报价页：loader 与 PageProps

新建 `app/routes/index.tsx`。页面默认导出函数，`loader` 返回页面需要的数据，`PageProps<typeof loader>` 把 `data` 推导成对应类型：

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

这个路由没有导出 `render`，因此默认是静态路由：构建时执行一次 `loader`，把 HTML 写入输出文件。浏览器请求 `/` 时不需要服务端重新计算，也不需要加载任何脚本或组件。数字和条款都在 HTML 里，禁用 JavaScript 刷新页面仍然完整。

`loader` 还可以从上下文读取请求信息。这里的只读页用不到，所以没有写参数；下一节的编辑页会用到 `LoaderContext`。

## 编辑页：请求时渲染与 action

新建 `app/routes/edit.tsx`。它需要处理每次提交，并在成功后重新读取查询串里的结果，因此导出 `render = 'dynamic'`：

```tsx
// app/routes/edit.tsx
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
  return redirect(`/edit?total=${calculate(unitPrice, quantity)}`);
}

export default function EditQuote({ data, actionData }: PageProps<typeof loader, typeof action>) {
  return (
    <main>
      <h1>编辑报价</h1>
      <p>{data.product}：单价 {data.price} 元；服务器结果：{data.result || '尚未计算'}</p>
      <Terms {...data} />
      <Form method="post">
        <label>数量（1–3）<input name="quantity" inputMode="numeric" value={actionData?.quantity ?? '1'} /></label>
        <p role="alert">{actionData ? actionData.error : ''}</p>
        <button type="submit">计算报价</button>
      </Form>
    </main>
  );
}
```

这里三件事各司其职：

- `loader` 在每次 GET 时执行，从 `searchParams` 读取上一次计算写入的 `total`。
- `action` 只处理 POST。数量非法时返回 `fail(422, { error, quantity })`，合法时返回 `redirect('/edit?total=…')`。
- 页面收到 `PageProps<typeof loader, typeof action>`，因此 `data` 来自 loader，`actionData` 来自失败的 action。

`Form` 需要从 `@openelement/router` 导入，并由构建插件编译。它会输出原生 `<form>`，默认 `method="post"`，同时带上增强标记；输入框用 `value={actionData?.quantity ?? '1'}` 回显，失败重渲染时用户刚输入的值不会丢。

## 表单的三种结果

| 提交情况 | 服务端响应 | 浏览器看到什么 |
| --- | --- | --- |
| 数量为空、非数字或超出 1–3 | `fail(422, …)`，以 422 重渲染页面 | 页面显示错误，输入框保留原值 |
| 数量合法 | `redirect(...)`，POST 被统一为 303 | 跳到 `/edit?total=50` 等 GET 地址，刷新不会重复提交 |
| 直接打开 `/edit` 或刷新结果页 | `loader` 返回 200 | 显示当前报价结果，不触发 action |

`redirect()` 可以 `return` 也可以 `throw`；在 POST action 中，任何允许的 3xx 状态都会按 PRG 语义转成 303。目标必须是以单个 `/` 开头的根相对路径或绝对的 http(s) URL；控制字符、以 `//` 开头的协议相对地址和其他协议一律拒绝。

### 不用 JavaScript 也能提交

禁用 JavaScript 后刷新 `/edit`，选择或输入数量再提交：浏览器会发出真实的表单 POST，服务端返回 422 页面或 303 跳转后的完整 HTML。没有任何脚本参与，页面依然可读、可提交。

启用 JavaScript 后，`<Form>` 会接管标记了增强的表单：它用 `fetch` 提交同样的 `FormData`，拿到完整 HTML 后在原页面内替换并更新地址栏，因此输入焦点和滚动位置更稳定。两条路径都走同一个 `action`，所以服务端校验和重定向逻辑只需维护一份。

## 验证与下一步

在开发服务器上按顺序检查：

1. 关闭 JavaScript 打开 `/`，确认报价数字、条款和链接都在 HTML 中。
2. 保持 JavaScript 关闭，在 `/edit` 输入 `2` 提交，确认地址变为 `/edit?total=50`，服务器结果显示 50。
3. 提交 `0` 或 `4`，确认页面返回 422 并保留刚才输入的值。
4. 开启 JavaScript 重复第 2、3 步，确认提交后页面没有整页刷新，错误提示只在表单附近更新。
5. 运行 `npm run build && npm start`，在生产预览里再走一遍；POST 需要 `dist/server/` 参与，只上传静态文件无法处理表单。

接下来可以读[表单](/zh/guides/forms/)了解具名 action、多个提交按钮和 CSRF 策略，读[安全](/zh/guides/security/)了解重定向目标与信任边界，或读[组件](/zh/core/components/)把计算和错误提示放进客户端交互岛。仓库里的 [quote 示例](https://github.com/open-element/openelement/tree/main/examples/quote) 与本教程共享报价、条款和 loader 结构，但把可编辑表单放进 `quote-editor` shadow 岛，并用重定向报告非法输入；本教程则使用 `<Form>`、`fail(422)` 和 `actionData`。[order-editor 示例](https://github.com/open-element/openelement/tree/main/examples/order-editor) 展示了带信号状态、上下文和插槽的交互组件如何与服务器渲染共存。
