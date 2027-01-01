/** Component authoring entry. Load the CSS module declarations through `@openelement/element/css-modules`. */
export { batch, computed, effect, signal, untrack } from './internal/signal/index.ts';
export type { ReadonlySignal, Signal, WritableSignal } from '@openelement/protocol/signal';

export {
  emit,
  onConnect,
  onDispose,
  onError,
  onPropertyChange,
  provideContext,
  ref,
  useContext,
  useFormInternals,
  useHost,
} from './internal/core/compile-lifecycle.ts';
export type { EmitOptions, LifecycleEnv } from './internal/core/compile-lifecycle.ts';

export { createContext } from './internal/core/signal-context.ts';
export { provideContext as attachContextProvider } from './internal/core/signal-context.ts';
export type { Context } from './internal/core/signal-context.ts';

export { defineElement } from './define-element.ts';
export type {
  DefinedElementComponent,
  DefineElementOptions,
  ElementPropertyOption,
  RootMode,
} from './define-element.ts';

export { trustedHtml } from './internal/core/security.ts';
export type { TrustedHtml } from './internal/core/security.ts';

export {
  formatError,
  OpenElementError,
  reportError,
  setErrorTelemetryHook,
} from './internal/core/errors.ts';
export type { RenderError, RuntimeErrorEvent } from './internal/core/errors.ts';
export type { ErrorTelemetryHook } from '@openelement/protocol/errors';
export { errorCodes } from './error-catalog.ts';
