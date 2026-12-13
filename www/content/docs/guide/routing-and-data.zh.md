---
title: '路由与数据'
lede: '用文件定义路由，为页面加载数据并处理表单提交。'
order: 40
---

## 文件路由

`app/routes/` 下的文件路径决定 URL。先确定页面内容要渲染在哪里，再选择页面类型。

- 要直接生成普通 HTML，在路由文件中导出**服务端函数页**，并将 `definePage(Component, descriptor?)` 作为默认导出。页面可以展示 loader 返回的数据，也可以嵌入交互式岛组件。
- 如果页面组件本身需要状态、事件处理或生命周期钩子，从 `app/components/` 等路由目录之外的位置导入组件，传给 `definePage`。这种组件页需要设置 `root: 'shadow'`，以便编译器为页面根元素生成声明式 Shadow DOM。

构建时会自动注册页面和岛组件，无需在路由文件里手动注册。若直接构造路由表，升级到 Alpha19 候选版时，请将 `RouteTable` 和 `RouteTableOptions` 分别换成 `@openelement/router/router` 导出的 `URLPatternRouter` 和 `RouteOptions`。

## 元数据

用 `definePage(PageComponent, { head })` 设置标题、描述、规范网址和结构化数据。`head` 可以是静态对象，也可以是接收与 `props` 相同上下文的纯函数。需要请求数据时，请在 loader 中完成。

本网站的侧边栏另用一套导航元数据。自己的应用无需配置这些字段也能使用文件路由。

- **内容页**在 Markdown 文件头填写 `title` 和 `order`，按需添加 `lede`、`section` 或 `navLabel`。译文使用相同字段，缺少标题或导语时会回退到英文。

- **代码路由**导出 `const meta = { section, label, order }`。`section` 必须在本站对应基础路径的分组表里。没有导航元数据的路由不会显示在侧边栏中。

## 数据边界

静态页的 loader 在构建时运行，`getStaticPaths()` 返回的每条路径各运行一次。动态页的 loader 在每次请求时运行。在 loader 中读取请求并返回普通数据，页面组件只需读取 props。

默认情况下，路由器先复制路径参数，再复制 loader 返回对象自身的可枚举字段。同名时以 loader 数据为准。数组和基本类型不会展开到 props 中。路由器会过滤不安全的键名。

若要自定义映射，在 `definePage` 中提供 `props` 函数。它接收 `{ data, actionData, params, request, route, meta }`，启用国际化后还有 `locale`。返回页面需要的字段即可。例如，调用 `fail()` 后，可以从 `actionData` 取出校验提示传给页面。

服务端函数页可以直接读取 props，见下方的 About 示例。若使用编译后的组件页，在组件的 `properties` 中声明各项输入。只有字符串、数字和布尔值可以通过 HTML 属性传递。数组和对象应设置 `attribute: false`。

## 渲染模式

默认的 `renderIntent.mode` 是 `'static'`。构建时会预渲染页面，GET 请求直接读取静态文件。即使页面导出了 action，也只有提交表单的 POST 请求需要交给 `dist/server` 处理。若每次 GET 都要运行 loader、读取最新数据或设置响应头，请选择 `'dynamic'`。

页面会等 loader 和渲染都完成后才开始响应。Alpha19 候选版可按需分段编码较大的 HTML，首段仍要等页面渲染完成。通过 loader 的 `responseHeaders` 设置响应头或 Cookie。用户禁用 JavaScript 时也需要看到的内容，应在服务端渲染。

## 服务端函数页

**服务端函数页**直接将 TSX 渲染为 HTML，并自动转义文本和属性值。函数本身不会生成客户端模块，共享布局或岛组件仍可能加载 JavaScript。

```tsx
// app/routes/about.tsx
import { definePage } from '@openelement/router';

export const loader = async () => ({ title: 'About' });

export function AboutPage(props: { title: string }) {
  return <main><h1>{props.title}</h1></main>;
}

export default definePage(AboutPage, { head: { title: 'About' } });
```

在路由文件中声明并导出具名函数，再将函数名传给 `definePage`。内联箭头函数和未导出的局部函数都不支持。编译器会转义 `{props.title}` 这样的文本插值。`props.children` 专供 JSX 子内容使用，loader 返回的数据如果包含 `children` 键，会在渲染前被拒绝。

如果希望页面内容位于文档的普通 DOM 中，直接使用文档和页面的样式表，就选用这种形式。

两种页面共用相同的数据加载、布局、文档头、重定向、404 和错误渲染机制。

## 表单 action

路由可导出 `action({ formData })`——纯 HTML 表单无需 JavaScript 即可工作:校验失败返回 `fail(4xx, data)`,以 `fail()` 的状态码(惯例为 422)重渲染并回显;成功则以 303 应答(PRG)。命名 action 通过 `formaction='?/name'` 分派。标记 `data-open-enhance` 的表单经 fetch 提交并把返回的文档 morph 就位:light DOM 未变化的已水合 island 状态保留,`data-open-preserve` 豁免子树,URL 跟随 PRG 目标。action 在校验失败后必须可安全重跑；这些应用闭环语义已冻结。

### app/components/page-guestbook.tsx

```tsx
// A page-assembled component: the markup owns the form, the route owns the data.
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'guestbook-page',
  // A page root is a shadow root: the compiler's DSD host producer is what
  // renders it on the server, and a light root has no producer.
  root: 'shadow',
  properties: {
    // Array rows have no attribute wire, so the projector is their only channel.
    entries: { attribute: false, default: [] },
    message: { attribute: false, default: '' },
    error: { attribute: false, default: '' },
    echoed: { attribute: false, default: '' },
  },
});

export default function GuestbookPage(props: {
  entries: Array<{ id: string; text: string }>;
  message: string;
  error: string;
  echoed: string;
}) {
  return (
    <main>
      <h1>guestbook</h1>
      <form method='post' data-open-enhance>
        <input name='message' type='text' value={props.message} />
        <button type='submit'>Send</button>
        <button type='submit' formaction='?/shout'>Shout</button>
      </form>
      {props.error ? <p role='alert' data-message={props.error}>{props.error}</p> : null}
      {props.echoed ? <p data-echoed={props.echoed}>Saved.</p> : null}
      <ul>{props.entries.map((entry) => <li key={entry.id}>{entry.text}</li>)}</ul>
    </main>
  );
}
```

### app/routes/guestbook.tsx

```ts
import {
  definePage,
  fail,
  type OpenElementActionFailure,
  redirect,
} from '@openelement/router';
import GuestbookPage from '../components/page-guestbook.tsx';

interface GuestbookData {
  entries: Array<{ id: string; text: string }>;
}

interface GuestbookActionData {
  error?: string;
  message?: string;
}

export async function loader(): Promise<GuestbookData> {
  return { entries: await listEntries() }; // app data layer
}

export function action(
  ctx: { formData: FormData },
): OpenElementActionFailure<GuestbookActionData> {
  const message = String(ctx.formData.get('message') ?? '').trim();
  if (!message) {
    return fail(422, { error: 'message is required', message });
  }
  throw redirect('/guestbook?echoed=' + encodeURIComponent(message)); // 303 PRG
}

// Named actions dispatch via formaction='?/name'.
export const actions = {
  shout(ctx: { formData: FormData }): never {
    const message = String(ctx.formData.get('message') ?? '').trim() || 'silence';
    throw redirect('/guestbook?echoed=' + encodeURIComponent(message.toUpperCase()));
  },
};

// The props projector is the single deterministic seam mapping request scope
// onto the page's declared properties.
export default definePage(GuestbookPage, {
  renderIntent: { mode: 'dynamic' },
  props({ data, actionData, request }) {
    const action = actionData as GuestbookActionData | undefined;
    const echoed = request ? new URL(request.url).searchParams.get('echoed') : undefined;
    return {
      entries: data?.entries ?? [],
      message: action?.message ?? '',
      error: action?.error ?? '',
      echoed: echoed ?? '',
    };
  },
});
```

**成功数据没有信封——它经由 PRG 目标传递。** 上文的 `actionData` 只是「返回式失败」（`fail(status, data)`）的载荷，别无其他。成功的 action 以 303（PRG）应答，因此投影器只会在重定向后的 GET 上再次运行——这正是无 JS 提交的落点——要展示的成功状态就是该 GET 能读到的东西：loader 的重新运行与 PRG 目标自身的查询状态。上文的 `echoed` 就是这一模式；loader 侧读取是它的另一半：

```ts
// The redirected GET re-runs the loader: success state arrives here, not
// through a success envelope on the POST.
export async function loader(ctx: { request: Request }): Promise<GuestbookData> {
  const posted = new URL(ctx.request.url).searchParams.get('posted');
  return { entries: await listEntries(), posted: posted ?? '' };
}
```

这正是已冻结的 ADR-0120 三态状态规则：成功的非 GET action 以 303 应答，action 端点绝不会以 200 返回成功文档，校验失败保持 `fail(4xx)` 返回。这条规则说的是 NATIVE 通道的状态行——在 fetch 通道上，同一个成功是 HTTP **200**，其 body 是 `redirect` ActionResult（`{ type: 'redirect', status: 303, location }`）：303 是 body 里的值，不是响应的状态。内置增强把它当作导航跟随，编程调用方则把它当数据读取。

## Action fetch 协商

基于 fetch 的 action 提交通过 `x-openelement-action` 头识别（从 `@openelement/router` 导出为 `ACTION_FETCH_HEADER`）：内置 morph 增强发送 `enhance`，收到与无 JS 路径相同的完整 HTML 响应；编程调用方发送 `true`，收到序列化的 `ActionResult` 联合类型——`failure`（带 `status`/`data`）或 `redirect`（带 PRG 的 `status`/`location`）。校验失败以 `422`、`application/json` 与 `failure` 形状返回——是作者的状态与数据，不是一份文档。`application/problem+json`（`type`/`title`/`status`/`detail`）则是该通道的协议错误形状：被拒的跨站提交、未知 action、无法解析的请求体。没有该头即视为普通浏览器表单提交。

## 两条 loader/action 链

request-time(`'dynamic'`)loader/action 运行在服务端,上下文是 Web 标准的 `{ request, params, env, platform, route, responseHeaders }`,并使用 `fail()`/`redirect()` 协议。`responseHeaders` 是可变的 `Headers` 通道,会被合并进该请求的所有响应——渲染、重定向、422 重渲染与 fetch 通道 JSON——配方借此写入会话 cookie;冲突时框架协议头永远优先。SPA 模式的 loader/action 运行在客户端,上下文为 `{ params, searchParams, signal }`（一个 `URLSearchParams` 与一个 `AbortSignal`,action 另有 `formData`）,通过抛出异常来表达失败——throw 会被规整为 action 数据。两者命名刻意保持一致,但上下文不同:针对其中一条链编写的代码不能假设另一条链的上下文。

### 集成配方

[表单校验（Zod 4 / Valibot）](https://github.com/open-element/openelement/blob/main/docs/integrations/validation.md)——在 action 内做 schema 解析，失败 `fail(422)` 回显；由 request-time fixture 的 e2e 门禁验证。

[Auth 限流（binding）](https://github.com/open-element/openelement/tree/main/apps/saas#status-working-product)——固定窗口每 IP 限流（`apps/saas/lib/rate-limit.ts`），通过 `AUTH_RATE_LIMITER` binding 作用于 auth action 与 API 请求，超限返回 429 JSON 失败；由 SaaS 测试套件覆盖。

[Supabase（第一方 SaaS）](https://github.com/open-element/openelement/tree/main/apps/saas)——`@supabase/ssr` 服务端客户端经响应头通道写会话 cookie，loader/action 内复检授权，RLS 优先的 notes / Storage / Realtime；在 `apps/saas` 中实现，由其测试套件覆盖。

## 另见

- [核心概念](/zh/guide/core-concepts)——这些路由所组合的组件与 island。
- [错误处理](/zh/guide/error-handling)——action 返回值所进入的失败通道。
- [API 路由](/zh/guide/api)——不经过页面的请求路由。
