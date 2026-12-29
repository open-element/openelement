/**
 * @openelement/router/internal/server-runtime — the typecheckable runtime modules
 * that generated entries import.
 *
 * Generated server entries are route wiring: they select routes, bind
 * renderers, and forward requests. The request-time server semantics they
 * invoke — the generated-app assembly itself (createGeneratedApp: the
 * WinterCG facade over Hono, the composed handler exports, the
 * client-script plumbing, the SSR registry guard, the dispatch table, and
 * the page-render bindings), the WinterCG request scope and the thin
 * Hono-backed built-in middleware, the response/header channel, its
 * commitment gate, the CSP
 * auto-nonce, the page SSR renderer seam, the page descriptor/props
 * projection, the layout composition, the status-page/locale resolution,
 * the action protocol, and the streaming pump (request scope, deferred-field
 * front gate, bounded queue, timeout/cancellation, Part backfill frames, and
 * the browser bootstrap string) — live in the modules re-exported here,
 * directly unit-testable instead of hiding inside codegen template strings.
 * The bundler inlines the import into
 * every generated entry (dev, SSG prerender, Nitro production). The modules
 * never import the Element runtime barrel: the entry injects its Element
 * functions and its serialized build data (admitted tag list, layout plan) at
 * binding time, keeping the runtime graph kernel-free. The only
 * Element edges are the kernel-free `/authoring` leaf's protocol/policy
 * constants (the action fetch header, the problem+json media type, the
 * dangerous-key deny list, the body-limit budget, and the stream policy
 * budgets/frame lists).
 *
 * Authors never import this subpath directly; it is the generated entry's
 * runtime, kept on the package surface because generated code can only
 * resolve declared exports.
 */

export {
  applyCspNonce,
  createCspNonce,
  isSsgPrerenderDispatch,
  mergeChannelHeaders,
  PROTOCOL_HEADERS,
  SSG_PRERENDER_ENV_KEY,
  withMutableHeaders,
} from './response-channel.ts';
export {
  ACTION_FETCH_HEADER,
  actionErrorResponse,
  actionRedirectResponse,
  createActionBodyLimit,
  runActionProtocol,
} from './action-runtime.ts';
export {
  readOpenElementRedirect,
  readOpenElementRedirectResponse,
  redirectLocationFromResponse,
} from '../../../authoring-signals.ts';
export type {
  OpenElementRedirectResponseRead,
  OpenElementRedirectResponseSnapshot,
  OpenElementRedirectSnapshot,
  RedirectStatus,
} from '../../../authoring-signals.ts';
export type {
  ActionExecution,
  ActionLoadContext,
  ActionProtocolOptions,
  ActionProtocolState,
} from './action-runtime.ts';
export {
  composeRouteMiddleware,
  normalizeRouteMiddleware,
  wrapHttpRouteFunction,
  wrapHttpRouteHandlers,
} from './route-middleware.ts';
export { boundRequestScope, createRequestScope, createWinterCgApp } from './wintercg.ts';
export type {
  ApiRouteFunction,
  OpenElementRequestScope,
  RequestScopeRequest,
  WinterCgApp,
  WinterCgFetchMiddleware,
} from './wintercg.ts';
export {
  createCorsMiddleware,
  createLoggerMiddleware,
  createRequestIdMiddleware,
  createSecureHeadersMiddleware,
} from './middleware.ts';
export type { CorsOptions, LoggerOptions, RequestIdOptions } from './middleware.ts';
export {
  createPagePropsRuntime,
  localeFromPath,
  pageDefinition,
  renderFunctionPage,
  renderFunctionPageAwaited,
  routeMeta,
} from '../../../internal/page-render.ts';
export type {
  PageContext,
  PageDefinition,
  PagePropsRuntime,
  PagePropsRuntimeDeps,
  ProjectedProps,
  RouteModule,
} from '../../../internal/page-render.ts';
export { createNativePageRenderer } from './renderer-runtime.ts';
export type {
  NativePageRendererDeps,
  PageSsrRenderer,
  PageSsrSourceInfo,
  ProjectedChildren,
  TrustedHtmlValue,
} from './renderer-runtime.ts';
export { createLayoutRuntime, createStatusHtml, localizeLayoutHref } from './document-runtime.ts';
export type { LayoutRuntime, LayoutRuntimeDeps, StatusHtmlRenderer } from './document-runtime.ts';
// #1470 block e: the generated-app factory and the dispatch/security seams
// the slimmed entry binds (app.ts, route-dispatch.ts, security.ts).
export { createGeneratedApp } from './app.ts';
export type { GeneratedApp, GeneratedAppConfig, GeneratedPageRuntime } from './app.ts';
export { createMethodNotAllowedResponder, createPageHandlerTable } from './route-dispatch.ts';
export { DANGEROUS_KEYS, installSsrRegistryGuard } from './security.ts';
export type { SsrRegistryGuard } from './security.ts';
