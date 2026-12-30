import ts from '@openelement/compiler/internal/typescript';
import { realpathSync } from 'node:fs';
import { isAbsolute, relative, resolve } from 'node:path';
import type { Plugin } from 'vite';
import { buildError, RouteAuthoringErrorCode } from '../../internal/error-codes.ts';

/** One replacement/insertion span in the ORIGINAL source (`start` inclusive, `end` exclusive). */
export interface PageSourceEdit {
  readonly start: number;
  readonly end: number;
  readonly value: string;
}

/** Dependency-free v3 source map emitted by the direct-page transforms. */
export interface PageTransformSourceMap {
  readonly version: 3;
  readonly sources: string[];
  readonly names: string[];
  readonly mappings: string;
}

export interface PageModuleTransformResult {
  readonly code: string;
  readonly map: PageTransformSourceMap;
  readonly changed: boolean;
  readonly isDirectPage: boolean;
}

export interface LayoutTransformResult {
  readonly source: string;
  readonly usesChildren: boolean;
  readonly map: PageTransformSourceMap;
}

/** Export facts of a route module relevant to the Beta 3 route contract. */
export interface RouteExportFacts {
  readonly hasDefault: boolean;
  readonly names: ReadonlySet<string>;
  readonly httpMethods: readonly string[];
}

const HTTP_METHOD_EXPORTS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'] as const;

const BASE64_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function encodeVlq(value: number): string {
  let vlq = value < 0 ? -value * 2 + 1 : value * 2;
  let out = '';
  do {
    let digit = vlq % 32;
    vlq = Math.floor(vlq / 32);
    if (vlq > 0) digit += 32;
    out += BASE64_CHARS[digit]!;
  } while (vlq > 0);
  return out;
}

function lineStartsOf(text: string): number[] {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

function offsetToLineColumn(lineStarts: readonly number[], offset: number): [number, number] {
  let low = 0;
  let high = lineStarts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >>> 1;
    if (lineStarts[mid]! <= offset) low = mid;
    else high = mid - 1;
  }
  return [low, offset - lineStarts[low]!];
}

/**
 * Apply non-overlapping edits against ONE original source string in a single
 * pass and build a v3 source map from a per-offset original-position table.
 * Inserted characters map linearly into the replaced span (and to the edit
 * position for pure insertions), so every segment is monotonic and unedited
 * tokens map back to their exact original line and column.
 */
function applyEditsWithSourceMap(
  source: string,
  cleanId: string,
  inputEdits: readonly PageSourceEdit[],
): { code: string; map: PageTransformSourceMap } {
  const unique = new Map<string, PageSourceEdit>();
  for (const edit of inputEdits) {
    unique.set(`${edit.start}:${edit.end}:${edit.value}`, edit);
  }
  const edits = [...unique.values()].sort((a, b) => a.start - b.start || a.end - b.end);
  const outParts: string[] = [];
  const origAt: number[] = [];
  let cursor = 0;
  for (const edit of edits) {
    if (
      edit.start < cursor ||
      edit.start < 0 ||
      edit.end > source.length ||
      edit.end < edit.start
    ) {
      throw buildError(
        RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT,
        `${RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT} ${cleanId}: overlapping or out-of-range source edits`,
      );
    }
    const untouched = source.slice(cursor, edit.start);
    if (untouched) {
      outParts.push(untouched);
      for (let i = cursor; i < edit.start; i++) origAt.push(i);
    }
    if (edit.value) {
      outParts.push(edit.value);
      const span = edit.end - edit.start;
      for (let j = 0; j < edit.value.length; j++) {
        origAt.push(
          span === 0
            ? edit.start
            : Math.min(edit.end, edit.start + Math.floor((j / edit.value.length) * span)),
        );
      }
    }
    cursor = edit.end;
  }
  if (cursor < source.length) {
    outParts.push(source.slice(cursor));
    for (let i = cursor; i < source.length; i++) origAt.push(i);
  }
  const code = outParts.join('');
  origAt.push(source.length);

  const origLineStarts = lineStartsOf(source);
  const genLineStarts = lineStartsOf(code);
  const lines: string[] = [];
  let prevSource = 0;
  let prevOrigLine = 0;
  let prevOrigCol = 0;
  for (let line = 0; line < genLineStarts.length; line++) {
    const lineStart = genLineStarts[line]!;
    const lineEnd = line < genLineStarts.length - 1 ? genLineStarts[line + 1]! : code.length;
    const positions: number[] = [];
    for (let g = lineStart; g < lineEnd; g++) {
      if (g === lineStart || origAt[g] !== origAt[g - 1]! + 1) positions.push(g);
    }
    let prevGenCol = 0;
    const segments: string[] = [];
    for (const g of positions) {
      const genCol = g - lineStart;
      const [origLine, origCol] = offsetToLineColumn(origLineStarts, origAt[g]!);
      segments.push(
        encodeVlq(genCol - prevGenCol) +
          encodeVlq(-prevSource) +
          encodeVlq(origLine - prevOrigLine) +
          encodeVlq(origCol - prevOrigCol),
      );
      prevGenCol = genCol;
      prevSource = 0;
      prevOrigLine = origLine;
      prevOrigCol = origCol;
    }
    lines.push(segments.join(','));
  }
  return {
    code,
    map: { version: 3, sources: [cleanId], names: [], mappings: lines.join(';') },
  };
}

function modifier(node: ts.Node, kind: ts.SyntaxKind): ts.Modifier | undefined {
  return ts.canHaveModifiers(node)
    ? ts.getModifiers(node)?.find((item) => item.kind === kind)
    : undefined;
}

const isExported = (node: ts.Node): boolean =>
  modifier(node, ts.SyntaxKind.ExportKeyword) !== undefined;

function hasDefaultModifier(node: ts.Node): boolean {
  return modifier(node, ts.SyntaxKind.DefaultKeyword) !== undefined;
}

function unwrapExpression(node: ts.Expression | undefined): ts.Expression | undefined {
  let current = node;
  while (
    current &&
    (ts.isAsExpression(current) ||
      ts.isSatisfiesExpression(current) ||
      ts.isParenthesizedExpression(current))
  ) {
    current = current.expression;
  }
  return current;
}

function findLocalFunction(file: ts.SourceFile, name: string): ts.FunctionDeclaration | undefined {
  return file.statements.find(
    (node): node is ts.FunctionDeclaration =>
      ts.isFunctionDeclaration(node) && node.name?.text === name,
  );
}

/**
 * The retired `definePage(...)` default-export form, if this module still
 * carries it. Only used to emit a migration diagnostic: the public factory is
 * gone, so an author module naming it must fail with the direct-page lesson
 * instead of a generic missing-render error.
 */
function legacyDefinePageDefaultCall(file: ts.SourceFile): ts.CallExpression | undefined {
  const bindings = new Set<string>();
  for (const statement of file.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== '@openelement/router' ||
      statement.importClause?.isTypeOnly
    ) {
      continue;
    }
    const named = statement.importClause?.namedBindings;
    if (!named || !ts.isNamedImports(named)) continue;
    for (const element of named.elements) {
      if (element.isTypeOnly) continue;
      if ((element.propertyName ?? element.name).text === 'definePage') {
        bindings.add(element.name.text);
      }
    }
  }
  // A default export calling an unresolvable bare `definePage` is the same
  // legacy shape; recognize both the imported binding and the canonical name.
  bindings.add('definePage');
  for (const statement of file.statements) {
    if (!ts.isExportAssignment(statement) || statement.isExportEquals) continue;
    const expression = unwrapExpression(statement.expression);
    if (
      expression !== undefined &&
      ts.isCallExpression(expression) &&
      ts.isIdentifier(expression.expression) &&
      bindings.has(expression.expression.text)
    ) {
      return expression;
    }
  }
  return undefined;
}

interface DirectPageTarget {
  readonly fn: ts.FunctionDeclaration;
  readonly direct: boolean;
  readonly assignment?: ts.ExportAssignment;
}

/** Locate `export default function ...` or `export default Identifier` (local function). */
function findDirectPageTarget(file: ts.SourceFile): DirectPageTarget | undefined {
  const direct = file.statements.find(
    (node) => ts.isFunctionDeclaration(node) && hasDefaultModifier(node),
  );
  if (direct && ts.isFunctionDeclaration(direct) && direct.body) {
    return { fn: direct, direct: true };
  }
  const assignment = file.statements.find(
    (node): node is ts.ExportAssignment =>
      ts.isExportAssignment(node) && !node.isExportEquals && ts.isIdentifier(node.expression),
  );
  if (assignment && ts.isExportAssignment(assignment) && ts.isIdentifier(assignment.expression)) {
    const fn = findLocalFunction(file, assignment.expression.text);
    if (fn?.body) return { fn, direct: false, assignment };
  }
  return undefined;
}

function formImportLocalNames(file: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of file.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      statement.moduleSpecifier.text !== '@openelement/router' ||
      statement.importClause?.isTypeOnly
    ) {
      continue;
    }
    const bindings = statement.importClause?.namedBindings;
    if (!bindings || !ts.isNamedImports(bindings)) continue;
    for (const entry of bindings.elements) {
      if (entry.isTypeOnly) continue;
      if ((entry.propertyName ?? entry.name).text === 'Form') names.add(entry.name.text);
    }
  }
  return names;
}

function collectFormEdits(file: ts.SourceFile): PageSourceEdit[] {
  const names = formImportLocalNames(file);
  if (!names.size) return [];
  const edits: PageSourceEdit[] = [];
  const replace = (node: ts.Node, value: string) =>
    edits.push({ start: node.getStart(file), end: node.end, value });
  const visit = (node: ts.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      if (ts.isIdentifier(node.tagName) && names.has(node.tagName.text)) {
        replace(node.tagName, 'form');
        let hasMethod = false;
        let hasEnhance = false;
        for (const prop of node.attributes.properties) {
          if (!ts.isJsxAttribute(prop)) continue;
          const propName = ts.isIdentifier(prop.name) ? prop.name.text : prop.name.getText(file);
          if (propName === 'method') {
            hasMethod = true;
          } else if (propName === 'enhance') {
            hasEnhance = true;
            if (!prop.initializer) {
              replace(prop, 'data-open-enhance=""');
            } else if (ts.isJsxExpression(prop.initializer)) {
              const expr = prop.initializer.expression;
              if (!expr || expr.kind === ts.SyntaxKind.TrueKeyword) {
                replace(prop, 'data-open-enhance=""');
              } else if (expr.kind === ts.SyntaxKind.FalseKeyword) {
                replace(prop, '');
              } else {
                const exprText = expr.getText(file);
                replace(prop, `data-open-enhance={(${exprText}) ? "" : undefined}`);
              }
            } else {
              const text = prop.initializer.getText(file);
              replace(prop, `data-open-enhance={(${text}) ? "" : undefined}`);
            }
          }
        }
        const tail =
          (hasMethod ? '' : ' method="post"') + (hasEnhance ? '' : ' data-open-enhance=""');
        if (tail) {
          edits.push({ start: node.tagName.end, end: node.tagName.end, value: tail });
        }
      }
    } else if (
      ts.isJsxClosingElement(node) &&
      ts.isIdentifier(node.tagName) &&
      names.has(node.tagName.text)
    ) {
      replace(node.tagName, 'form');
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return edits;
}

const PAGE_PROPS_CARRIER_TYPE =
  '{ data: Record<string, unknown>; actionData: Record<string, unknown>; params: Record<string, string>; locale: string }';

/** The runtime props carrier the `_error.tsx` transform hands the compiler. */
const ERROR_BOUNDARY_PROPS_CARRIER_TYPE = '{ status: number; error: unknown }';

/** Reserved marker binding for the lowered `_error.tsx` props parameter. */
const ERROR_BOUNDARY_PROPS_BINDING = '__oe_direct_error_props';

/** Reserved prefix for generated imports that re-export page metadata. */
const DIRECT_REEXPORT_PREFIX = '__oe_direct_reexport_';

/** True when a module path names the reserved `_error.tsx` error boundary. */
export function isErrorBoundaryFile(path: string): boolean {
  const clean = path.split(/[?#]/)[0]!;
  return /(?:^|[\\/])_error\.[jt]sx$/i.test(clean);
}

/**
 * Validate the source-level contract of the reserved `app/routes/_error.tsx`
 * (or nested-directory `_error.tsx`) module:
 * a default-exported function declaration (or a local function bound to the
 * default export) whose optional props destructuring names only `status` and
 * `error`. Fail closed with `OE-ROUTE-005`; the compiler admission check runs
 * after the direct-page lowering to reject non-JSX returns.
 */
export function validateErrorBoundary(source: string, id: string): void {
  const cleanId = id.split(/[?#]/)[0]!;
  const file = ts.createSourceFile(
    cleanId,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const target = findDirectPageTarget(file);
  if (target === undefined) {
    throw buildError(
      RouteAuthoringErrorCode.ERROR_BOUNDARY,
      `${RouteAuthoringErrorCode.ERROR_BOUNDARY} ${id}: _error.tsx must default-export an error-boundary ` +
        'function that receives { status, error } and returns JSX — write ' +
        '`export default function Error({ status, error }) { return <main>...</main>; }`.',
    );
  }
  const parameter = target.fn.parameters[0];
  if (target.fn.parameters.length > 1) {
    throw buildError(
      RouteAuthoringErrorCode.ERROR_BOUNDARY,
      `${RouteAuthoringErrorCode.ERROR_BOUNDARY} ${id}: _error.tsx accepts at most one props parameter — ` +
        'write `export default function Error({ status, error }) { ... }`.',
    );
  }
  if (parameter === undefined) return;
  if (!ts.isObjectBindingPattern(parameter.name)) {
    if (ts.isIdentifier(parameter.name)) return;
    throw buildError(
      RouteAuthoringErrorCode.ERROR_BOUNDARY,
      `${RouteAuthoringErrorCode.ERROR_BOUNDARY} ${id}: _error.tsx props must be a plain identifier or ` +
        '`{ status, error }` destructuring — write `export default function Error({ status, error }) { ... }`.',
    );
  }
  for (const element of parameter.name.elements) {
    if (
      element.dotDotDotToken ||
      element.initializer ||
      !ts.isIdentifier(element.name) ||
      (element.propertyName && !ts.isIdentifier(element.propertyName))
    ) {
      throw buildError(
        RouteAuthoringErrorCode.ERROR_BOUNDARY,
        `${RouteAuthoringErrorCode.ERROR_BOUNDARY} ${id}: _error.tsx props destructuring must bind simple ` +
          '`status` and/or `error` names.',
      );
    }
    const key = element.propertyName?.text ?? element.name.text;
    if (key !== 'status' && key !== 'error') {
      throw buildError(
        RouteAuthoringErrorCode.ERROR_BOUNDARY,
        `${RouteAuthoringErrorCode.ERROR_BOUNDARY} ${id}: _error.tsx receives only { status, error }; ` +
          `cannot destructure "${key}" — write \`export default function Error({ status, error }) { ... }\`.`,
      );
    }
  }
}

/**
 * Lower `_error.tsx` to the compiler's internal function-page descriptor: the
 * default-exported component receives `{ status, error }` as its props. The
 * parameter type is normalized to the inline carrier so the compiler admits
 * the component regardless of whether the author used `ErrorBoundaryProps`,
 * an inline type literal, or omitted the annotation.
 */
function collectErrorBoundaryEdits(
  file: ts.SourceFile,
  id: string,
): { edits: PageSourceEdit[]; target: DirectPageTarget } | undefined {
  const target = findDirectPageTarget(file);
  if (!target) {
    throw buildError(
      RouteAuthoringErrorCode.ERROR_BOUNDARY,
      `${RouteAuthoringErrorCode.ERROR_BOUNDARY} ${id}: _error.tsx must default-export an error-boundary ` +
        'function — write `export default function Error({ status, error }) { return <main>...</main>; }`.',
    );
  }
  const { fn, direct, assignment } = target;
  const body = fn.body;
  if (!body) {
    throw buildError(
      RouteAuthoringErrorCode.ERROR_BOUNDARY,
      `${RouteAuthoringErrorCode.ERROR_BOUNDARY} ${id}: _error.tsx default export must have a body.`,
    );
  }
  const name = fn.name?.text ?? '__oe_direct_error';
  const edits: PageSourceEdit[] = [];
  const replace = (node: ts.Node, value: string) =>
    edits.push({ start: node.getStart(file), end: node.end, value });
  if (file.getFullText().includes('__oe_direct_attachPage')) {
    throw buildError(
      RouteAuthoringErrorCode.ERROR_BOUNDARY,
      `${RouteAuthoringErrorCode.ERROR_BOUNDARY} ${id}: reserved error-boundary compiler binding __oe_direct_attachPage`,
    );
  }
  if (file.getFullText().includes(ERROR_BOUNDARY_PROPS_BINDING)) {
    throw buildError(
      RouteAuthoringErrorCode.ERROR_BOUNDARY,
      `${RouteAuthoringErrorCode.ERROR_BOUNDARY} ${id}: reserved error-boundary compiler binding ${ERROR_BOUNDARY_PROPS_BINDING}`,
    );
  }
  if (file.getFullText().includes(DIRECT_REEXPORT_PREFIX)) {
    throw buildError(
      RouteAuthoringErrorCode.ERROR_BOUNDARY,
      `${RouteAuthoringErrorCode.ERROR_BOUNDARY} ${id}: reserved error-boundary compiler binding ${DIRECT_REEXPORT_PREFIX}`,
    );
  }
  if (direct) {
    const keyword = modifier(fn, ts.SyntaxKind.DefaultKeyword);
    if (keyword) replace(keyword, '');
    if (!fn.name) {
      const token = fn
        .getChildren(file)
        .find((child) => child.kind === ts.SyntaxKind.FunctionKeyword);
      if (!token) {
        throw buildError(
          RouteAuthoringErrorCode.ERROR_BOUNDARY,
          `${RouteAuthoringErrorCode.ERROR_BOUNDARY} ${id}: unsupported default error-boundary function`,
        );
      }
      edits.push({ start: token.end, end: token.end, value: ` ${name}` });
    }
  } else if (assignment) {
    replace(assignment, '');
    if (!isExported(fn)) {
      edits.push({ start: fn.getStart(file), end: fn.getStart(file), value: 'export ' });
    }
  }
  const parameter = fn.parameters[0];
  if (parameter) {
    if (ts.isObjectBindingPattern(parameter.name)) {
      const bindings = parameter.name.elements.map((element) => {
        if (
          element.dotDotDotToken ||
          element.initializer ||
          !ts.isIdentifier(element.name) ||
          (element.propertyName && !ts.isIdentifier(element.propertyName))
        ) {
          throw buildError(
            RouteAuthoringErrorCode.ERROR_BOUNDARY,
            `${RouteAuthoringErrorCode.ERROR_BOUNDARY} ${id}: _error.tsx props destructuring must bind simple ` +
              '`status` and/or `error` names.',
          );
        }
        const key = element.propertyName?.text ?? element.name.text;
        if (key !== 'status' && key !== 'error') {
          throw buildError(
            RouteAuthoringErrorCode.ERROR_BOUNDARY,
            `${RouteAuthoringErrorCode.ERROR_BOUNDARY} ${id}: _error.tsx receives only { status, error }; ` +
              `cannot destructure "${key}" — write \`export default function Error({ status, error }) { ... }\`.`,
          );
        }
        return `const ${element.name.text} = ${ERROR_BOUNDARY_PROPS_BINDING}.${key};`;
      });
      replace(parameter.name, ERROR_BOUNDARY_PROPS_BINDING);
      edits.push({
        start: body.getStart(file) + 1,
        end: body.getStart(file) + 1,
        value: `\n${bindings.join('\n')}\n`,
      });
    }
    if (parameter.type) {
      replace(parameter.type, ERROR_BOUNDARY_PROPS_CARRIER_TYPE);
    } else {
      edits.push({
        start: parameter.name.end,
        end: parameter.name.end,
        value: `: ${ERROR_BOUNDARY_PROPS_CARRIER_TYPE}`,
      });
    }
  }
  const fields: string[] = [];
  const headExpression = namedExportReferenceExpression(file, 'head', edits);
  if (headExpression !== undefined) fields.push(`head: ${headExpression}`);
  fields.push('props: ({ status, error }) => ({ status, error })');
  edits.push({
    start: file.end,
    end: file.end,
    value: `\nimport { attachPageDescriptor as __oe_direct_attachPage } from "@openelement/router/internal/page";\nexport default __oe_direct_attachPage(${name}, { ${fields.join(', ')} });\n`,
  });
  return { edits, target };
}

function collectPageEdits(
  file: ts.SourceFile,
  id: string,
): { edits: PageSourceEdit[]; target: DirectPageTarget } | undefined {
  const target = findDirectPageTarget(file);
  if (!target) return undefined;
  const { fn, direct, assignment } = target;
  const body = fn.body;
  if (!body) return undefined;
  assertRenderDeclaredLocally(file, id);
  const name = fn.name?.text ?? '__oe_direct_page';
  const edits: PageSourceEdit[] = [];
  const replace = (node: ts.Node, value: string) =>
    edits.push({ start: node.getStart(file), end: node.end, value });
  if (file.getFullText().includes('__oe_direct_attachPage')) {
    throw buildError(
      RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT,
      `${RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT} ${id}: reserved page compiler binding __oe_direct_attachPage`,
    );
  }
  if (file.getFullText().includes(DIRECT_REEXPORT_PREFIX)) {
    throw buildError(
      RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT,
      `${RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT} ${id}: reserved page compiler binding ${DIRECT_REEXPORT_PREFIX}`,
    );
  }
  if (direct) {
    const keyword = modifier(fn, ts.SyntaxKind.DefaultKeyword);
    if (keyword) replace(keyword, '');
    if (!fn.name) {
      const token = fn
        .getChildren(file)
        .find((child) => child.kind === ts.SyntaxKind.FunctionKeyword);
      if (!token) {
        throw buildError(
          RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT,
          `${RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT} ${id}: unsupported default page function`,
        );
      }
      edits.push({ start: token.end, end: token.end, value: ` ${name}` });
    }
  } else if (assignment) {
    replace(assignment, '');
    if (!isExported(fn)) {
      edits.push({ start: fn.getStart(file), end: fn.getStart(file), value: 'export ' });
    }
  }
  const parameter = fn.parameters[0];
  if (
    parameter?.type &&
    ts.isTypeReferenceNode(parameter.type) &&
    ts.isIdentifier(parameter.type.typeName) &&
    parameter.type.typeName.text === 'PageProps'
  ) {
    // The server compiler needs the runtime carriers of the page fields; the
    // author's `PageProps` type stays in the source positions for type checkers.
    replace(parameter.type, PAGE_PROPS_CARRIER_TYPE);
  }
  if (parameter && ts.isObjectBindingPattern(parameter.name)) {
    if (file.getFullText().includes('__oe_direct_props')) {
      throw buildError(
        RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT,
        `${RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT} ${id}: reserved page compiler binding __oe_direct_props`,
      );
    }
    const bindings = parameter.name.elements.map((element) => {
      if (
        element.dotDotDotToken ||
        element.initializer ||
        !ts.isIdentifier(element.name) ||
        (element.propertyName && !ts.isIdentifier(element.propertyName))
      ) {
        throw buildError(
          RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT,
          `${RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT} ${id}: direct page props require simple named bindings`,
        );
      }
      const key = element.propertyName?.text ?? element.name.text;
      return `const ${element.name.text} = __oe_direct_props.${key};`;
    });
    replace(parameter.name, '__oe_direct_props');
    edits.push({
      start: body.getStart(file) + 1,
      end: body.getStart(file) + 1,
      value: `\n${bindings.join('\n')}\n`,
    });
  }
  const fields: string[] = [];
  const headExpression = namedExportReferenceExpression(file, 'head', edits);
  if (headExpression !== undefined) fields.push(`head: ${headExpression}`);
  const renderExpression = namedExportReferenceExpression(file, 'render', edits);
  if (renderExpression !== undefined) fields.push(`renderIntent: { mode: ${renderExpression} }`);
  fields.push(
    'props: ({ data, actionData, params, locale }) => ({ data, actionData, params, locale: locale || "en" })',
  );
  edits.push({
    start: file.end,
    end: file.end,
    value: `\nimport { attachPageDescriptor as __oe_direct_attachPage } from "@openelement/router/internal/page";\nexport default __oe_direct_attachPage(${name}, { ${fields.join(', ')} });\n`,
  });
  return { edits, target };
}

type NamedExportReference =
  | { readonly kind: 'local'; readonly identifier: string }
  | { readonly kind: 'reexport'; readonly moduleSpecifier: string; readonly importedName: string };

/**
 * Resolve the local expression carrying a named page export. Local exports
 * (`export const head`, `export { head }`, `export { value as head }`) use the
 * local binding; re-exports (`export { head } from './x'`) need a generated
 * import because an ExportDeclaration creates no local binding, so a
 * shorthand `{ head }` would throw at module evaluation.
 */
function namedExportReference(file: ts.SourceFile, name: string): NamedExportReference | undefined {
  for (const statement of file.statements) {
    if (ts.isExportDeclaration(statement)) {
      if (statement.isTypeOnly) continue;
      if (!statement.exportClause || !ts.isNamedExports(statement.exportClause)) continue;
      const element = statement.exportClause.elements.find(
        (entry) => !entry.isTypeOnly && entry.name.text === name,
      );
      if (!element) continue;
      const importedName = (element.propertyName ?? element.name).text;
      if (statement.moduleSpecifier && ts.isStringLiteralLike(statement.moduleSpecifier)) {
        return { kind: 'reexport', moduleSpecifier: statement.moduleSpecifier.text, importedName };
      }
      return { kind: 'local', identifier: importedName };
    }
    if (!isExported(statement)) continue;
    if (
      (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
      statement.name?.text === name
    ) {
      return { kind: 'local', identifier: name };
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name) && declaration.name.text === name) {
          return { kind: 'local', identifier: name };
        }
      }
    }
  }
  return undefined;
}

/** Expression for one lowered page-descriptor field, importing re-exports when needed. */
function namedExportReferenceExpression(
  file: ts.SourceFile,
  name: string,
  edits: PageSourceEdit[],
): string | undefined {
  const reference = namedExportReference(file, name);
  if (reference === undefined) return undefined;
  if (reference.kind === 'local') return reference.identifier;
  const alias = `${DIRECT_REEXPORT_PREFIX}${name}`;
  edits.push({
    start: file.end,
    end: file.end,
    value: `\nimport { ${reference.importedName} as ${alias} } from ${JSON.stringify(reference.moduleSpecifier)};\n`,
  });
  return alias;
}

/**
 * F-2: `render` is a build-time page control export and must be declared in
 * the route module itself. A re-export from another module — a named
 * re-export (`export { render } from './mode'`, including `render as render`
 * and alias spellings), a namespace re-export (`export * as render`), or
 * exporting an imported binding (`import { render } from './mode'; export
 * { render }`) — is not a local declaration and is not resolvable by the
 * static route checks, so reject it with its own located diagnostic instead
 * of misreporting it as static middleware (OE-ROUTE-009) or a missing
 * staticPaths (OE-ROUTE-007). `export *` re-exports are not resolved by this
 * syntax-only check and keep their existing behavior.
 */
function assertRenderDeclaredLocally(file: ts.SourceFile, id: string): void {
  const reject = (node: ts.Node): never => {
    const { line, character } = file.getLineAndCharacterOfPosition(node.getStart(file));
    throw buildError(
      RouteAuthoringErrorCode.RENDER_NOT_LOCAL,
      `${RouteAuthoringErrorCode.RENDER_NOT_LOCAL} ${id}:${line + 1}:${character + 1}: ` +
        'render must be declared locally in this route module; a re-export from another module is not supported. ' +
        "Declare `export const render = 'dynamic'` (or `'static'`) in this file instead of `export { render } from ...`, `export * as render from ...`, or exporting an imported binding.",
    );
  };
  const importedBindings = new Set<string>();
  const localBindings = new Set<string>();
  const recordBindingName = (name: ts.BindingName): void => {
    if (ts.isIdentifier(name)) {
      localBindings.add(name.text);
      return;
    }
    for (const element of name.elements) {
      if (ts.isOmittedExpression(element)) continue;
      recordBindingName(element.name);
    }
  };
  for (const statement of file.statements) {
    if (ts.isImportDeclaration(statement)) {
      const clause = statement.importClause;
      if (!clause || clause.isTypeOnly) continue;
      if (clause.name) importedBindings.add(clause.name.text);
      const bindings = clause.namedBindings;
      if (!bindings) continue;
      if (ts.isNamespaceImport(bindings)) {
        importedBindings.add(bindings.name.text);
      } else {
        for (const element of bindings.elements) {
          if (!element.isTypeOnly) importedBindings.add(element.name.text);
        }
      }
      continue;
    }
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        recordBindingName(declaration.name);
      }
      continue;
    }
    if (
      (ts.isFunctionDeclaration(statement) ||
        ts.isClassDeclaration(statement) ||
        ts.isEnumDeclaration(statement)) &&
      statement.name
    ) {
      localBindings.add(statement.name.text);
      continue;
    }
    if (ts.isModuleDeclaration(statement) && ts.isIdentifier(statement.name)) {
      localBindings.add(statement.name.text);
    }
  }
  for (const statement of file.statements) {
    if (!ts.isExportDeclaration(statement) || statement.isTypeOnly) continue;
    const fromAnotherModule =
      statement.moduleSpecifier !== undefined && ts.isStringLiteralLike(statement.moduleSpecifier);
    if (!statement.exportClause) continue;
    if (ts.isNamespaceExport(statement.exportClause)) {
      // `export * as render from './mode'` exports a namespace object under
      // the render control name; it is a re-export, not a local declaration.
      if (fromAnotherModule && statement.exportClause.name.text === 'render') {
        reject(statement.exportClause.name);
      }
      continue;
    }
    if (!ts.isNamedExports(statement.exportClause)) continue;
    for (const element of statement.exportClause.elements) {
      if (element.isTypeOnly || element.name.text !== 'render') continue;
      if (fromAnotherModule) {
        reject(element.name);
      }
      // A specifier without a module clause re-exports a local binding. An
      // imported binding is not declared locally, and a name with no local
      // declaration at all cannot satisfy the contract either.
      const localName =
        element.propertyName && ts.isIdentifier(element.propertyName)
          ? element.propertyName.text
          : element.name.text;
      if (importedBindings.has(localName) || !localBindings.has(localName)) {
        reject(element.name);
      }
    }
  }
}

function collectExports(file: ts.SourceFile): {
  bindings: Map<string, ts.Expression | ts.Node | undefined>;
  names: Set<string>;
} {
  const bindings = new Map<string, ts.Expression | ts.Node | undefined>();
  const names = new Set<string>();
  const localInitializers = new Map<string, ts.Expression | undefined>();
  for (const statement of file.statements) {
    if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) {
          localInitializers.set(declaration.name.text, declaration.initializer);
        }
      }
    }
  }
  for (const statement of file.statements) {
    if (ts.isExportAssignment(statement) && !statement.isExportEquals) {
      names.add('default');
      bindings.set('default', statement.expression);
      continue;
    }
    if (ts.isExportDeclaration(statement)) {
      // Type-only exports do not create runtime bindings: a page declaring
      // `export type { staticPaths }` or `export type { middleware }` must
      // still fail the runtime export contracts below.
      if (statement.isTypeOnly) continue;
      if (statement.exportClause && ts.isNamedExports(statement.exportClause)) {
        for (const element of statement.exportClause.elements) {
          if (element.isTypeOnly) continue;
          names.add(element.name.text);
          const propertyName = element.propertyName;
          bindings.set(
            element.name.text,
            propertyName !== undefined && ts.isIdentifier(propertyName)
              ? (localInitializers.get(propertyName.text) ?? element)
              : (localInitializers.get(element.name.text) ?? element),
          );
        }
      }
      continue;
    }
    if (!isExported(statement)) continue;
    if (
      (ts.isFunctionDeclaration(statement) || ts.isClassDeclaration(statement)) &&
      statement.name
    ) {
      names.add(statement.name.text);
      bindings.set(statement.name.text, statement);
    } else if (ts.isVariableStatement(statement)) {
      for (const declaration of statement.declarationList.declarations) {
        if (ts.isIdentifier(declaration.name)) {
          names.add(declaration.name.text);
          bindings.set(declaration.name.text, declaration.initializer);
        }
      }
    }
  }
  return { bindings, names };
}

/** Named exports that exist only in type space (`export type { name }`). */
function typeOnlyExportNames(file: ts.SourceFile): Set<string> {
  const names = new Set<string>();
  for (const statement of file.statements) {
    if (!ts.isExportDeclaration(statement)) continue;
    if (!statement.exportClause || !ts.isNamedExports(statement.exportClause)) continue;
    for (const element of statement.exportClause.elements) {
      if (statement.isTypeOnly || element.isTypeOnly) names.add(element.name.text);
    }
  }
  return names;
}

/**
 * Describe a literal `staticPaths` value that is clearly not a function. An
 * unknown expression (identifier, call, property access, re-export, …) is
 * left to the generated runtime guard so valid indirection is not rejected;
 * known non-callable literals fail at compile time with the same OE-ROUTE-007
 * contract a missing export gets.
 */
function nonFunctionStaticPathsKind(
  binding: ts.Expression | ts.Node | undefined,
): string | undefined {
  if (binding === undefined) return undefined;
  if (ts.isClassDeclaration(binding)) return 'class';
  if (!ts.isExpression(binding)) return undefined;
  let expression = binding;
  while (
    ts.isParenthesizedExpression(expression) ||
    ts.isAsExpression(expression) ||
    ts.isSatisfiesExpression(expression) ||
    ts.isNonNullExpression(expression)
  ) {
    expression = expression.expression;
  }
  if (ts.isArrowFunction(expression) || ts.isFunctionExpression(expression)) return undefined;
  if (ts.isClassExpression(expression)) return 'class';
  if (
    ts.isIdentifier(expression) ||
    ts.isPropertyAccessExpression(expression) ||
    ts.isElementAccessExpression(expression) ||
    ts.isCallExpression(expression) ||
    ts.isAwaitExpression(expression) ||
    ts.isConditionalExpression(expression) ||
    ts.isTaggedTemplateExpression(expression)
  ) {
    return undefined;
  }
  if (ts.isArrayLiteralExpression(expression)) return 'array';
  if (ts.isObjectLiteralExpression(expression)) return 'object';
  if (
    ts.isStringLiteral(expression) ||
    ts.isNoSubstitutionTemplateLiteral(expression) ||
    ts.isTemplateExpression(expression)
  ) {
    return 'string';
  }
  if (ts.isNumericLiteral(expression) || ts.isBigIntLiteral(expression)) return 'number';
  if (
    expression.kind === ts.SyntaxKind.TrueKeyword ||
    expression.kind === ts.SyntaxKind.FalseKeyword ||
    expression.kind === ts.SyntaxKind.NullKeyword
  ) {
    return expression.kind === ts.SyntaxKind.NullKeyword ? 'null' : 'boolean';
  }
  if (ts.isRegularExpressionLiteral(expression)) return 'regular expression';
  if (ts.isNewExpression(expression)) return 'constructed object';
  if (
    ts.isJsxElement(expression) ||
    ts.isJsxSelfClosingElement(expression) ||
    ts.isJsxFragment(expression)
  ) {
    return 'JSX element';
  }
  if (
    ts.isPrefixUnaryExpression(expression) ||
    ts.isPostfixUnaryExpression(expression) ||
    ts.isBinaryExpression(expression) ||
    ts.isTypeOfExpression(expression) ||
    ts.isVoidExpression(expression) ||
    ts.isDeleteExpression(expression)
  ) {
    return 'non-function expression';
  }
  return undefined;
}

/** Static export facts used by the route scanner's Beta 3 error codes. */
export function analyzeRouteExports(source: string, id: string): RouteExportFacts {
  const cleanId = id.split(/[?#]/)[0]!;
  const file = ts.createSourceFile(
    cleanId,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const { names } = collectExports(file);
  const hasDefault =
    names.has('default') ||
    file.statements.some(
      (node) =>
        (ts.isFunctionDeclaration(node) || ts.isClassDeclaration(node)) &&
        isExported(node) &&
        hasDefaultModifier(node),
    );
  return {
    hasDefault,
    names,
    httpMethods: HTTP_METHOD_EXPORTS.filter((method) => names.has(method)),
  };
}

/** Validate contracts that can be established from a page module's source. */
export function validateDirectPage(source: string, id: string, dynamic: boolean): void {
  const cleanId = id.split(/[?#]/)[0]!;
  const file = ts.createSourceFile(
    cleanId,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const { bindings, names } = collectExports(file);
  const direct = findDirectPageTarget(file);
  const legacyDefinePage = legacyDefinePageDefaultCall(file);
  if (legacyDefinePage !== undefined) {
    throw buildError(
      RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT,
      `${RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT} ${id}: definePage() was retired in Beta 3 — ` +
        'default-export the page function directly (`export default function Page(...) { ... }`) ' +
        'and declare head, render, loader, action, actions, staticPaths and middleware as named exports.',
    );
  }
  if (direct === undefined) {
    throw buildError(
      RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT,
      `${RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT} ${id}: page route module must ` +
        'default-export a function declaration (`export default function Page(...)` or ' +
        '`export default localFunction`).',
    );
  }
  // OE-ROUTE-002 applies to every page.
  if (names.has('action') && names.has('actions')) {
    throw buildError(
      RouteAuthoringErrorCode.ACTIONS_CONFLICT,
      `${RouteAuthoringErrorCode.ACTIONS_CONFLICT} ${id}: export action or actions, one per page`,
    );
  }
  assertRenderDeclaredLocally(file, id);
  const render = unwrapExpression(bindings.get('render') as ts.Expression | undefined);
  const isDynamic =
    render !== undefined && ts.isStringLiteralLike(render) && render.text === 'dynamic';
  // D4: middleware is request-time only, while static output is served
  // directly from the build artifacts. Reject an explicitly exported
  // middleware on a static page at compile time instead of letting the build
  // silently drop the guard from the deployed page.
  if (names.has('middleware') && !isDynamic) {
    throw buildError(
      RouteAuthoringErrorCode.STATIC_MIDDLEWARE,
      `${RouteAuthoringErrorCode.STATIC_MIDDLEWARE} ${id}: route middleware is request-time only, ` +
        "but this page renders as static (the default, or export const render = 'static'). " +
        "Add export const render = 'dynamic' to run middleware on every request, or remove export const middleware.",
    );
  }
  if (dynamic && !isDynamic) {
    const typeOnly = typeOnlyExportNames(file);
    if (!names.has('staticPaths')) {
      const typeOnlyHint = typeOnly.has('staticPaths')
        ? ' (`export type` does not create the runtime staticPaths() function)'
        : '';
      throw buildError(
        RouteAuthoringErrorCode.STATIC_PATHS_REQUIRED,
        `${RouteAuthoringErrorCode.STATIC_PATHS_REQUIRED} ${id}: static parameter routes require staticPaths() or export const render = 'dynamic'${typeOnlyHint}`,
      );
    }
    const staticPathsBinding = bindings.get('staticPaths');
    const nonFunctionKind = nonFunctionStaticPathsKind(staticPathsBinding);
    if (nonFunctionKind !== undefined) {
      throw buildError(
        RouteAuthoringErrorCode.STATIC_PATHS_REQUIRED,
        `${RouteAuthoringErrorCode.STATIC_PATHS_REQUIRED} ${id}: staticPaths must be a function returning an array of parameter objects (export function staticPaths() { ... }); got ${nonFunctionKind}. Add export const render = 'dynamic' if the parameter space cannot be enumerated at build time.`,
      );
    }
  }

  // OE-ROUTE-004: literal `?/name` Form selectors must name a declared action in
  // `actions` — including pages exporting only `action` (never a named sub-action).
  const actionsExpr = unwrapExpression(bindings.get('actions') as ts.Expression | undefined);
  const actionsObject =
    actionsExpr && ts.isObjectLiteralExpression(actionsExpr) ? actionsExpr : undefined;
  const keys = new Set<string>();
  if (actionsObject) {
    for (const prop of actionsObject.properties) {
      if (
        (ts.isPropertyAssignment(prop) ||
          ts.isShorthandPropertyAssignment(prop) ||
          ts.isMethodDeclaration(prop)) &&
        (ts.isIdentifier(prop.name) || ts.isStringLiteralLike(prop.name))
      ) {
        keys.add(prop.name.text);
      }
    }
  }
  const forms = formImportLocalNames(file);
  if (!forms.size) return;
  const visit = (node: ts.Node): void => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      if (ts.isIdentifier(node.tagName) && forms.has(node.tagName.text)) {
        for (const attr of node.attributes.properties) {
          if (!ts.isJsxAttribute(attr)) continue;
          const attrName = ts.isIdentifier(attr.name) ? attr.name.text : attr.name.getText(file);
          if (attrName !== 'action' || !attr.initializer) continue;
          const value = ts.isJsxExpression(attr.initializer)
            ? attr.initializer.expression
            : attr.initializer;
          if (value && ts.isStringLiteralLike(value) && value.text.startsWith('?/')) {
            const name = value.text.slice(2);
            if (!actionsExpr) {
              throw buildError(
                RouteAuthoringErrorCode.ACTION_UNKNOWN,
                `${RouteAuthoringErrorCode.ACTION_UNKNOWN} ${id}: unknown action "${name}" — page has no actions export for selector "${value.text}"`,
              );
            }
            if (actionsObject && !keys.has(name)) {
              throw buildError(
                RouteAuthoringErrorCode.ACTION_UNKNOWN,
                `${RouteAuthoringErrorCode.ACTION_UNKNOWN} ${id}: unknown action "${name}" on this route`,
              );
            }
          }
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
}

function runPageTransform(
  source: string,
  cleanId: string,
  options?: { forms?: boolean; page?: boolean; force?: boolean },
): PageModuleTransformResult {
  if (!options?.force && !/\.[jt]sx$/.test(cleanId)) {
    return {
      code: source,
      map: { version: 3, sources: [cleanId], names: [], mappings: '' },
      changed: false,
      isDirectPage: false,
    };
  }
  const file = ts.createSourceFile(
    cleanId,
    source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const edits: PageSourceEdit[] = [];
  if (options?.forms !== false) edits.push(...collectFormEdits(file));
  let isDirectPage = false;
  if (options?.page !== false) {
    const page = isErrorBoundaryFile(cleanId)
      ? collectErrorBoundaryEdits(file, cleanId)
      : collectPageEdits(file, cleanId);
    if (page) {
      isDirectPage = true;
      edits.push(...page.edits);
    }
  }
  const result = applyEditsWithSourceMap(source, cleanId, edits);
  return {
    code: result.code,
    map: result.map,
    changed: result.code !== source,
    isDirectPage,
  };
}

/**
 * Single-pass combined Form + direct-page lowering over the original source,
 * with a real v3 source map (used by `directPagePlugin` and `scanRoutes`).
 */
export function normalizePageAndFormSource(
  source: string,
  id: string,
  options?: { force?: boolean },
): PageModuleTransformResult {
  return runPageTransform(source, id.split(/[?#]/)[0]!, options);
}

/** Lower the direct page authoring form to the compiler's page descriptor. */
export function normalizePageSource(source: string, id: string): string | undefined {
  const cleanId = id.split(/[?#]/)[0]!;
  if (!/\.[jt]sx$/.test(cleanId) || !source.includes('export') || !source.includes('default')) {
    return undefined;
  }
  const result = runPageTransform(source, cleanId, { forms: false, page: true });
  return result.isDirectPage ? result.code : undefined;
}

function safeRealpath(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return path;
  }
}

/**
 * The routesDir-relative path of one absolute module id, resolving the
 * symlinked-root mismatch macOS temp directories create (Vite/Node resolve
 * `/var/folders` to `/private/var/folders` while a test or config root keeps
 * the symlink spelling). Returns undefined for files outside the routes tree.
 */
function routesRelativePath(path: string, root: string, routesDir: string): string | undefined {
  if (!isAbsolute(path)) return undefined;
  const realPath = safeRealpath(path);
  const baseRoots = new Set([root, safeRealpath(root)]);
  for (const baseRoot of baseRoots) {
    const base = resolve(baseRoot, routesDir);
    for (const candidate of [path, realPath]) {
      const local = relative(base, candidate);
      if (!local.startsWith('..') && !isAbsolute(local)) return local;
    }
  }
  return undefined;
}

export function isDirectPageFile(path: string, root: string, routesDir: string): boolean {
  const local = routesRelativePath(path, root, routesDir);
  if (local === undefined) return false;
  const base = local.split(/[\\/]/).at(-1) ?? '';
  // `_error.tsx` is the one `_`-prefixed file that is also a function-page
  // module (the direct-page transform lowers its default component). Every
  // other `_`-prefixed file stays a private/ignored module.
  return !base.startsWith('_') || /^_error\.[jt]sx$/i.test(base);
}

/**
 * Build an `isAdapterPage` predicate from adapter route module keys (raw ids,
 * Vite-resolved ids and/or `virtual:` specifiers). Leading `\0` and query/hash
 * suffixes are normalized so Vite's transformed module ids still match.
 */
export function adapterPageMatcher(
  keys: readonly string[],
): (id: string, cleanPath: string) => boolean {
  const raw = new Set<string>();
  const clean = new Set<string>();
  for (const key of keys) {
    if (!key) continue;
    const stripped = key.replace(/^\0+/, '');
    raw.add(key);
    raw.add(stripped);
    clean.add(stripped.split(/[?#]/)[0]!);
  }
  return (id: string, cleanPath: string): boolean => {
    const normId = id.replace(/^\0+/, '');
    return (
      raw.has(id) || raw.has(normId) || clean.has(cleanPath) || clean.has(normId.split(/[?#]/)[0]!)
    );
  };
}

export interface DirectPagePluginOptions {
  /**
   * Adapter-declared `type: 'page'` module matcher (Beta 3 virtual routes):
   * matches Vite module ids or query-free paths outside `routesDir` and modules
   * carrying `?` queries so they receive the same page/Form lowering as file
   * routes. Arbitrary non-adapter modules never match.
   */
  isAdapterPage?: (id: string, cleanPath: string) => boolean;
}

/** Run before the compiler in dev, SSR and client builds. */
export function directPagePlugin(
  root: () => string,
  routesDir: () => string,
  options?: DirectPagePluginOptions,
): Plugin {
  return {
    name: 'open:direct-page',
    enforce: 'pre',
    transform(source, id) {
      const path = id.split(/[?#]/)[0]!;
      // Vite HMR module requests carry `?t=<timestamp>` and MUST still run the
      // lowering; only asset/raw imports (`?raw`, `?url`) bypass it.
      if (/[?&](?:raw|url)(?:=|&|$)/.test(id)) return;
      if (isAbsolute(path) && /(?:^|[/\\])_layout\.[jt]sx$/.test(path)) {
        if (routesRelativePath(path, root(), routesDir()) !== undefined) {
          const layout = transformLayoutSource(source, path);
          if (!layout.usesChildren) this.warn(`_layout does not reference children: ${path}`);
          return { code: layout.source, map: layout.map };
        }
      }
      const adapterPage = options?.isAdapterPage?.(id, path) === true;
      if (!adapterPage) {
        if (!isDirectPageFile(path, root(), routesDir())) return;
      }
      const result = runPageTransform(source, path, { force: adapterPage });
      if (result.changed) return { code: result.code, map: result.map };
    },
  };
}

/**
 * Detect a layout's use of `children` (or its destructured alias / `props.children`).
 * Ignores strings, comments, type positions, property keys (`{ children: 1 }`) and
 * unrelated objects' properties (`foo.children`).
 */
function layoutUsesChildrenReference(
  body: ts.Block,
  parameter: ts.ParameterDeclaration | undefined,
): boolean {
  let paramIdent: string | undefined;
  const localChildrenNames = new Set<string>(['children']);
  if (parameter) {
    if (ts.isIdentifier(parameter.name)) {
      paramIdent = parameter.name.text;
    } else if (ts.isObjectBindingPattern(parameter.name)) {
      for (const el of parameter.name.elements) {
        const key = el.propertyName ?? el.name;
        if (ts.isIdentifier(key) && key.text === 'children' && ts.isIdentifier(el.name)) {
          localChildrenNames.add(el.name.text);
        }
      }
    }
  }
  let found = false;
  const isNonReferenceIdentifier = (node: ts.Identifier): boolean => {
    const parent = node.parent;
    return (
      (ts.isPropertyAccessExpression(parent) && parent.name === node) ||
      (ts.isPropertyAssignment(parent) && parent.name === node) ||
      (ts.isBindingElement(parent) && parent.propertyName === node) ||
      (ts.isJsxAttribute(parent) && parent.name === node) ||
      (ts.isJsxNamespacedName(parent) && parent.name === node) ||
      ((ts.isImportSpecifier(parent) || ts.isExportSpecifier(parent)) &&
        parent.propertyName === node)
    );
  };
  const visit = (node: ts.Node): void => {
    if (found) return;
    if (node.kind >= ts.SyntaxKind.FirstTypeNode && node.kind <= ts.SyntaxKind.LastTypeNode) return;
    if (
      paramIdent &&
      ts.isPropertyAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === paramIdent &&
      ts.isIdentifier(node.name) &&
      node.name.text === 'children'
    ) {
      found = true;
      return;
    }
    if (
      paramIdent &&
      ts.isElementAccessExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === paramIdent &&
      node.argumentExpression &&
      ts.isStringLiteralLike(node.argumentExpression) &&
      node.argumentExpression.text === 'children'
    ) {
      found = true;
      return;
    }
    if (ts.isIdentifier(node)) {
      if (!isNonReferenceIdentifier(node) && localChildrenNames.has(node.text)) {
        found = true;
        return;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(body);
  return found;
}

function transformLayoutSource(source: string, id: string): LayoutTransformResult {
  const file = ts.createSourceFile(id, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  let target = findDirectPageTarget(file);
  if (!target) {
    // Layouts may reference any local function name (including `export default function Name`).
    const direct = file.statements.find(
      (node): node is ts.FunctionDeclaration =>
        ts.isFunctionDeclaration(node) && hasDefaultModifier(node),
    );
    if (direct?.body) target = { fn: direct, direct: true };
  }
  if (!target || !target.fn.body) {
    throw buildError(
      RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT,
      `${RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT} ${id}: layout must default-export a function (export default function ... or export default Identifier)`,
    );
  }
  const { fn, direct, assignment } = target;
  if (source.includes('__OE_LAYOUT_CHILDREN__')) {
    throw buildError(
      RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT,
      `${RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT} ${id}: reserved layout marker __OE_LAYOUT_CHILDREN__`,
    );
  }
  const body = fn.body!;
  const name = fn.name?.text ?? 'OpenRouteLayout';
  const usesChildren = layoutUsesChildrenReference(body, fn.parameters[0]);
  const edits: PageSourceEdit[] = [];
  const replace = (node: ts.Node, value: string) =>
    edits.push({ start: node.getStart(file), end: node.end, value });
  if (direct) {
    const keyword = modifier(fn, ts.SyntaxKind.DefaultKeyword);
    if (keyword) replace(keyword, '');
    if (!fn.name) {
      const token = fn
        .getChildren(file)
        .find((node) => node.kind === ts.SyntaxKind.FunctionKeyword);
      if (!token) {
        throw buildError(
          RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT,
          `${RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT} ${id}: unsupported default layout function`,
        );
      }
      edits.push({ start: token.end, end: token.end, value: ` ${name}` });
    }
  } else if (assignment) {
    replace(assignment, '');
    if (!isExported(fn)) {
      edits.push({ start: fn.getStart(file), end: fn.getStart(file), value: 'export ' });
    }
  }
  const parameter = fn.parameters[0];
  if (parameter && ts.isObjectBindingPattern(parameter.name)) {
    const element = parameter.name.elements.find((el) => {
      const key = ts.isIdentifier(el.propertyName ?? el.name)
        ? (el.propertyName ?? el.name).getText(file)
        : undefined;
      return key === 'children';
    });
    if (
      !element ||
      element.dotDotDotToken ||
      element.initializer ||
      !ts.isIdentifier(element.name)
    ) {
      throw buildError(
        RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT,
        `${RouteAuthoringErrorCode.MISSING_DEFAULT_EXPORT} ${id}: layout destructuring must bind a simple children reference`,
      );
    }
    const binding = element.name.getText(file);
    replace(parameter.name, '__oe_layout_props');
    edits.push({
      start: body.getStart(file) + 1,
      end: body.getStart(file) + 1,
      value: `\nconst ${binding} = __oe_layout_props.children;\n`,
    });
  }
  if (parameter?.type) {
    replace(parameter.type, '{ children: string }');
  }
  edits.push({
    start: file.end,
    end: file.end,
    value: `\nexport default { async wrap(content) { return String(await ${name}({ children: '__OE_LAYOUT_CHILDREN__' })).replaceAll('__OE_LAYOUT_CHILDREN__', () => content); } };\n`,
  });
  const result = applyEditsWithSourceMap(source, id, edits);
  return { source: result.code, usesChildren, map: result.map };
}

/** Adapt a children-based layout to the server renderer's HTML wrapping boundary. */
export function normalizeLayoutSource(
  source: string,
  id: string,
): { source: string; usesChildren: boolean } {
  const { source: code, usesChildren } = transformLayoutSource(source, id.split(/[?#]/)[0]!);
  return { source: code, usesChildren };
}

/** Lower imported Form elements before server component compilation. */
export function normalizeFormSource(source: string, id: string): string {
  if (!source.includes('Form') || !/\.[jt]sx$/.test(id.split(/[?#]/)[0]!)) return source;
  return runPageTransform(source, id.split(/[?#]/)[0]!, { forms: true, page: false }).code;
}
