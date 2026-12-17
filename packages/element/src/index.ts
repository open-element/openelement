/** Component authoring entry. Load the CSS module declarations through `@openelement/element/css-modules`. */
export { collectPublicProps } from './internal/core/props-utils.ts';
export type { SsrAdmissionDecision } from '@openelement/protocol/render';
export {
  consumeContext,
  createContext,
  provideContext,
  releaseConsumedContext,
} from './internal/core/signal-context.ts';
export type { Context } from './internal/core/signal-context.ts';
export type { RenderError } from './internal/core/errors.ts';
export { assertValidTagName, isValidTagName } from './internal/core/tag-utils.ts';
export { ERROR_PREFIX } from '@openelement/protocol/errors';
export {
  formatError,
  OpenElementError,
  reportError,
  setErrorTelemetryHook,
} from './internal/core/errors.ts';
export type { ErrorTelemetryHook } from '@openelement/protocol/errors';
export { computed, effect, signal } from './internal/signal/index.ts';
export type { ReadonlySignal, Signal } from '@openelement/protocol/signal';
/** @experimental Compiler intrinsics for component setup, lifecycle and context. */
export {
  onConnect,
  onDispose,
  onError,
  onPropertyChange,
  ref,
  useContext,
  useHost,
} from './internal/core/compile-lifecycle.ts';
export {
  DANGEROUS_KEYS,
  isDangerousKey,
  isSafeAttributeName,
  trustedHtml,
} from './internal/core/security.ts';
export { injectPropsSafe } from './internal/core/security.ts';
export type { TrustedHtml } from './internal/core/security.ts';
export {
  createDocumentStyleResources,
  documentStreamParts,
  escapeAttr,
  escapeHtml,
  wrapInDocument,
} from './internal/core/html-escape.ts';
export type { DocumentStyleResources } from './internal/core/html-escape.ts';
// Shared URL sink policy used by server rendering and generated DOM writes.
export {
  STREAM_FRAME_FORBIDDEN_TAGS,
  STREAM_FRAME_UNSAFE_URL,
  STREAM_FRAME_URL_ATTRIBUTES,
  STREAM_FRAME_URL_CONTROL_MAX,
  unsafeStreamFrameAttribute,
} from '@openelement/protocol/stream-frame-policy';
export {
  IDLE_FALLBACK_TIMEOUT_MS,
  MAX_ACTION_BODY_BYTES,
  MAX_COMPOSITION_DEPTH,
} from '@openelement/protocol/policy';
export type { IslandOptions } from '@openelement/protocol/island';
export { StyleSheet } from './internal/core/style-sheet.ts';
export { createLogger } from './internal/core/logger.ts';
export type { Logger } from './internal/core/logger.ts';
export type { StyleSheetLike } from '@openelement/protocol/style-sheet';
export { deepGetElementById, ensureDeepFragmentNavigation } from './internal/core/deep-fragment.ts';
export { ensurePreHydrationClickCapture } from './internal/compiled/runtime/pre-upgrade-capture.ts';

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
  HydrationStrategy,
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
