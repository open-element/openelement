/** Reuse Vite's native module evaluation when the leaf needs a hoisted local helper. */
import ts from 'typescript';
import {
  hasIslandPolicyStatement,
  islandPolicyObjectLiteral,
} from '../../semantic-core/island-policy-statement.ts';
import { createModuleIntrinsicBindings } from '../../semantic-core/module-intrinsic-bindings.ts';
import type { FunctionModelComponent } from '../../semantic-core/function-model.ts';
import type { ExpressionRegistry } from '../../semantic-core/expression-registry.ts';
import {
  bindingKey,
  resolveModule,
  type ResolvedBinding,
  type ResolvedModule,
  type ResolvedRead,
  type SourceSpan,
} from '../../semantic-core/scope-resolution.ts';
import type { ExternalComponentTarget } from '../generated-leaf/emission-context.ts';
import type { IrDiagnostic } from '../types.ts';
import { GENERATED_ELEMENT_DIAGNOSTIC } from './contract.ts';
import type { ExpressionPlacement } from '../generated-leaf/emission-state.ts';
import type { LeafModulePreamble } from '../generated-leaf/generate.ts';
import { findDefaultExport } from './site.ts';
import { diagnosticAt, hasModifier } from './site-syntax.ts';

interface AuthoredPreamble extends LeafModulePreamble {
  readonly occupiedNames: ReadonlySet<string>;
  readonly runtimeBindings: ReadonlyMap<string, ResolvedBinding>;
}

interface CanonicalPreamble {
  readonly asyncEvents: ReadonlySet<number>;
  readonly components: readonly FunctionModelComponent[];
  readonly expressions: ExpressionRegistry;
  readonly erasedRegistryDeclarations: ReadonlySet<number> | undefined;
  readonly externalComponents: ReadonlyMap<string, ExternalComponentTarget> | undefined;
}

type PreambleRefusal = { readonly diagnostic: IrDiagnostic };

function importReplacements(
  source: ts.SourceFile,
  targets: ReadonlyMap<string, ExternalComponentTarget> | undefined,
): { statements: Map<ts.Statement, string>; aliases: Set<string> } | PreambleRefusal {
  const replacements = new Map<ts.Statement, string>();
  const aliases = new Set<string>();
  if (targets === undefined) return { statements: replacements, aliases };
  for (const statement of source.statements) {
    if (!ts.isImportDeclaration(statement) || !ts.isStringLiteral(statement.moduleSpecifier))
      continue;
    const specifier = statement.moduleSpecifier;
    const declaration = statement.importClause;
    if (declaration === undefined || declaration.isTypeOnly) continue;
    const names = declaration.namedBindings;
    const locals = [
      ...(declaration.name === undefined ? [] : [declaration.name]),
      ...(names === undefined
        ? []
        : ts.isNamespaceImport(names)
          ? [names.name]
          : names.elements.filter(({ isTypeOnly }) => !isTypeOnly).map(({ name }) => name)),
    ];
    const matched = locals.flatMap((local) => {
      const target = targets.get(local.text);
      return target === undefined ? [] : [target];
    });
    if (matched.length === 0) continue;
    const imports = [...new Map(matched.map((target) => [target.alias, target])).values()];
    if (
      statement.attributes !== undefined ||
      matched.length !== locals.length ||
      imports.some((target) => aliases.has(target.alias) || target.specifier !== specifier.text)
    ) {
      return {
        diagnostic: diagnosticAt(
          source,
          statement,
          GENERATED_ELEMENT_DIAGNOSTIC.COMPONENT_IMPORT_FORM,
          'a recipe import in a retained event module must preserve its native import edge. Put the JSX-only recipe bindings in one import from their resolved source',
        ),
      };
    }
    for (const { alias } of imports) aliases.add(alias);
    replacements.set(
      statement,
      `import { ${imports.map(({ entryName, alias }) => `${entryName} as ${alias}`).join(', ')} } from ${specifier.getText(source)};`,
    );
  }
  return { statements: replacements, aliases };
}

/** Preserve one hoisted root’s authored module and its proven helper declarations. */
export function modulePreamble(
  resolved: ResolvedModule,
  rootName: string,
  requiredBindings: readonly string[],
  canonical?: CanonicalPreamble,
): AuthoredPreamble | PreambleRefusal | null {
  const { sourceFile, bindings, scopes } = resolved;
  if (hasIslandPolicyStatement(sourceFile) !== (canonical !== undefined)) return null;
  const policy = islandPolicyObjectLiteral(sourceFile, true);
  if (policy === null) return null;
  const policyStatement = ts.findAncestor(policy, ts.isVariableStatement);
  const rootExport = findDefaultExport(sourceFile);
  if (
    policyStatement === undefined ||
    rootExport?.kind !== 'local-function' ||
    rootExport.name !== rootName ||
    !ts.isFunctionDeclaration(rootExport.node) ||
    !hasModifier(rootExport.node, ts.SyntaxKind.DefaultKeyword)
  )
    return null;
  const root = rootExport.node;
  const children =
    canonical === undefined
      ? []
      : sourceFile.statements.filter(
          (statement) =>
            ts.isFunctionDeclaration(statement) &&
            statement.body !== undefined &&
            statement !== root &&
            canonical.components.some(({ span }) => span.start === statement.getStart(sourceFile)),
        );
  const exportedChild = children.find((child) => hasModifier(child, ts.SyntaxKind.ExportKeyword));
  if (exportedChild !== undefined) {
    return {
      diagnostic: diagnosticAt(
        sourceFile,
        exportedChild,
        GENERATED_ELEMENT_DIAGNOSTIC.COMPONENT_IMPORT_FORM,
        'a retained event module cannot replace a composed component that is also exported as a JavaScript value',
      ),
    };
  }
  const registryStatements: ts.VariableStatement[] = [];
  const erasedRegistryDeclarations = canonical?.erasedRegistryDeclarations;
  if (erasedRegistryDeclarations !== undefined) {
    for (const statement of sourceFile.statements) {
      if (!ts.isVariableStatement(statement)) continue;
      const declarations = statement.declarationList.declarations;
      const registry = declarations.find(({ name }) =>
        erasedRegistryDeclarations.has(name.getStart(sourceFile)),
      );
      if (registry === undefined) continue;
      if (declarations.length !== 1) {
        return {
          diagnostic: diagnosticAt(
            sourceFile,
            registry.name,
            GENERATED_ELEMENT_DIAGNOSTIC.COMPONENT_IMPORT_FORM,
            'a retained event module needs a standalone const statement for its erased component registry',
          ),
        };
      }
      registryStatements.push(statement);
    }
  }
  const imported = importReplacements(sourceFile, canonical?.externalComponents);
  if ('diagnostic' in imported) return imported;
  const consumed = new Map<ts.Statement, string>([
    [root, ';'],
    [policyStatement, ';'],
    ...[...children, ...registryStatements].map((statement) => [statement, ';'] as const),
    ...imported.statements,
  ]);

  const moduleScope = scopes.find((scope) => scope.kind === 'module')!.id;
  const globalScope = scopes.find((scope) => scope.kind === 'global')!.id;
  const moduleBindings = bindings.filter((binding) => binding.id.scope === moduleScope);
  const consumedStatements = [...consumed.keys()];
  const consumedBindings = new Set(
    moduleBindings
      .filter(({ declarationSpan }) =>
        consumedStatements.some(
          (statement) =>
            declarationSpan.start >= statement.getStart(sourceFile) &&
            declarationSpan.end <= statement.end,
        ),
      )
      .map(({ id }) => bindingKey(id)),
  );
  const helpers = moduleBindings.filter(
    ({ id, declarations, declarationSpan }) =>
      requiredBindings.includes(id.name) &&
      declarations.some(({ kind, initializing }) => kind === 'function' && initializing) &&
      (canonical === undefined || canonical.asyncEvents.has(declarationSpan.start)) &&
      !consumedBindings.has(bindingKey(id)),
  );
  // Every unsupplied name must have an ordinary hoisted implementation. This keeps
  // the existing refusal for module values and other slots with no producer.
  if (helpers.length !== requiredBindings.length) return null;

  const retainedBindings = moduleBindings.filter(({ id }) => !consumedBindings.has(bindingKey(id)));
  const occupiedNames = new Set(retainedBindings.map(({ id }) => id.name));
  const runtimeBindings = new Map(
    retainedBindings
      .filter(({ role }) => role !== 'type')
      .map((binding) => [binding.id.name, binding]),
  );
  const sourcePositions = new Set<number>();
  function escapedComponent(reads: readonly ResolvedRead[]): PreambleRefusal | undefined {
    const escaped = reads.find(({ binding }) => consumedBindings.has(bindingKey(binding)));
    if (escaped === undefined) return undefined;
    return {
      diagnostic: {
        code: GENERATED_ELEMENT_DIAGNOSTIC.COMPONENT_IMPORT_FORM,
        severity: 'error',
        message: `the retained event module cannot read removed binding '${escaped.name}' as a JavaScript value`,
        span: escaped.span,
        origin: 'source',
      },
    };
  }
  if (canonical !== undefined) {
    for (const record of canonical.expressions.expressions) {
      const escaped = escapedComponent(record.reads);
      if (escaped !== undefined) return escaped;
    }
  }
  for (const statement of sourceFile.statements) {
    if (consumed.has(statement)) {
      if (imported.statements.has(statement)) sourcePositions.add(statement.getStart(sourceFile));
      continue;
    }
    if (
      canonical !== undefined &&
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier === undefined &&
      !statement.isTypeOnly &&
      statement.exportClause !== undefined &&
      ts.isNamedExports(statement.exportClause)
    ) {
      const exported = statement.exportClause.elements.find(
        (element) =>
          !element.isTypeOnly &&
          moduleBindings.some(
            ({ id }) =>
              id.name === (element.propertyName ?? element.name).text &&
              consumedBindings.has(bindingKey(id)),
          ),
      );
      if (exported !== undefined) {
        return {
          diagnostic: diagnosticAt(
            sourceFile,
            exported,
            GENERATED_ELEMENT_DIAGNOSTIC.COMPONENT_IMPORT_FORM,
            'a retained event module cannot export a component that was replaced by the generated leaf',
          ),
        };
      }
    }
    if (!ordinaryStatement(statement) || containsRuntimeJsxOrEval(statement)) return null;
    const { reads, unresolvedReads } = resolved.resolveExpression(statement, 'handler');
    const escaped = escapedComponent(reads);
    if (escaped !== undefined) return canonical === undefined ? null : escaped;
    for (const { name } of unresolvedReads) occupiedNames.add(name);
    for (const { name, binding } of reads) {
      if (binding.scope === globalScope) occupiedNames.add(name);
    }
    collectTokenPositions(sourceFile, statement, sourcePositions);
  }

  const recipeImports = imported.aliases;
  if ([...recipeImports].some((alias) => occupiedNames.has(alias))) return null;

  const expansionByLine = new Map<number, Array<{ start: number; width: number }>>();
  let text = sourceFile.text;
  for (const [statement, replacement] of [...consumed].sort(
    ([left], [right]) => right.pos - left.pos,
  )) {
    const start = statement.getStart(sourceFile);
    const blank = sourceFile.text.slice(start, statement.end).replace(/[^\r\n\u2028\u2029]/g, ' ');
    const firstBreak = blank.search(/[\r\n\u2028\u2029]/);
    const firstLineWidth = firstBreak === -1 ? blank.length : firstBreak;
    const width = replacement.length - firstLineWidth;
    if (width > 0) {
      const { line } = sourceFile.getLineAndCharacterOfPosition(start);
      const expansions = expansionByLine.get(line) ?? [];
      expansions.push({ start, width });
      expansionByLine.set(line, expansions);
    }
    // Keep authored line breaks and preserve the ASI boundary of each removed declaration.
    const rest = blank.slice(Math.min(replacement.length, firstLineWidth));
    text = `${text.slice(0, start)}${replacement}${rest}${text.slice(statement.end)}`;
  }
  return {
    // Keep the separator distinct from a trailing CR in authored source.
    text: text + (text.endsWith('\r') ? '\r' : '\n'),
    lineCount: sourceFile.getLineStarts().length,
    segments: [...sourcePositions].map((position) => {
      const { line, character } = sourceFile.getLineAndCharacterOfPosition(position);
      return {
        generatedLine: line + 1,
        generatedColumn:
          character +
          (expansionByLine.get(line) ?? [])
            .filter(({ start }) => start < position)
            .reduce((total, { width }) => total + width, 0),
        sourceLine: line + 1,
        sourceColumn: character,
      };
    }),
    retainedFunctions: new Set(helpers.map(({ id }) => bindingKey(id))),
    occupiedNames,
    runtimeBindings,
    ...(recipeImports.size === 0 ? {} : { recipeImports }),
  };
}

function collectTokenPositions(
  sourceFile: ts.SourceFile,
  token: ts.Node,
  positions: Set<number>,
): void {
  if (token.kind <= ts.SyntaxKind.LastToken) {
    positions.add(token.getStart(sourceFile));
    return;
  }
  for (const child of token.getChildren(sourceFile))
    collectTokenPositions(sourceFile, child, positions);
}

function ordinaryStatement(statement: ts.Statement): boolean {
  if (
    ts.canHaveModifiers(statement) &&
    ts.getModifiers(statement)?.some(({ kind }) => kind === ts.SyntaxKind.ExportKeyword)
  )
    return false;
  return (
    ts.isImportDeclaration(statement) ||
    ts.isFunctionDeclaration(statement) ||
    ts.isTypeAliasDeclaration(statement) ||
    ts.isInterfaceDeclaration(statement) ||
    (ts.isVariableStatement(statement) &&
      (statement.declarationList.flags & ts.NodeFlags.Using) === 0) ||
    ts.isExpressionStatement(statement) ||
    ts.isEmptyStatement(statement)
  );
}

function containsRuntimeJsxOrEval(node: ts.Node): boolean {
  return (
    ts.isJsxElement(node) ||
    ts.isJsxFragment(node) ||
    ts.isJsxSelfClosingElement(node) ||
    (ts.isIdentifier(node) && node.text === 'eval') ||
    (ts.forEachChild(node, (child) => containsRuntimeJsxOrEval(child) || undefined) ?? false)
  );
}

/** Check both directions of binding capture against the generated module itself. */
export function preambleConflict(
  code: string,
  preamble: AuthoredPreamble,
  expressions: ExpressionRegistry,
  placements: readonly ExpressionPlacement[],
): 'generated-binding' | { readonly name: string; readonly span: SourceSpan } | undefined {
  const generated = ts.createSourceFile(
    'generated.js',
    code.slice(preamble.text.length),
    ts.ScriptTarget.ES2022,
    true,
    ts.ScriptKind.JS,
  );
  const generatedBindings = createModuleIntrinsicBindings(generated);
  if ([...preamble.occupiedNames].some((name) => generatedBindings.hasModuleScopeBinding(name))) {
    return 'generated-binding';
  }

  // The writer counts physical LF lines. Verify each placed expression against
  // the emitted bytes before it can exempt any authored reference.
  const lineStarts = [0, ...Array.from(generated.text.matchAll(/\n/g), ({ index }) => index + 1)];
  const authoredRanges = placements.flatMap((placement) => {
    const startOfLine = lineStarts[placement.generatedLine - preamble.lineCount - 1];
    const expression = expressions.get(placement.exprId);
    if (startOfLine === undefined || expression === undefined) return [];
    const text = expression.lowered.trim();
    const start = startOfLine + placement.generatedColumn;
    if (!generated.text.startsWith(text, start)) return [];
    return [{ start, end: start + text.length, reads: expression.reads }];
  });
  const resolved = resolveModule(generated);
  const globalScope = resolved.scopes.find(({ kind }) => kind === 'global')!.id;
  const visit = (node: ts.Node): { name: string; span: SourceSpan } | undefined => {
    if (ts.isIdentifier(node)) {
      const retained = preamble.runtimeBindings.get(node.text);
      if (retained === undefined) return undefined;
      const start = node.getStart(generated);
      const retainedKey = bindingKey(retained.id);
      if (
        authoredRanges.some(
          (range) =>
            start >= range.start &&
            start < range.end &&
            range.reads.some(({ binding }) => bindingKey(binding) === retainedKey),
        )
      )
        return undefined;
      const { reads, unresolvedReads } = resolved.resolveExpression(node, 'handler');
      if (
        unresolvedReads.length > 0 ||
        reads.some(({ binding }) => binding.scope === globalScope)
      ) {
        return { name: node.text, span: retained.declarationSpan };
      }
    }
    return ts.forEachChild(node, visit);
  };
  return visit(generated);
}
