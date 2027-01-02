import { isAstNode, nodeField } from './parse.ts';
import type { AstNode } from './parse.ts';
import { walkScoped } from './scope-walk.ts';
interface TextEdit {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}
/** One source span replacement applied together with type stripping. */
export interface SourceReplacement {
  readonly start: number;
  readonly end: number;
  readonly text: string;
}
const RUNTIME_TS_WRAPPERS: ReadonlySet<string> = new Set([
  'TSAsExpression',
  'TSSatisfiesExpression',
  'TSNonNullExpression',
  'TSTypeAssertion',
  'TSInstantiationExpression',
]);

function trimTypeModifier(source: string, colon: number): number {
  let index = colon;
  while (index > 0) {
    const code = source.charCodeAt(index - 1);
    if (code === 32 || code === 9 || code === 10 || code === 13) index -= 1;
    else if (code === 63 || code === 33) index -= 1;
    else break;
    if (code === 63 || code === 33) break;
  }
  return index;
}
function collectTypeEdits(node: AstNode, source: string, edits: TextEdit[]): void {
  if (node.type.startsWith('TS')) {
    if (!RUNTIME_TS_WRAPPERS.has(node.type)) {
      const start =
        node.type === 'TSTypeAnnotation' ? trimTypeModifier(source, node.start) : node.start;
      edits.push({ start, end: node.end, text: '' });
      return;
    }
    const expression = nodeField<AstNode>(node, 'expression');
    if (!expression) return;
    collectTypeEdits(expression, source, edits);
    if (node.type === 'TSTypeAssertion') {
      edits.push({ start: node.start, end: expression.start, text: '' });
    } else {
      edits.push({ start: expression.end, end: node.end, text: '' });
    }
    return;
  }
  if (node.type === 'ExportNamedDeclaration') {
    const declaration = nodeField<AstNode | null>(node, 'declaration');
    if (
      nodeField<string>(node, 'exportKind') === 'type' ||
      (declaration && declaration.type.startsWith('TS'))
    ) {
      edits.push({ start: node.start, end: node.end, text: '' });
      return;
    }
  }
  if (node.type === 'ImportDeclaration' && nodeField<string>(node, 'importKind') === 'type') {
    edits.push({ start: node.start, end: node.end, text: '' });
    return;
  }
  for (const [key, value] of Object.entries(node as unknown as Record<string, unknown>)) {
    if (
      key === 'type' ||
      key === 'start' ||
      key === 'end' ||
      key === 'raw' ||
      key === 'decorators'
    ) {
      continue;
    }
    if (key === 'typeAnnotation' || key === 'returnType') {
      if (isAstNode(value)) {
        const start =
          value.type === 'TSTypeAnnotation' ? trimTypeModifier(source, value.start) : value.start;
        edits.push({ start, end: value.end, text: '' });
      }
    } else if (key === 'typeParameters' || key === 'typeArguments' || key === 'implements') {
      if (isAstNode(value)) edits.push({ start: value.start, end: value.end, text: '' });
    } else if (Array.isArray(value)) {
      for (const item of value) if (isAstNode(item)) collectTypeEdits(item, source, edits);
    } else if (isAstNode(value)) {
      collectTypeEdits(value, source, edits);
    }
  }
}
function applyEdits(
  source: string,
  start: number,
  end: number,
  edits: readonly TextEdit[],
): string {
  const sorted = edits
    .filter((edit) => edit.start >= start && edit.end <= end && edit.start <= edit.end)
    .sort((a, b) => a.start - b.start || b.end - a.end);
  let out = '';
  let cursor = start;
  for (const edit of sorted) {
    if (edit.start < cursor) continue;
    out += source.slice(cursor, edit.start) + edit.text;
    cursor = edit.end;
  }
  return out + source.slice(cursor, end);
}
function emitStripped(
  node: AstNode | null | undefined,
  source: string,
  rewrites?: ReadonlyMap<string, string>,
  inlineRefCalls?: ReadonlySet<string>,
  replacements?: readonly SourceReplacement[],
): string {
  if (!node) return '';
  const edits: TextEdit[] = [];
  collectTypeEdits(node, source, edits);
  if (replacements && replacements.length > 0) {
    const kept = edits.filter(
      (edit) =>
        !replacements.some(
          (replacement) => edit.start >= replacement.start && edit.end <= replacement.end,
        ),
    );
    edits.length = 0;
    edits.push(...kept, ...replacements);
  }
  if (rewrites && rewrites.size > 0) {
    walkScoped(node, {
      onIdentifier: (id, context) => {
        if (context.shadowed) return;
        const replacement = rewrites.get(context.name);
        if (replacement !== undefined) {
          edits.push({ start: id.start, end: id.end, text: replacement });
        }
      },
      onShorthandProperty: (key, context) => {
        if (context.shadowed) return false;
        const replacement = rewrites.get(context.name);
        if (replacement === undefined) return false;
        edits.push({ start: key.start, end: key.end, text: `${context.name}: ${replacement}` });
        return true;
      },
    });
  }
  if (inlineRefCalls && inlineRefCalls.size > 0) {
    walkScoped(node, {
      onCall: (call, name, context) => {
        if (!name || context.shadowed || !inlineRefCalls.has(name)) return;
        if ((nodeField<readonly AstNode[]>(call, 'arguments') ?? []).length > 0) return;
        edits.push({ start: call.start, end: call.end, text: '({ current: null })' });
        return 'skip';
      },
    });
  }
  return applyEdits(source, node.start, node.end, edits);
}
export function stripTypes(node: AstNode | null | undefined, source: string): string {
  return emitStripped(node, source);
}
export function stripTypesWithRewrites(
  node: AstNode | null | undefined,
  source: string,
  rewrites?: ReadonlyMap<string, string>,
): string {
  return emitStripped(node, source, rewrites);
}
export function stripTypesWithClientRefs(
  node: AstNode | null | undefined,
  source: string,
  refLocalNames: ReadonlySet<string>,
): string {
  return emitStripped(node, source, undefined, refLocalNames);
}

export function stripTypesWithReplacements(
  node: AstNode | null | undefined,
  source: string,
  replacements: readonly SourceReplacement[],
): string {
  return emitStripped(node, source, undefined, undefined, replacements);
}
