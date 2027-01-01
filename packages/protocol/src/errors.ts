/** Source location attached to compiler diagnostics and runtime errors. */
export interface DiagnosticLocation {
  file?: string;
  line: number;
  column: number;
}

/** One structured compiler diagnostic. */
export interface CompilerDiagnostic {
  code: string;
  message: string;
  severity: 'error' | 'warning';
  loc?: DiagnosticLocation;
  reason?: string;
  fix?: string;
}

/** Constructor options for {@link OpenElementError}. */
export interface OpenElementErrorOptions {
  loc?: DiagnosticLocation;
  reason?: string;
  fix?: string;
  diagnostics?: readonly CompilerDiagnostic[];
  cause?: unknown;
}

/** Framework error carrying a stable code and optional diagnostics. */
export class OpenElementError extends Error {
  declare readonly code: string;
  declare readonly loc?: DiagnosticLocation;
  declare readonly reason?: string;
  declare readonly fix?: string;
  declare readonly diagnostics?: readonly CompilerDiagnostic[];

  constructor(code: string, message: string, options: OpenElementErrorOptions = {}) {
    super(message);
    this.name = 'OpenElementError';
    this.code = code;
    this.loc = options.loc;
    this.reason = options.reason;
    this.fix = options.fix;
    this.diagnostics = options.diagnostics;
    if (options.cause !== undefined) this.cause = options.cause;
  }
}

/** Telemetry hook invoked with stable error context. */
export type ErrorTelemetryHook = (event: {
  readonly code: string;
  readonly message: string;
  readonly phase: string;
  readonly error: unknown;
}) => void;

/** Format any thrown value as a deterministic human-readable string. */
export function formatError(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  let head: string;
  if (error instanceof OpenElementError) {
    head = `[${error.code}] ${error.message}`;
    if (error.loc) head += ` (${error.loc.file ?? ''}:${error.loc.line}:${error.loc.column})`;
    if (error.reason) head += ` — ${error.reason}`;
    if (error.fix) head += ` Fix: ${error.fix}`;
  } else {
    head = error.message;
  }
  const parts: string[] = [head];
  let cause: unknown = error.cause;
  const seen = new Set<unknown>([error]);
  while (cause instanceof Error && !seen.has(cause)) {
    seen.add(cause);
    parts.push(cause.message);
    cause = cause.cause;
  }
  return parts.join(': ');
}
