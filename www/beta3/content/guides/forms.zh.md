---
title: '表单'
lede: '先写能原生提交的表单，再用 Form 增强它：action、fail、redirect 与无 JavaScript 下的同一套校验。'
---

## 原生表单是起点

表单在 JavaScript 加载前就应该可用。页面导出 `action` 处理 POST，模板里用 `<Form>` 输出原生 `<form>`，并默认带上增强标记：

```tsx
// app/routes/guestbook.tsx
import { Form, fail, redirect } from '@openelement/router';
import type { ActionContext, LoaderContext, PageProps } from '@openelement/router';

export const render = 'dynamic';
export const head = { title: '留言' };

export function loader({ searchParams }: LoaderContext) {
  return { posted: searchParams.get('posted') ?? '' };
}

export function action({ formData }: ActionContext) {
  const note = String(formData.get('note') ?? '').trim();
  if (!note) {
    return fail(422, { error: '请填写留言内容', note });
  }
  return redirect(`/guestbook?posted=${encodeURIComponent(note)}`);
}

export default function Guestbook({ data, actionData }: PageProps<typeof loader, typeof action>) {
  return (
    <main>
      <h1>留言</h1>
      <p>{data.posted ? `已保存：${data.posted}` : ''}</p>
      <Form method="post">
        <label>内容 <textarea name="note">{actionData?.note ?? ''}</textarea></label>
        <p role="alert">{actionData ? actionData.error : ''}</p>
        <button type="submit">提交</button>
      </Form>
    </main>
  );
}
```

`Form` 只做少量转换：它变成原生 `<form>`，默认 `method="post"`；`method`、`action`、`enctype` 和 `class` 传给表单属性，`enhance` 控制是否输出内部的增强标记。它必须由构建插件编译；在浏览器里直接调用未编译的 `Form` 会抛出 `OE_FORM_UNCOMPILED`。

## action 的三种结果

服务端用返回值的形状区分结果：

- 返回普通数据：表示成功。但成功返回值不会渲染到页面，服务端统一以 303 做 PRG 跳转，所以请用 `redirect()` 明确目标，不要依赖返回数据。
- 返回 `fail(status, data)`：表示校验失败。`status` 必须是 4xx，页面以该状态重新渲染，`data` 进入 `actionData`，适合放错误信息和用户刚提交的值。
- 返回或抛出 `redirect(location, status?)`：跳到安全的目标地址。loader 保留指定状态，POST action 中的 3xx 会统一转成 303。

`action` 与 `actions` 不能同时导出（`OE-ROUTE-002`）。`fail` 的状态不在 400–499 之间会抛 `INVALID_FAIL_STATUS`；普通异常进入最近的 `_error.tsx`，以 500 结束。需要设置响应头时，用 action 上下文里的 `responseHeaders`，不要直接改返回对象。

## 校验与回显

客户端属性如 `required` 和 `min` 只是便利，服务端必须重新校验。失败响应的页面由同一组件重新渲染，所以 textarea 用 children、input 用 `value={actionData?.note ?? ''}` 把用户输入带回控件；不写这一句，浏览器会用字段默认值重置表单。

`PageProps<typeof loader, typeof action>` 会从 action 的返回值推导 `actionData`。如果 action 返回 `fail | Response`，`actionData` 只包含失败数据的类型，不需要手写断言；如果不想把失败数据建模得很宽，可以为 action 声明一个专门的数据接口，并在 `fail()` 处使用 `satisfies`。

## 具名 action 与多按钮

同一页面可以用 `actions` 对象暴露多个动作。表单的 `action="?/name"` 或提交按钮上的 `formaction="?/name"` 选择同名函数；裸 POST（没有 `?/name`）选择 `action` 或 `actions.default`：

```tsx
// 沿用上一节的 loader 与导入
import { Form, fail, redirect, type ActionContext, type PageProps } from '@openelement/router';

export const actions = {
  save({ formData }: ActionContext) {
    const note = String(formData.get('note') ?? '').trim();
    if (!note) return fail(422, { error: '请填写内容', note });
    return redirect(`/guestbook?posted=${encodeURIComponent(note)}`);
  },
  clear() {
    return redirect('/guestbook');
  },
};

export default function Guestbook({ data, actionData }: PageProps<typeof loader, typeof actions>) {
  return (
    <main>
      <p>{data.posted ? `已保存：${data.posted}` : ''}</p>
      <Form method="post" action="?/save">
        <input name="note" value={actionData?.note ?? ''} />
        <p role="alert">{actionData ? actionData.error : ''}</p>
        <button type="submit">提交</button>
        <button type="submit" formaction="?/clear">清空</button>
      </Form>
    </main>
  );
}
```

`<Form action="?/save">` 这种字面量选择器会在构建时核对 `actions` 是否真的声明了 `save`，缺失时直接报 `OE-ROUTE-004`。动态拼出的 `?/name` 在请求时检查，未知名称返回 404。`?/name` 取查询串里第一个以 `/` 开头的参数名（key）作为动作名，普通查询参数可以排在它前面；成功跳转时会移除这个标记，其余查询参数保留。

## 渐进增强、静态托管与 CSRF

`<Form>` 在 HTML 里仍是普通表单。脚本加载后，增强层会拦截提交、发送同样的 `FormData`、接收整页 HTML 并在原地替换内容与地址栏；脚本未加载时，浏览器直接 POST。两条路径进入同一个 action，所以不要写只在其中一条路径生效的校验。需要完全关闭增强时写 `<Form method="post" enhance={false}>`。

GET 可以静态生成，POST 始终需要服务端。带 action 的页面在构建时仍会输出静态 HTML，但部署时必须带上 `dist/server/`（或你自己的请求时入口）；纯静态托管只上传 `dist-public/`，无法处理提交。若表单需要跨页保留状态，用请求时页面（`render = 'dynamic'`）或读取 cookie 的 loader。

CSRF 不需要隐藏字段。Router 默认对所有非 GET/HEAD/OPTIONS 的页面 action 做同源检查：校验 `Origin`，缺失时回退到 `Sec-Fetch-Site` 与 `Referer`，均无法证明同源就返回 403。跨域合作方需要加入可信来源时，在 `openElement({ csrf: { allowedOrigins: ['https://partner.example'] } })` 中配置；框架选项只有一处归属：如果 `openelement.config.ts` 已设置 `head`、`tailwind` 等选项，请把它们并入同一次 `openElement()` 调用，或删除配置文件。代理与本地开发的细节见[安全](/zh/guides/security/)。

## 测试表单

在浏览器里至少覆盖四条路径：关闭 JavaScript 提交失败，确认状态 422、错误可见且输入值保留；关闭 JavaScript 提交成功，确认 303 后落到带结果的 GET 页面，刷新不会重复提交；开启 JavaScript 重复上述两步，确认地址和内容原地更新；用开发工具删除 `name` 或改坏数值，确认服务端仍然拒绝。生产构建后 (`npm run build && npm start`) 再跑一次，因为静态预览与请求时服务的 POST 路径不同。
