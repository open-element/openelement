export * from './runtime/index.ts';

export { defineElement } from './define-element.ts';
export type {
  DefinedElementComponent,
  DefineElementOptions,
  ElementPropertyOption,
} from './define-element.ts';

export { isTrustedHtml, trustedHtml, unwrapTrustedHtml } from './security.ts';
export type { TrustedHtml } from './security.ts';

export { OpenElementError, formatError } from '@openelement/protocol/errors';
export type {
  CompilerDiagnostic,
  DiagnosticLocation,
  ErrorTelemetryHook,
  OpenElementErrorOptions,
} from '@openelement/protocol/errors';

export { errorCodes } from './error-catalog.ts';
