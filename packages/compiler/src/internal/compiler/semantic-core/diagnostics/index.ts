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
import type { DiagnosticEnvelope } from '@openelement/protocol/diagnostics';

export interface CompilerDiagnostic {
  code: string;
  message: string;
  file: string;
  line: number;
  character: number;
  start: number;
  end: number;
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

/** Flatten a TypeScript parse diagnostic without leaking compiler internals. */
export function diagnosticMessage(diagnostic: ts.Diagnostic): string {
  return ts.flattenDiagnosticMessageText(diagnostic.messageText, ' ');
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

/**
 * The record fields the envelope projection reads — the structural subset
 * both a full {@linkcode CompilerDiagnostic} and the build-carried record
 * (the `this.error()` projection, which drops the compiler-internal range)
 * satisfy.
 */
export type ProjectableCompilerDiagnostic = Pick<
  CompilerDiagnostic,
  'code' | 'message' | 'file' | 'line' | 'character'
>;

/**
 * Project the compiler's already-structured diagnostics onto the protocol's
 * {@linkcode DiagnosticEnvelope} shape. An empty list projects to an empty
 * list — the caller keeps its own fallback rather than inventing a record.
 */
export function compilerDiagnosticsToEnvelopes(
  diagnostics: ReadonlyArray<ProjectableCompilerDiagnostic>,
): DiagnosticEnvelope[] {
  return diagnostics.map((diagnostic) => ({
    code: diagnostic.code,
    severity: 'error',
    phase: 'build',
    message: diagnostic.message,
    file: diagnostic.file,
    line: diagnostic.line,
    column: diagnostic.character,
  }));
}

// ─── Exit-side record (#1612) ────────────────────────────────────────
//
// Rolldown flattens `this.error()`'s structured record into a display error —
// the thrown build error carries neither the diagnostics array nor the OEC
// codes — so the build exit cannot read the record off the THROWN error. The
// hosts of the projection therefore record the envelopes at the `this.error()`
// boundary, BEFORE the flattening, and the host CLI drains them into the exit
// aggregate. Discipline matches `style-requests.ts`: one build per process,
// the exit drains exactly once, and a fresh build clears before it starts.

let exitRecord: DiagnosticEnvelope[] = [];

/** Record one compile failure's envelopes for the build exit (#1612). */
export function recordCompilerDiagnostics(
  diagnostics: ReadonlyArray<ProjectableCompilerDiagnostic>,
): void {
  exitRecord.push(...compilerDiagnosticsToEnvelopes(diagnostics));
}

/** Drain the recorded envelopes: the exit reads them exactly once. */
export function takeCompilerDiagnostics(): DiagnosticEnvelope[] {
  const drained = exitRecord;
  exitRecord = [];
  return drained;
}

/** Clear without reading — the hygiene a fresh build invocation starts with. */
export function clearCompilerDiagnostics(): void {
  exitRecord = [];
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
