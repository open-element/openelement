/**
 * build-diagnostics.ts — the build exit's diagnostics aggregation (#1612).
 *
 * The envelope TYPE is `@openelement/protocol`'s (the types-only contract);
 * this module is the router-side seam between the producers and the CLI exit:
 *
 *   - the plugins record their coded warnings here (the admission scan's
 *     report classes — the "warns through build logs" surface) alongside the
 *     human log line, so a machine-readable exit can replay them;
 *   - the CLI exit walks whatever the build threw — the compiler's structured
 *     OEC record (#1413), an `OpenElementError` from any coded producer (style
 *     plan, SSG pipeline, delivery), a plain error — onto the same envelopes;
 *   - `buildExitReport` assembles the ONE aggregate the exit writes.
 *
 * The collector is process-scoped module state BY CONTRACT: a build runs one
 * process at a time (the CLI one-shot; the test graph is sequential), and
 * `buildApp` resets it at the start of every invocation so back-to-back
 * builds in one process never leak warnings into each other's reports.
 *
 * RK-10 scopes what "process-scoped" means in practice. The record is DEDUPED
 * by (code, location, message) and BOUNDED (one truncation envelope on
 * overflow): a producer that re-records the same warning on every dev rescan
 * cannot duplicate an exit report, and a long-lived process cannot grow the
 * record without bound. The truncation envelope counts DISTINCT dropped
 * warnings, never repeat occurrences: the seen-identity set therefore covers
 * dropped keys too, for the undrained window only (it resets with the record,
 * so it is not a second unbounded growth path). And a dev server owns a serve
 * session ({@linkcode beginServeDiagnosticsScope}: `open:core`'s `configureServer`
 * enters it, the identity-keyed close releases it): the session starts both
 * producers' records empty, ignores dev writes (a dev server writes diagnostics
 * for the overlay and the log, never for an exit report), and clears what it
 * recorded when the last session leaves — so a later build in the same process
 * cannot inherit a dev session's records.
 */

import type { DiagnosticEnvelope, DiagnosticReport } from '@openelement/protocol/diagnostics';
import { diagnosticReport, errorToEnvelope } from '@openelement/protocol/diagnostics';
import { CompilerErrorCode, ErrorCode, OpenElementError } from '@openelement/protocol/errors';
import {
  clearCompilerDiagnostics,
  compilerDiagnosticsToEnvelopes,
  takeCompilerDiagnostics,
} from '@openelement/compiler';
import { formatError, type Logger } from '@openelement/element';

/**
 * The warnings one process keeps between build starts. The collector is a
 * machine-readable aggregate, not a log: dedupe drops a producer's repeated
 * envelope first (a dev rescan re-records the same admission warning), and the
 * capacity bounds whatever a broken producer loop would otherwise grow without
 * limit. Overflow is reported as ONE truncation envelope, never silently.
 */
const BUILD_DIAGNOSTICS_CAPACITY = 200;

/** The bound a build's warning collector keeps; exported for its contract tests. */
export const BUILD_WARNING_RECORD_CAPACITY: number = BUILD_DIAGNOSTICS_CAPACITY;

/** One envelope per (code, location, message) — the dedupe identity. */
function envelopeKey(envelope: DiagnosticEnvelope): string {
  return [
    envelope.code,
    envelope.file ?? '',
    envelope.line ?? '',
    envelope.column ?? '',
    envelope.message,
  ].join('\u0000');
}

/** The warnings recorded during the current build, in report order. */
let recorded: DiagnosticEnvelope[] = [];
/**
 * Identity of every envelope this undrained window has seen — retained AND
 * dropped. It is the dedupe identity for both branches, which is what makes the
 * truncation envelope's count a count of DISTINCT drops (RK-10): a producer
 * that repeats an already-dropped warning cannot inflate it.
 */
const seenWarningKeys = new Set<string>();
/** Distinct warnings the bound dropped since the last drain. */
let droppedWarnings = 0;
/** Open serve-session scopes; while any is open the collector is disabled (RK-10). */
let serveScopes = 0;

function resetRecorded(): void {
  recorded = [];
  seenWarningKeys.clear();
  droppedWarnings = 0;
}

/**
 * Enter a dev-server (serve) diagnostics scope (RK-10).
 *
 * A dev server has NO exit report consumer — its failure surface is the overlay
 * and the log — and it lives for the whole process, so the collector starts
 * empty and ignores writes until the last scope leaves: a long dev session must
 * not grow records for nobody to read, and a later build in the same process
 * must not inherit the session's warnings. The compiler's boundary record has
 * the same rule (a dev write has no exit consumer); it is cleared here because
 * this scope is the router's one serve-session boundary. The returned disposer
 * is idempotent; leaving the LAST scope clears what the session recorded.
 */
export function beginServeDiagnosticsScope(): () => void {
  serveScopes += 1;
  resetRecorded();
  clearCompilerDiagnostics();
  let disposed = false;
  return () => {
    if (disposed) return;
    disposed = true;
    serveScopes = Math.max(0, serveScopes - 1);
    if (serveScopes === 0) {
      resetRecorded();
      clearCompilerDiagnostics();
    }
  };
}

/**
 * Record one build-scoped diagnostic (a coded warning) for the exit report.
 * Deduped and bounded; suppressed inside a serve session (see
 * {@link beginServeDiagnosticsScope}).
 */
export function recordBuildDiagnostic(envelope: DiagnosticEnvelope): void {
  if (serveScopes > 0) return;
  const key = envelopeKey(envelope);
  // Check AND record the identity before the capacity branch: a key already
  // dropped by the bound is a repeat, not another distinct drop.
  if (seenWarningKeys.has(key)) return;
  seenWarningKeys.add(key);
  if (recorded.length >= BUILD_DIAGNOSTICS_CAPACITY) {
    droppedWarnings += 1;
    return;
  }
  recorded.push(envelope);
}

/** Drain the recorded diagnostics: the exit reads them exactly once. */
export function takeBuildDiagnostics(): DiagnosticEnvelope[] {
  const drained =
    droppedWarnings === 0
      ? recorded
      : [
          ...recorded,
          {
            code: 'OE_BUILD_DIAGNOSTICS_TRUNCATED',
            severity: 'warning',
            phase: 'build',
            message:
              `${droppedWarnings} further distinct diagnostic(s) were dropped at the ` +
              `${BUILD_DIAGNOSTICS_CAPACITY}-record bound; fix the first warnings and rerun for ` +
              'the rest.',
          } satisfies DiagnosticEnvelope,
        ];
  resetRecorded();
  return drained;
}

/**
 * Clear BOTH producers' exit records — the router collector and the
 * compiler's boundary record (#1612). `buildApp` starts every invocation
 * here, so back-to-back builds in one process never leak into each other's
 * reports.
 */
export function resetBuildExitRecords(): void {
  resetRecorded();
  clearCompilerDiagnostics();
}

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

/**
 * Report a HANDLED failure — a recovery path that keeps serving and must not
 * swallow the reason (#1616). The dev server's recovery channels (style
 * configuration reload, candidate re-registration, descriptor rescan) catch
 * failures and keep the last good state; the report is the operator's only
 * signal, so it names the failure's code per the envelope (#1612) when the
 * failure carries one, and the prose reason either way.
 */
export function reportRecoveryFailure(channel: Logger, headline: string, error: unknown): void {
  const coded =
    error instanceof OpenElementError
      ? formatDiagnosticLine(errorToEnvelope(error))
      : formatError(error);
  channel.error(`${headline}: ${coded}`);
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
function plainMessage(message: string): string {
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

/**
 * The compiler's structured record as it rides a build error: the shape the
 * `this.error()` projection (#1413) puts on the thrown error, identical to
 * `CompilerDiagnostic` minus the compiler-internal range fields.
 */
interface CarriedCompilerDiagnostic {
  code: string;
  message: string;
  file: string;
  line: number;
  character: number;
}

/** Structural guard: does this value look like the compiler's record? */
function isCarriedCompilerDiagnostic(value: unknown): value is CarriedCompilerDiagnostic {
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

  const members = nativeRouteScanMembers(source);
  if (members) {
    for (const member of members) walkError(member, depth + 1, visited, out);
  }

  const diagnostics = Array.isArray(source.diagnostics)
    ? source.diagnostics.filter(isCarriedCompilerDiagnostic)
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

// ─── Exit assembly ──────────────────────────────────────────────────

/**
 * Assemble the exit's report: the recorded warnings (in the order the build
 * raised them) plus, on a failure, every envelope the thrown failure walks
 * out as. `ok` derives from severities — a warn-only build stays green-side
 * honest, and a clean build answers an empty report (the exit then writes
 * nothing at all).
 *
 * The compiler's boundary record (#1612) joins here: rolldown flattens the
 * structured record off the THROWN error, so the projection hosts record the
 * envelopes before `this.error()` and the exit drains them. When the walk
 * recovered the record from the thrown error anyway (a host that preserves
 * custom error fields), the drained copies are discarded; otherwise the
 * record rides from the boundary — the family envelope says why the build
 * stopped, each member envelope says where.
 */
export function buildExitReport(error: unknown): DiagnosticReport {
  const warnings = takeBuildDiagnostics();
  const failure = error === undefined ? [] : buildFailureEnvelopes(error);
  const compilerEnvelopes = takeCompilerDiagnostics();
  if (
    compilerEnvelopes.length > 0 &&
    !failure.some((envelope) => envelope.code === CompilerErrorCode.DIAGNOSTICS)
  ) {
    const first = compilerEnvelopes[0]!;
    const message =
      typeof (error as { message?: unknown } | null)?.message === 'string' &&
      (error as { message: string }).message.length > 0
        ? plainMessage((error as { message: string }).message)
        : `${compilerEnvelopes.length} source-located diagnostic(s) stopped the compile`;
    failure.unshift(
      {
        code: CompilerErrorCode.DIAGNOSTICS,
        severity: 'error',
        phase: 'build',
        message,
        file: first.file,
      },
      ...compilerEnvelopes,
    );
  }
  return diagnosticReport([...warnings, ...failure]);
}

/** The CLI report and the human log share one projection of a scan warning. */
export function reportScanWarning(
  log: Logger,
  { code, message, file, hint }: Pick<DiagnosticEnvelope, 'code' | 'message' | 'file' | 'hint'>,
): void {
  const warning: DiagnosticEnvelope = {
    code,
    message,
    phase: 'build',
    severity: 'warning',
    ...(file !== undefined ? { file } : {}),
    ...(hint !== undefined ? { hint } : {}),
  };
  recordBuildDiagnostic(warning);
  log.warn(formatDiagnosticLine(warning));
}
