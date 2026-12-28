/** Project thrown errors without initializing the Native compiler session. */
import {
  compilerDiagnosticsToEnvelopes,
  errorToEnvelope,
  type DiagnosticEnvelope,
  type ProjectableCompilerDiagnostic,
} from '@openelement/protocol/diagnostics';
import { AdapterErrorCode, isMissingPeerError } from '../../internal/error-codes.ts';
import { CompilerErrorCode, ErrorCode } from '@openelement/protocol/errors';

// ─── Human line ─────────────────────────────────────────────────────

/**
 * Render one envelope as the human log line, keeping the `[CODE]` token
 * contract the classification rule pins (a host matches by code, never by
 * prose). The location rides in parentheses; the fix, when the producer
 * named one, closes the line.
 */
export function formatDiagnosticLine(envelope: DiagnosticEnvelope): string {
  const location = envelope.file
    ? ` (${envelope.file}${
        envelope.line !== undefined
          ? `:${envelope.line}${envelope.column !== undefined ? `:${envelope.column}` : ''}`
          : ''
      })`
    : '';
  const hint = envelope.hint ? ` ${envelope.hint}` : '';
  return `[${envelope.code}] ${envelope.message}${location}${hint}`;
}

// ─── Failure walking ────────────────────────────────────────────────

/**
 * ANSI SGR escapes the bundler paints its messages with. The envelope is a
 * machine-readable surface: a consumer matching on message text must not
 * have to know what color the failure was.
 */
// Intentional ANSI color matching for the machine-readable channel.
// oxlint-disable-next-line no-control-regex
const ANSI_SGR = /\x1b\[[0-9;]*m/g;

/** Strip the bundler's color codes from one message destined for the envelope. */
export function plainMessage(message: string): string {
  return message.replace(ANSI_SGR, '');
}

/**
 * The code shapes the one error dialect raises: the `OE_`-prefixed catalogue,
 * the compiler's `OEC####` records, the pre-dialect `OPEN_ELEMENT_*` values,
 * and the legacy well-known constants. Anything else on a thrown error is the
 * BUNDLER's own classification (rolldown clobbers `code` with
 * `PLUGIN_ERROR`), and the envelope must not launder it into a producer code.
 */
const PRODUCER_CODE =
  /^(?:OE_|OEC\d|OPEN_ELEMENT_|SSR_RENDER_ERROR|BOUNDARY_CAUGHT|RENDER_ERROR|UNKNOWN|(?:ROUTE_SCAN_ERROR|PACKAGE_MANIFEST_ERROR|PACKAGE_SCAN_ERROR)$)/;

/** Structural guard: does this value look like the compiler's record? */
function isProjectableCompilerDiagnostic(value: unknown): value is ProjectableCompilerDiagnostic {
  if (typeof value !== 'object' || value === null) return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.code === 'string' &&
    record.code.length > 0 &&
    typeof record.message === 'string' &&
    typeof record.file === 'string' &&
    typeof record.line === 'number' &&
    Number.isInteger(record.line) &&
    typeof record.character === 'number'
  );
}

/** The error fields the walker reads, structurally — no instanceof across bundles. */
interface WalkerError {
  message?: unknown;
  code?: unknown;
  severity?: unknown;
  phase?: unknown;
  cause?: unknown;
  id?: unknown;
  loc?: unknown;
  diagnostics?: unknown;
  plugin?: unknown;
  pluginCode?: unknown;
  hook?: unknown;
  errors?: unknown;
}

function nativePeerFailure(error: WalkerError): DiagnosticEnvelope | undefined {
  if (error.code !== 'ERR_MODULE_NOT_FOUND' || typeof error.message !== 'string') return;
  for (const name of ['@openelement/compiler', '@openelement/element']) {
    if (!isMissingPeerError(error, name)) continue;
    return {
      code: AdapterErrorCode.NATIVE_PEER_MISSING,
      phase: 'build',
      severity: 'error',
      message: error.message,
      hint:
        name === '@openelement/compiler'
          ? // @openelement/compiler is a workspace-private package inlined into
            // @openelement/element (Beta 3 three-package topology). A missing
            // compiler module therefore means the installed public package is
            // incomplete, never that the author should install the private one.
            'The compiler is bundled inside @openelement/element; repair or reinstall the public package: npm install @openelement/element.'
          : 'Run npm install @openelement/element (if it is already installed, the installation is incomplete — reinstall it).',
    };
  }
}

/** Keep human CLI output and the machine-readable build report aligned. */
export function formatNativeBuildFailure(error: unknown): string | undefined {
  const peer = error && typeof error === 'object' ? nativePeerFailure(error) : undefined;
  return peer ? formatDiagnosticLine(peer) : formatNativeRouteScanFailure(error);
}

/** The exact wrapper thrown by open:core, as reclassified by Rolldown. */
function isNativeRouteScanFailure(
  value: unknown,
): value is WalkerError & { pluginCode: 'ROUTE_SCAN_ERROR'; message: string } {
  if (typeof value !== 'object' || value === null) return false;
  const source = value as WalkerError;
  return (
    source.code === 'PLUGIN_ERROR' &&
    source.plugin === 'open:core' &&
    source.hook === 'buildStart' &&
    source.pluginCode === 'ROUTE_SCAN_ERROR' &&
    source.severity === 'error' &&
    source.phase === 'build' &&
    typeof source.message === 'string' &&
    source.message.length > 0
  );
}

/** Decode Rolldown's aggregate only when it carries the framework's scan failure. */
function nativeRouteScanMembers(error: WalkerError): unknown[] | undefined {
  if (Array.isArray(error.errors) && error.errors.some(isNativeRouteScanFailure)) {
    return error.errors;
  }
}

/** Rolldown uses 1-based lines and 0-based columns. The envelope is 1-based. */
function nativeLocation(source: WalkerError): Pick<DiagnosticEnvelope, 'file' | 'line' | 'column'> {
  const loc = source.loc as { file?: unknown; line?: unknown; column?: unknown } | undefined;
  const file = typeof loc?.file === 'string' && loc.file ? loc.file : source.id;
  if (typeof file !== 'string' || !file) return {};
  if (typeof loc?.line !== 'number' || !Number.isSafeInteger(loc.line) || loc.line < 1) {
    return { file };
  }
  const column = loc.column;
  return {
    file,
    line: loc.line,
    ...(typeof column === 'number' && Number.isSafeInteger(column + 1) && column >= 0
      ? { column: column + 1 }
      : {}),
  };
}

/** One walk step, depth-bounded and cycle-safe. */
function walkError(
  error: unknown,
  depth: number,
  visited: Set<object>,
  out: DiagnosticEnvelope[],
): void {
  if (typeof error !== 'object' || error === null || depth > 10) return;
  if (visited.has(error)) return;
  visited.add(error);
  const source = error as WalkerError;

  const peer = nativePeerFailure(source);
  const members = nativeRouteScanMembers(source);
  if (members) {
    for (const member of members) walkError(member, depth + 1, visited, out);
  }

  const diagnostics = Array.isArray(source.diagnostics)
    ? source.diagnostics.filter(isProjectableCompilerDiagnostic)
    : [];
  if (diagnostics.length > 0) {
    // The compiler family (#1386's classification): the thrown failure IS
    // "one or more source-located diagnostics stopped the compile", so the
    // family code names WHY the build stopped and each member envelope says
    // WHERE — the same split CompilerDiagnosticError carries, read back off
    // the build-carried record.
    const first = diagnostics[0]!;
    out.push({
      code:
        typeof source.code === 'string' && source.code.startsWith('OE_')
          ? source.code
          : CompilerErrorCode.DIAGNOSTICS,
      severity: 'error',
      phase: 'build',
      message:
        typeof source.message === 'string' && source.message.length > 0
          ? plainMessage(source.message)
          : `${diagnostics.length} source-located diagnostic(s) stopped the compile`,
      file: first.file,
    });
    out.push(...compilerDiagnosticsToEnvelopes(diagnostics));
  } else if (isNativeRouteScanFailure(source)) {
    out.push({
      code: source.pluginCode,
      severity: 'error',
      phase: 'build',
      message: plainMessage(source.message),
      ...nativeLocation(source),
    });
  } else if (
    typeof source.code === 'string' &&
    PRODUCER_CODE.test(source.code) &&
    typeof source.severity === 'string' &&
    typeof source.phase === 'string' &&
    typeof source.message === 'string'
  ) {
    // The one error dialect: every coded producer raises this shape, so the
    // envelope reads its fields verbatim (producers keep their codes).
    out.push(errorToEnvelope(error as never));
  } else if (peer) {
    out.push(peer);
  } else if (!members) {
    // An uncoded failure still reports — the UNKNOWN envelope keeps the
    // aggregate total, and a rollup module id rides as the file when present.
    out.push({
      code: ErrorCode.UNKNOWN,
      severity: 'error',
      phase: 'build',
      message:
        typeof source.message === 'string' && source.message.length > 0
          ? plainMessage(source.message)
          : String(error),
      ...(typeof source.id === 'string' ? { file: source.id } : {}),
    });
  }

  if (source.cause !== undefined) walkError(source.cause, depth + 1, visited, out);
}

/**
 * Map one build failure onto envelopes: the compiler's record, a coded
 * producer error, a plain error, and every cause in between — every code the
 * failure carried, in one list.
 */
export function buildFailureEnvelopes(error: unknown): DiagnosticEnvelope[] {
  const out: DiagnosticEnvelope[] = [];
  walkError(error, 0, new Set(), out);
  return out;
}

/** Human projection of the framework's native buildStart failure. */
export function formatNativeRouteScanFailure(error: unknown): string | undefined {
  if (
    isNativeRouteScanFailure(error) ||
    (typeof error === 'object' && error !== null && nativeRouteScanMembers(error as WalkerError))
  ) {
    return buildFailureEnvelopes(error).map(formatDiagnosticLine).join('\n');
  }
}
