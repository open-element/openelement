# Beta 3 草案 · 公开 API

本页列出候选签名和需要验证的契约。签名在编译、发布包和 Oros 切片验证后冻结。

## Element

目标入口为 `.`、`./html`、`./vite`、`./package`、`./jsx-runtime`、`./jsx-dev-runtime`。根入口提供信号、生命周期、Context、`defineElement`、`trustedHtml` 和错误遥测。`html` 提供服务端 HTML 工具。生成代码需要的运行时解析路径须纳入打包验证。

```ts
export type RootMode = 'light' | 'open' | 'closed';
export type HydrationStrategy =
  | 'load' | 'idle' | 'visible' | 'client-only' | { readonly media: string };
export interface ElementPropertyOption {
  attribute?: string | false;
  reflect?: boolean;
}
export interface DefineElementOptions<P extends Record<string, unknown>> {
  tag?: string;
  shadow?: boolean | { mode?: 'open' | 'closed'; delegatesFocus?: boolean };
  formAssociated?: boolean;
  island?: boolean;
  styles?: readonly string[];
  props?: Partial<Record<keyof P, ElementPropertyOption>>;
}
declare const elementBrand: unique symbol;
export type DefinedElement<P> = ((props: P) => JSX.Element) & {
  readonly [elementBrand]: true;
};
export function defineElement<P extends Record<string, unknown>>(
  component: (props: P) => JSX.Element,
  options: DefineElementOptions<P>
): DefinedElement<P>;
```

组件身份使用内部品牌。注册时机、缺省标签生成、冲突处理、属性转换、反射、默认值与 slot 投影须由原型确定。

`signal`、`computed`、`effect`、`batch`、`untrack` 提供响应式能力。生命周期包括 `onConnect`、`onDispose`、`onError`、`onPropertyChange`、`ref`、`useHost`。

```ts
export function createContext<T>(key: symbol, defaultValue: T): Context<T>;
export function provideContext<T>(context: Context<T>, read: () => T): void;
export function useContext<T>(context: Context<T>): ReadonlySignal<T>;
export function attachContextProvider<T>(host: HTMLElement, context: Context<T>, value: T): () => void;
```

跨副本共享调用方提供的同一身份。命令式挂接的命名与生命周期待验证。`trustedHtml()` 只标记已受信任内容，运行时保留对象身份校验。JSON 往返后需由调用方重新判断信任。

## Router

目标入口为 `.`、`./vite`、`./client`、`./http`、`./middleware`。根入口提供 Form、redirect、fail、notFound、json 和页面类型。客户端入口提供匹配与导航，HTTP 入口提供标准 Request/Response 路由，中间件入口提供组合和安全头。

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

`openElement(options)` 是唯一框架配置入口。候选选项覆盖 head、i18n、speculation、viewTransition、csrf、ssg、budgets、ledger 和 adapters。安全默认值见[路由草案](./01-directory-and-routing.md)。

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
  onBuildComplete?(ledger: BuildLedger, outDir: string): Promise<void> | void;
}
```

`AdapterContext`、`VirtualRouteDecl`、`RouteHeadContext` 和 `BuildLedger` 的字段由 Oros 切片确定。按 enforce 和数组顺序执行，重复名称和路由冲突报错。开发期文件依赖与 HMR 失效通知须定义后验证。构建完成钩子只能读取最终账本。异常使构建失败。

## 组件包与 Create

`buildComponentPackage()` 输出版本化 manifest、生成代码和声明。校验 ABI、helper、HTML 标记及运行时范围。Beta 范围必须包含目标预发布版本。Create 只公开创建项目的 CLI。

Element 的 HTML 入口提供 `renderToString`、`wrapInDocument`、`escapeHtml` 和 `escapeAttr`。Vite 入口提供独立组件插件 `element(options?)`。组件包入口提供 `buildComponentPackage({ root, outDir, tsconfig? })`。

Router 的客户端入口提供 `createRouter`、`matchRoute`、`compileRouteMatcher` 和 `URLPatternRouter`。HTTP 入口提供 `URLPatternRouter`、`createRouteMiddleware`、`HttpHandler` 和 `HttpRouteRecord`。中间件入口提供 `composeMiddleware`、`cors`、`csp`、`securityHeaders`、`requestId` 和 `logger`。

JSX 类型接受调用处的水合策略。序列化格式与作者类型分别定义，运行时解码须识别版本。生成代码使用的内部入口在发布包中必须可解析，并纳入 ABI 检查。

## 候选签名细节

以下签名用于类型消费者验证。生命周期回调与运行时资源所有权仍需通过组件重连和服务端渲染验证。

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
export type LoaderData<L> = L extends (...args: any[]) => infer R
  ? Exclude<Awaited<R>, Response> : undefined;
export interface PageProps<L = unknown, A = unknown> {
  readonly data: LoaderData<L>;
  readonly actionData: ActionData<A> | undefined;
  readonly params: Record<string, string>;
  readonly locale: string;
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
  title?: string;
  description?: string;
  canonical?: string;
  alternates?: readonly { href: string; hreflang?: string }[];
  meta?: readonly Record<string, string | number | boolean>[];
  structuredData?: readonly Record<string, unknown>[];
}
```

```ts
export interface OpenElementPluginOptions {
  head?: { lang?: string; title?: string; description?: string; favicon?: string; ogImage?: string };
  i18n?: { locales: readonly string[]; defaultLocale?: string };
  speculation?: boolean | {
    eagerness?: 'conservative' | 'moderate' | 'immediate';
    prefetch?: readonly string[];
    prerender?: readonly string[];
    exclude?: readonly string[];
  };
  viewTransition?: boolean;
  csrf?: false | { allowedOrigins?: readonly string[] };
  ssg?: { dynamicRouteFailure?: 'fail' | 'warn' };
  budgets?: { islandKB?: number; pageKB?: number; totalJsKB?: number };
  ledger?: boolean | string;
  adapters?: readonly OpenElementAdapter[];
}
export function openElement(options?: OpenElementPluginOptions): Plugin[];
```
