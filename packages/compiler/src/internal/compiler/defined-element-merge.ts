/** Mixed-module rewrite and side-effect/style merge for `defineElement`. */
import ts from 'typescript';
import { isStyleSideEffectSpecifier } from './semantic-ir/generated-element/standalone-styles.ts';
import { isSideEffectOnlyImport } from './defined-element-imports.ts';
import {
  applyEdits,
  exportedNamesOf,
  isDefaultExportStatement,
  type DefinedElementSource,
  type TextEdit,
} from './defined-element-options.ts';

interface GeneratedModuleParts {
  readonly imports: string[];
  readonly body: string;
  readonly defaultLocal: string;
  readonly exports: ReadonlyArray<readonly [exported: string, local: string]>;
}

function collectTopLevelBindings(file: ts.SourceFile): Map<string, string> {
  const names = new Map<string, string>();
  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      if (clause?.name) names.set(clause.name.text, '');
      const bindings = clause?.namedBindings;
      if (bindings) {
        if (ts.isNamespaceImport(bindings)) names.set(bindings.name.text, '');
        else for (const element of bindings.elements) names.set(element.name.text, '');
      }
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) names.set(declaration.name.text, '');
      }
    } else if (
      (ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isInterfaceDeclaration(statement) ||
        ts.isTypeAliasDeclaration(statement) ||
        ts.isEnumDeclaration(statement)) &&
      statement.name
    ) {
      names.set(statement.name.text, '');
    }
  }
  return names;
}

export function isReferenceIdentifier(node: ts.Identifier): boolean {
  const parent = node.parent;
  if (parent === undefined) return true;
  if (ts.isPropertyAccessExpression(parent) && parent.name === node) return false;
  if (ts.isQualifiedName(parent) && parent.right === node) return false;
  if (ts.isPropertyAssignment(parent) && parent.name === node) return false;
  if (ts.isMethodDeclaration(parent) && parent.name === node) return false;
  if (ts.isPropertySignature(parent) && parent.name === node) return false;
  if (ts.isBindingElement(parent) && parent.propertyName === node) return false;
  if (ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) return false;
  if (ts.isLabeledStatement(parent)) return false;
  return true;
}

function rewriteGeneratedModule(generatedCode: string, prefix: string): GeneratedModuleParts {
  const file = ts.createSourceFile(
    'defined-element.generated.js',
    generatedCode,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  let next = 0;
  const fresh = (): string => `${prefix}${next++}`;
  const rename = new Map<string, string>();
  for (const name of collectTopLevelBindings(file).keys()) rename.set(name, fresh());
  const edits: TextEdit[] = [];
  const imports: string[] = [];
  const exports: Array<readonly [string, string]> = [];
  const removedRanges: Array<readonly [number, number]> = [];
  let defaultLocal = '';

  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement)) {
      const start = statement.getStart(file);
      edits.push({ start, end: statement.end, value: '' });
      removedRanges.push([start, statement.end]);
      const clause = statement.importClause;
      const specifier = statement.moduleSpecifier.getText(file);
      const attributes =
        statement.attributes === undefined ? '' : ` ${statement.attributes.getText(file)}`;
      if (clause === undefined) {
        imports.push(`import ${specifier}${attributes};`);
        continue;
      }
      const parts: string[] = [];
      if (clause.name !== undefined) parts.push(rename.get(clause.name.text) ?? clause.name.text);
      const bindings = clause.namedBindings;
      if (bindings !== undefined) {
        if (ts.isNamespaceImport(bindings)) {
          parts.push(`* as ${rename.get(bindings.name.text) ?? bindings.name.text}`);
        } else {
          const items = bindings.elements.map((element) => {
            const imported = element.propertyName
              ? element.propertyName.getText(file)
              : element.name.text;
            const local = rename.get(element.name.text) ?? element.name.text;
            return `${imported} as ${local}`;
          });
          parts.push(`{ ${items.join(', ')} }`);
        }
      }
      const typeOnly = clause.isTypeOnly ? 'type ' : '';
      imports.push(`import ${typeOnly}${parts.join(', ')} from ${specifier}${attributes};`);
      continue;
    }
    if (ts.isExportAssignment(statement)) {
      if (!statement.isExportEquals) {
        const expression = statement.expression;
        defaultLocal = ts.isIdentifier(expression)
          ? (rename.get(expression.text) ?? expression.text)
          : expression.getText(file);
      }
      const start = statement.getStart(file);
      edits.push({ start, end: statement.end, value: '' });
      removedRanges.push([start, statement.end]);
      continue;
    }
    if (ts.isExportDeclaration(statement)) {
      const clause = statement.exportClause;
      if (clause !== undefined && ts.isNamedExports(clause)) {
        for (const element of clause.elements) {
          const localName = element.propertyName?.text ?? element.name.text;
          const exported = element.name.text;
          const local = rename.get(localName) ?? localName;
          if (exported === 'default') defaultLocal = local;
          else exports.push([exported, local]);
        }
      }
      const start = statement.getStart(file);
      edits.push({ start, end: statement.end, value: '' });
      removedRanges.push([start, statement.end]);
      continue;
    }
    const modifiers = ts.canHaveModifiers(statement) ? ts.getModifiers(statement) : undefined;
    const exportModifier = modifiers?.find(
      (modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword,
    );
    if (exportModifier !== undefined) {
      const defaultModifier = modifiers?.find(
        (modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword,
      );
      for (const modifier of [exportModifier, ...(defaultModifier ? [defaultModifier] : [])]) {
        let end = modifier.end;
        while (end < generatedCode.length && /\s/.test(generatedCode[end]!)) end += 1;
        edits.push({ start: modifier.getStart(file), end, value: '' });
      }
      if (ts.isVariableStatement(statement)) {
        for (const declaration of statement.declarationList.declarations) {
          if (ts.isIdentifier(declaration.name)) {
            exports.push([
              declaration.name.text,
              rename.get(declaration.name.text) ?? declaration.name.text,
            ]);
          }
        }
      } else if (
        (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
        statement.name
      ) {
        const local = rename.get(statement.name.text) ?? statement.name.text;
        if (defaultModifier !== undefined) defaultLocal = local;
        else exports.push([statement.name.text, local]);
      } else if (
        (ts.isInterfaceDeclaration(statement) ||
          ts.isTypeAliasDeclaration(statement) ||
          ts.isEnumDeclaration(statement)) &&
        statement.name
      ) {
        exports.push([statement.name.text, rename.get(statement.name.text) ?? statement.name.text]);
      }
    }
  }

  const insideRemoved = (node: ts.Node): boolean => {
    const start = node.getStart(file);
    return removedRanges.some(
      ([rangeStart, rangeEnd]) => start >= rangeStart && node.end <= rangeEnd,
    );
  };
  const visit = (node: ts.Node): void => {
    if (node !== file && insideRemoved(node)) return;
    if (ts.isIdentifier(node) && rename.has(node.text) && isReferenceIdentifier(node)) {
      edits.push({ start: node.getStart(file), end: node.end, value: rename.get(node.text)! });
    }
    ts.forEachChild(node, visit);
  };
  visit(file);

  return {
    imports,
    body: applyEdits(generatedCode, edits),
    defaultLocal,
    exports,
  };
}

function collectExportedNames(file: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of file.statements) {
    if (isDefaultExportStatement(statement)) names.add('default');
    for (const name of exportedNamesOf(statement)) names.add(name);
  }
  return names;
}

export interface MergeDefinedElementInput {
  readonly definition: DefinedElementSource;
  readonly generatedCode: string;
  readonly baseCode: string;
}

export interface MergedDefinedElement {
  readonly code: string;
  /** The renamed local binding of the generated element class in `code`. */
  readonly elementLocal: string;
}

/** Quote an authored module specifier; keep single quotes when safe. */
function importSpecifierLiteral(specifier: string): string {
  if (
    !specifier.includes("'") &&
    !specifier.includes('\\') &&
    !/[\r\n\u2028\u2029]/.test(specifier)
  ) {
    return `'${specifier}'`;
  }
  return JSON.stringify(specifier);
}

/**
 * Merge the compiled element module into an authored module that keeps its
 * default page/component export and/or unrelated exports. Both modules' top-level
 * bindings are renamed into a private prefix so the generated helper imports can
 * never collide with authored imports; the placeholder in the base is replaced
 * with the compiled element class.
 */
export function mergeDefinedElementModule(input: MergeDefinedElementInput): MergedDefinedElement {
  const { definition, generatedCode, baseCode } = input;
  const merge = definition.merge;
  if (merge === undefined) throw new Error('mergeDefinedElementModule requires a merge plan');
  let prefix = '__oe_defined_element_bind_';
  while (baseCode.includes(prefix) || generatedCode.includes(prefix)) prefix += '_';
  const generated = rewriteGeneratedModule(generatedCode, prefix);
  if (generated.defaultLocal === '') throw new Error('Missing generated element export');
  const elementLocal = generated.defaultLocal;
  const baseFile = ts.createSourceFile(
    'defined-element.base.tsx',
    baseCode,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const baseExports = collectExportedNames(baseFile);
  const baseImports: string[] = [];
  const baseImportSpecifiers = new Set<string>();
  const baseStyleSideEffectSpecifiers = new Set<string>();
  const baseEdits: TextEdit[] = [];
  for (const statement of baseFile.statements) {
    if (!ts.isImportDeclaration(statement)) continue;
    const specifier = ts.isStringLiteral(statement.moduleSpecifier)
      ? statement.moduleSpecifier.text
      : undefined;
    // A mixed module's authored stylesheet import belongs to the base module:
    // a page default or ordinary helper still lives in the document, so the
    // native import must stay for Vite's CSS pipeline. A light-root generated
    // element also emits the native import; record it here so the merge can
    // keep one copy of a duplicate side-effect edge. Shadow-root generated
    // styles ride their own `?inline` imports.
    if (
      specifier !== undefined &&
      isSideEffectOnlyImport(statement) &&
      isStyleSideEffectSpecifier(specifier)
    ) {
      baseStyleSideEffectSpecifiers.add(specifier);
    }
    baseImports.push(baseCode.slice(statement.getStart(baseFile), statement.end));
    if (specifier !== undefined) baseImportSpecifiers.add(specifier);
    baseEdits.push({
      start: statement.getStart(baseFile),
      end: statement.end,
      value: '',
    });
  }
  // A compiled server base drops side-effect-only imports (the function
  // frontend re-emits only used bindings). Re-attach each authored side effect
  // once; a preserved base already carries its own import statement. CSS
  // imports stay native in the base (Vite's page CSS pipeline) while a shadow
  // element's inline standalone sheets ride their own `?inline` imports; a
  // light-root generated module emits the native import itself, so recording
  // the specifier here keeps the merge from duplicating that edge.
  for (const style of definition.sideEffectImports?.styles ?? []) {
    if (!baseImportSpecifiers.has(style)) {
      baseImports.push(`import ${importSpecifierLiteral(style)};`);
      baseImportSpecifiers.add(style);
    }
    baseStyleSideEffectSpecifiers.add(style);
  }
  for (const script of definition.sideEffectImports?.scripts ?? []) {
    if (baseImportSpecifiers.has(script.specifier)) continue;
    baseImports.push(script.statement);
    baseImportSpecifiers.add(script.specifier);
  }
  const visitBase = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && node.text === merge.placeholder) {
      baseEdits.push({ start: node.getStart(baseFile), end: node.end, value: elementLocal });
    }
    ts.forEachChild(node, visitBase);
  };
  visitBase(baseFile);
  const baseBody = applyEdits(baseCode, baseEdits).trim();

  const generatedImports = generated.imports.filter((statement) => {
    const match = /^import\s+(?:'([^']*)'|"([^"]*)")\s*;?$/.exec(statement.trim());
    const specifier = match?.[1] ?? match?.[2];
    return specifier === undefined || !baseStyleSideEffectSpecifiers.has(specifier);
  });
  const parts: string[] = [...baseImports, ...generatedImports, generated.body.trim()];
  for (const [exported, local] of generated.exports) {
    if (exported === 'default') continue;
    if (exported === definition.named) continue;
    if (baseExports.has(exported)) continue;
    parts.push(`export { ${local} as ${exported} };`);
  }
  if (!merge.hadExistingDefault && !merge.defaultWasDefineElement) {
    parts.push(`export default ${elementLocal};`);
  }
  parts.push(baseBody);
  return { code: parts.filter((part) => part !== '').join('\n') + '\n', elementLocal };
}

/** Top-level import specifiers already present in an emitted module. */
function moduleImportSpecifiers(code: string): Set<string> {
  const file = ts.createSourceFile(
    'defined-element.final.js',
    code,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TS,
  );
  const specifiers = new Set<string>();
  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement) && ts.isStringLiteral(statement.moduleSpecifier)) {
      specifiers.add(statement.moduleSpecifier.text);
    }
  }
  return specifiers;
}

/**
 * Ensure every authored non-CSS side-effect import survives in the emitted
 * module exactly once. The normal standalone path already carries the authored
 * statements in the generated leaf header (so the leaf source map includes
 * them); this guards direct finalizer callers and a compiled mixed base that
 * dropped them.
 */
export function withSideEffectScripts(definition: DefinedElementSource, code: string): string {
  const scripts = definition.sideEffectImports?.scripts ?? [];
  if (scripts.length === 0) return code;
  const present = moduleImportSpecifiers(code);
  const missing = scripts.filter((script) => !present.has(script.specifier));
  if (missing.length === 0) return code;
  return missing.map((script) => script.statement).join('\n') + '\n' + code;
}
