import { createHash } from 'node:crypto';
import { basename } from 'node:path';
import ts from 'typescript';
import { isValidTagName } from '@openelement/protocol/island';
import { SSR_REGISTRY_STUB_MARKER } from '@openelement/protocol/registry-markers';
import { CompiledElementError } from './semantic-core/compiler-diagnostics.ts';
import { diagnosticAt } from './semantic-core/diagnostics/index.ts';

/** Compiler diagnostics for the public `defineElement` adapter. */
export const DEFINED_ELEMENT_DIAGNOSTIC = {
  /** A `defineElement` option is not a statically readable literal. */
  OPTIONS_INVALID: 'OEIR_DEFINED_ELEMENT_OPTIONS_INVALID',
  /** The component's props type cannot be expressed as a primitive property table. */
  PROPS_INVALID: 'OEIR_DEFINED_ELEMENT_PROPS_INVALID',
  /** The component argument is not a local named function declaration. */
  COMPONENT_INVALID: 'OEIR_DEFINED_ELEMENT_COMPONENT_INVALID',
  /** More than one `defineElement` declaration exists in the module. */
  MULTIPLE: 'OEIR_DEFINED_ELEMENT_MULTIPLE',
  /** The synthesized custom-element tag is not a valid custom-element name. */
  TAG_INVALID: 'OEIR_DEFINED_ELEMENT_TAG_INVALID',
  /**
   * Any explicit `styles` option is unsupported on standalone `defineElement`
   * (kept fail-closed for untyped JS).
   */
  STYLES_UNSUPPORTED: 'OEIR_DEFINED_ELEMENT_STYLES_UNSUPPORTED',
} as const;

export interface DefinedElementMerge {
  /** `server` compiles the base through the server-component lane; `preserve` keeps it authored. */
  readonly mode: 'server' | 'preserve';
  /** Authored module with the component function removed and the declaration replaced by a placeholder. */
  readonly baseSource: string;
  /** Unique identifier the merge replaces with the compiled element class. */
  readonly placeholder: string;
  /** True when the module keeps a non-element default export (e.g. a page function) preserved through the base. */
  readonly hadExistingDefault: boolean;
  /**
   * True when the default export resolves to the compiled element: the
   * `defineElement` declaration itself, its binding, or the component function.
   */
  readonly defaultWasDefineElement: boolean;
  /** The authored named export, for `export const X = defineElement(...)`. */
  readonly declaredName?: string;
}

export interface DefinedElementSource {
  readonly source: string;
  readonly tag: string;
  readonly root: 'light' | 'shadow' | 'closed';
  readonly named?: string;
  /** Present when the module also carries a default export or extra exports. */
  readonly merge?: DefinedElementMerge;
}

function failAt(file: ts.SourceFile, node: ts.Node, code: string, message: string): never {
  throw new CompiledElementError([diagnosticAt(file, node, code, message)]);
}

function hasModifier(node: ts.Node, kind: ts.SyntaxKind): boolean {
  if (!ts.canHaveModifiers(node)) return false;
  return ts.getModifiers(node)?.some((modifier) => modifier.kind === kind) === true;
}

function propertyName(node: ts.PropertyName): string | undefined {
  return ts.isIdentifier(node) || ts.isStringLiteral(node) ? node.text : undefined;
}

function literal(node: ts.Expression, file: ts.SourceFile): unknown {
  if (ts.isStringLiteralLike(node)) return node.text;
  if (ts.isNumericLiteral(node)) return Number(node.text);
  if (node.kind === ts.SyntaxKind.TrueKeyword) return true;
  if (node.kind === ts.SyntaxKind.FalseKeyword) return false;
  if (node.kind === ts.SyntaxKind.NullKeyword) return null;
  if (ts.isArrayLiteralExpression(node)) return node.elements.map((item) => literal(item, file));
  if (ts.isObjectLiteralExpression(node)) {
    return Object.fromEntries(
      node.properties.map((prop) => {
        if (!ts.isPropertyAssignment(prop))
          failAt(
            file,
            prop,
            DEFINED_ELEMENT_DIAGNOSTIC.OPTIONS_INVALID,
            'defineElement options must use literal properties',
          );
        const name = propertyName(prop.name);
        if (!name)
          failAt(
            file,
            prop.name,
            DEFINED_ELEMENT_DIAGNOSTIC.OPTIONS_INVALID,
            'defineElement options require static names',
          );
        return [name, literal(prop.initializer, file)];
      }),
    );
  }
  failAt(
    file,
    node,
    DEFINED_ELEMENT_DIAGNOSTIC.OPTIONS_INVALID,
    'defineElement options must be static literals',
  );
}

function propsType(
  fn: ts.FunctionLikeDeclaration,
  file: ts.SourceFile,
): Record<string, unknown> | undefined {
  const parameter = fn.parameters[0];
  if (!parameter) return undefined;
  let type = parameter.type;
  if (type && ts.isTypeReferenceNode(type) && ts.isIdentifier(type.typeName)) {
    const name = type.typeName.text;
    const declaration = file.statements.find(
      (statement) =>
        (ts.isInterfaceDeclaration(statement) || ts.isTypeAliasDeclaration(statement)) &&
        statement.name.text === name,
    );
    if (declaration && ts.isInterfaceDeclaration(declaration)) {
      return propertyDefaults(declaration.members, file);
    }
    if (declaration && ts.isTypeAliasDeclaration(declaration)) type = declaration.type;
  }
  if (type && ts.isTypeLiteralNode(type)) return propertyDefaults(type.members, file);
  failAt(
    file,
    parameter.type ?? parameter,
    DEFINED_ELEMENT_DIAGNOSTIC.PROPS_INVALID,
    'defineElement props require a local interface or an object type',
  );
}

function propertyDefaults(
  members: ts.NodeArray<ts.TypeElement>,
  file: ts.SourceFile,
): Record<string, unknown> {
  const result: Record<string, unknown> = Object.create(null);
  for (const member of members) {
    if (!ts.isPropertySignature(member) || !member.type)
      failAt(
        file,
        member,
        DEFINED_ELEMENT_DIAGNOSTIC.PROPS_INVALID,
        'defineElement props must be properties',
      );
    const name = propertyName(member.name);
    if (!name || ['__proto__', 'constructor', 'prototype'].includes(name))
      failAt(
        file,
        member.name,
        DEFINED_ELEMENT_DIAGNOSTIC.PROPS_INVALID,
        'Invalid defineElement property',
      );
    const type = member.type;
    if (type.kind === ts.SyntaxKind.StringKeyword) result[name] = '';
    else if (type.kind === ts.SyntaxKind.NumberKeyword) result[name] = 0;
    else if (type.kind === ts.SyntaxKind.BooleanKeyword) result[name] = false;
    else if (
      ts.isArrayTypeNode(type) ||
      (ts.isTypeReferenceNode(type) && type.typeName.getText() === 'Array')
    )
      result[name] = [];
    else if (
      ts.isTypeLiteralNode(type) ||
      (ts.isTypeReferenceNode(type) && type.typeName.getText() === 'Record')
    )
      result[name] = {};
    else
      failAt(
        file,
        member.type,
        DEFINED_ELEMENT_DIAGNOSTIC.PROPS_INVALID,
        `Unsupported defineElement prop type for ${name}: ${type.getText()}`,
      );
  }
  return result;
}

function isDefaultExportStatement(statement: ts.Statement): boolean {
  if (ts.isExportAssignment(statement)) return !statement.isExportEquals;
  if (
    (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
    hasModifier(statement, ts.SyntaxKind.DefaultKeyword)
  )
    return true;
  if (
    ts.isExportDeclaration(statement) &&
    statement.exportClause !== undefined &&
    ts.isNamedExports(statement.exportClause)
  )
    return statement.exportClause.elements.some((element) => element.name.text === 'default');
  return false;
}

/** Exported names of one statement (excluding `default`, which is tracked separately). */
function exportedNamesOf(statement: ts.Statement): string[] {
  if (ts.isExportDeclaration(statement)) {
    const clause = statement.exportClause;
    if (clause !== undefined && ts.isNamedExports(clause)) {
      return clause.elements
        .map((element) => element.name.text)
        .filter((name) => name !== 'default');
    }
    if (clause !== undefined && ts.isNamespaceExport(clause)) return [clause.name.text];
    return ['*'];
  }
  if (!hasModifier(statement, ts.SyntaxKind.ExportKeyword)) return [];
  if (ts.isVariableStatement(statement)) {
    return statement.declarationList.declarations.flatMap((declaration) =>
      ts.isIdentifier(declaration.name) ? [declaration.name.text] : [],
    );
  }
  if (
    (ts.isFunctionDeclaration(statement) ||
      ts.isClassDeclaration(statement) ||
      ts.isInterfaceDeclaration(statement) ||
      ts.isTypeAliasDeclaration(statement) ||
      ts.isEnumDeclaration(statement)) &&
    statement.name !== undefined
  ) {
    return hasModifier(statement, ts.SyntaxKind.DefaultKeyword) ? [] : [statement.name.text];
  }
  return [];
}

interface TextEdit {
  readonly start: number;
  readonly end: number;
  readonly value: string;
}

function applyEdits(text: string, edits: readonly TextEdit[]): string {
  const sorted = [...edits].sort((left, right) => right.start - left.start || right.end - left.end);
  let output = text;
  for (const edit of sorted) {
    output = output.slice(0, edit.start) + edit.value + output.slice(edit.end);
  }
  return output;
}

function uniquePlaceholder(source: string): string {
  let placeholder = '__oe_defined_element';
  while (source.includes(placeholder)) placeholder += '_';
  return placeholder;
}

function unwrapExpression(node: ts.Expression): ts.Expression {
  let current = node;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isSatisfiesExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isTypeAssertionExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

function isDefineElementCall(
  node: ts.Expression,
  aliases: ReadonlySet<string>,
): node is ts.CallExpression {
  const expression = unwrapExpression(node);
  return (
    ts.isCallExpression(expression) &&
    ts.isIdentifier(expression.expression) &&
    aliases.has(expression.expression.text)
  );
}

function collectDefineElementCalls(
  node: ts.Node,
  aliases: ReadonlySet<string>,
  found: ts.CallExpression[],
): void {
  if (
    ts.isCallExpression(node) &&
    ts.isIdentifier(node.expression) &&
    aliases.has(node.expression.text)
  ) {
    found.push(node);
  }
  ts.forEachChild(node, (child) => collectDefineElementCalls(child, aliases, found));
}

/** True when a default export statement points at the compiled element. */
function isElementDefaultStatement(
  statement: ts.Statement,
  componentName: string,
  bindingName: string | null,
): boolean {
  if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
    const expression = unwrapExpression(statement.expression);
    return (
      ts.isIdentifier(expression) &&
      (expression.text === componentName || expression.text === bindingName)
    );
  }
  if (
    ts.isExportDeclaration(statement) &&
    !statement.isTypeOnly &&
    statement.moduleSpecifier === undefined &&
    statement.exportClause !== undefined &&
    ts.isNamedExports(statement.exportClause)
  ) {
    for (const element of statement.exportClause.elements) {
      if (element.name.text !== 'default') continue;
      const local = (element.propertyName ?? element.name).text;
      return local === componentName || local === bindingName;
    }
  }
  return false;
}

/** Translate the public declaration into the existing generated-element compiler contract. */
export function normalizeDefinedElement(source: string, id: string): DefinedElementSource | null {
  if (!source.includes('defineElement') || !/\.[cm]?[jt]sx?(?:\?|$)/.test(id)) return null;
  const file = ts.createSourceFile(id, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const aliases = new Set<string>();
  for (const statement of file.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== '@openelement/element'
    )
      continue;
    const bindings = statement.importClause?.namedBindings;
    if (bindings && ts.isNamedImports(bindings)) {
      for (const item of bindings.elements) {
        if ((item.propertyName ?? item.name).text === 'defineElement') aliases.add(item.name.text);
      }
    }
  }
  if (!aliases.size) return null;

  interface DefineElementDeclaration {
    readonly statement: ts.Statement;
    readonly call: ts.CallExpression;
    readonly declarator: ts.VariableDeclaration | null;
    readonly bindingName: string | null;
    readonly directDefault: boolean;
  }

  const declarations: DefineElementDeclaration[] = [];
  for (const statement of file.statements) {
    if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      const expression = unwrapExpression(statement.expression);
      if (isDefineElementCall(expression, aliases)) {
        declarations.push({
          statement,
          call: expression,
          declarator: null,
          bindingName: null,
          directDefault: true,
        });
      }
      continue;
    }
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      if (!declaration.initializer || !ts.isIdentifier(declaration.name)) continue;
      const initializer = unwrapExpression(declaration.initializer);
      if (!isDefineElementCall(initializer, aliases)) continue;
      declarations.push({
        statement,
        call: initializer,
        declarator: declaration,
        bindingName: declaration.name.text,
        directDefault: false,
      });
    }
  }

  const allAliasCalls: ts.CallExpression[] = [];
  collectDefineElementCalls(file, aliases, allAliasCalls);
  if (declarations.length === 0) {
    if (allAliasCalls.length === 0) return null;
    failAt(
      file,
      allAliasCalls[0]!,
      DEFINED_ELEMENT_DIAGNOSTIC.COMPONENT_INVALID,
      'defineElement must be called at module top level and assigned to a module binding or the default export',
    );
  }
  if (declarations.length > 1) {
    failAt(
      file,
      declarations[1]!.statement,
      DEFINED_ELEMENT_DIAGNOSTIC.MULTIPLE,
      'One defineElement declaration is supported per module',
    );
  }
  const found = declarations[0]!;
  for (const callNode of allAliasCalls) {
    if (callNode === found.call) continue;
    failAt(
      file,
      callNode,
      DEFINED_ELEMENT_DIAGNOSTIC.MULTIPLE,
      'One defineElement declaration is supported per module',
    );
  }
  const { statement, call, declarator, bindingName, directDefault } = found;
  const [componentNode, rawOptionsNode] = call.arguments;
  const component = componentNode === undefined ? undefined : unwrapExpression(componentNode);
  const optionsNode = rawOptionsNode === undefined ? undefined : unwrapExpression(rawOptionsNode);
  if (!component || !ts.isIdentifier(component) || !optionsNode) {
    failAt(
      file,
      call,
      DEFINED_ELEMENT_DIAGNOSTIC.COMPONENT_INVALID,
      'defineElement requires a local named component and literal options',
    );
  }
  const componentName = component.text;
  const fn = file.statements.find(
    (node): node is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(node) && node.name?.text === componentName,
  );
  if (!fn)
    failAt(
      file,
      component,
      DEFINED_ELEMENT_DIAGNOSTIC.COMPONENT_INVALID,
      'defineElement component must be a local function declaration',
    );
  const fnDefault = hasModifier(fn, ts.SyntaxKind.DefaultKeyword);
  const fnExported = hasModifier(fn, ts.SyntaxKind.ExportKeyword);
  const fnName = fn.name?.text ?? componentName;
  const options = literal(optionsNode, file) as {
    tag?: unknown;
    shadow?: boolean | { mode?: string; delegatesFocus?: boolean } | null;
    formAssociated?: boolean;
    props?: Record<string, Record<string, unknown>>;
  };
  if (!options || typeof options !== 'object' || Array.isArray(options))
    failAt(
      file,
      optionsNode,
      DEFINED_ELEMENT_DIAGNOSTIC.OPTIONS_INVALID,
      'Invalid defineElement options',
    );
  // `styles` is not part of the standalone public type and the standalone
  // Element build has no stylesheet-asset resolver/nor a DSD styleLinks carrier
  // (or document-scope light sheet). Untyped JS can still pass it, so reject
  // ANY explicit `styles` value — including an empty array — at build time
  // instead of silently dropping CSS or throwing at the first SSR render.
  if (Object.hasOwn(options, 'styles'))
    failAt(
      file,
      optionsNode,
      DEFINED_ELEMENT_DIAGNOSTIC.STYLES_UNSUPPORTED,
      'defineElement styles are not supported: standalone `defineElement` has no `styles` option ' +
        '(not even an empty array; it is not part of the standalone public type). ' +
        'Declare `styles` on the Router `openElement` sidecar instead, or style with platform CSS: ' +
        "import the stylesheet explicitly in the component module (for example `import './counter.css'`), " +
        'expose `::part()`, or use CSS custom properties. ' +
        'The build fails closed here because the standalone compiler has no stylesheet-asset resolver.',
    );
  const normalizedStem = basename(id.split('?')[0]!)
    .replace(/\.[^.]+$/, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  // Trim edge hyphens without a backtracking regex: the compiler derives the
  // stem from a module path, so keep this linear even for hostile repetition.
  let stemStart = 0;
  let stemEnd = normalizedStem.length;
  while (stemStart < stemEnd && normalizedStem.charCodeAt(stemStart) === 45) stemStart += 1;
  while (stemEnd > stemStart && normalizedStem.charCodeAt(stemEnd - 1) === 45) stemEnd -= 1;
  const stem = normalizedStem.slice(stemStart, stemEnd) || 'component';
  const tag =
    options.tag ?? 'oe-' + stem + '-' + createHash('sha256').update(id).digest('hex').slice(0, 8);
  if (typeof tag !== 'string' || !isValidTagName(tag))
    failAt(
      file,
      optionsNode,
      DEFINED_ELEMENT_DIAGNOSTIC.TAG_INVALID,
      `Invalid custom element tag ${JSON.stringify(tag)}: use a lowercase ASCII custom-element name with at least one hyphen that is not a reserved or xml-prefixed name`,
    );
  const shadow = options.shadow;
  const shadowObj = shadow !== null && typeof shadow === 'object' ? shadow : undefined;
  const root =
    shadow === true || shadowObj !== undefined
      ? shadowObj?.mode === 'closed'
        ? 'closed'
        : 'shadow'
      : 'light';
  const defaults = propsType(fn, file);
  const properties =
    defaults === undefined
      ? undefined
      : Object.fromEntries(
          Object.entries(defaults).map(([name, value]) => [
            name,
            { default: value, ...options.props?.[name] },
          ]),
        );
  const policy = {
    tag,
    root,
    ...(shadowObj?.delegatesFocus ? { delegatesFocus: true } : {}),
    ...(options.formAssociated ? { formAssociated: true } : {}),
    ...(properties === undefined ? {} : { properties }),
  };

  let elementDefault = false;
  let otherDefault = false;
  const otherExportNames: string[] = [];
  for (const statementNode of file.statements) {
    if (statementNode === statement) {
      if (ts.isVariableStatement(statementNode)) {
        for (const name of exportedNamesOf(statementNode)) {
          if (name !== bindingName) otherExportNames.push(name);
        }
      }
      continue;
    }
    if (statementNode === fn) {
      if (fnDefault) elementDefault = true;
      else if (fnExported) otherExportNames.push(componentName);
      continue;
    }
    if (isDefaultExportStatement(statementNode)) {
      if (isElementDefaultStatement(statementNode, componentName, bindingName))
        elementDefault = true;
      else otherDefault = true;
      // A single export clause can combine `default` with other named exports
      // (`export { Widget as default, Widget as Named, helper }`). The default
      // specifier is removed in the synthetic compile view, so the base module
      // must be preserved to keep those sibling names exported.
      otherExportNames.push(...exportedNamesOf(statementNode));
      continue;
    }
    otherExportNames.push(...exportedNamesOf(statementNode));
  }
  const bindingExportNames: string[] = [];
  if (bindingName !== null) {
    if (ts.isVariableStatement(statement) && hasModifier(statement, ts.SyntaxKind.ExportKeyword)) {
      bindingExportNames.push(bindingName);
    }
    for (const statementNode of file.statements) {
      if (
        !ts.isExportDeclaration(statementNode) ||
        statementNode.isTypeOnly ||
        statementNode.moduleSpecifier !== undefined ||
        statementNode.exportClause === undefined ||
        !ts.isNamedExports(statementNode.exportClause)
      )
        continue;
      for (const element of statementNode.exportClause.elements) {
        const local = (element.propertyName ?? element.name).text;
        if (local === bindingName) bindingExportNames.push(element.name.text);
      }
    }
  }
  const named =
    bindingName !== null && bindingExportNames.includes(bindingName) ? bindingName : undefined;
  const hadExistingDefault = otherDefault;
  const defaultWasDefineElement = directDefault || elementDefault;
  const hasOtherExports = otherExportNames.length > 0;
  const needsMerge = hadExistingDefault || hasOtherExports;

  // The compiler's generated-element lane needs a default-exported local
  // function plus the sidecar policy. Build that synthetic view from the
  // authored module without deleting the component function or any other
  // authored statement it still provides.
  const compileEdits: TextEdit[] = [];
  for (const statementNode of file.statements) {
    if (statementNode === statement || statementNode === fn) continue;
    if (isDefaultExportStatement(statementNode)) {
      compileEdits.push({
        start: statementNode.getStart(file),
        end: statementNode.end,
        value: '',
      });
    }
  }
  if (fnExported || fnDefault) {
    for (const modifier of ts.getModifiers(fn) ?? []) {
      if (
        modifier.kind === ts.SyntaxKind.ExportKeyword ||
        modifier.kind === ts.SyntaxKind.DefaultKeyword
      ) {
        let end = modifier.end;
        while (end < source.length && /\s/.test(source[end]!)) end += 1;
        compileEdits.push({ start: modifier.getStart(file), end, value: '' });
      }
    }
  }
  if (ts.isExportAssignment(statement)) {
    compileEdits.push({
      start: statement.getStart(file),
      end: statement.end,
      value: `export default ${componentName};`,
    });
  } else if (ts.isVariableStatement(statement)) {
    const declarations = statement.declarationList.declarations;
    const declaratorIndex = declarator === null ? -1 : declarations.indexOf(declarator);
    if (declarations.length === 1) {
      compileEdits.push({
        start: statement.getStart(file),
        end: statement.end,
        value: `export default ${componentName};`,
      });
    } else if (declaratorIndex >= 0) {
      if (declaratorIndex === 0) {
        compileEdits.push({
          start: declarations[0]!.getStart(file),
          end: declarations[1]!.getStart(file),
          value: '',
        });
      } else {
        compileEdits.push({
          start: declarations[declaratorIndex - 1]!.end,
          end: declarations[declaratorIndex]!.end,
          value: '',
        });
      }
      compileEdits.push({
        start: statement.end,
        end: statement.end,
        value: `\nexport default ${componentName};`,
      });
    }
  }
  const compileSource =
    applyEdits(source, compileEdits) + `\nexport const openElement = ${JSON.stringify(policy)};\n`;

  let merge: DefinedElementMerge | undefined;
  if (needsMerge) {
    const placeholder = uniquePlaceholder(source);
    const baseEdits: TextEdit[] = [];
    // Replace the defineElement call itself: a binding keeps its declaration
    // (`export const X = placeholder;` / `const X = placeholder;` / a multi-
    // declarator list keeps its other declarators), and `export default
    // defineElement(...)` becomes `export default placeholder;`.
    baseEdits.push({ start: call.getStart(file), end: call.end, value: placeholder });
    const fnStart = fn.getStart(file);
    const fnEnd = fn.end;
    if (fnDefault) {
      // The component function WAS the module's default export; it becomes the
      // compiled element class, never a dangling identifier.
      baseEdits.push({ start: fnStart, end: fnEnd, value: `export default ${placeholder};` });
    } else if (fnExported) {
      // A named export of the component function becomes an alias of the
      // compiled element class (the authored function no longer exists).
      baseEdits.push({
        start: fnStart,
        end: fnEnd,
        value: `export { ${placeholder} as ${fnName} };`,
      });
    } else {
      baseEdits.push({ start: fnStart, end: fnEnd, value: '' });
    }
    const callStart = call.getStart(file);
    const callEnd = call.end;
    const inside = (node: ts.Node, start: number, end: number): boolean =>
      node.getStart(file) >= start && node.end <= end;
    const rewrite = (node: ts.Node): void => {
      if (inside(node, fnStart, fnEnd) || inside(node, callStart, callEnd)) return;
      if (ts.isIdentifier(node) && node.text === componentName) {
        const parent = node.parent;
        if (
          (ts.isJsxOpeningElement(parent) ||
            ts.isJsxSelfClosingElement(parent) ||
            ts.isJsxClosingElement(parent)) &&
          parent.tagName === node
        ) {
          failAt(
            file,
            node,
            DEFINED_ELEMENT_DIAGNOSTIC.COMPONENT_INVALID,
            `defineElement component ${componentName} is compiled as custom element <${tag}>; ` +
              `render it by tag (<${tag} />) instead of a JSX component reference <${componentName} />`,
          );
        }
        if (ts.isExportSpecifier(parent)) {
          const exportDeclaration = parent.parent?.parent;
          if (
            exportDeclaration !== undefined &&
            ts.isExportDeclaration(exportDeclaration) &&
            exportDeclaration.moduleSpecifier !== undefined
          )
            return;
          if (parent.propertyName === node) {
            // `export { Widget as Foo }` — local binding position.
            baseEdits.push({ start: node.getStart(file), end: node.end, value: placeholder });
          } else if (parent.propertyName === undefined && parent.name === node) {
            // `export { Widget }` — keep the exported name while pointing at
            // the element class.
            baseEdits.push({
              start: parent.getStart(file),
              end: parent.end,
              value: `${placeholder} as ${node.text}`,
            });
          }
          return;
        }
        if (ts.isShorthandPropertyAssignment(parent) && parent.name === node) {
          // `{ Widget }` must keep its property key when the value changes.
          baseEdits.push({
            start: parent.getStart(file),
            end: parent.end,
            value: `${node.text}: ${placeholder}`,
          });
          return;
        }
        if (isReferenceIdentifier(node)) {
          baseEdits.push({ start: node.getStart(file), end: node.end, value: placeholder });
        }
        return;
      }
      ts.forEachChild(node, rewrite);
    };
    for (const statementNode of file.statements) {
      if (statementNode === fn) continue;
      if (ts.isImportDeclaration(statementNode)) continue;
      if (ts.isExportDeclaration(statementNode) && statementNode.moduleSpecifier !== undefined)
        continue;
      if (statementNode === statement) {
        // The defineElement call is replaced as a whole; sibling declarators in
        // the same statement may still reference the component function.
        if (ts.isVariableStatement(statementNode)) {
          for (const declaration of statementNode.declarationList.declarations) {
            if (declaration === declarator || declaration.initializer === undefined) continue;
            rewrite(declaration.initializer);
          }
        }
        continue;
      }
      rewrite(statementNode);
    }
    merge = {
      mode: hadExistingDefault ? 'server' : 'preserve',
      baseSource: applyEdits(source, baseEdits),
      placeholder,
      hadExistingDefault,
      defaultWasDefineElement,
      ...(bindingName === null ? {} : { declaredName: bindingName }),
    };
  }

  return {
    tag,
    root,
    ...(named === undefined ? {} : { named }),
    source: compileSource,
    ...(merge === undefined ? {} : { merge }),
  };
}

/* -------------------------------------------------------------------------- */
/* Mixed-module merge                                                          */
/* -------------------------------------------------------------------------- */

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

function isReferenceIdentifier(node: ts.Identifier): boolean {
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
  const baseEdits: TextEdit[] = [];
  for (const statement of baseFile.statements) {
    if (ts.isImportDeclaration(statement)) {
      baseImports.push(baseCode.slice(statement.getStart(baseFile), statement.end));
      baseEdits.push({
        start: statement.getStart(baseFile),
        end: statement.end,
        value: '',
      });
    }
  }
  const visitBase = (node: ts.Node): void => {
    if (ts.isIdentifier(node) && node.text === merge.placeholder) {
      baseEdits.push({ start: node.getStart(baseFile), end: node.end, value: elementLocal });
    }
    ts.forEachChild(node, visitBase);
  };
  visitBase(baseFile);
  const baseBody = applyEdits(baseCode, baseEdits).trim();

  const parts: string[] = [...baseImports, ...generated.imports, generated.body.trim()];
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

/**
 * The generated-element site fact a `defineElement` declaration carries.
 * The declaration itself owns this fact, so both the standalone compiler
 * plugin and the Router dev transform compile the component under the same
 * tag/root instead of asking the host's island scan (which does not own a
 * plain `defineElement` module).
 */
export function definedElementSite(definition: DefinedElementSource): {
  readonly tag: string;
  readonly root: 'light' | 'shadow' | 'closed';
} {
  return { tag: definition.tag, root: definition.root };
}

/** The self-registration tail appended to a `defineElement` module. */
export function definedElementRegistration(tag: string, binding: string): string {
  const tagJson = JSON.stringify(tag);
  const ssrMarker = JSON.stringify(SSR_REGISTRY_STUB_MARKER);
  return (
    `\nif (typeof customElements !== 'undefined') {\n` +
    `  const previous = customElements.get(${tagJson});\n` +
    `  if (previous && previous !== ${binding} && customElements[${ssrMarker}] !== true) throw new Error('Custom element tag already registered: ${tag}');\n` +
    `  if (!previous || (customElements[${ssrMarker}] === true && previous !== ${binding})) customElements.define(${tagJson}, ${binding});\n` +
    `}\n`
  );
}

/**
 * Resolve the authored base module a mixed `defineElement` module keeps
 * alongside the generated element. A page-bearing base goes through the host's
 * server-component lane (one callback, so every host compiles it the same
 * way); a preserve-mode base ships as authored.
 */
export async function resolveDefinedElementBaseSource(
  definition: DefinedElementSource,
  compileServerBase: (
    baseSource: string,
  ) => Promise<string | null | undefined> | string | null | undefined,
): Promise<string | undefined> {
  const merge = definition.merge;
  if (merge === undefined) return undefined;
  if (merge.mode === 'preserve') return merge.baseSource;
  const compiled = await compileServerBase(merge.baseSource);
  return compiled === null || compiled === undefined ? merge.baseSource : compiled;
}

export interface FinalizedDefinedElementModule {
  readonly code: string;
  /** The generated element class binding in `code` (for tests/diagnostics). */
  readonly elementLocal: string;
  /** True when the element was merged into an authored base module. */
  readonly merged: boolean;
}

/**
 * The ONE definition-module result assembly shared by the build plugin and the
 * Router dev transform: a pure `defineElement` module becomes the generated
 * class plus its self-registration (and declared named export); a mixed module
 * is merged with its compiled/preserved base and then registers the element
 * binding. Keeping this here is what prevents the dev host from drifting from
 * the build path again.
 */
export function finalizeDefinedElementModule(input: {
  readonly definition: DefinedElementSource;
  readonly generatedCode: string;
  readonly mergedBaseCode?: string;
}): FinalizedDefinedElementModule {
  const { definition, generatedCode, mergedBaseCode } = input;
  if (definition.merge !== undefined) {
    if (mergedBaseCode === undefined) {
      throw new Error('defineElement mixed module is missing its base module');
    }
    const merged = mergeDefinedElementModule({
      definition,
      generatedCode,
      baseCode: mergedBaseCode,
    });
    return {
      code: merged.code + definedElementRegistration(definition.tag, merged.elementLocal),
      elementLocal: merged.elementLocal,
      merged: true,
    };
  }
  const binding = /export default (\w+);/.exec(generatedCode)?.[1];
  if (!binding) throw new Error('Missing generated element export');
  const registration = definedElementRegistration(definition.tag, binding);
  const alreadyExported =
    definition.named !== undefined &&
    new RegExp('\\bas\\s+' + definition.named + '\\s*}').test(generatedCode);
  const named =
    definition.named && !alreadyExported ? `export { ${binding} as ${definition.named} };\n` : '';
  return { code: generatedCode + registration + named, elementLocal: binding, merged: false };
}
