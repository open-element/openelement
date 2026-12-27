/** Component authoring entry. Load the CSS module declarations through `@openelement/element/css-modules`. */
export type { SsrAdmissionDecision } from '@openelement/protocol/render';
export {
  consumeContext,
  createContext,
  releaseConsumedContext,
} from './internal/core/signal-context.ts';
export type { Context } from './internal/core/signal-context.ts';
export type { RenderError, RuntimeErrorEvent } from './internal/core/errors.ts';
export { assertValidTagName, isValidTagName } from './internal/core/tag-utils.ts';
export { ERROR_PREFIX } from '@openelement/protocol/errors';
export {
  formatError,
  OpenElementError,
  reportError,
  setErrorTelemetryHook,
} from './internal/core/errors.ts';
export type { ErrorTelemetryHook } from '@openelement/protocol/errors';
export { batch, computed, effect, signal, untrack } from './internal/signal/index.ts';
export type { ReadonlySignal, Signal, WritableSignal } from '@openelement/protocol/signal';
/** @experimental Compiler intrinsics for component setup, lifecycle and context. */
export {
  onConnect,
  onDispose,
  onError,
  onPropertyChange,
  provideContext,
  ref,
  useContext,
  useHost,
} from './internal/core/compile-lifecycle.ts';
export type { LifecycleEnv } from './internal/core/compile-lifecycle.ts';
export {
  DANGEROUS_KEYS,
  isDangerousKey,
  isSafeAttributeName,
  trustedHtml,
} from './internal/core/security.ts';
export type { TrustedHtml } from './internal/core/security.ts';
export {
  createDocumentStyleResources,
  documentStreamParts,
  escapeAttr,
  escapeHtml,
  wrapInDocument,
} from './internal/core/html-escape.ts';
export type { DocumentStyleResources } from './internal/core/html-escape.ts';
export type { IslandOptions } from '@openelement/protocol/island';
export { StyleSheet } from './internal/core/style-sheet.ts';
export { createLogger } from './internal/core/logger.ts';
export type { Logger } from './internal/core/logger.ts';
export type { StyleSheetLike } from '@openelement/protocol/style-sheet';

export { renderToString } from './internal/compiled/server/render-pipeline.ts';
export type { RenderToStringOptions } from './internal/compiled/server/render-pipeline.ts';
export { __setRequestTimeStyleSheetUrls } from './internal/compiled/server/style-links.ts';

/** Explicit compatibility contracts retained on the frozen root surface. */
export type {
  Action,
  ActionContext,
  ActionResult,
  Loader,
  LoaderContext,
  ProblemDetails,
  ServerRouteContext,
  ServerRouteMetadata,
} from '@openelement/protocol/data';
export { ACTION_FETCH_HEADER, PROBLEM_JSON_MEDIA_TYPE } from '@openelement/protocol/data';
export type {
  LayoutConfig,
  CompatibilityClassification,
  CompatibilityTier,
  ComponentLayer,
  FrameworkOptions,
  LocalePath,
  Middleware,
  RouteEntry,
  SpecialFileType,
} from '@openelement/protocol/framework';
export { HYDRATION_STRATEGIES } from '@openelement/protocol/framework';
export type { OpenElementRouteKind, OpenElementRouteNode } from '@openelement/protocol/app-model';
export type {
  OpenElementAttribute,
  OpenElementCssPart,
  OpenElementDeclaration,
  OpenElementEvent,
  OpenElementPackageManifest,
  OpenElementSlot,
} from '@openelement/protocol/manifest';

export { defineElement } from './define-element.ts';
export { errorCodes } from './error-catalog.ts';
export type {
  DefinedElement,
  DefineElementOptions,
  ElementPropertyOption,
  RootMode,
  HydrationStrategy,
} from './define-element.ts';

export { provideContext as attachContextProvider } from './internal/core/signal-context.ts';

export { warnOnce, createWarnScope } from './internal/core/logger.ts';
export type { WarnScope } from './internal/core/logger.ts';
export { SsrRenderError } from './internal/core/errors.ts';
export { deepGetElementById, ensureDeepFragmentNavigation } from './internal/core/deep-fragment.ts';
export { ensurePreHydrationClickCapture } from './internal/compiled/runtime/pre-upgrade-capture.ts';

export { MAX_ACTION_BODY_BYTES, IDLE_FALLBACK_TIMEOUT_MS } from '@openelement/protocol/policy';
export { CompilerErrorCode, ErrorCode } from '@openelement/protocol/errors';
export {
  compilerDiagnosticsToEnvelopes,
  diagnosticReport,
  errorToEnvelope,
  serializeDiagnosticReport,
} from '@openelement/protocol/diagnostics';
export type {
  DiagnosticEnvelope,
  DiagnosticReport,
  ProjectableCompilerDiagnostic,
} from '@openelement/protocol/diagnostics';
export { forbiddenSinkReason } from '@openelement/protocol/forbidden-sinks';
export {
  ISLAND_PROPERTY_DEFAULT_MAX_DEPTH,
  ISLAND_PROPERTY_FIELDS,
  ISLAND_PROPERTY_NAME,
  resolveIslandPropertyAttribute,
} from '@openelement/protocol/island';
export type { IslandTransformOptions } from '@openelement/protocol/island';
export { ISLAND_ADMISSION } from '@openelement/protocol/island-admission';
export { GENERATED_PROP_SEED } from '@openelement/protocol/part-program';
export {
  ENTRY_REGISTRATION_OWNERS,
  SSR_REGISTRY_GENERATED_HOSTS,
  SSR_REGISTRY_ORIGINAL_DEFINE,
  SSR_REGISTRY_STUB_MARKER,
} from '@openelement/protocol/registry-markers';
export {
  decodeUrlSchemeCharacterReferences,
  unsafeUrlSchemeAttribute,
} from '@openelement/protocol/stream-frame-policy';
export {
  STYLE_SHEET_LIVE,
  STYLE_SHEET_READY,
  STYLE_SHEET_URL,
} from '@openelement/protocol/style-sheet';
export { VOID_TAGS } from '@openelement/protocol/void-tags';
export {
  EMPTY_CLIENT_ASSET_MANIFEST,
  serializeClientAssetsModule,
} from '@openelement/protocol/client-assets';
export type { ClientAssetManifest, ClientIslandAsset } from '@openelement/protocol/client-assets';
export { ROUTER_MODULE_VOCABULARY } from '@openelement/protocol/module-vocabulary';
export type { ComponentManifest, ComponentManifestComponent } from '@openelement/protocol/manifest';
export type { OpenElementRequestHandler, RuntimeContext } from '@openelement/protocol/runtime';
export type {
  ApiRouteDecl,
  BuildArtifacts,
  BuildClientAsset,
  BuildI18nOptions,
  BuildIslandInput,
  BuildManifestArtifact,
  BuildOutputOptions,
  BuildPackageIslandOptions,
  BuildPageArtifact,
  BuildPlan,
  BuildRouteInput,
  ClientIslandEntry,
  CorsOriginConfig,
  CspConfig,
  DocumentConfig,
  EntryDescriptor,
  ImportDecl,
  IslandDecl,
  IslandDeliveryStrategy,
  LayoutDecl,
  LayoutPlan,
  MiddlewareDecl,
  MiddlewareScopeDecl,
  PageRouteDecl,
  RendererDecl,
  ResolvedLayout,
  RouteInfoEntry,
  SpeculationRulesOptions,
  SsgBehaviorOptions,
  SsgPageOutput,
  SsgRenderEvidence,
  SsgRenderOptions,
  SsgRenderSummary,
  SsrAdmissionPlan,
  SsrBundle,
  StaticComponentDecl,
} from '@openelement/protocol/ssg';
