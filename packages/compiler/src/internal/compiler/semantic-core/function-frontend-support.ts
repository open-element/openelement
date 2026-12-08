/**
 * The function frontend's shared leaves: the compiler-erased intrinsic module
 * specifiers and the resolver-refusal projection.
 *
 * Split out of `function-frontend.ts` (Alpha18 bigpass-l2); every body below
 * is the original file's text, moved verbatim. Both leaves are imported by more
 * than one pass, so they live below every pass module.
 */
import ts from 'typescript';
import { CODES, unwrap } from './component-body-grammar.ts';
import type { CompilerDiagnostic } from './diagnostics/index.ts';
import type { FunctionModelResource } from './function-model.ts';
import type { ComponentFunction, ResolvedModule, ScopeDiagnostic } from './scope-resolution.ts';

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

/**
 * The builder surface the intrinsic-provenance rule reads. Structural on
 * purpose: the helper lives below the pass modules, and a named import of the
 * builder *class* here would close an import cycle the pass tables exist to
 * avoid.
 */
export interface LifecycleIntrinsicHost {
  readonly resolved: Pick<ResolvedModule, 'resolveIdentifier'>;
}

/**
 * The ONE binding-provenance rule for the compiler-erased intrinsics: the
 * imported name when `call` invokes a canonical lifecycle intrinsic, or `null`
 * when it invokes anything else.
 *
 * A call is an intrinsic by BINDING PROVENANCE only: the callee must be a
 * value-position identifier whose resolved binding is an import of one of the
 * {@link LIFECYCLE_INTRINSIC_SPECIFIERS} — aliases followed, the two spellings
 * treated identically. A local shadow, a namespace member, a third subpath or
 * a foreign module's same-named factory is NOT an intrinsic and keeps every
 * pre-existing refusal.
 *
 * The four intrinsic families (ref / useHost / lifecycle hooks / context)
 * differ only in WHICH imported name they admit, so the rule returns the name
 * and each consumer compares; the provenance preamble used to be re-spelled in
 * every family.
 */
export function lifecycleIntrinsicImport(
  host: LifecycleIntrinsicHost,
  call: ts.CallExpression,
): string | null {
  const callee = unwrap(call.expression);
  if (!ts.isIdentifier(callee)) return null;
  const binding = host.resolved.resolveIdentifier(callee);
  if (binding === undefined || binding.origin.form !== 'import') return null;
  if (!isLifecycleIntrinsicSpecifier(binding.origin.specifier)) return null;
  return binding.origin.importedName;
}

// ─── Internal helpers ──────────────────────────────────────────────────────

export function fromRefusal(diagnostic: ScopeDiagnostic): CompilerDiagnostic {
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

/** The ESM slot also supplies a collision-free phase name for anonymous recipes. */
export const ANONYMOUS_RECIPE_DEFAULT = 'default';

/**
 * The ONE refusal for a guarded branch local that is not a plain value:
 * component resources (`signal`/`computed`/`ref`/`useHost`/`useContext`
 * declarations and reusable-JSX recipes) belong in setup before the first
 * guard. Both the plain guarded-local pass and the mutable guarded-local pass
 * hand a declaration to the resource builder first, so they share this check
 * and sentence instead of carrying a second copy each.
 */
export const GUARDED_LOCAL_NOT_PLAIN_REFUSAL =
  'a guarded local must be a plain value; component resources belong in setup before the first guard';

/** True when an admitted resource is a plain value the guard arm can snapshot. */
export function isPlainGuardedLocal(resource: FunctionModelResource): boolean {
  return resource.kind === 'local' && resource.recipeId === null;
}

export function anonymousDefaultFunction(statement: ts.Statement): ComponentFunction | undefined {
  if (
    ts.isFunctionDeclaration(statement) &&
    statement.body !== undefined &&
    statement.name === undefined &&
    statement.modifiers?.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword)
  ) {
    return statement;
  }
  if (!ts.isExportAssignment(statement) || statement.isExportEquals) return undefined;
  const expression = unwrap(statement.expression);
  if (
    ts.isArrowFunction(expression) ||
    (ts.isFunctionExpression(expression) && expression.name === undefined)
  )
    return expression;
  return undefined;
}

/** An anonymous default recipe has an ESM identity without an authored binding. */
export interface ComponentCandidate {
  readonly name: string;
  readonly bindingName?: ts.Identifier;
  readonly node: ComponentFunction;
}
