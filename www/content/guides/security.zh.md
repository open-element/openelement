---
title: '安全'
lede: '默认同源写入保护、可信代理与显式豁免、HTML 信任边界，以及 CSP 和安全响应头该放在哪一层。'
---

## 默认写入保护

页面 action 和所有 API 路由的写方法默认走同一套同源策略。安全的 `GET`、`HEAD`、`OPTIONS` 始终放行。策略每次求值时都会先校验 `csrf.allowedOrigins`（非法条目会抛出 [`OE_CSRF_INVALID_ALLOWED_ORIGIN`](/zh/errors/#OE_CSRF_INVALID_ALLOWED_ORIGIN)，不会静默放宽），再对每个其他方法按下面的四个步骤依次判断：

1. 如果请求带 `Origin`，它必须是规范化后的 http(s) 源，并且等于请求 URL 的源或显式配置的可信来源。`Origin: null`、不透明协议以及带凭据或路径的 Origin 都会被拒绝。显式加入 `allowedOrigins` 的可信来源即使 `Sec-Fetch-Site` 为 `cross-site` 也允许通过。
2. 没有 `Origin` 时，`Sec-Fetch-Site: cross-site` 直接拒绝。
3. 有 `Referer` 时，它必须落在可信来源内，且 `Sec-Fetch-Site` 不能是 `same-site`，避免同站兄弟子域之间的伪造。
4. `Origin` 与 `Referer` 都没有时，只有 `Sec-Fetch-Site: same-origin` 才放行。命令行工具、只带令牌的脚本默认会被拒绝，需要显式提供同源头或走豁免。

被拒绝的浏览器表单请求返回 403 文本；带 `x-openelement-action: true` 的 JSON 通道返回 403 `application/problem+json`；显式 `createRouteMiddleware` 路由返回 RFC 9457 的 403 `application/problem+json`。CSRF 策略本身从不读取 `X-Forwarded-*` 或 `Forwarded`；只有部署层明确声明了可信代理，桥接层才会在进入策略前用这些头规范化请求地址（见下一节）。

可信来源在框架选项中配置：`openElement({ csrf: { allowedOrigins: ['https://partner.example'] } })`。每一项只能是带协议、主机和可选端口的源，不能带路径、查询、片段或凭据；写 `*`、`null`、非 http(s) 协议或带路径的值会在 CSRF 策略第一次被求值时失败（写请求或 API 请求时，构建期不校验；错误码 [`OE_CSRF_INVALID_ALLOWED_ORIGIN`](/zh/errors/#OE_CSRF_INVALID_ALLOWED_ORIGIN)），不会静默放宽检查，并且错误信息会指出非法值。

`csrf: false` 关闭应用生成写检查；运行时环境里的 `OPEN_ELEMENT_DISABLE_CSRF=1` 仅关闭生成的 page action 与 API 路由检查，显式 `createRouteMiddleware` 路由不读取该环境变量，需要自身的 `csrf: false` 豁免。只有应用自己在每个写入口验证凭据时才应该使用这两种豁免。`csrf` 等框架选项统一放在 `vite.config.ts` 的 `openElement({ ... })` 调用中。

需要豁免单条 webhook 时，用显式 HTTP 入口的 `createRouteMiddleware`，在对应记录上写 `csrf: false`，由处理器自己验证签名或令牌：

```ts
import { createRouteMiddleware } from '@openelement/router/http';

const routes = createRouteMiddleware([
  {
    path: '/webhooks/payment',
    csrf: false,
    handlers: {
      POST: async (request) => {
        if (!(await verifySignature(request))) return new Response('Forbidden', { status: 403 });
        return new Response(null, { status: 204 });
      },
    },
  },
]);
```

优先级是路由记录的 `csrf` 高于 `csrfForRoute` 回调，再高于全局 `options.csrf`，最后才是默认策略。文件路由下的 `/api` 处理器没有逐路由豁免字段；确实要关闭时只能使用上面的全局开关，因此带签名校验的 webhook 更适合放进显式路由或独立入口。显式 HTTP 路由的挂载方式见[部署与运行时](/zh/guides/deployment/)。

## 可信来源、代理与部署

CSRF 判断比较的是服务端收到的 `Request` URL 的源。TLS 在反向代理处终止时，Node 服务看到的可能是 `http://`，与浏览器的 `https://` 不一致。使用 `oe start` 部署时有两个显式开关：

```sh
OPEN_ELEMENT_PUBLIC_ORIGIN=https://app.example.com \
OPEN_ELEMENT_TRUST_PROXY=1 \
npm start
```

- `OPEN_ELEMENT_PUBLIC_ORIGIN` 声明浏览器实际访问的裸源（只含协议、主机和可选端口；带路径、查询、片段或凭据的值会给出警告并被忽略）。它的优先级高于所有转发头。
- `OPEN_ELEMENT_TRUST_PROXY=1` 表示只有受控代理能连到这个端口，Node 桥接层才会信任 RFC 7239 `Forwarded`（最右侧一跳）以及 `X-Forwarded-Proto` / `X-Forwarded-Host`。只有精确值 `1` 会开启，`0` 关闭，其他值会被忽略并给出警告。如果 `Forwarded` 与 `X-Forwarded-*` 冲突，或转发协议/主机格式非法，桥接层会以 400 fail closed，而不是猜测。

直接暴露的端口不要打开代理信任，否则客户端可以伪造这些头。部署到 Workers、容器或自建宿主时，应由宿主按实际公网地址构造 `Request`，不要在业务中间件里自行解析转发头后交给 CSRF 检查。

自定义宿主还可以在请求的环境绑定上提供字符串数组 `OPEN_ELEMENT_CSRF_ALLOWED_ORIGINS`，为部署阶段追加可信来源；数组元素与静态配置一样只接受规范化后的 http(s) 源，非法条目会抛出 [`OE_CSRF_INVALID_ALLOWED_ORIGIN`](/zh/errors/#OE_CSRF_INVALID_ALLOWED_ORIGIN)。

## HTML、MDX 与 URL 信任边界

普通 JSX 文本与属性会被转义，直接写业务数据即可。需要输出已经审核过的 HTML 时，唯一通道是 `trustedHtml()` 和带 `trustedHtml` 标记的 `innerHTML` 接收点：

```tsx
// app/components/reviewed-note.tsx
import type { TrustedHtml } from '@openelement/element';

export default function ReviewedNote(props: { body: TrustedHtml }) {
  return <section innerHTML={props.body} trustedHtml></section>;
}
```

调用方先用 `trustedHtml()` 明确标记，再通过 `TrustedHtml` 类型的属性传入。普通字符串、缺少 `trustedHtml` 标记的 `innerHTML` 会在编译期或渲染期被拒绝；伪造的 `{ html: '…' }` 对象也过不了运行时的身份校验（[`OE_UNTRUSTED_HTML_SINK`](/zh/errors/#OE_UNTRUSTED_HTML_SINK)）。`trustedHtml()` 只表示“调用方已经审核”，它不是消毒器：用户输入、CMS 富文本和第三方 HTML 要先在你自己的边界用可靠的消毒器处理，再标记为可信。品牌身份不随 JSON 序列化保留，跨进程或缓存重新读取后要重新判断内容。

Oros 的 MDX 同样属于受信内容：`.mdx` 模块会在构建期以当前 Node 进程权限执行，只有信任作者和全部导入模块时才启用。不要把用户投稿直接当 MDX 或 Markdown 模块执行。页面 `head` 只接受结构化的 `lang`、`title`、`description`、`meta`、`canonical`、`alternates` 与 `structuredData` 字段；`structuredData` 必须是纯 JSON 数据，`PageHead` 没有原始 `link` 字段。`dangerouslyHeadFragments` 只放行顶层 `<meta>`、`<link>`、`<style>` 片段，并拒绝脚本（包括 JSON-LD script 标签）、事件属性与 `meta refresh`；JSON-LD 应走类型化的 `structuredData` 通道。站点级结构性 head 条目应放在 `app/head.tsx`，通过校验过的 `{ meta }`、`{ link }`、`{ style }` 记录表达。

URL 也有两层检查：编译期会拒绝写死的 `javascript:`、`vbscript:` 等危险协议；动态拼接的、来自请求值的 `href`/`src`/`action` 会在渲染边界检查（[`OE_UNSAFE_URL_SINK`](/zh/errors/#OE_UNSAFE_URL_SINK)）。`redirect()` 与 3xx 重定向 `Response` 只允许以单个 `/` 开头的站内根相对路径（不能是 `//host` 或 `/\host`），或绝对的 `http:`/`https:` URL；控制字符和其他协议（`javascript:`、`data:`、`file:`、`mailto:` 等）一律拒绝。这仍不会替你判断业务上是否该跳转：`?next=` 或数据库里的目标地址必须先做白名单校验，否则仍是开放重定向。

## CSP 与安全响应头

请求时响应会经过内置中间件。默认设置 11 个基线响应头：`Cross-Origin-Opener-Policy: same-origin`、`Cross-Origin-Resource-Policy: same-origin`、`Origin-Agent-Cluster: ?1`、`Referrer-Policy: no-referrer`、`Strict-Transport-Security: max-age=15552000; includeSubDomains`、`X-Content-Type-Options: nosniff`、`X-DNS-Prefetch-Control: off`、`X-Download-Options: noopen`、`X-Frame-Options: SAMEORIGIN`、`X-Permitted-Cross-Domain-Policies: none`、`X-XSS-Protection: 0`，并移除 `X-Powered-By`。下游已经设置的同名响应头不会被覆盖。开关位于 `openElement()` 的 `middleware` 下：`securityHeaders: false` 关闭基线，`csp: { policy, nonce, reportOnly }` 配置 CSP，`corsOrigin` 配置 CORS，`use` 列出额外中间件模块。

要自定义 CSP 或响应头，推荐在 `app/middleware.ts` 里组合官方中间件，它可以和 `vite.config.ts` 里的框架选项共存：

```ts
// app/middleware.ts
import { csp, securityHeaders } from '@openelement/router/middleware';

export default [
  securityHeaders({ headers: { 'X-Frame-Options': 'SAMEORIGIN' } }),
  csp("default-src 'self'; script-src 'self'; style-src 'self'"),
];
```

`securityHeaders()` 是独立的可组合中间件，自己的默认值只有 `X-Content-Type-Options: nosniff`、`Referrer-Policy: strict-origin-when-cross-origin` 和 `X-Frame-Options: DENY`；已经有同名响应头时不覆盖，传 `false` 可以关闭某一项。除非显式安装，它不会替换内置基线。`csp()` 支持字符串或指令对象、`reportOnly`、`overwrite` 和按请求解析的 `nonce`（固定 token 或解析函数）。同一入口还导出 `composeMiddleware`、`cors`、`requestId` 与 `logger`。

在生产模式下，`oe start` 与 `oe start --mode=preview` 会先走静态派发路径提供静态 GET，因此静态页面不经过 `app/middleware.ts` 与内置安全头。静态 GET/HEAD 响应仍带 `Content-Type`、`Cache-Control`、`X-Content-Type-Options: nosniff` 与 `Referrer-Policy: strict-origin-when-cross-origin`；其余 9 个基线头与 CSP header 不会应用。不要把 `_layout.tsx` middleware 当成静态页或静态页 POST action 的鉴权边界：layout middleware 只包裹请求时页面，预构建的静态 GET 会绕过它，静态路由的 POST action 也不会继承它。鉴权应放在动态路由的 loader/action 或宿主层。开发模式下，或由服务端优先部署把静态页面 GET 送入生成的应用时，全局 `app/middleware.ts` 与内置安全头仍会包住页面处理器；静态路由上的路由级 `middleware` 导出仍会被拒绝（[`OE-ROUTE-009`](/zh/errors/#OE-ROUTE-009)）。

纯静态部署需要在宿主层配置响应头，例如 Cloudflare Pages 或 Netlify 的 `_headers` 文件，或者用 nginx 的统一配置。也可以在构建时给静态页面写 `<meta http-equiv="Content-Security-Policy">`：在 `vite.config.ts` 中 `openElement()` 的 `middleware.csp` 里设置 `policy` 即可。`<meta>` 无法承载 `frame-ancestors`、`report-uri`、`report-to` 和 `sandbox`，静态输出遇到这些指令或 `reportOnly: true` 会以 [`OE_SSG_CSP_META_UNSUPPORTED`](/zh/errors/#OE_SSG_CSP_META_UNSUPPORTED) 失败；`nonce` 只对请求时响应有效，静态构建只输出不带 nonce 的策略并给出警告。处理纯静态站点时，优先把完整策略和 `frame-ancestors` 放在宿主响应头里。在严格的内容安全策略下，编译态交互岛的 DSD 首绘可以把样式保留为外部样式表链接（不使用内联 `<style>`，`style-src 'self'`）；参见 [DSD 首绘内联](/zh/guides/styling/#dsd-首绘内联)。
