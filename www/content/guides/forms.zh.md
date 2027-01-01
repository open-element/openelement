---
title: '表单'
lede: '先写能原生提交的表单，再用 Form 增强它：action、fail、redirect 与无 JavaScript 下的同一套校验。'
---

## HTML 优先的表单生命周期

openElement 表单沿用浏览器原生提交流程，服务端在其上补上校验与 PRG：

1. GET 请求渲染包含 `<form method="post">` 和具名控件的完整 HTML。禁用 JavaScript 时，同一页面照样可读、可提交。
2. 浏览器发出原生 POST，把输入值作为 `formData` 提交（根据表单的 `enctype`，编码为 application/x-www-form-urlencoded、multipart/form-data 或 text/plain）。
3. 路由的 `action` 校验 `formData`。输入非法时返回 `fail(422, data)`，页面以 422 状态重新渲染，显示错误并回显用户输入；成功时返回 `redirect(location, 303)`，浏览器跟随 GET 到结果页（post/redirect/get）。
4. GET loader 渲染最终状态；刷新页面只会重复安全的 GET，不会再次提交写入。action 抛出的异常进入最近的 `_error.tsx`，以 500 结束。

### 零 JavaScript 的原生表单

页面导出 `action` 处理 POST。不做客户端增强时，模板就是普通的原生 `<form method="post">`：

```tsx
// app/routes/guestbook.tsx
import { fail, redirect } from '@openelement/router';
import type { ActionContext, LoaderContext, PageProps } from '@openelement/router';

export const render = 'dynamic';
export const head = { title: '留言' };

export function loader({ searchParams }: LoaderContext) {
  return { posted: searchParams.get('posted') ?? '' };
}

export function action({ formData }: ActionContext) {
  const note = String(formData.get('note') ?? '').trim();
  if (!note) return fail(422, { error: '请填写留言内容', note });
  return redirect(`/guestbook?posted=${encodeURIComponent(note)}`, 303);
}

export default function Guestbook({ data, actionData }: PageProps<typeof loader, typeof action>) {
  const error = actionData?.error;
  return (
    <main>
      <h1>留言</h1>
      <p>{data.posted ? `已保存：${data.posted}` : ''}</p>
      <form method="post">
        <label>
          内容
          <textarea
            name="note"
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? 'note-error' : undefined}
          >
            {actionData?.note ?? ''}
          </textarea>
        </label>
        <p id="note-error" role="alert">{error ?? ''}</p>
        <button type="submit">提交</button>
      </form>
    </main>
  );
}
```

需要进入 action 的控件必须有 `name`；由某个提交按钮触发表单时，该按钮自身的 `name`/`value` 也会包含在提交内容里（例如带 `intent` 的按钮）。控件直接提交时，multipart 编码、浏览器约束校验和浏览历史都由浏览器原生处理。

## 用 Form 做渐进增强

`Form` 是从 `@openelement/router` 导入的编译期变换：它输出原生 `<form>`，默认 `method="post"`，并带上增强标记（`data-open-enhance`），因此脚本加载前后是同一份标记：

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
  if (!note) return fail(422, { error: '请填写留言内容', note });
  return redirect(`/guestbook?posted=${encodeURIComponent(note)}`, 303);
}

export default function Guestbook({ data, actionData }: PageProps<typeof loader, typeof action>) {
  const error = actionData?.error;
  return (
    <main>
      <h1>留言</h1>
      <p>{data.posted ? `已保存：${data.posted}` : ''}</p>
      <Form method="post">
        <label>
          内容
          <textarea
            name="note"
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? 'note-error' : undefined}
          >
            {actionData?.note ?? ''}
          </textarea>
        </label>
        <p id="note-error" role="alert">{error ?? ''}</p>
        <button type="submit">提交</button>
      </Form>
    </main>
  );
}
```

`FormProps` 有六个字段：

| Prop | 类型 | 含义 |
| --- | --- | --- |
| `method` | `'get' \| 'post'` | 提交方法，省略时默认 `post`。 |
| `action` | `string` | 表单 action URL 或具名 action 选择器（例如 `?/save`）。 |
| `enctype` | `string` | 编码类型，例如 `multipart/form-data`。 |
| `enhance` | `boolean` | 默认开启。`enhance={false}` 不输出 `data-open-enhance`；真值表达式保留标记，假值表达式省略标记。 |
| `class` | `string` | 原生表单上的 class 属性。 |
| `children` | `unknown` | 表单控件与标记。 |

其他属性应放在原生控件上。没有经过构建插件编译就调用 `Form` 会抛出 [`OE_FORM_UNCOMPILED`](/zh/errors/#OE_FORM_UNCOMPILED)，因此路由模块必须由 Vite 插件处理。

脚本可用时，增强层只拦截符合条件的提交：

- 只拦截同源、最终提交元组为 POST、目标为空或 `_self`、编码为 `application/x-www-form-urlencoded` 或 `multipart/form-data` 的表单。跨域 action、`target="_blank"`、具名目标、非 POST 方法和 `text/plain` 都保持原生提交；提交按钮上的 `formaction`、`formmethod`、`formenctype`、`formtarget`、`formnovalidate` 覆盖表单属性，与浏览器算法一致。
- 它发送同样的 `FormData`（包含提交按钮的 name/value），带上 `x-openelement-action: enhance` 请求头，收到完整 HTML 响应后原地 morph 当前文档并更新地址栏。200 与 422 的 HTML 响应都会原地替换。
- 除了 Light DOM 表单，也会扫描开放 shadow root 里的表单（`submit` 事件并非所有引擎都会 composed，因此 shadow root 是单独监听的）。
- 收到 422 响应时，在 morph 前派发可取消的 `open:action-failure` 事件；网络失败时，在回退整页刷新前派发可取消的 `open:action-error` 事件；增强层就绪时派发 `open:enhance-ready`。
- 同一表单已有提交正在进行时，第二次提交会被忽略。非 200/422 HTML 响应或跨域重定向会改走正常的浏览器导航。

线上传输的请求体与原生路径一致：若有效 enctype 是 `multipart/form-data`，`FormData` 会原样交给 `fetch`；urlencoded 编码会保留换行规范化与字段顺序。两条路径进入同一个 `action`，所以不要写只对其中一条路径有效的校验。

## 用 fail() 校验与无障碍错误标记

客户端的 `required`、`min` 等属性只是便利，服务端必须重新校验。校验失败时返回 `fail(422, data)`，data 中放错误信息与用户刚提交的原始值。因为同一个页面组件会以 422 状态重新渲染，必须显式回显：

- `<input>` 上写 `value={actionData?.note ?? ''}`。
- `<textarea>` 用 `{actionData?.note ?? ''}` 作为 children。
- `<select>` 的选项与复选框/单选框状态使用提交上来的值（例如 `checked={actionData?.subscribe === 'on'}`），否则新响应会重置为默认值。

错误信息不仅要可见，还要能被辅助技术理解：

```tsx
const error = actionData?.error;

<label>
  Note
  <input
    name="note"
    value={actionData?.note ?? ''}
    aria-invalid={error ? 'true' : undefined}
    aria-describedby={error ? 'note-error' : undefined}
  />
</label>
<p id="note-error" role="alert" aria-live="polite">{error ?? ''}</p>
```

- 每个控件都要通过 `<label>` 关联（包裹或 `htmlFor`/`id`）。
- 无效字段上设置 `aria-invalid="true"`，并让 `aria-describedby` 指向错误元素的 id。
- 错误文本放在 DOM 中已存在的节点里（例如初始为空的 `<p id="note-error" role="alert">`，失败时填入内容），这样重新渲染后消息会被播报。`role="alert"` 本身隐含 live region；如果错误是在输入或增强替换后出现，也可以使用 `aria-live="polite"`。
- `fail(status, data)` 的状态必须是 4xx，超出 `400`–`499` 会抛出 `INVALID_FAIL_STATUS`。`PageProps<typeof loader, typeof action>` 会从 action 的失败 payload 推导 `actionData`，不需要断言；失败数据结构较宽时，声明专门的接口并在 `fail()` 调用处用 `satisfies` 约束。

## 用 redirect(location, 303) 做 PRG

成功的 POST 不能让浏览器停在可重复提交的响应上。返回（或抛出）`redirect` 指向结果地址：

```ts
return redirect(`/guestbook?posted=${encodeURIComponent(note)}`, 303);
```

POST action 中所有允许的 3xx 状态（`301`、`302`、`303`、`307`、`308`）都会统一变成 `303`（post/redirect/get）；显式写 `303` 能表达意图。目标必须是以单个 `/` 开头的根相对路径（不能是 `//host` 或 `/\host`）或绝对的 `http`/`https` URL；控制字符以及 `javascript:`、`data:` 等其他协议一律拒绝。目标来自用户输入时，请在业务代码里做白名单校验，避免开放重定向。

如果 action 返回普通数据而不是 `fail()` 或 `redirect()`，框架把它当成成功，并对当前路径去掉 `?/name` 标记（保留其他查询参数）后返回 `303`；返回的数据本身不会渲染。需要把结果放在别的 URL 或查询串时，请显式 `redirect()`。需要设置 cookie 或其他响应头时，写入 action 上下文的 `responseHeaders` 通道。

## 具名 action 与多按钮

同一页面可以用 `actions` 对象暴露多个动作。表单的 `action="?/name"` 或提交按钮上的 `formaction="?/name"` 选择同名函数；裸 POST（没有 `?/name`）选择 `action` 或 `actions.default`：

```tsx
// app/routes/guestbook.tsx
import { Form, fail, redirect } from '@openelement/router';
import type { ActionContext, LoaderContext, PageProps } from '@openelement/router';

export const render = 'dynamic';
export const head = { title: '留言' };

export function loader({ searchParams }: LoaderContext) {
  return { posted: searchParams.get('posted') ?? '' };
}

export const actions = {
  save({ formData }: ActionContext) {
    const note = String(formData.get('note') ?? '').trim();
    if (!note) return fail(422, { error: '请填写内容', note });
    return redirect(`/guestbook?posted=${encodeURIComponent(note)}`, 303);
  },
  clear() {
    return redirect('/guestbook', 303);
  },
};

export default function Guestbook({
  data,
  actionData,
}: PageProps<typeof loader, typeof actions>) {
  const error =
    actionData && typeof actionData === 'object' && 'error' in actionData
      ? String(actionData.error)
      : undefined;
  const note =
    actionData && typeof actionData === 'object' && 'note' in actionData
      ? String(actionData.note)
      : '';
  return (
    <main>
      <p>{data.posted ? `已保存：${data.posted}` : ''}</p>
      <Form method="post" action="?/save">
        <label>
          内容
          <input
            name="note"
            value={note}
            aria-invalid={error ? 'true' : undefined}
            aria-describedby={error ? 'note-error' : undefined}
          />
        </label>
        <p id="note-error" role="alert">{error ?? ''}</p>
        <button type="submit">提交</button>
        <button type="submit" formaction="?/clear">清空</button>
      </Form>
    </main>
  );
}
```

- `action` 与 `actions` 不能同时导出（[`OE-ROUTE-002`](/zh/errors/#OE-ROUTE-002)）。
- `?/name` 从查询串里第一个以 `/` 开头的参数键读取，参数值被忽略，因此普通查询参数可以排在它前面。成功 action 如果回退到当前 URL 作为 PRG 目标（返回普通数据而不是显式 `redirect()`），框架会去掉 `?/name` 标记并保留其他查询参数；显式 `redirect()` 会原样使用自己的目标。未知 action 返回 404（fetch 通道是 `application/problem+json`，原生通道是状态页）。
- 字面量 `<Form action="?/save">` 会在构建时核对 `actions` 是否声明了 `save`，缺失时直接报 [`OE-ROUTE-004`](/zh/errors/#OE-ROUTE-004)；动态拼出的 `?/name` 在请求时检查。
- `PageProps<typeof loader, typeof actions>` 会把 `actionData` 推导为各具名 action 失败 payload 的联合类型，所以示例先收窄再读取 `error` 与 `note`。

## Multipart 上传

表单包含文件输入时，设置 `enctype="multipart/form-data"`：

```tsx
<Form method="post" enctype="multipart/form-data">
  <label>
    附件
    <input type="file" name="attachment" accept="application/pdf" />
  </label>
  <button type="submit">上传</button>
</Form>
```

action 从 `formData` 里拿到 `File`：

```ts
export async function action({ formData }: ActionContext) {
  const attachment = formData.get('attachment');
  if (!(attachment instanceof File) || attachment.size === 0) {
    return fail(422, { error: '请选择文件' });
  }
  if (attachment.size > 2 * 1024 * 1024) {
    return fail(422, { error: '文件不能超过 2 MiB' });
  }
  const bytes = new Uint8Array(await attachment.arrayBuffer());
  // 存储或检查字节内容；不要相信客户端提供的文件名或类型。
  return redirect(`/uploads?saved=${bytes.byteLength}`, 303);
}
```

- 原生与增强提交都会保留 multipart 编码。增强路径把 `FormData` 原样交给 `fetch`，由 `fetch` 自动设置 boundary，不要手动设置 `Content-Type`。
- 页面 action 的 POST 请求体上限是 10 MiB。超出时返回 `413`（`Payload Too Large`）：原生表单通道是纯文本，JSON/fetch 通道是 `application/problem+json`。更大的上传应放在带明确限制和流式/校验处理的 API 路由里，而不是页面 action。
- 服务端必须校验文件类型与大小，自行生成存储键，并处理写入中断。CSRF 对 multipart 上传同样生效。

## 表单关联自定义元素

编译组件调用 `useFormInternals()` 后会自动成为表单关联自定义元素：

```tsx
// app/components/quantity-stepper.tsx
import { signal, useFormInternals } from '@openelement/element';

export default function QuantityStepper() {
  const internals = useFormInternals();
  const quantity = signal(1);
  const update = (next: number) => {
    quantity.value = next;
    internals.setFormValue(String(next));
    if (next < 1) internals.setValidity({ rangeUnderflow: true }, '请选择 1 个或更多');
    else internals.setValidity({});
  };

  return (
    <template shadowrootmode="open">
      <button type="button" aria-label="减少数量" onClick={() => update(quantity.value - 1)}>−</button>
      <output aria-live="polite">{quantity.value}</output>
      <button type="button" aria-label="增加数量" onClick={() => update(quantity.value + 1)}>+</button>
    </template>
  );
}
```

`const internals = useFormInternals()` 返回平台 `ElementInternals`，并自动为生成的自定义元素输出 `static formAssociated = true`，无需额外包装声明。调用 `internals.setFormValue(...)` 参与表单提交，调用 `internals.setValidity(...)` 暴露约束校验状态。依赖 `ElementInternals` 的控件在脚本加载前无法关联表单，因此表单必须在禁用 JavaScript 时也能可靠提交时，请把 `<form>` 和原生输入留在 Light DOM；参见[组件](/zh/core/components/)与[样式与 DSD](/zh/guides/styling/)。`<Form>` 增强层会扫描开放的 shadow root，因此开放 shadow 组件里的 `<Form>` 同样会被增强，同时原生提交始终是回退路径。

## 静态托管与 CSRF

GET 可以静态生成，POST 始终需要服务端。带 action 的页面在构建时仍会输出静态 HTML，同时生成 `dist/server/index.js`；部署时必须带上这个请求时入口。纯静态托管只上传 `dist-public/`，无法处理提交。若表单需要跨页保留状态，用请求时页面（`render = 'dynamic'`）或读取 cookie 的 loader。

CSRF 不需要隐藏字段。Router 默认对所有非 GET/HEAD/OPTIONS 的页面 action 做同源检查：校验 `Origin`，缺失时回退到 `Sec-Fetch-Site` 与 `Referer`，均无法证明同源就返回 403。浏览器表单（原生或增强）都会发送检查所需的请求头；`curl` 或服务端测试等脚本客户端需要带上同源 `Origin` 头、`Sec-Fetch-Site: same-origin`，或使用路由豁免。跨域合作方需要加入可信来源时，在 `openElement({ csrf: { allowedOrigins: ['https://partner.example'] } })` 中配置；格式错误的条目会以 [`OE_CSRF_INVALID_ALLOWED_ORIGIN`](/zh/errors/#OE_CSRF_INVALID_ALLOWED_ORIGIN) 失败。`csrf: false` 与 `OPEN_ELEMENT_DISABLE_CSRF=1` 是显式的写保护豁免，只有在应用自己在每个写入口校验凭据时才应使用。框架选项只有一处归属：`vite.config.ts` 里同一次 `openElement({ ... })` 调用。代理、来源与豁免细节见[安全](/zh/guides/security/)。

## 测试表单

在浏览器里至少覆盖四条路径，再做一次生产验证：

1. 关闭 JavaScript 提交失败，确认状态 422、错误与字段关联可见，且输入值被保留。
2. 关闭 JavaScript 提交成功，确认 303 后落到结果的 GET 页面，刷新不会重复提交。
3. 开启 JavaScript 重复上述两步，确认地址与内容原地更新，错误仍能被播报。
4. 用开发工具删除 `name` 或改坏数值，确认服务端仍然拒绝。
5. 运行 `npm run build && npm start`，在生产构建上再走一遍；静态预览与请求时 POST 路径不同，并确认 `dist/server/index.js` 与 `dist-public/` 一起部署。

[教程](/zh/start/tutorial/)完整走了一遍这套表单流程，[CLI、配置与测试](/zh/guides/cli-and-config/)给出了页面、action 与禁用 JavaScript 检查的可运行测试模式。来源策略见[安全](/zh/guides/security/)，技术取舍与常见疑问见[对比](/zh/guides/compare/)与 [FAQ](/zh/guides/faq/)，全部诊断见[错误代码](/zh/errors/)。
