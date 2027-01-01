/** Shared records and syntax predicates for the lexical resolver. */
import ts from 'typescript';

/** A half-open authored source range (UTF-16 code units, TS position unit). */
export interface SourceSpan {
  readonly file: string;
  readonly start: number;
  readonly end: number;
  /** 1-based line of `start`. */
  readonly line: number;
  /** 1-based column of `start`. */
  readonly column: number;
}

/** Stable within one compilation; not serialized. */
export interface ScopeId {
  readonly moduleId: string;
  /** Scope-chain path: `"0.2.1"` = module → second child → first child. */
  readonly path: string;
}

/** Binding identity. Never contains a `ValueKind` (§3 rule). */
export interface BindingId {
  readonly scope: ScopeId;
  readonly name: string;
  /**
   * Ordinal among declarations of this name in the scope. `0` for every legal
   * merge (declaration merging keeps one identity); raised only when an illegal
   * duplicate has to be recovered as a second identity.
   */
  readonly declarationOrder: number;
}

/** Syntactic form of one declaration. Immutable once built. */
export type DeclarationKind =
  | 'var'
  | 'let'
  | 'const'
  | 'function'
  | 'class'
  | 'class-name'
  | 'param'
  | 'import'
  | 'catch';

/** Classification; mutable (a host may learn or refine it later). */
export type ValueKind = 'signal' | 'computed' | 'prop' | 'plain' | 'unknown';

/** What an imported symbol *is* — a role, not a value category (§6). */
export type SymbolRole = 'factory' | 'value' | 'type' | 'namespace' | 'unknown';

/** Where the binding came from (§3). */
export type BindingOrigin =
  | { readonly form: 'local' }
  /** ONLY the component's original props object parameter (named record). */
  | { readonly form: 'prop-param' }
  /**
   * ONE shorthand member of a destructured props parameter (`function C({a})`).
   * A18-06 / #1820 lowers the parameter to the named props record, so a read of
   * the local is a LIVE `props.<propName>` read (per-read getter semantics),
   * not a snapshot: the compiler rewrites the lowered text and the emission
   * classifies the read as a props read. A `const {a} = props` INSIDE the body
   * stays `local` (the documented snapshot rule, TSX-03/TSX-28).
   */
  | { readonly form: 'prop-param-member'; readonly propName: string }
  | {
      readonly form: 'import';
      readonly specifier: string;
      /** `null` means a default import (or a namespace import, §6). */
      readonly importedName: string | null;
    }
  | { readonly form: 'builtin'; readonly name: string };

/** One syntactic declaration contributing to a binding. */
export interface DeclarationRecord {
  readonly kind: DeclarationKind;
  /** Points at the authored binding name (the diagnostic location). */
  readonly span: SourceSpan;
  /** True when this record is the one that carries the initializer/value. */
  readonly initializing: boolean;
}

/** Classification provenance: syntax-derived or host-supplied (§3). */
export type ClassificationSource = 'syntax' | 'host-classifier' | 'unresolved';

/** One resolved binding: every declaration that merged into it. */
export interface ResolvedBinding {
  readonly id: BindingId;
  readonly declarations: readonly DeclarationRecord[];
  readonly value: ValueKind;
  readonly origin: BindingOrigin;
  /** Authored declaration sites; the first record's span is canonical. */
  readonly declarationSpan: SourceSpan;
  readonly classifiedBy: ClassificationSource;
  /**
   * §6 symbol role (factory/value/type/namespace/unknown) when known. Kept
   * next to—not inside—`ValueKind` so a factory symbol is never mistaken for
   * the value it produces.
   */
  readonly role: SymbolRole | null;
}

// ─── §6 host import-classifier contract ─────────────────────────────────────

/** What calling a factory produces, when the host knows it. */
export interface FactoryResult {
  readonly call: 'signal' | 'computed' | 'unknown';
}

/**
 * The host-supplied classifier for module symbols (§6). The resolver never
 * infers a role from a name; every cross-module question goes through this
 * interface. A host may omit `classifyMember`; namespace member reads then stay
 * `unknown` (§6.1) and fail closed only where a kind is required.
 */
export interface ImportClassifier {
  /** Role of the imported symbol (alias already resolved). */
  classifySymbol(moduleSpecifier: string, importedName: string | null): SymbolRole | undefined;
  /** Value kind of the binding, when the host knows it directly. */
  classifyValue(moduleSpecifier: string, importedName: string | null): ValueKind | undefined;
  /** Result kind of a factory call, when the host knows it. */
  classifyCall(moduleSpecifier: string, importedName: string | null): FactoryResult | undefined;
  /** Optional: classify a namespace member (`ns.x`). */
  classifyMember?(moduleSpecifier: string, memberName: string): SymbolRole | undefined;
}

// ─── §5 four axes ───────────────────────────────────────────────────────────

/** When the expression runs. Dependency selection depends on it (§5). */
export type EvaluationMode = 'setup' | 'inline' | 'handler' | 'derived' | 'per-entry' | 'key';

/** One identifier an expression reads, resolved to a binding. */
export interface ResolvedRead {
  readonly name: string;
  readonly binding: BindingId;
  readonly value: ValueKind;
  readonly span: SourceSpan;
  /** True when the read crosses a function boundary (§5), builtins excepted. */
  readonly capture: boolean;
  /** A handler may write the same binding after reading it. */
  readonly write?: SourceSpan;
  /** Outer prop fields for named and destructured reads. Null means the
   * whole record escaped, absent means this is not a prop read. */
  readonly propMembers?: readonly string[] | null;
}

/** An identifier an expression reads that resolves to nothing (a diagnostic). */
export interface UnresolvedRead {
  readonly name: string;
  readonly span: SourceSpan;
}

/** §5's four axes for one expression, plus the diagnostics and failures. */
export interface ExpressionResolution {
  readonly mode: EvaluationMode;
  readonly reads: readonly ResolvedRead[];
  /** Subset of `reads`: lexical captures. */
  readonly captures: readonly BindingId[];
  /** Subset of `reads`: reactive reads in a tracked mode. */
  readonly dependencies: readonly BindingId[];
  readonly unresolvedReads: readonly UnresolvedRead[];
  readonly diagnostics: readonly ScopeDiagnostic[];
}

// ─── Diagnostics ────────────────────────────────────────────────────────────

/**
 * Where a diagnostic can be located. The resolver reports authored sites, so
 * its findings are `source`; `module` is reserved for a future module-wide
 * finding that has no authored node.
 */
export type ScopeDiagnosticOrigin = 'source' | 'module';

/** A coded, source-located resolver diagnostic. */
export interface ScopeDiagnostic {
  readonly severity: 'error' | 'warning';
  readonly code: string;
  readonly message: string;
  /** The why behind the diagnostic, when a producer separates it from the fix. */
  readonly reason?: string;
  /** The actionable fix, when the producer can name one. */
  readonly fix?: string;
  readonly span: SourceSpan;
  readonly origin: ScopeDiagnosticOrigin;
}

/**
 * The §6 context-boundary refusal vocabulary: the code/message pair for each
 * construct the function-component model refuses.
 *
 * TWO active walks apply the same boundary — the resolver's module/component
 * scans (`scope-resolution-analysis.ts`) and the function frontend's
 * expression walk (`expression-refusals.ts`) — and each emits its own located
 * diagnostic, so the FACTS (the code and the sentence) live here once and both
 * walks read them. A wording edit therefore cannot drift the two entry points,
 * and `semantic-core-single-ownership.test.ts` pins the single declaration.
 *
 * Two documented exceptions stay lane-local, not duplicated: `super` keeps the
 * expression walk's shorter sentence (`\`super\` is not part of the model`)
 * while the resolver scan uses {@link CONTEXT_REFUSAL_FACTS.superRead}, and
 * `with` keeps its own sentence in the statement walk (it shares only
 * {@link CONTEXT_REFUSAL_FACTS.dynamicScope.code} with the `eval` refusal).
 */
export const CONTEXT_REFUSAL_FACTS = {
  thisRead: {
    code: 'OEIR_UNSUPPORTED_THIS',
    message: 'a function component has no `this`; use the props parameter',
  },
  superRead: {
    code: 'OEIR_UNSUPPORTED_SUPER',
    message: '`super` is not part of the function-component model',
  },
  newTarget: {
    code: 'OEIR_UNSUPPORTED_NEW_TARGET',
    message: '`new.target` is not part of the function-component model',
  },
  argumentsRead: {
    code: 'OEIR_UNSUPPORTED_ARGUMENTS',
    message: '`arguments` is not part of the function-component model',
  },
  dynamicScope: {
    code: 'OEIR_DYNAMIC_SCOPE',
    message: 'eval introduces dynamic scope; forbidden by the static resolution model',
  },
} as const;

// ─── Scope tree (inspection surface) ────────────────────────────────────────

export type ScopeKind =
  | 'module'
  | 'function'
  | 'block'
  | 'catch'
  | 'for'
  | 'switch'
  | 'class'
  /** Synthetic parent of the module scope holding builtin globals. */
  | 'global';

/** One lexical scope. Scope paths are internal numbering, not a contract. */
export interface ScopeRecord {
  readonly id: ScopeId;
  readonly kind: ScopeKind;
  readonly parent: ScopeId | null;
  readonly span: SourceSpan;
  /** Function/arrow/method/static-block scopes are function boundaries. */
  readonly functionBoundary: boolean;
  /** Nesting depth, module = 0 (global = -1). */
  readonly depth: number;
  /** Number of function boundaries on the chain, module = 0. */
  readonly functionDepth: number;
}

// ─── Module resolution ──────────────────────────────────────────────────────

/** The function-shaped component roots the resolver is asked about. */
export type ComponentFunction = ts.FunctionDeclaration | ts.FunctionExpression | ts.ArrowFunction;

/** Options for `resolveModule`. */
export interface ResolveModuleOptions {
  /**
   * The function components in this module. Their first parameter is the props
   * parameter (§3 `prop-param` origin) and their subtree is checked for the
   * context-sensitive constructs of §4 (`this`, `arguments`, `super`,
   * `new.target`). Omitted: the module is resolved without component
   * provenance, and those diagnostics are not produced.
   */
  readonly components?: readonly ComponentFunction[];
  /** Host classifier for imported symbols (§6). */
  readonly importClassifier?: ImportClassifier;
  /**
   * Additionally-resolvable Tier 1 global names (the default list is the
   * universal ECMAScript + WinterCG allowlist in `builtin-globals.ts`).
   */
  readonly globals?: readonly string[];
  /**
   * Override the module's client-only phase fact. Omitted: derived from the
   * island sidecar (`ssr: false` / `hydrate: 'only'`), where Tier 2 browser DOM
   * globals are admitted in every scope.
   */
  readonly clientOnly?: boolean;
}

/** A resolved module: bindings, scopes, diagnostics, and the resolution API. */
export interface ResolvedModule {
  readonly moduleId: string;
  readonly file: string;
  readonly sourceFile: ts.SourceFile;
  /** Declaration/import/unsupported-construct findings. */
  readonly diagnostics: readonly ScopeDiagnostic[];
  /** The scope tree, global scope first. */
  readonly scopes: readonly ScopeRecord[];
  /** Authored bindings only; builtin globals are synthesized on read. */
  readonly bindings: readonly ResolvedBinding[];
  /**
   * Resolve one authored expression on the §5 four axes. `node` must belong to
   * this module's `sourceFile`; the call is pure (returns fresh diagnostics)
   * and reads the final binding classifications built by `resolveModule`.
   */
  resolveExpression(
    node: ts.Node,
    mode: EvaluationMode,
    eventRoot?: ts.FunctionLikeDeclaration,
  ): ExpressionResolution;
  /**
   * Lexical resolution of one value-position identifier occurrence (no
   * diagnostics). A declaration/property-name occurrence has no meaning here;
   * callers pass expression identifiers.
   */
  resolveIdentifier(node: ts.Identifier): ResolvedBinding | undefined;
}

/** Stable key for a `BindingId` (identity is never serialized, lookups need one). */
export function bindingKey(id: BindingId): string {
  return `${id.scope.moduleId}#${id.scope.path}#${id.name}#${id.declarationOrder}`;
}

/** Statement-slot of a straight-line declaration; used by the TDZ bound. */
export interface DeclarationSlot {
  readonly statementIndex: number;
  readonly declaratorIndex: number;
}

export interface ImportInfo {
  readonly specifier: string;
  readonly importedName: string | null;
  readonly form: 'named' | 'default' | 'namespace';
  readonly typeOnly: boolean;
}

/** Mutable during the building pass; exposed only as frozen `ResolvedBinding`. */
export interface MutableBinding {
  id: BindingId;
  declarations: DeclarationRecord[];
  value: ValueKind;
  origin: BindingOrigin;
  declarationSpan: SourceSpan;
  classifiedBy: ClassificationSource;
  role: SymbolRole | null;
  readonly scope: ScopeNode;
  declarationSlot: DeclarationSlot | null;
  hasImplementation: boolean;
  importInfo: ImportInfo | null;
}

export interface ScopeNode {
  readonly record: ScopeRecord;
  readonly parent: ScopeNode | null;
  readonly children: ScopeNode[];
  /** Latest binding per name. authoredBindings preserves every recovered identity. */
  readonly byName: Map<string, MutableBinding>;
  /**
   * The statement list this scope owns for the TDZ bound (module source file,
   * function body block, block, static block). `null` = no straight-line bound.
   */
  statements: readonly ts.Statement[] | null;
  statementIndex: Map<ts.Statement, number>;
  /** Ranges where a descendant position must NOT resolve into this scope. */
  readonly exclude: { start: number; end: number }[];
  nextChildOrdinal: number;
  /** The node whose statements are `statements` (TDZ bound); null if none. */
  bodyOwner: ts.Node | null;
}

/** Resolved call-result answer for one initializer (§6.1 chain). */
export type CallKindAnswer =
  /** The callee chain is a host-classified factory; `call` is its result. */
  | { readonly kind: 'classified'; readonly call: 'signal' | 'computed' | 'unknown' }
  /** The callee chain is module-bound but the host could not answer (§6.1). */
  | { readonly kind: 'unanswered' }
  /** Not a host-classified factory call (a local/global call, plain JS). */
  | { readonly kind: 'unclassified' };

export const SCOPE_FUNCTION_KINDS: ReadonlySet<ts.SyntaxKind> = new Set<ts.SyntaxKind>([
  ts.SyntaxKind.FunctionDeclaration,
  ts.SyntaxKind.FunctionExpression,
  ts.SyntaxKind.ArrowFunction,
  ts.SyntaxKind.MethodDeclaration,
  ts.SyntaxKind.Constructor,
  ts.SyntaxKind.GetAccessor,
  ts.SyntaxKind.SetAccessor,
]);

export type ScopeFunctionNode =
  | ts.FunctionDeclaration
  | ts.FunctionExpression
  | ts.ArrowFunction
  | ts.MethodDeclaration
  | ts.ConstructorDeclaration
  | ts.GetAccessorDeclaration
  | ts.SetAccessorDeclaration;

export function isScopeFunctionNode(node: ts.Node): node is ScopeFunctionNode {
  return SCOPE_FUNCTION_KINDS.has(node.kind);
}

export const LEXICAL_KINDS: ReadonlySet<DeclarationKind> = new Set<DeclarationKind>([
  'let',
  'const',
  'class',
]);

export const REACTIVE_KINDS: ReadonlySet<ValueKind> = new Set<ValueKind>([
  'signal',
  'computed',
  'prop',
]);

/** The tracked-slot modes of §5: the binding kind is required there (§6.1). */
export const TRACKED_MODES: ReadonlySet<EvaluationMode> = new Set<EvaluationMode>([
  'inline',
  'derived',
  'per-entry',
]);

/** Half-open authored node range in UTF-16 code units, excluding leading trivia. */
export function sourceSpan(sourceFile: ts.SourceFile, node: ts.Node): SourceSpan {
  return sourceRange(sourceFile, node.getStart(sourceFile), node.getEnd());
}

export function sourceRange(sourceFile: ts.SourceFile, start: number, end: number): SourceSpan {
  const position = sourceFile.getLineAndCharacterOfPosition(start);
  return {
    file: sourceFile.fileName,
    start,
    end,
    line: position.line + 1,
    column: position.character + 1,
  };
}

export function emptySpan(file: string): SourceSpan {
  return { file, start: 0, end: 0, line: 1, column: 1 };
}

export function unwrapExpression(node: ts.Expression): ts.Expression;
export function unwrapExpression(node: ts.Node): ts.Node;
export function unwrapExpression(node: ts.Node): ts.Node {
  let current = node;
  for (;;) {
    if (
      ts.isParenthesizedExpression(current) ||
      ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isNonNullExpression(current) ||
      ts.isTypeAssertionExpression(current)
    ) {
      current = current.expression;
      continue;
    }
    return current;
  }
}

export function isVarDeclarationList(list: ts.VariableDeclarationList): boolean {
  return (list.flags & ts.NodeFlags.BlockScoped) === 0;
}

export function lexicalKindOf(list: ts.VariableDeclarationList): 'let' | 'const' {
  return (list.flags & ts.NodeFlags.Const) !== 0 ? 'const' : 'let';
}

export function isNewTarget(node: ts.Node): boolean {
  return (
    ts.isMetaProperty(node) &&
    node.keywordToken === ts.SyntaxKind.NewKeyword &&
    node.name.text === 'target'
  );
}
