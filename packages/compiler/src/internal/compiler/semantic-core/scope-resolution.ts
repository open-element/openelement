// The resolver is one mechanism split by pass (Alpha18 bigpass-l2): the
// scope/binding primitives live in `scope-resolution-core.ts`, the declaration,
// statement-walk and analysis passes in their sibling `scope-resolution-*`
// modules, and the record vocabulary they share in
// `scope-resolution-contract.ts`. This entry keeps the resolver's exported
// surface identical: the same record types, `bindingKey` and `resolveModule`.
/**
 * M03-I-1 — lexical scope resolution (Alpha16a, compiler-private).
 *
 * Design authority: `docs/architecture/m03-scope-resolution.md` (M03-A). This
 * module is **not** exported from `packages/compiler/src/compiler.ts` or any
 * package subpath, and it is not wired into the production compile path: A1 is
 * the resolver + its contract + its tests. A4 owns the production frontend.
 *
 * What it implements, mapped to the design sections:
 *
 * - §3 binding identity split from classification: `ScopeId`, `BindingId`,
 *   `DeclarationKind`, `ValueKind`, `BindingOrigin`, `DeclarationRecord`,
 *   `ResolvedBinding`; declaration merging and redeclaration diagnostics.
 * - §4 lexical scope semantics: `var` hoisting, block scoping, catch, `for`
 *   per-iteration bindings, switch sharing one scope, class outer/inner
 *   bindings, named function/class expression self-name binding, parameter
 *   ordering, and the coded fail-closed diagnostics for constructs outside the
 *   model.
 * - §4.1 TDZ is a **runtime state**: a read always binds lexically; a static
 *   TDZ diagnostic is emitted only inside the provable bound documented below.
 * - §5 four independent axes: `reads` (which bindings an expression reads),
 *   `captures` (a read that crosses a function boundary), `dependencies` (the
 *   reads a tracked slot must subscribe to, selected by mode AND value kind),
 *   and `mode`.
 * - §6/§6.1 host `ImportClassifier`: syntax is authoritative for the module's
 *   own declarations; a host-supplied classifier answers module-symbol
 *   questions (`classifySymbol` → `classifyCall` / `classifyMember`); no
 *   `ts.Program` and no type checker is used as the mechanism.
 *
 * Design-bound decisions (recorded here so review can check them):
 *
 * 1. **Span/diagnostic types are declared in this module**, with the same
 *    field shape as `semantic-ir/types.ts`'s `IrSpan`/`IrDiagnostic`. Reusing
 *    the spike's types would make `semantic-core` depend on a module excluded
 *    from the published package; the adapter that feeds the IR passes these
 *    records through field-for-field.
 * 2. **TDZ provable bound** (the only source of `OEIR_TDZ_READ`): the read is
 *    in the same statement-list scope as the `let`/`const`/`class` declaration
 *    (no nested block, no nested function), the read is not inside a
 *    control-flow construct or a nested class (`if`/loop/`switch`/`try`/
 *    conditional/logical short-circuit/label/class), and the read's
 *    (statement, declarator) slot is at or before the declaring
 *    (statement, declarator) slot. Everything else — closures created before
 *    initialization, calls whose ordering cannot be proven, reads in nested
 *    scopes — stays non-diagnostic (§4.1).
 * 3. **Capture rule**: a read is a capture when it sits inside more function
 *    boundaries than the declaration (§5 "does the read cross a function
 *    boundary"). Builtin globals are never captures. Module-scope reads from
 *    inside a component closure therefore count as captures; a consumer that
 *    only wants component-local captures filters on `origin.form`.
 * 4. **Builtin globals** are a small, documented ECMAScript allowlist. A name
 *    outside it is unresolved (`OEIR_UNRESOLVED_BINDING`) instead of being
 *    silently treated as a local (§4). Hosts extend the list through
 *    `ResolveModuleOptions.globals`; the resolver itself never guesses from a
 *    spelling and never lets ambient state in.
 * 5. **Provisional diagnostic codes** the design names behaviour for but does
 *    not spell: `OEIR_TDZ_READ` (provable TDZ), `OEIR_TYPE_ONLY_VALUE_READ`,
 *    `OEIR_UNCLASSIFIED_BINDING` (tracked slot whose binding kind the host did
 *    not classify), `OEIR_UNSUPPORTED_DECLARATION` (namespace/enum/import=),
 *    `OEIR_UNSUPPORTED_LABEL`.
 * 6. **Value-kind defaults for local declarations**: a local binding is
 *    `plain` by syntax unless the §6.1 factory chain classifies its
 *    initializer, or its initializer is a plain identifier alias of an already
 *    classified binding (kind and import provenance are copied). A call whose
 *    callee is a local/global value stays `plain` — the resolver never guesses
 *    a factory from a spelling; a call whose callee is a module symbol the host
 *    could not classify is `unknown`/`unresolved` and fails closed only where a
 *    kind is required. This is a syntax resolver, not a checker: a local helper
 *    that returns a signal is invisible to it by construction.
 * 7. **`ResolvedBinding.role`** carries the §6 `SymbolRole` next to `value`
 *    (`ValueKind`) so a factory import is known to be a factory while it is
 *    *not* the reactive value the factory produces. §3's field list does not
 *    name the role, but §6 makes it an observable classification result.
 * 8. **Builtin globals are not part of `bindings`**: they are synthesized on
 *    first read (`origin: 'builtin'`, no declaration records, zero span) and
 *    `bindings` lists authored declarations only. The §3 invariant "a binding
 *    has at least one declaration record" therefore applies to authored
 *    bindings.
 * 9. **Two diagnostic surfaces, one per pass**: `resolveModule(...).diagnostics`
 *    carries declaration/import/unsupported-construct findings (nothing that
 *    requires deciding whether a read resolves); `resolveExpression(...)`
 *    returns the per-expression diagnostics (unresolved reads, provable TDZ,
 *    type-only value reads, unclassified tracked slots). The production
 *    frontend resolves exactly the expressions it lowers, so it sees every
 *    diagnostic that applies to authored code it accepts, and no consumer is
 *    required to walk the whole module to get them.
 */
import ts from 'typescript';
import type { ResolvedModule, ResolveModuleOptions } from './scope-resolution-contract.ts';
import { ScopeResolver } from './scope-resolution-core.ts';

// The resolver's original exported type vocabulary, re-exported name-for-name.
// The contract module also exports the internal record helpers the passes
// share (MutableBinding, ScopeNode, the syntax predicates); those stay
// module-private to the family, so the entry's surface is unchanged.
export type {
  SourceSpan,
  ScopeId,
  BindingId,
  DeclarationKind,
  ValueKind,
  SymbolRole,
  BindingOrigin,
  DeclarationRecord,
  ClassificationSource,
  ResolvedBinding,
  FactoryResult,
  ImportClassifier,
  EvaluationMode,
  ResolvedRead,
  UnresolvedRead,
  ExpressionResolution,
  ScopeDiagnosticOrigin,
  ScopeDiagnostic,
  ScopeKind,
  ScopeRecord,
  ComponentFunction,
  ResolveModuleOptions,
  ResolvedModule,
} from './scope-resolution-contract.ts';
export { bindingKey } from './scope-resolution-contract.ts';

/**
 * Resolve the lexical scopes, declarations, reads, captures and dependencies of
 * one module. Pure: the caller hands the parsed source file and the host
 * classifier; the resolver never touches a `ts.Program`, the filesystem or
 * ambient state.
 */
export function resolveModule(
  sourceFile: ts.SourceFile,
  options: ResolveModuleOptions = {},
): ResolvedModule {
  return new ScopeResolver(sourceFile, options).run();
}
