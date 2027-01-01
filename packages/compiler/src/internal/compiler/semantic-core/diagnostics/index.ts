/**
 * Source-aware diagnostics for the compiler boundary.
 *
 * Diagnostics are deliberately small and serializable. The Vite adapter turns
 * the formatted error into its build error, while compiler tests can inspect
 * the structured record without parsing a display string.
 */

import ts from 'typescript';
// The single error dialect (#1386 item 3): a failed compile is catchable by
// code like every other failure this package raises. The error contract is an
// import-free protocol base owner, so the semantic core stays bundler-neutral.
import { CompilerErrorCode, OpenElementError } from '@openelement/protocol/errors';
// The unified machine-readable consumption surface (#1612): the compiler keeps
// its own OEC registry; the envelope is the one shape every consumer reads.
import {
  compilerDiagnosticsToEnvelopes,
  type DiagnosticEnvelope,
  type ProjectableCompilerDiagnostic,
} from '@openelement/protocol/diagnostics';

export interface CompilerDiagnostic {
  code: string;
  severity?: 'error' | 'warning' | 'info';
  message: string;
  file: string;
  line: number;
  character: number;
  start: number;
  end: number;
  /** The why behind the diagnostic, when a producer separates it from the fix. */
  reason?: string;
  /** The actionable fix, when the producer can name one. */
  fix?: string;
  /** Structured source location matching `file`/`line`/`character`. */
  loc?: { readonly file: string; readonly line: number; readonly column: number };
}

/**
 * One compile step refused the module it was handed. Part of the single error
 * dialect (#1386 item 3): an `OpenElementError` carrying
 * {@linkcode CompilerErrorCode.DIAGNOSTICS}, so a build adapter catches a
 * failed compile by code. The per-diagnostic `OEC####` codes stay on each
 * record in `diagnostics` — those locate a source range, this classifies the
 * failure.
 */
export class CompilerDiagnosticError extends OpenElementError {
  readonly diagnostics: CompilerDiagnostic[];

  constructor(diagnostics: CompilerDiagnostic[]) {
    super(
      diagnostics
        .map(
          (diagnostic) =>
            `${diagnostic.file}:${diagnostic.line}:${diagnostic.character} - error ` +
            `${diagnostic.code}: ${diagnostic.message}`,
        )
        .join('\n'),
      {
        code: CompilerErrorCode.DIAGNOSTICS,
        severity: 'error',
        phase: 'build',
        recoverable: false,
      },
    );
    this.name = 'CompilerDiagnosticError';
    this.diagnostics = diagnostics;
  }
}

/** Create one stable source range from a TypeScript AST node. */
export function diagnosticAt(
  sourceFile: ts.SourceFile,
  node: ts.Node,
  code: string,
  message: string,
): CompilerDiagnostic {
  const start = node.getStart(sourceFile);
  const end = node.getEnd();
  const position = sourceFile.getLineAndCharacterOfPosition(start);
  return {
    code,
    message,
    file: sourceFile.fileName,
    line: position.line + 1,
    character: position.character + 1,
    start,
    end,
  };
}

/** The authored 1-based line/column location of one node. */
export function locationOf(
  file: string,
  sourceFile: ts.SourceFile,
  node: ts.Node,
): { readonly file: string; readonly line: number; readonly column: number } {
  const start = node.getStart(sourceFile);
  const position = sourceFile.getLineAndCharacterOfPosition(start);
  return { file, line: position.line + 1, column: position.character + 1 };
}

/** Build one fully located `{ code, loc, reason, fix }` diagnostic record. */
export function locatedDiagnostic(
  sourceFile: ts.SourceFile,
  file: string,
  node: ts.Node,
  code: string,
  reason: string,
  fix: string,
  severity: 'error' | 'warning' = 'error',
): CompilerDiagnostic {
  const base = diagnosticAt(sourceFile, node, code, `${reason}; fix: ${fix}`);
  return {
    ...base,
    severity,
    reason,
    fix,
    loc: { file, line: base.line, column: base.character },
  };
}

/**
 * The ONE authored diagnostic code that a build host outside this package
 * gates on: the conservative "JSX tag this single-module compile cannot
 * resolve" refusal. The generated-leaf emitters spell it from this constant,
 * and the Router's island style admission (which decides on the compiler's own
 * refusal record — GH issue #1847) imports the same symbol instead of copying
 * the literal across the package seam. A rename is then a compile error at
 * every consumer, never a silently re-instated dropped sheet (P6/P8).
 */
export const UNKNOWN_COMPONENT_DIAGNOSTIC_CODE = 'OEIR_LEAF_UNKNOWN_COMPONENT';

// ─── Envelope projection (#1612) ─────────────────────────────────────
//
// The structured record above stays the producer's truth; the envelope is the
// one shape a build exit aggregates for machine consumption. The projection
// never mutates the record: the 1-based `line`/`character` position maps onto
// the envelope's `line`/`column` verbatim, the compile is a build-phase
// failure, and the OEC code rides through untouched (the compiler owns its
// registry — the envelope never re-codes it).

export { compilerDiagnosticsToEnvelopes, type ProjectableCompilerDiagnostic };

// ─── Exit-side record (#1612) ────────────────────────────────────────
//
// Rolldown flattens `this.error()`'s structured record into a display error —
// the thrown build error carries neither the diagnostics array nor the OEC
// codes — so the build exit cannot read the record off the THROWN error. The
// hosts of the projection therefore record the envelopes at the `this.error()`
// boundary, BEFORE the flattening, and the host CLI drains them into the exit
// aggregate. Discipline matches `style-requests.ts`: one build per process,
// the exit drains exactly once, and a fresh build clears before it starts.
//
// RK-10: the record is BOUNDED and DEDUPED. A dev server never drains (its
// failure surface is the overlay and the log, not an exit report) and lives for
// the whole process, so an unbounded push from every failing re-transform grew
// the record for the session's lifetime; the same refusal re-recorded on each
// rescan also duplicated an exit report. The record keeps the first distinct
// envelope per (code, location, message) up to the capacity below, then reports
// ONE truncation envelope — a bounded degradation, never a silent one. The
// router's dev session additionally clears this record when its serve session
// begins and ends, so a later build in the same process cannot inherit it.
//
// The truncation count is DISTINCT drops, so the seen-identity set covers
// dropped keys too: a repeated overflow refusal (the dev re-transform case the
// bound exists for) must not inflate "N further distinct diagnostic(s)" into a
// count of occurrences. The set therefore holds identity strings for the
// current undrained window only — drain/clear/serve-scope boundaries reset it,
// and a repeat adds nothing, so the RK-10 growth fix is unaffected; the emitted
// payload stays capped at EXIT_RECORD_CAPACITY + one envelope.

/**
 * The most distinct envelopes one process keeps between build starts. Distinct,
 * because identical refusals are deduped first: a re-transform cannot evict a
 * diagnostic it merely repeats.
 */
export const EXIT_RECORD_CAPACITY = 200;

/** One authored diagnostic per (code, location, message) — the dedupe identity. */
function envelopeKey(envelope: DiagnosticEnvelope): string {
  return [
    envelope.code,
    envelope.file ?? '',
    envelope.line ?? '',
    envelope.column ?? '',
    envelope.message,
  ].join('\u0000');
}

/** The one envelope a bounded record adds instead of the diagnostics it dropped. */
function truncationEnvelope(dropped: number): DiagnosticEnvelope {
  return {
    code: 'OE_COMPILER_DIAGNOSTICS_TRUNCATED',
    severity: 'warning',
    phase: 'build',
    message:
      `${dropped} further distinct compiler diagnostic(s) were dropped at the ` +
      `${EXIT_RECORD_CAPACITY}-record bound; fix the first failures and rerun for the rest.`,
  };
}

let exitRecord: DiagnosticEnvelope[] = [];
/**
 * Identity of every envelope this undrained window has seen — retained AND
 * dropped. It is the dedupe identity for both branches, which is what makes the
 * truncation envelope's count a count of DISTINCT drops (RK-10).
 */
const seenEnvelopeKeys = new Set<string>();
/** Distinct diagnostics the bound dropped since the last drain. */
let droppedDiagnostics = 0;

function resetExitRecord(): void {
  exitRecord = [];
  seenEnvelopeKeys.clear();
  droppedDiagnostics = 0;
}

/**
 * Record one compile failure's envelopes for the build exit (#1612).
 *
 * Deduped and bounded (RK-10): a repeated refusal — the same code at the same
 * location with the same message, e.g. a dev re-transform — is recorded once,
 * and the first {@link EXIT_RECORD_CAPACITY} distinct envelopes are kept.
 */
export function recordCompilerDiagnostics(
  diagnostics: ReadonlyArray<ProjectableCompilerDiagnostic>,
): void {
  for (const envelope of compilerDiagnosticsToEnvelopes(diagnostics)) {
    const key = envelopeKey(envelope);
    // Check AND record the identity before the capacity branch: a key already
    // dropped by the bound is a repeat, not another distinct drop.
    if (seenEnvelopeKeys.has(key)) continue;
    seenEnvelopeKeys.add(key);
    if (exitRecord.length >= EXIT_RECORD_CAPACITY) {
      droppedDiagnostics += 1;
      continue;
    }
    exitRecord.push(envelope);
  }
}

/** Drain the recorded envelopes: the exit reads them exactly once. */
export function takeCompilerDiagnostics(): DiagnosticEnvelope[] {
  const drained =
    droppedDiagnostics === 0 ? exitRecord : [...exitRecord, truncationEnvelope(droppedDiagnostics)];
  resetExitRecord();
  return drained;
}

/** Clear without reading — the hygiene a fresh build invocation starts with. */
export function clearCompilerDiagnostics(): void {
  resetExitRecord();
}

// ─── Adapter hand-off (#1413) ────────────────────────────────────────
//
// The structured record above is the truth; a display string is not. Vite's
// `this.error()` accepts `{ id, loc, frame, message }`, so the adapter hands
// the build the same fields a Rollup plugin error carries: the module id for
// module resolution/HMR, the `file:line:column` location, and a rendered code
// frame. The overlay and the CLI then underline the authored line instead of
// printing a bare sentence, and programmatic consumers keep the full
// diagnostics array on the same object.

/** Rollup-compatible error shape emitted by the Vite adapter boundary. */
export interface PluginDiagnosticError {
  id: string;
  loc: { file: string; line: number; column: number };
  frame: string;
  message: string;
  diagnostics: CompilerDiagnostic[];
}

/**
 * Render the authored line and its neighbours with a caret under the recorded
 * range — the frame field a build overlay consumes. Multi-line ranges caret
 * only the first line (Rollup's own frames do the same); an empty or
 * out-of-range location degrades to the nearest real line instead of failing.
 */
export function formatDiagnosticFrame(
  source: string,
  diagnostic: CompilerDiagnostic,
  context = 2,
): string {
  const lines = source.split('\n');
  const lineIndex = Math.min(Math.max(diagnostic.line - 1, 0), lines.length - 1);
  const from = Math.max(0, lineIndex - context);
  const to = Math.min(lines.length - 1, lineIndex + context);
  const gutter = String(to + 1).length;
  const out: string[] = [];
  for (let index = from; index <= to; index++) {
    const text = lines[index] ?? '';
    out.push(`${index === lineIndex ? '>' : ' '} ${String(index + 1).padStart(gutter)} | ${text}`);
    if (index !== lineIndex) continue;
    const column = Math.max(diagnostic.character - 1, 0);
    const span = Math.max(diagnostic.end - diagnostic.start, 1);
    const width = Math.max(1, Math.min(span, Math.max(text.length - column, 1)));
    out.push(`  ${' '.repeat(gutter)} | ${' '.repeat(column)}${'^'.repeat(width)}`);
  }
  return out.join('\n');
}

/**
 * Project compiler diagnostics onto the adapter's error shape. Returns null
 * for an empty diagnostics list: there is nothing to locate or render, and
 * the caller keeps its own fallback rather than inventing a location.
 */
export function diagnosticPluginError(
  diagnostics: CompilerDiagnostic[],
  source: string,
  id: string,
): PluginDiagnosticError | null {
  const first = diagnostics[0];
  if (!first) return null;
  const extra =
    diagnostics.length > 1
      ? ` (+${diagnostics.length - 1} further diagnostic(s) in this module)`
      : '';
  return {
    id,
    loc: { file: first.file, line: first.line, column: first.character },
    frame: formatDiagnosticFrame(source, first),
    message:
      `${first.file}:${first.line}:${first.character} - error ${first.code}: ` +
      `${first.message}${extra}`,
    diagnostics,
  };
}
