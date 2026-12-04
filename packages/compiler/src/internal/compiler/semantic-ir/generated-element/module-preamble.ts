/** Reuse Vite's native module evaluation when the leaf needs a hoisted local helper. */
import ts from 'typescript';
import {
  hasIslandPolicyStatement,
  islandPolicyObjectLiteral,
} from '../../semantic-core/island-policy-statement.ts';
import { createModuleIntrinsicBindings } from '../../semantic-core/module-intrinsic-bindings.ts';
import type { ExpressionRegistry } from '../../semantic-core/expression-registry.ts';
import {
  bindingKey,
  resolveModule,
  type ResolvedBinding,
  type ResolvedModule,
  type SourceSpan,
} from '../../semantic-core/scope-resolution.ts';
import type { ExpressionPlacement } from '../generated-leaf/emission.ts';
import type { LeafModulePreamble } from '../generated-leaf/generate.ts';
import { findDefaultExport } from './site.ts';
import { hasModifier } from './site-syntax.ts';

interface AuthoredPreamble extends LeafModulePreamble {
  readonly occupiedNames: ReadonlySet<string>;
  readonly runtimeBindings: ReadonlyMap<string, ResolvedBinding>;
}

/** Preserve one hoisted root’s authored module and its proven helper declarations. */
export function modulePreamble(
  resolved: ResolvedModule,
  rootName: string,
  requiredBindings: readonly string[],
  canonicalAsyncEvents?: ReadonlySet<number>,
): AuthoredPreamble | null {
  const { sourceFile, bindings, scopes } = resolved;
  if (hasIslandPolicyStatement(sourceFile) !== (canonicalAsyncEvents !== undefined)) return null;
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

  const moduleScope = scopes.find((scope) => scope.kind === 'module')!.id;
  const globalScope = scopes.find((scope) => scope.kind === 'global')!.id;
  const moduleBindings = bindings.filter((binding) => binding.id.scope === moduleScope);
  const consumedBindings = new Set(
    moduleBindings
      .filter(({ declarationSpan }) =>
        [root, policyStatement].some(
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
      (canonicalAsyncEvents === undefined || canonicalAsyncEvents.has(declarationSpan.start)) &&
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
  for (const statement of sourceFile.statements) {
    if (statement === root || statement === policyStatement) continue;
    if (!ordinaryStatement(statement) || containsRuntimeJsxOrEval(statement)) return null;
    const { reads, unresolvedReads } = resolved.resolveExpression(statement, 'handler');
    if (reads.some(({ binding }) => consumedBindings.has(bindingKey(binding)))) return null;
    for (const { name } of unresolvedReads) occupiedNames.add(name);
    for (const { name, binding } of reads) {
      if (binding.scope === globalScope) occupiedNames.add(name);
    }
    collectTokenPositions(sourceFile, statement, sourcePositions);
  }

  let text = sourceFile.text;
  for (const statement of [root, policyStatement].sort((left, right) => right.pos - left.pos)) {
    const start = statement.getStart(sourceFile);
    // Leave an empty statement as the ASI boundary, and keep all other authored
    // columns and lines intact for the downstream TypeScript source map.
    const rest = text.slice(start + 1, statement.end).replace(/[^\r\n\u2028\u2029]/g, ' ');
    text = `${text.slice(0, start)};${rest}${text.slice(statement.end)}`;
  }
  return {
    // Keep the separator distinct from a trailing CR in authored source.
    text: text + (text.endsWith('\r') ? '\r' : '\n'),
    lineCount: sourceFile.getLineStarts().length,
    segments: [...sourcePositions].map((position) => {
      const { line, character } = sourceFile.getLineAndCharacterOfPosition(position);
      return {
        generatedLine: line + 1,
        generatedColumn: character,
        sourceLine: line + 1,
        sourceColumn: character,
      };
    }),
    retainedFunctions: new Set(helpers.map(({ id }) => bindingKey(id))),
    occupiedNames,
    runtimeBindings,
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
