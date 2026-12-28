/**
 * ./errors.ts — the package's error façade (#1386 item 3).
 *
 * The contract itself (the {@linkcode OpenElementError} class, the code
 * catalogue, and the phase/severity types) is declared once in
 * `../protocol/errors.ts`, which is import-free so the semantic core and the
 * canonical Part Program protocol can raise framework errors. This module
 * re-exports that contract and adds only the pieces that need the rest of the
 * package: the `SsrRenderError`/`RenderError` subclasses and the telemetry
 * hook plumbing.
 */

import type { RenderError as ProtocolRenderError } from '@openelement/protocol/render';
import {
  DEFAULT_RENDER_ERROR_CODE,
  ErrorCode,
  OpenElementError,
} from '@openelement/protocol/errors';
import type { ErrorPhase, ErrorTelemetryHook } from '@openelement/protocol/errors';

// ─── Well-known error codes / prefix (authoritative source in protocol) ───────

export {
  AuthoringErrorCode,
  ClaimErrorCode,
  CompilerErrorCode,
  ContextErrorCode,
  DEFAULT_RENDER_ERROR_CODE,
  EachKeyErrorCode,
  ERROR_PREFIX,
  ErrorCode,
  FacadeErrorCode,
  frameworkError,
  KernelErrorCode,
  OpenElementError,
  ProgramErrorCode,
  raiseFrameworkError,
  RuntimeErrorCode,
  ServerErrorCode,
  StyleErrorCode,
} from '@openelement/protocol/errors';
export type {
  ErrorPhase,
  ErrorSeverity,
  ErrorTelemetryHook,
  OpenElementErrorOptions,
} from '@openelement/protocol/errors';

// ─── Error formatting helper ────────────────────────────────────────

export { formatError } from '@openelement/protocol/errors';

// ─── SsrRenderError ──────────────────────────────────────────────────
// Thrown by the SSG build pipeline (Router cli/build-ssg.ts) when the
// SSR bundle fails to load or the pipeline throws; re-exported via build-utils.ts.

/**
 * Thrown by the SSG build pipeline when the SSR bundle fails to load or the
 * pipeline throws; re-exported via `@openelement/element/internal/build-utils`. Carries
 * the failing component path plus the original error as `cause`.
 */
export class SsrRenderError extends OpenElementError {
  public readonly componentPath: string;
  public readonly sourceError: Error;

  constructor(componentPath: string, sourceError: Error) {
    super(`SSR render failed: ${componentPath}`, {
      code: ErrorCode.SSR_RENDER_ERROR,
      severity: 'error',
      phase: 'ssr',
      recoverable: false,
      cause: sourceError,
    });
    this.name = 'SsrRenderError';
    this.componentPath = componentPath;
    this.sourceError = sourceError;
  }
}

// ─── Error classes ──────────────────────────────────────────────────

/** Recoverable render-phase error carrying the failing component path and tag. */
export class RenderError extends OpenElementError implements ProtocolRenderError {
  public readonly componentPath: string;
  public readonly tagName: string;

  constructor(
    componentPath: string,
    message: string,
    // Annotated `string` on purpose: the default moved from an inline literal
    // to the catalogue constant, and an inferred literal type would narrow this
    // parameter and reject the caller-supplied codes the signature accepts.
    code: string = DEFAULT_RENDER_ERROR_CODE,
    tagName = '',
    cause?: Error,
  ) {
    super(message, {
      code,
      severity: 'error',
      phase: 'render',
      recoverable: true,
      cause,
    });
    this.name = 'RenderError';
    this.componentPath = componentPath;
    this.tagName = tagName;
  }
}

// ─── Error Telemetry ────────────────────────────────────────────────

/** Public telemetry view of a runtime failure (spec 05). */
export interface RuntimeErrorEvent {
  readonly code: string;
  readonly phase: 'ssr' | 'claim' | 'mount' | 'update' | 'navigation';
  readonly message: string;
  readonly cause?: unknown;
  readonly recoverable: boolean;
}

let telemetryRegistration:
  | { readonly hook: (error: OpenElementError | RuntimeErrorEvent) => void }
  | undefined;

/**
 * Install the process-wide error telemetry hook (replaceable for tests, HMR, multi-app pages).
 *
 * The slot stays single-owner: a later install replaces the current hook
 * (the #1099 reconfiguration contract), it does not stack. The returned
 * unsubscribe removes only its own registration, including when successive
 * registrations use the same callback. Disposing twice or after a reset is a
 * no-op.
 */
export function setErrorTelemetryHook(hook: (error: RuntimeErrorEvent) => void): () => void;
export function setErrorTelemetryHook(hook: ErrorTelemetryHook): () => void;
export function setErrorTelemetryHook(
  hook: ((error: RuntimeErrorEvent) => void) | ErrorTelemetryHook,
): () => void {
  const registration = {
    hook: (error: OpenElementError | RuntimeErrorEvent): void => {
      (hook as (value: unknown) => void)(error);
    },
  };
  telemetryRegistration = registration;
  return () => {
    if (telemetryRegistration === registration) telemetryRegistration = undefined;
  };
}

/** @internal Test isolation only. Not exported from the package public facade. */
export function resetErrorTelemetryHookForTests(): void {
  telemetryRegistration = undefined;
}

/** Report an {@linkcode OpenElementError} to the telemetry hook, or console.error when none is installed. */
export function reportError(error: OpenElementError): void {
  const hook = telemetryRegistration?.hook;
  if (hook !== undefined) {
    try {
      hook(error);
    } catch {
      /* must not throw */
    }
  } else {
    console.error(`[openElement:${error.code}] ${error.message}`);
  }
}

/**
 * Report a spec `RuntimeErrorEvent` to the hook without turning a handled
 * recovery into console noise.
 *
 * The event is delivered as a real `OpenElementError` carrying the event's
 * `code`/`phase`/`message`/`cause`/`recoverable` values. A spec
 * `RuntimeErrorEvent` hook reads only those fields, while a legacy
 * `ErrorTelemetryHook` (which is typed against `OpenElementError`) keeps its
 * `instanceof`, `severity` and `toJSON()` contract instead of receiving a bare
 * object and throwing/silently losing the recovery telemetry.
 */
export function reportRuntimeErrorEvent(event: RuntimeErrorEvent): void {
  const hook = telemetryRegistration?.hook;
  if (hook === undefined) return;
  const error = new OpenElementError(event.message, {
    code: event.code,
    // RuntimeErrorEvent phases include claim/mount/update; OpenElementError
    // carries the phase through for telemetry consumers without widening the
    // public ErrorPhase vocabulary.
    phase: event.phase as ErrorPhase,
    recoverable: event.recoverable,
    ...(event.cause instanceof Error ? { cause: event.cause } : {}),
  });
  if (event.cause !== undefined && error.cause !== event.cause) {
    try {
      Object.defineProperty(error, 'cause', {
        value: event.cause,
        configurable: true,
        writable: true,
      });
    } catch {
      /* best effort for non-Error causes */
    }
  }
  try {
    hook(error as unknown as RuntimeErrorEvent);
  } catch {
    /* must not throw */
  }
}
