# Beta 3 规范 · 公开 API

本页是[锁稿](../architecture/beta3-spec.md)（Single Source of Truth）第七节的拆分规范，签名以锁稿终稿为准；冲突时以锁稿 D1–D8 为准。实现与候选验收按 D8 检查点推进，签名锁定不等于已发布。

三包收口：`@openelement/element`、`@openelement/router`、`@openelement/create`（仅 `bin`）。第二层逃生舱最终唯一为 `defineElement`（D2）：`definePage`、`defineIslandConfig`、`defineConfig`、`openPipeline` 均已从作者面删除。`defineIslandConfig` 由纯对象 `export const openElement = { ... }` sidecar 取代；页面唯一作者形态是 direct function page（`export default function Page` + 命名 `head`/`render`/`loader`/`action`/`actions`/`staticPaths`/`middleware`），内部 `@openelement/router/internal/page` descriptor helper 不是作者导出。`<Form>` 是表单渐进增强唯一公开 API，`data-open-enhance` 仅内部 wire 属性（D5）。Hono 默认面仅内部封装、零类型泄漏；`@openelement/router/hono` 作为应用自有 Hono app 的显式 opt-in adapter 保留，默认入口与默认模板不依赖 Hono（D6）。活组件用自主 Custom Element 标签，弃 `<oe-c is="...">`（D7）。

## Element

目标入口为 `.`、`./html`、`./vite`、`./package`、`./jsx-runtime`、`./jsx-dev-runtime`，以及 types-only 的 `./css-modules`。根入口只提供干净的作者 API：信号（`signal`、`computed`、`effect`、`batch`、`untrack` 与 `Signal`/`ReadonlySignal`/`WritableSignal`）、生命周期与 DOM（`onConnect`、`onDispose`、`onError`、`onPropertyChange`、`emit`、`EmitOptions`、`ref`、`useHost` 与 `LifecycleEnv`）、Context（`createContext`、`provideContext`、`useContext`、`attachContextProvider` 与 `Context`）、组件逃生舱与安全 HTML（`defineElement` 及相关类型、`trustedHtml` 与 `TrustedHtml`）、错误与遥测（`setErrorTelemetryHook`、`OpenElementError`、`formatError`、`reportError`、`errorCodes` 与 `RuntimeErrorEvent`/`ErrorTelemetryHook`/`RenderError`）。`html` 提供服务端 HTML 工具（`renderToString`、`wrapInDocument`、`escapeHtml`、`escapeAttr` 等）。`StyleSheet`/`StyleSheetLike`、logger、tag/安全谓词以及协议常量、Router/SSG 类型属于内部 ABI，不再从根入口导出；生成代码与 Router 构建需要的能力统一放在 `./internal/*`（`./internal/server`、`./internal/document-services`、`./internal/build-utils`、`./internal/logger`、`./internal/security`、`./internal/style-sheet`、`./internal/compiled/*`）并纳入打包/ABI 验证，不视为作者公开 API。

```ts
export type RootMode = 'light' | 'shadow' | 'closed';
export interface ElementPropertyOption {
  attribute?: string | false;
  reflect?: boolean;
}
export interface DefineElementOptions<P extends Record<string, unknown> = Record<string, unknown>> {
  tag?: string;
  root?: RootMode;
  formAssociated?: boolean;
  island?: boolean;
  props?: Partial<Record<keyof P, ElementPropertyOption>>;
}
export type DefinedElementComponent<P extends Record<string, unknown>> = ((props: P) => JSX.Element) & {
  readonly __oeDefinedElement: unique symbol;
};
export function defineElement<P extends Record<string, unknown>>(
  component: (props: P) => JSX.Element,
  options: DefineElementOptions<P>
): DefinedElementComponent<P>;
```

组件身份使用内部品牌。注册时机、缺省标签生成、冲突处理、属性转换、反射、默认值与 slot 投影须由原型确定。

TypeScript 基础类型 props（`string`、`number`、`boolean`）自动推导为响应式 kebab-case 属性，缺省值取类型零值（除非函数参数默认值覆盖）；`defineElement` 的 `props` 与 Router sidecar 的 `openElement.properties` 都是可选覆盖面，只在需要 `reflect: true`、`attribute: false`、自定义属性名或覆盖默认值时填写。Router sidecar 声明数组、对象与 `trustedHtml` 等非基础类型 props 时，还必须设 `attribute: false` 并给显式默认值。

独立 `defineElement` 的公开类型**不包含 `styles` 字段**：`styles` 仅属于 Router `openElement` sidecar（按样式表资源解析）。未类型化的 JS 若仍显式传入 `styles`——包括空数组 `[]`——构建期一律以 `OEIR_DEFINED_ELEMENT_STYLES_UNSUPPORTED` fail closed，而不是静默忽略。独立项目请在组件模块中显式 `import './component.css'`，或使用平台 CSS（`::part()`、CSS custom properties）；需要样式表资源管线时改用 Router sidecar 的 `styles`。

`island` 在独立 `defineElement` 模块中作为显式存活标记被接受；独立 `defineElement` 产物本来就是活的 custom element，因此该字段不改变产物策略。Router 场景请使用 `openElement` sidecar 的 `hydrate` 等字段。

`signal`、`computed`、`effect`、`batch`、`untrack` 提供响应式能力。生命周期包括 `onConnect`、`onDispose`、`onError`、`onPropertyChange`、`ref`、`useHost`；`emit(name, detail?, options?)` 是编译器擦除的原生 `CustomEvent` 派发 intrinsic，默认 `bubbles: true, composed: true`，返回 `dispatchEvent` 的布尔结果，`options` 接受 `EmitOptions`（`bubbles`、`composed`、`cancelable`）覆盖默认值，编译器直接降级为宿主上的 `host.dispatchEvent(new CustomEvent(...))` 且不引入共享运行时 helper。编译组件顶层的 `effect(fn)`（直接作为根 setup 顶层语句）会自动收窄为连接期注册：SSR 不运行，连接时启动，断开时清理订阅与返回的清理函数，重连时重启；`onConnect` 仍用于命令式宿主设置和 DOM 监听器，写在 `onConnect` 内或普通模块中的 `effect` 保持原有行为。

```ts
export interface EmitOptions {
  readonly bubbles?: boolean;
  readonly composed?: boolean;
  readonly cancelable?: boolean;
}
export function emit<T = undefined>(name: string, detail?: T, options?: EmitOptions): boolean;
```

```ts
export function createContext<T>(key: symbol, defaultValue: T): Context<T>;
export function provideContext<T>(context: Context<T>, read: () => T): void;
export function useContext<T>(context: Context<T>): ReadonlySignal<T>;
export function attachContextProvider<T>(host: HTMLElement, context: Context<T>, value: T): () => void;
```

跨副本共享调用方提供的同一身份。命令式挂接的命名与生命周期待验证。`trustedHtml()` 只标记已受信任内容，运行时保留对象身份校验。JSON 往返后需由调用方重新判断信任。

## Router

目标入口为 `.`、`./vite`、`./client`、`./http`、`./middleware`、`./lit`、`./lit/hydrate`、`./vite/http`（compiler-free 的显式 HTTP 应用入口），以及显式 opt-in 的 `./hono` adapter。根入口提供 Form、redirect、fail、notFound、json 和页面类型。客户端入口提供匹配与导航，HTTP 入口提供标准 Request/Response 路由，中间件入口提供组合和安全头。生成入口使用的 `./internal/server-runtime`、`./internal/document`、`./internal/nitro-mount`、`./internal/page` 属于内部 ABI，不作为作者公开入口。

`PageProps` 的数据类型从 loader、单 action 或具名 actions 推导。以下类型需要用类型消费者覆盖返回值联合、Response 与 ActionFailure。

```ts
type SingleActionData<F> = F extends (...args: any[]) => infer R
  ? Exclude<Awaited<R>, Response> extends infer V
    ? V extends ActionFailure<infer D> ? D : V
    : never
  : never;
export type ActionData<A> = A extends (...args: any[]) => any
  ? SingleActionData<A>
  : A extends Record<string, (...args: any[]) => any>
    ? { [K in keyof A]: SingleActionData<A[K]> }[keyof A]
    : undefined;
```

`openElement(options)` 是唯一框架配置入口。锁定选项覆盖 head、i18n、speculation、viewTransition、csrf、ssg、budgets、ledger 和 adapters。安全默认值见[路由规范](./01-directory-and-routing.md)。

组件的 `export const openElement` sidecar 是交付策略的唯一声明处：`hydrate` 取 `load`、`idle`、`visible`、`only`、`none`；Router 的 `IslandDeliveryStrategy` 在其上增加 `media`，并要求 sidecar 的 `media` 字段/查询。Element 根入口不导出 `HydrationStrategy` 或 `HYDRATION_STRATEGIES`，JSX 类型与独立 `defineElement` 也不承载 `hydrate`。基础类型 props 同样从组件类型自动推导为响应式 kebab-case 属性；`openElement.properties` 只用于覆盖默认值、`reflect: true`、`attribute: false`、自定义属性名或非基础类型 props。

## 渲染器

Router 框架模式提供两个并列渲染器，应用按场景选择：

- **Element native 渲染器**（自有）：干重型渲染——编译器推导活静、DSD SSR、零 JS 静态组件。入口为 Element 根入口与 `@openelement/element/vite`，页面组件默认走此渲染器。
- **Lit 渲染器**（可选）：干轻量渲染，复用 Lit 组件生态。入口保留 `@openelement/router/lit`（SSR）与 `@openelement/router/lit/hydrate`（水合），`lit`、`@lit-labs/ssr`、`@lit-labs/ssr-client` 为可选 peer 依赖，不用 Lit 的应用零新增字节。Lit 不是必须、不是默认开；选用时在页面或组件层显式接入 Lit 适配器，与 Element native 组件可在同一路由共存（同为标准 Custom Elements）。

## 扩展协议

```ts
export interface OpenElementAdapter {
  readonly name: string;
  readonly enforce?: 'pre' | 'post';
  vitePlugins?(): Plugin[];
  virtualRoutes?(ctx: AdapterContext): Promise<VirtualRouteDecl[]> | VirtualRouteDecl[];
  staticPaths?(routePath: string, ctx: AdapterContext): Promise<Record<string, string>[]> | Record<string, string>[];
  transformHead?(head: PageHead, ctx: RouteHeadContext): PageHead;
  onBuildComplete?(ledger: Readonly<BuildLedger>, outDir: string): Promise<void> | void;
}
```

`AdapterContext`、`VirtualRouteDecl`、`RouteHeadContext` 和 `BuildLedger` 的字段由 Oros 切片确定。按 enforce 和数组顺序执行，重复名称和路由冲突报错。开发期文件依赖与 HMR 失效通知须定义后验证。构建完成钩子只能读取最终账本。异常使构建失败。

## 组件包与 Create

`buildComponentPackage()` 输出版本化 manifest、生成代码和声明。校验 ABI、helper、HTML 标记及运行时范围。Beta 范围必须包含目标预发布版本。Create 只公开创建项目的 CLI。

Element 的 HTML 入口提供 `renderToString`、`wrapInDocument`、`escapeHtml` 和 `escapeAttr`，并为生成模板/打包流水线保留内部 ABI `__h`/`__t`（非作者 API；`__t` 转义文本，`__h` 的 children 为已序列化 HTML、`innerHTML` 仅接受 `trustedHtml` 品牌）。Vite 入口提供独立组件插件 `element(options?)`。组件包入口提供 `buildComponentPackage({ root, outDir, tsconfig? })`。

Router 的客户端入口提供 `createRouter`、`matchRoute`、`compileRouteMatcher` 和 `URLPatternRouter`。HTTP 入口提供 `URLPatternRouter`、`createRouteMiddleware`、`HttpHandler`、`HttpRouteRecord` 和 `normalizeRoutePatternForURLPattern`。中间件入口提供 `FetchMiddleware`、`composeMiddleware`、`cors`、`csp`、`securityHeaders`、`requestId` 和 `logger`。

JSX 类型不承载 `hydrate` 或策略类型；交付策略仅由 Router `openElement` sidecar 声明（词表见 Router 节）。序列化格式与作者类型分别定义，运行时解码须识别版本。生成代码使用的内部入口在发布包中必须可解析，并纳入 ABI 检查。

## 签名细节

以下签名为锁稿终稿，用于类型消费者验证；生命周期回调与运行时资源所有权仍需在 Checkpoint 2 通过组件重连和服务端渲染验证（D8）。

```ts
export interface ReadonlySignal<T> {
  readonly value: T;
  subscribe(fn: (value: T) => void): () => void;
}
export interface WritableSignal<T> extends ReadonlySignal<T> { value: T }
export function signal<T>(initialValue: T): WritableSignal<T>;
export function computed<T>(fn: () => T): ReadonlySignal<T>;
export function effect(fn: () => void | (() => void)): () => void;
export function batch<T>(fn: () => T): T;
export function untrack<T>(fn: () => T): T;
export interface LifecycleEnv {
  readonly host: HTMLElement;
  readonly signal: AbortSignal;
  readonly states: CustomStateSet;
}
export function onConnect(cb: (env: LifecycleEnv) => void | (() => void)): void;
export function onDispose(cb: (env: LifecycleEnv) => void): void;
export function onError(cb: (env: LifecycleEnv & { readonly error: unknown }) => void): void;
export function onPropertyChange(cb: (env: LifecycleEnv & {
  readonly name: string; readonly value: unknown;
}) => void): void;
export interface EmitOptions {
  readonly bubbles?: boolean;
  readonly composed?: boolean;
  readonly cancelable?: boolean;
}
export function emit<T = undefined>(name: string, detail?: T, options?: EmitOptions): boolean;
export function useHost(): HTMLElement;
export function ref<T extends Element = Element>(
  cb?: (el: T | null) => void | (() => void)
): ((el: Element | null) => void) & { readonly current: T | null };
export interface Context<T> { readonly key: symbol; readonly defaultValue: T }
export type TrustedHtml = { readonly __trustedHtml: unique symbol; readonly html: string };
export function trustedHtml(html: string): TrustedHtml;
export interface RuntimeErrorEvent {
  readonly code: string;
  readonly phase: 'ssr' | 'claim' | 'mount' | 'update' | 'navigation';
  readonly message: string;
  readonly cause?: unknown;
  readonly recoverable: boolean;
}
export function setErrorTelemetryHook(hook: (error: RuntimeErrorEvent) => void): () => void;
```

```ts
export interface RouteRequestContext<Env = Record<string, unknown>> {
  readonly request: Request;
  readonly url: URL;
  readonly params: Record<string, string>;
  readonly searchParams: URLSearchParams;
  readonly env: Env;
  readonly platform?: unknown;
}
export interface LoaderContext<Env = Record<string, unknown>> extends RouteRequestContext<Env> {
  readonly locale: string;
  readonly responseHeaders: Headers;
}
export interface ActionContext<Env = Record<string, unknown>> extends LoaderContext<Env> {
  readonly formData: FormData;
}
export type LoaderData<L> = L extends (...args: never[]) => infer R
  ? Exclude<Awaited<R>, Response>
  : undefined;
export interface PageProps<L = unknown, A = unknown> {
  readonly data: LoaderData<L>;
  readonly actionData: ActionData<A> | undefined;
  readonly params: Record<string, string>;
  readonly locale: string;
}
export interface ErrorBoundaryProps {
  readonly status: number;
  readonly error: unknown;
}
export interface ActionFailure<T = unknown> {
  readonly __oeFailure: true;
  readonly status: number;
  readonly data: T;
}
export function redirect(location: string | URL, status?: 301 | 302 | 303 | 307 | 308): Response;
export function fail<T>(status: number, data: T): ActionFailure<T>;
export function notFound(message?: string): never;
export function json<T>(data: T, init?: ResponseInit): Response;
export interface FormProps {
  method?: 'get' | 'post';
  action?: string;
  enctype?: string;
  enhance?: boolean;
  class?: string;
  children?: unknown;
}
export function Form(props: FormProps): JSX.Element;
export interface PageHead {
  lang?: string;
  title?: string;
  description?: string;
  meta?: readonly Record<string, string | number | boolean>[];
  canonical?: string;
  alternates?: readonly { href: string; hreflang?: string }[];
  structuredData?: readonly Record<string, unknown>[];
  dangerouslyHeadFragments?: string[];
}
```

```ts
export interface OpenElementOptions {
  renderer?: 'native';
  dirs?: { routes?: string; islands?: string; components?: string };
  routesDir?: string;
  islandsDir?: string;
  componentsDir?: string;
  layout?: false | 'default' | { import: string; props?: Record<string, unknown>; tagName?: string };
  layouts?: Record<string, false | 'default' | { tagName: string; import: string; props?: Record<string, unknown> }>;
  packageIslands?: string[] | 'auto' | 'manual';
  head?: {
    title?: string;
    description?: string;
    lang?: string;
    favicon?: string;
    ogImage?: string;
    stylesheets?: string[];
    scripts?: readonly { src: string; defer?: boolean; crossOrigin?: string; integrity?: string; injectsIslands?: boolean }[];
  };
  styles?: { tokens?: string };
  i18n?: { locales: readonly string[]; defaultLocale?: string };
  viewTransition?: boolean;
  tailwind?: boolean | { theme?: string[] };
  speculation?: boolean | 'headers' | {
    eagerness?: 'conservative' | 'moderate' | 'immediate';
    prefetch?: readonly string[];
    prerender?: readonly string[];
    exclude?: readonly string[];
  };
  build?: { outDir?: string; manifestBudget?: Record<string, number> };
  middleware?: {
    cors?: boolean;
    corsOrigin?: string | string[];
    corsOriginModule?: string;
    requestId?: boolean;
    logger?: boolean;
    securityHeaders?: boolean;
    csp?: { policy?: string; nonce?: boolean; reportOnly?: boolean };
    use?: string[];
  };
  csrf?: false | { allowedOrigins?: readonly string[] };
  ssg?: { dynamicRouteFailure?: 'fail' | 'warn' };
  budgets?: { islandKB?: number; pageKB?: number; totalJsKB?: number };
  ledger?: boolean | string;
  adapters?: readonly OpenElementAdapter[];
  criticalAssets?: Record<string, unknown>;
  island?: { upgradeStrategy?: 'load' | 'idle' | 'visible' | 'only' | 'none' };
  ssr?: { noExternal?: (string | RegExp)[] };
}
export function openElement(options?: OpenElementOptions): Plugin[];
```
