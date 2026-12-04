/**
 * The lexical-scope resolver: ONE private state machine whose passes are the
 * method tables in the sibling `scope-resolution-*` modules.
 *
 * Split out of `scope-resolution.ts` (Alpha18 bigpass-l2); every body below is
 * the original file's text moved verbatim. This module owns the resolver state
 * and the scope/binding construction primitives every pass shares, plus the
 * module-level driver (`run`). The sibling tables are installed on this class's
 * prototype after the class declaration: the resolver's passes call each other
 * in both directions, so a receiver-typed table is what keeps every method body
 * byte-identical and the import graph a DAG. Installation fails loudly on a
 * duplicate method name so a future edit cannot silently shadow one pass.
 */
import ts from 'typescript';
import { BUILTIN_GLOBALS } from './builtin-globals.ts';
import { bindingKey } from './scope-resolution-contract.ts';
import {
  emptySpan,
  LEXICAL_KINDS,
  type BindingId,
  type BindingOrigin,
  type ClassificationSource,
  type DeclarationKind,
  type DeclarationSlot,
  type ImportInfo,
  type MutableBinding,
  type ResolvedBinding,
  type ResolvedModule,
  type ResolveModuleOptions,
  type ScopeDiagnostic,
  type ScopeKind,
  type ScopeNode,
  type ScopeRecord,
  type SourceSpan,
  type ValueKind,
} from './scope-resolution-contract.ts';
import { declarationMethods } from './scope-resolution-declarations.ts';
import type { DeclarationMethods } from './scope-resolution-declarations.ts';
import { statementWalkMethods } from './scope-resolution-statement-walk.ts';
import type { StatementWalkMethods } from './scope-resolution-statement-walk.ts';
import { analysisMethods } from './scope-resolution-analysis.ts';
import type { AnalysisMethods } from './scope-resolution-analysis.ts';

export class ScopeResolver {
  // ── pass method tables (implementations installed on the prototype below) ──
  //
  // Each pass module owns its methods as a receiver-typed table; these
  // declarations give the class the merged method vocabulary WITHOUT a second
  // hand-written signature: every entry is the owning table's own type.
  declare declareImports: DeclarationMethods['declareImports'];
  declare declareImportName: DeclarationMethods['declareImportName'];
  declare hoistVars: DeclarationMethods['hoistVars'];
  declare predeclareStatementList: DeclarationMethods['predeclareStatementList'];
  declare predeclareStatement: DeclarationMethods['predeclareStatement'];
  declare walkStatement: StatementWalkMethods['walkStatement'];
  declare walkEmbeddedStatement: StatementWalkMethods['walkEmbeddedStatement'];
  declare buildBlock: StatementWalkMethods['buildBlock'];
  declare functionScopeStart: StatementWalkMethods['functionScopeStart'];
  declare buildFunctionScope: StatementWalkMethods['buildFunctionScope'];
  declare buildStaticBlockScope: StatementWalkMethods['buildStaticBlockScope'];
  declare buildForScope: StatementWalkMethods['buildForScope'];
  declare buildSwitchScope: StatementWalkMethods['buildSwitchScope'];
  declare buildCatchScope: StatementWalkMethods['buildCatchScope'];
  declare buildClassScope: StatementWalkMethods['buildClassScope'];
  declare walkExpression: StatementWalkMethods['walkExpression'];
  declare walkBindingNameExpressions: StatementWalkMethods['walkBindingNameExpressions'];
  declare classifyInitializer: StatementWalkMethods['classifyInitializer'];
  declare classifyFactoryCall: StatementWalkMethods['classifyFactoryCall'];
  declare scanDynamicScope: AnalysisMethods['scanDynamicScope'];
  declare scanComponent: AnalysisMethods['scanComponent'];
  declare isValueReference: AnalysisMethods['isValueReference'];
  declare isCapture: AnalysisMethods['isCapture'];
  declare isTdzBarrier: AnalysisMethods['isTdzBarrier'];
  declare tdzDiagnostic: AnalysisMethods['tdzDiagnostic'];
  declare resolveExpression: AnalysisMethods['resolveExpression'];
  declare resolveIdentifier: AnalysisMethods['resolveIdentifier'];
  declare facade: AnalysisMethods['facade'];

  readonly sf: ts.SourceFile;
  readonly file: string;
  readonly options: ResolveModuleOptions;
  readonly diagnostics: ScopeDiagnostic[] = [];
  readonly scopes: ScopeRecord[] = [];
  readonly authoredBindings: MutableBinding[] = [];
  readonly bindingViews = new Map<MutableBinding, ResolvedBinding>();
  readonly builtins = new Map<string, MutableBinding>();
  readonly declarationBinding = new Map<ts.Node, MutableBinding>();
  readonly propsParameters = new Set<ts.ParameterDeclaration>();
  readonly declaredGlobals: ReadonlySet<string>;
  readonly globalScope: ScopeNode;
  readonly moduleScope: ScopeNode;

  constructor(sf: ts.SourceFile, options: ResolveModuleOptions) {
    this.sf = sf;
    this.file = sf.fileName;
    this.options = options;
    this.declaredGlobals = new Set([...BUILTIN_GLOBALS, ...(options.globals ?? [])]);
    for (const component of options.components ?? []) {
      const props = component.parameters[0];
      if (props !== undefined) this.propsParameters.add(props);
    }
    this.globalScope = this.createScope('global', emptySpan(this.file), null, null, false);
    this.moduleScope = this.createScope('module', this.spanOfNode(sf), sf, this.globalScope, false);
  }

  // ── Entry ────────────────────────────────────────────────────────────────

  run(): ResolvedModule {
    this.setStatementList(this.moduleScope, this.sf, this.sf.statements);
    this.declareImports();
    this.hoistVars(this.sf, this.moduleScope);
    this.predeclareStatementList(this.moduleScope, this.sf.statements);
    for (const statement of this.sf.statements) {
      this.walkStatement(statement, this.moduleScope);
    }
    this.scanDynamicScope();
    for (const component of this.options.components ?? []) this.scanComponent(component);
    return this.facade();
  }

  // ── Diagnostics / spans ──────────────────────────────────────────────────

  spanOfRange(start: number, end: number): SourceSpan {
    const position = this.sf.getLineAndCharacterOfPosition(start);
    return {
      file: this.file,
      start,
      end,
      line: position.line + 1,
      column: position.character + 1,
    };
  }

  spanOfNode(node: ts.Node): SourceSpan {
    return this.spanOfRange(node.getStart(this.sf), node.getEnd());
  }

  report(code: string, message: string, node: ts.Node): void {
    this.diagnostics.push({
      severity: 'error',
      code,
      message,
      span: this.spanOfNode(node),
      origin: 'source',
    });
  }

  // ── Scope construction ───────────────────────────────────────────────────

  createScope(
    kind: ScopeKind,
    span: SourceSpan,
    bodyOwner: ts.Node | null,
    parent: ScopeNode | null,
    functionBoundary: boolean,
  ): ScopeNode {
    const parentRecord = parent?.record ?? null;
    const depth = parentRecord === null ? (kind === 'global' ? -1 : 0) : parentRecord.depth + 1;
    const functionDepth =
      parentRecord === null ? 0 : parentRecord.functionDepth + (functionBoundary ? 1 : 0);
    // The module scope is "0"; the synthetic global scope is "global" so the
    // module's path stays the design's "0" (M03-A §3 scope-chain path).
    const path =
      kind === 'global'
        ? 'global'
        : kind === 'module'
          ? '0'
          : parent === null
            ? '0'
            : `${parent.record.id.path}.${parent.nextChildOrdinal++}`;
    const record: ScopeRecord = {
      id: { moduleId: this.file, path },
      kind,
      parent: parentRecord?.id ?? null,
      span,
      functionBoundary,
      depth,
      functionDepth,
    };
    this.scopes.push(record);
    const node: ScopeNode = {
      record,
      parent,
      children: [],
      byName: new Map(),
      byId: new Map(),
      statements: null,
      statementIndex: new Map(),
      exclude: [],
      nextChildOrdinal: 0,
      bodyOwner,
    };
    parent?.children.push(node);
    return node;
  }

  setStatementList(scope: ScopeNode, owner: ts.Node, statements: readonly ts.Statement[]) {
    scope.statements = statements;
    scope.bodyOwner = owner;
    statements.forEach((statement, index) => scope.statementIndex.set(statement, index));
  }

  /** Innermost scope containing a source position (exclusions respected). */
  scopeAt(position: number): ScopeNode {
    let scope = this.moduleScope;
    for (;;) {
      const next = scope.children.find(
        (child) =>
          child.record.span.start <= position &&
          position < child.record.span.end &&
          !child.exclude.some((range) => range.start <= position && position < range.end),
      );
      if (next === undefined) return scope;
      scope = next;
    }
  }

  // ── Binding declaration + merge table (§3) ───────────────────────────────

  newBinding(
    scope: ScopeNode,
    name: string,
    declarationOrder: number,
    kind: DeclarationKind,
    nameNode: ts.Node,
    initializing: boolean,
    slot: DeclarationSlot | null,
    importInfo: ImportInfo | null,
  ): MutableBinding {
    const span = this.spanOfNode(nameNode);
    const id: BindingId = { scope: scope.record.id, name, declarationOrder };
    const origin: BindingOrigin = { form: 'local' };
    const value: ValueKind = 'plain';
    const classifiedBy: ClassificationSource = 'syntax';
    const binding: MutableBinding = {
      id,
      declarations: [{ kind, span, initializing }],
      value,
      origin,
      declarationSpan: span,
      classifiedBy,
      role: null,
      scope,
      declarationSlot: slot,
      hasImplementation: kind === 'function' && initializing,
      importInfo,
    };
    scope.byName.set(name, id);
    scope.byId.set(bindingKey(id), binding);
    this.authoredBindings.push(binding);
    this.recordDeclarationBinding(nameNode, binding);
    return binding;
  }

  recordDeclarationBinding(nameNode: ts.Node, binding: MutableBinding): void {
    if (ts.isIdentifier(nameNode)) this.declarationBinding.set(nameNode, binding);
  }

  addDeclaration(
    binding: MutableBinding,
    kind: DeclarationKind,
    nameNode: ts.Node,
    initializing: boolean,
  ): void {
    binding.declarations.push({ kind, span: this.spanOfNode(nameNode), initializing });
    if (kind === 'function' && initializing) binding.hasImplementation = true;
    this.recordDeclarationBinding(nameNode, binding);
  }

  /**
   * Declare one name, applying §3's merge table. Returns the binding identity
   * this declaration contributes to (a recovered duplicate is a new identity).
   */
  declareBinding(
    scope: ScopeNode,
    name: string,
    kind: DeclarationKind,
    nameNode: ts.Node,
    initializing: boolean,
    slot: DeclarationSlot | null,
    importInfo: ImportInfo | null,
  ): MutableBinding {
    const existingId = scope.byName.get(name);
    const existing = existingId === undefined ? undefined : scope.byId.get(bindingKey(existingId));
    if (existing === undefined) {
      return this.newBinding(scope, name, 0, kind, nameNode, initializing, slot, importInfo);
    }

    const kinds = new Set(existing.declarations.map((declaration) => declaration.kind));
    const existingImport = kinds.has('import');
    const existingLexical = [...kinds].some((declarationKind) =>
      LEXICAL_KINDS.has(declarationKind),
    );
    const lexicalNew = LEXICAL_KINDS.has(kind);
    const importNew = kind === 'import';
    let recovery: 'duplicate' | 'conflict' | 'import-conflict' | null = null;
    if (existingImport && !importNew) {
      recovery = 'import-conflict';
    } else if (importNew) {
      recovery = 'import-conflict';
    } else if (lexicalNew && existingLexical) {
      recovery = 'duplicate';
    } else if (lexicalNew && !existingLexical) {
      recovery = 'conflict';
    } else if (!lexicalNew && existingLexical) {
      recovery = 'conflict';
    } else if (kind === 'param' && kinds.has('param')) {
      recovery = 'duplicate';
    } else if (kind === 'function' && initializing && existing.hasImplementation) {
      recovery = 'conflict';
    }

    if (recovery === null || recovery === 'conflict') {
      this.addDeclaration(existing, kind, nameNode, initializing);
      if (recovery === 'conflict') {
        this.report(
          'OEIR_DECLARATION_CONFLICT',
          `declaration of '${name}' conflicts with an existing ${[...kinds].join('+')} declaration in the same scope`,
          nameNode,
        );
      }
      return existing;
    }

    // Illegal duplicates are recovered as a second identity so one bad
    // declaration never rewrites the identity of the legal one.
    const duplicate = this.newBinding(
      scope,
      name,
      existing.id.declarationOrder + 1,
      kind,
      nameNode,
      initializing,
      slot,
      importInfo,
    );
    // Preserve the caller-facing record kind (newBinding already added one).
    this.report(
      recovery === 'duplicate' ? 'OEIR_DUPLICATE_DECLARATION' : 'OEIR_IMPORT_CONFLICT',
      recovery === 'duplicate'
        ? `duplicate ${kind} declaration of '${name}' in the same scope`
        : `module-scope import '${name}' conflicts with a local declaration`,
      nameNode,
    );
    return duplicate;
  }

  /** Declare every name a binding pattern introduces (destructuring, §4). */
  declarePattern(
    scope: ScopeNode,
    name: ts.BindingName,
    kind: DeclarationKind,
    initializing: boolean,
    slot: DeclarationSlot | null,
    propsParameter = false,
  ): void {
    if (ts.isIdentifier(name)) {
      const binding = this.declareBinding(scope, name.text, kind, name, initializing, slot, null);
      if (propsParameter) {
        binding.origin = { form: 'prop-param' };
        binding.value = 'prop';
        binding.classifiedBy = 'syntax';
      }
      return;
    }
    if (ts.isObjectBindingPattern(name)) {
      for (const element of name.elements) {
        // A18-06 / #1820: a shorthand identifier element of the DESTRUCTURED
        // props parameter is a live props member (the frontend lowers the whole
        // parameter to the named record; unsupported element shapes are refused
        // there, so this resolver marking stays a plain JS binding).
        //
        // A19-01: a NESTED object pattern element is the same statement one level
        // deeper — every identifier it binds is still a live props read whose
        // dependency is the OUTERMOST member (`{ label: { name } }` reads
        // `props.label.name`). The frontend supplies the full access path; the
        // resolver only needs the dependency member.
        if (propsParameter && this.declarePropsMember(scope, element, kind, slot)) continue;
        this.declarePattern(scope, element.name, kind, true, slot);
      }
      return;
    }
    if (ts.isArrayBindingPattern(name)) {
      for (const element of name.elements) {
        if (ts.isOmittedExpression(element)) continue;
        this.declarePattern(scope, element.name, kind, true, slot);
      }
    }
  }

  /**
   * A19-01 — declare one DESTRUCTURED props-parameter element's bindings as live
   * props members. Returns false when the element shape is not a live member
   * (a rest element, a parameter default, or a computed property name), so the
   * caller keeps its plain JS declaration path.
   */
  declarePropsMember(
    scope: ScopeNode,
    element: ts.BindingElement,
    kind: DeclarationKind,
    slot: DeclarationSlot | null,
  ): boolean {
    if (element.dotDotDotToken !== undefined || element.initializer !== undefined) return false;
    // A computed property name has no static props member to depend on.
    if (element.propertyName !== undefined && bindingPropertyName(element) === null) return false;
    const outer =
      bindingPropertyName(element) ?? (ts.isIdentifier(element.name) ? element.name.text : null);
    if (outer === null) return false;
    const declare = (node: ts.BindingName): void => {
      if (ts.isIdentifier(node)) {
        const binding = this.declareBinding(scope, node.text, kind, node, true, slot, null);
        binding.origin = { form: 'prop-param-member', propName: outer };
        binding.value = 'prop';
        binding.classifiedBy = 'syntax';
        return;
      }
      if (!ts.isObjectBindingPattern(node)) {
        this.declarePattern(scope, node, kind, true, slot);
        return;
      }
      for (const child of node.elements) {
        if (
          child.dotDotDotToken !== undefined ||
          child.initializer !== undefined ||
          (child.propertyName !== undefined && bindingPropertyName(child) === null)
        ) {
          this.declarePattern(scope, child.name, kind, true, slot);
          continue;
        }
        declare(child.name);
      }
    };
    declare(element.name);
    return true;
  }

  lookupAuthored(scope: ScopeNode, name: string): MutableBinding | undefined {
    let current: ScopeNode | null = scope;
    while (current !== null) {
      const id = current.byName.get(name);
      if (id !== undefined) return current.byId.get(bindingKey(id));
      current = current.parent;
    }
    return undefined;
  }

  lookup(scope: ScopeNode, name: string): MutableBinding | undefined {
    return this.lookupAuthored(scope, name) ?? this.builtinBinding(name);
  }

  builtinBinding(name: string): MutableBinding | undefined {
    if (!this.declaredGlobals.has(name)) return undefined;
    const existing = this.builtins.get(name);
    if (existing !== undefined) return existing;
    const span = emptySpan(this.file);
    const binding: MutableBinding = {
      id: { scope: this.globalScope.record.id, name, declarationOrder: 0 },
      declarations: [],
      value: 'plain',
      origin: { form: 'builtin', name },
      declarationSpan: span,
      classifiedBy: 'syntax',
      role: null,
      scope: this.globalScope,
      declarationSlot: null,
      hasImplementation: false,
      importInfo: null,
    };
    this.builtins.set(name, binding);
    return binding;
  }

  viewOf(binding: MutableBinding): ResolvedBinding {
    const existing = this.bindingViews.get(binding);
    if (existing !== undefined) return existing;
    const declarations = [...binding.declarations].sort(
      (left, right) => left.span.start - right.span.start,
    );
    const view: ResolvedBinding = Object.freeze({
      id: binding.id,
      declarations: Object.freeze(declarations),
      value: binding.value,
      origin: binding.origin,
      declarationSpan: declarations[0]?.span ?? binding.declarationSpan,
      classifiedBy: binding.classifiedBy,
      role: binding.role,
    });
    this.bindingViews.set(binding, view);
    return view;
  }
}

/** The authored property name of one object-binding element, or null. */
function bindingPropertyName(element: ts.BindingElement): string | null {
  const property = element.propertyName;
  if (property === undefined) return null;
  if (ts.isIdentifier(property) || ts.isStringLiteral(property) || ts.isNumericLiteral(property)) {
    return property.text;
  }
  return null;
}

/**
 * Install one pass's method table on the shared resolver prototype.
 *
 * A collision is a programming error (one pass shadowing another) and fails
 * loudly at module evaluation instead of silently choosing a winner. The
 * property descriptor matches a class method's: non-enumerable, writable,
 * configurable.
 */
function installMethods(target: object, table: object): void {
  for (const [name, method] of Object.entries(table)) {
    if (Object.prototype.hasOwnProperty.call(target, name)) {
      throw new Error(
        `scope-resolution: duplicate resolver method '${name}' (two passes define it)`,
      );
    }
    Object.defineProperty(target, name, {
      value: method,
      writable: true,
      configurable: true,
      enumerable: false,
    });
  }
}

installMethods(ScopeResolver.prototype, declarationMethods);
installMethods(ScopeResolver.prototype, statementWalkMethods);
installMethods(ScopeResolver.prototype, analysisMethods);
