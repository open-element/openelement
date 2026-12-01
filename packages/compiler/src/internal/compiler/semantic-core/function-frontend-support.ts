/**
 * The function frontend's shared leaves: the compiler-erased intrinsic module
 * specifiers and the resolver-refusal projection.
 *
 * Split out of `function-frontend.ts` (Alpha18 bigpass-l2); every body below
 * is the original file's text, moved verbatim. Both leaves are imported by more
 * than one pass, so they live below every pass module.
 */
import ts from 'typescript';
import { CODES } from './component-body-grammar.ts';
import type { CompilerDiagnostic } from './diagnostics/index.ts';
import type { ComponentFunction, ScopeDiagnostic } from './scope-resolution.ts';

/**
 * The module specifiers the compiler-erased intrinsics may be imported from
 * (A16-LANE-M, M10-P1/P4; `16b-REF` adds `ref` to the same table).
 *
 * Both spellings name the SAME functions: `@openelement/element/lifecycle` is a
 * side-effect-free subpath that re-exports the identical fail-closed stand-ins,
 * and exists only so an author module's import survives tree shaking — the root
 * entry is flagged in `sideEffects` (it carries the hydration and Block install
 * edges), so importing an intrinsic the compiler will ERASE from the root
 * dragged the generic executor into the client graph for a binding the emitted
 * module never references.
 *
 * Admission is otherwise IDENTICAL for both spellings: the same import form,
 * the same imported names, the same placement/arity/shape rules. A subpath
 * other than this one stays a foreign module (unchanged fall-through to the
 * pre-existing component-body grammar), and an unrelated name imported from
 * `/lifecycle` is not an intrinsic.
 */
const LIFECYCLE_INTRINSIC_SPECIFIERS: ReadonlySet<string> = new Set([
  '@openelement/element',
  '@openelement/element/lifecycle',
]);

/** True when `specifier` is a canonical lifecycle-intrinsic module. */
export function isLifecycleIntrinsicSpecifier(specifier: string): boolean {
  return LIFECYCLE_INTRINSIC_SPECIFIERS.has(specifier);
}

// ─── Internal helpers ──────────────────────────────────────────────────────

export function fromRefusal(
  sourceFile: ts.SourceFile,
  diagnostic: ScopeDiagnostic,
): CompilerDiagnostic {
  return {
    code: CODES.expression,
    message: `[${diagnostic.code}] ${diagnostic.message}`,
    file: diagnostic.span.file,
    line: diagnostic.span.line,
    character: diagnostic.span.column,
    start: diagnostic.span.start,
    end: diagnostic.span.end,
  };
}

/** A discovered component candidate: the function node plus its authored name. */
export interface ComponentCandidate {
  readonly name: string;
  readonly bindingName: ts.Identifier;
  readonly node: ComponentFunction;
}
