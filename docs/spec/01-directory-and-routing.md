# Beta 3 草案 · 目录与路由

本页描述 [Beta 3 提案](../architecture/beta3-step-by-step-plan.md) 的目标行为。现有版本仍遵守其已发布契约。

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
public/
```

`index.html` 与全局中间件可选。CSS 显式导入。Vite 配置调用 `openElement()`，可同时使用官方 Tailwind 插件。

## 文件和匹配

| 文件 | 导出与行为 |
| --- | --- |
| 非下划线开头的 `.tsx` | 默认导出页面，可选 `loader`、`action` 或 `actions`、`head`、`middleware`、`render`、`staticPaths` |
| 非下划线开头的 `.ts` | 至少一个大写 HTTP 方法导出 |
| `_layout.tsx` | 默认导出接受 children 的布局，缺少引用时警告并在开发期检查 |
| `_error.tsx` | 默认导出接受 status、error 的错误边界 |
| 其他 `_` 文件或目录 | 私有文件，忽略路由注册 |

静态字面量优先于参数，参数优先于通配符。等价模式冲突时报错。相同路径的 `.ts` 与 `.tsx` 冲突报 `OE-ROUTE-006`。页面同时导出 `action` 和 `actions` 报 `OE-ROUTE-002`。错误边界就近向上查找。布局自身抛错交给上一级边界，根布局失败由内置最小 HTML 页处理。

缺少默认页面导出报 `OE-ROUTE-001`，缺少 API 方法报 `OE-ROUTE-003`。检测到 `_app.tsx`、`_middleware.ts`、`_404.tsx`、`_500.tsx` 时报告 `OE-MIGRATE-001` 并给出迁移方式。`app/islands/` 报 `OE-MIGRATE-002`。

## 静态生成与表单

`render` 默认 `static`。动态参数页面导出 `staticPaths(): Promise<Record<string, string>[]>`。缺失或重复参数时报错，或显式选择 `dynamic`。静态 GET 可以与请求期 action 共存。纯静态托管目标遇到需要服务端的 action 时给出构建错误。

全局 `app/middleware.ts` 先执行，随后按布局与页面声明的数组顺序执行，最后进入处理器。中间件使用 `(request, next) => Promise<Response>`。必须明确短路、异常和响应头的合并规则。

`<Form method="post">` 支持原生提交与增强。`?/remove` 选择 `actions.remove`，无选择器的裸 POST 选择 `action` 或 `actions.default`（页面只能导出两者之一，见 `OE-ROUTE-002`），字面量在编译期验证，动态值在请求期验证。未知动作返回明确的客户端错误。`fail()` 返回校验数据，`redirect()` 支持返回或抛出，`notFound()` 进入错误边界。

HEAD 可复用 GET 并去掉响应体，OPTIONS 返回 Allow，方法不支持时返回 405 和 Allow。显式处理器优先。

## CSRF

页面 action 和 API 的非安全方法默认执行同一来源策略。拒绝跨站请求和未授权的 `Origin: null`。缺少 Origin 时结合 Sec-Fetch-Site 和 Referer 判断。两者都缺失时，默认拒绝写请求。Webhook 和非浏览器 API 可以显式配置豁免，并由应用验证凭据。

代理部署使用配置的可信来源。仅在明确可信的代理边界采纳转发头，规范化协议、主机和端口。详细兼容行为须在原型和部署场景中验证。

## 页面示例

以下代码展示候选的 `app/routes/posts/[id].tsx`。数据读取和保存由应用实现。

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
