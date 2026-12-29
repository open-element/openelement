# Beta 3 规范 · 目录与路由

本页是[锁稿](../architecture/beta3-spec.md)（Single Source of Truth）第四节的
拆分规范；冲突时以锁稿 D1–D8 为准。目标行为尚未全部实现，检查点顺序见 D8。

## Day 1 目录

```text
app/
  routes/
    _layout.tsx
    _error.tsx
    index.tsx
    posts/[id].tsx
    api/posts.ts
  components/counter.tsx
  styles/theme.css
  middleware.ts
index.html
vite.config.ts
openelement.config.ts
public/
```

第一天只教路由、组件、表单。`index.html` 与全局中间件可选；组件目录唯一为
`app/components/`（无 `islands/`，活/静由编译器推导）；CSS 显式导入；
`vite.config.ts` 注册 `openElement({...})`（可同时使用官方 Tailwind 插件）；
同级的可选 `openelement.config.ts` 也是受支持的框架选项文件（默认导出
`OpenElementUserConfig`，与内联 `openElement()` 选项二选一）。无 `defineConfig`
（D2 删除）。

## 文件和匹配

| 文件 | 导出与行为 |
| --- | --- |
| 非下划线开头的 `.tsx` | 默认导出页面，可选 `loader`、`action` 或 `actions`、`head`、`middleware`、`render`、`staticPaths` |
| 非下划线开头的 `.ts` | 至少一个大写 HTTP 方法导出 |
| `_layout.tsx` | 默认导出接受 `{ children }` 的布局，缺少引用时警告并在开发期检查 |
| `_error.tsx` | 默认导出接受 `ErrorBoundaryProps`（`{ status, error }`）的错误边界，就近向上捕获；可带 `head` |
| 其他 `_` 文件或目录 | 私有文件，编译器忽略路由注册 |

静态字面量优先于参数，参数优先于通配符；同级歧义编译期报错。相同路径的
`.ts` 与 `.tsx` 冲突报 `OE-ROUTE-006`；页面同时导出 `action` 和 `actions`
报 `OE-ROUTE-002`；缺少默认页面或布局导出、或布局类型无效报 `OE-ROUTE-001`；
缺少 API 方法报 `OE-ROUTE-003`；错误边界缺默认导出或无效类型报 `OE-ROUTE-005`；
未知 named action 报 `OE-ROUTE-004`。
缺少 `staticPaths` 报 `OE-ROUTE-007`，`staticPaths()` 返回重复参数集报 `OE-ROUTE-008`。
静态页显式导出 `middleware` 报 `OE-ROUTE-009`。
`render` 必须在页面模块内本地声明（`export const render = 'dynamic'` 或
`'static'`）；从其他模块 named re-export `render`（含 `export { render as render } from`
与别名形式）报 `OE-ROUTE-010`，诊断带文件位置。`head` 的 re-export 仍受支持；
`export *` 不参与 `render` 的静态解析。
布局自身抛错交给上一级边界（同目录 `_error.tsx` 不会被失败的 `_layout.tsx` 选中），
根布局失败由内置最小 HTML 页处理；错误边界自身失败也回退内置 500 页。
redirect/notFound/3xx Response 先于错误边界处理；fetch JSON action 通道保持
problem+json，不回退到 HTML 错误页。

历史命名拦截：`_app.tsx`、`_middleware.ts`、`_404.tsx`、`_500.tsx` 报
`OE-MIGRATE-001` 并指路（`_app` → `index.html`；`_middleware` →
`app/middleware.ts` 或路由 `export const middleware`；`_404`/`_500` →
`_error.tsx`）；`app/islands/` 报 `OE-MIGRATE-002`。

## 中间件（D3、D4）

嵌套 `routes/_middleware.ts` 彻底删除（D3）。中间件只有两个位置：单一全局
`app/middleware.ts`，与路由文件显式 `export const middleware = [...]`；
执行链为全局 → 路由数组 → handler。形状为 WinterCG
`(request, next) => Promise<Response>`，Hono 仅在内部封装（D6）。

静态页护栏（D4）：`render = 'static'` 路由若显式挂了 `middleware`，
编译期直接报 `OE-ROUTE-009` 并提示切 `render = 'dynamic'`；静态页安全头/CSP 在构建期
分离输出为平台 `_headers` 或静态服务统一响应头，禁止安全基线静默失效。

## 静态生成与表单（D5）

`render` 默认 `static`。动态参数页面必须导出
`staticPaths(): Promise<Record<string, string>[]>`，缺失则编译报错并提示
补齐或切 `dynamic`。静态 GET 可以与请求期 `action` 共存；纯静态托管目标
遇到带 `action` 的路由时编译报错。
`render` 是构建期控制导出，必须本地声明；`export { render } from './mode'`
等跨模块 named re-export 在路由扫描阶段报 `OE-ROUTE-010`，不再以
`OE-ROUTE-009`/`OE-ROUTE-007` 误报。

`<Form>` 是表单渐进增强的唯一公开 API（D5）：文档、类型与多动作编译校验
全部围绕 `<Form>`；`data-open-enhance` 只是内部渲染的 wire 属性，
不是公开 API，作者不得手写依赖。内置 PRG 303、422 回显与渐进增强。
`?/remove` 选择 `actions.remove`（仅解析查询串首个空值键），裸 POST 选择
`action` 或 `actions.default`；字面量在编译期校验，动态值在请求期校验并
返回 400/404。`fail()` 返回校验数据，`redirect()` 支持返回或抛出；
`notFound()` 不进入错误边界，也不使用自定义 `404.tsx`，而是直接结束请求并
返回带 message 的默认 404 状态页。

HEAD 复用 GET 并剥离响应体，OPTIONS 返回 `Allow`，未实现方法返回
405 + `Allow`。

## CSRF

CSRF 默认覆盖所有非 `GET`/`HEAD`/`OPTIONS` 的页面 `action` 与 `/api/*` 写请求：
拒绝 `Origin: null`；缺 `Origin` 时回退校验 `Sec-Fetch-Site` / `Referer`，
均缺失则拒绝。支持可信代理头规范化、Webhook/API 白名单豁免与显式
`csrf: false`；豁免后由应用自行验证凭据。

## 页面示例

```tsx
import { Form, fail, notFound, redirect, type ActionContext, type LoaderContext, type PageProps } from '@openelement/router';
import { findPost, saveComment } from '../../posts';

export const render = 'dynamic';

export async function loader({ params }: LoaderContext) {
  const post = await findPost(params.id);
  if (!post) notFound();
  return { post };
}

export async function action({ params, formData }: ActionContext) {
  const body = String(formData.get('body') ?? '').trim();
  if (!body) return fail(400, { error: '内容不能为空' });
  await saveComment(params.id, body);
  return redirect('/posts/' + encodeURIComponent(params.id), 303);
}

export default function Post({ data, actionData }: PageProps<typeof loader, typeof action>) {
  return (
    <article>
      <h1>{data.post.title}</h1>
      <Form method="post">
        <textarea name="body" required />
        {actionData?.error && <p role="alert">{actionData.error}</p>}
        <button type="submit">发布</button>
      </Form>
    </article>
  );
}
```
