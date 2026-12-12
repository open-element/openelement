/**
 * The generated-text builder: physical-line accounting, source-map segments,
 * indentation, the push/pushParts writers and the entry-local refresh helpers.
 *
 * Split out of `emission.ts` (Alpha18 wave 5) as a verbatim move; the entry
 * re-exports this module's surface unchanged.
 */

import type { SourceSpan } from '../../semantic-core/scope-resolution-contract.ts';
import type { LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import type { EmitState } from './emission-state.ts';
import { bindingKey } from '../../semantic-core/scope-resolution.ts';
import { INTERNAL_PREFIX } from './emission-names.ts';

export function diag(state: EmitState, code: string, message: string, span: SourceSpan): void {
  state.diagnostics.push({
    severity: 'error',
    code,
    message,
    span,
    origin: 'ir-object',
  });
}

export interface SpanLike {
  readonly file: string;
  /** 1-based authored line. */
  readonly line: number;
  /** 1-based authored column. */
  readonly column: number;
}

type LinePart = string | { readonly record: LoweredExpressionRecord };

function currentColumn(state: EmitState): number {
  return state.indent * 2;
}

/** Real newlines in one emitted line element (a multi-line lowered expression). */
function countLineBreaks(line: string): number {
  let count = 0;
  for (const character of line) if (character === '\n') count += 1;
  return count;
}

/** Physical lines a generated fragment occupies (elements may contain newlines). */
export function fragmentLineCount(lines: readonly string[]): number {
  let count = 0;
  for (const line of lines) count += 1 + countLineBreaks(line);
  return count;
}

function addSegment(
  state: EmitState,
  generatedLine: number,
  generatedColumn: number,
  sourceLine: number,
  sourceColumn: number,
  name?: string,
): void {
  const key = `${generatedLine}:${generatedColumn}`;
  if (state.segmentKeys.has(key)) return;
  state.segmentKeys.add(key);
  state.segments.push({
    generatedLine,
    generatedColumn,
    sourceLine,
    sourceColumn,
    ...(name === undefined ? {} : { name }),
  });
}

/** Append one generated line; an authored anchor maps its start position. */
export function push(state: EmitState, text: string, anchor?: SpanLike): void {
  const lineNumber = state.physicalLine + 1;
  if (anchor !== undefined) {
    // Structural anchors map from the generated line start (statement position).
    addSegment(state, lineNumber, 0, anchor.line, anchor.column - 1);
  }
  const line = `${'  '.repeat(state.indent)}${text}`;
  state.lines.push(line);
  state.physicalLine += 1 + countLineBreaks(line);
}

/**
 * Append one generated line containing lowered expression text: the placement
 * is recorded and the A2 expression segments are rebased into module
 * coordinates (multi-line lowering keeps later lines at their own columns).
 */
export function pushParts(state: EmitState, parts: readonly LinePart[], anchor?: SpanLike): void {
  let lineNumber = state.physicalLine + 1;
  let column = currentColumn(state);
  let text = '  '.repeat(state.indent);
  if (anchor !== undefined) addSegment(state, lineNumber, column, anchor.line, anchor.column - 1);
  for (const part of parts) {
    if (typeof part === 'string') {
      text += part;
      const lastBreak = part.lastIndexOf('\n');
      if (lastBreak === -1) {
        column += part.length;
      } else {
        lineNumber += countLineBreaks(part);
        column = part.length - lastBreak - 1;
      }
      continue;
    }
    const record = part.record;
    // A2 segments refer to the raw printer output. Only the first retained
    // line loses columns when we strip the printer's leading whitespace.
    const unpadded = record.lowered.trimStart();
    const leading = record.lowered.slice(0, record.lowered.length - unpadded.length);
    const firstLine = 1 + countLineBreaks(leading);
    const firstColumn = leading.length - leading.lastIndexOf('\n') - 1;
    const lowered = unpadded.trimEnd();
    const startLine = lineNumber;
    const startColumn = column;
    // addSegment keeps the first mapping at each position. Preserve a name
    // that now coincides with the authored expression's start.
    const first = record.segments[0];
    addSegment(
      state,
      startLine,
      startColumn,
      record.authoredSpan.line,
      record.authoredSpan.column - 1,
      first?.generatedLine === firstLine && first.generatedColumn === firstColumn
        ? first.name
        : undefined,
    );
    state.placements.push({
      exprId: record.id,
      generatedLine: startLine,
      generatedColumn: startColumn,
      authoredLine: record.authoredSpan.line,
      authoredColumn: record.authoredSpan.column - 1,
    });
    for (const segment of record.segments) {
      addSegment(
        state,
        startLine + segment.generatedLine - firstLine,
        segment.generatedLine === firstLine
          ? startColumn + segment.generatedColumn - firstColumn
          : segment.generatedColumn,
        segment.sourceLine,
        segment.sourceColumn,
        segment.name,
      );
    }
    text += lowered;
    const lines = lowered.split('\n');
    lineNumber += lines.length - 1;
    column = lines.length === 1 ? startColumn + lowered.length : lines[lines.length - 1]!.length;
  }
  state.lines.push(text);
  state.physicalLine += 1 + countLineBreaks(text);
}

/** Register one generated refresh function with the enclosing entry builder. */
export function registerRefresh(state: EmitState, name: string): void {
  const collector = state.refreshStack[state.refreshStack.length - 1];
  if (collector !== undefined) collector.push(name);
}

/**
 * True when the record reads a name bound by an enclosing list-entry builder
 * (the mapper parameter) or by an enclosing entry-local scope. Such a read has
 * no reactive dependency: a keyed reuse or an unkeyed positional reuse re-binds
 * the parameter through `update(next)`. A zero-dependency slot that reads an
 * entry-local name must therefore still register a refresh closure, otherwise it
 * keeps the first snapshot (the M06b2c defect). A block-bodied mapper's entry
 * locals (`const text = item.label;`) are recorded in `state.guardLocals`, not in
 * `state.entryNames`, and `update(next)` re-evaluates them before the collected
 * refresh closures run.
 */
export function readsEntryLocal(state: EmitState, record: LoweredExpressionRecord): boolean {
  // Outside an entry builder there is nothing to re-run against (a component
  // mount has no `update` hook); keep today's static write byte-identical.
  if (state.refreshStack.length === 0 && state.claimEntry === null) return false;
  return record.reads.some(
    (read) =>
      state.entryNames.has(read.name) ||
      state.entryNames.has(read.binding.name) ||
      state.guardLocals?.has(bindingKey(read.binding)) === true,
  );
}

/**
 * Emit `function <refresh>() { <write> } <refresh>();` and return the refresh
 * name. The caller decides whether it registers with the enclosing entry builder
 * and whether dependency subscriptions are added (zero-dependency vs tracked).
 */
export function emitLocalRefresh(state: EmitState, anchor: SpanLike, write: () => void): string {
  const refresh = nextName(state, 'refresh');
  push(state, `function ${refresh}() {`, anchor);
  state.indent += 1;
  write();
  state.indent -= 1;
  push(state, `}`);
  push(state, `${refresh}();`);
  return refresh;
}

export function nextName(state: EmitState, prefix: string): string {
  return `${INTERNAL_PREFIX}${prefix}${state.counter.value++}`;
}

/**
 * The optional trailing origin argument: `, { file, line, column }` or empty
 * when the emitter has no authored anchor. Both values are compile-time
 * constants; the runtime never parses a source map. `line`/`column` are the
 * 1-based `SpanLike` values, used as-is.
 */
export function originArgs(anchor: SpanLike | undefined, state?: EmitState): string {
  if (anchor === undefined) return '';
  const compact = state?.claimCompact;
  if (compact !== undefined && anchor.file === compact.file) {
    compact.usedFile = true;
    compact.usedLoc = true;
    return `, __oe_loc(${anchor.line}, ${anchor.column})`;
  }
  return `, { file: ${JSON.stringify(anchor.file)}, line: ${anchor.line}, column: ${anchor.column} }`;
}
