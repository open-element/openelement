/**
 * The M02 spike's builder state, source spans and diagnostic sinks.
 *
 * Split out of `build.ts` (Alpha18 wave 5) as a verbatim move.
 */

import ts from 'typescript';
import type {
  IrBindingKind,
  IrDiagnostic,
  IrDiagnosticOrigin,
  IrOwner,
  IrRecipe,
  IrSpan,
} from './types.ts';

interface Scope {
  readonly bindings: Map<string, IrBindingKind>;
}

export interface BuildState {
  readonly file: string;
  readonly source: string;
  readonly sourceFile: ts.SourceFile;
  readonly diagnostics: IrDiagnostic[];
  readonly scope: Scope;
  readonly componentId: string;
  propsParam: string | null;
  readonly recipes: IrRecipe[];
  readonly owners: IrOwner[];
  recipeNames: Map<string, string>;
  nodeCounter: number;
  ownerCounter: number;
}

export function spanOf(sf: ts.SourceFile, file: string, node: ts.Node): IrSpan {
  const start = node.getStart(sf);
  const end = node.getEnd();
  const lc = sf.getLineAndCharacterOfPosition(start);
  return { file, start, end, line: lc.line + 1, column: lc.character + 1 };
}

export function fallbackSpan(file: string): IrSpan {
  return { file, start: 0, end: 0, line: 1, column: 1 };
}

export function error(
  state: BuildState,
  code: string,
  message: string,
  node: ts.Node,
  origin: IrDiagnosticOrigin = 'source',
): void {
  state.diagnostics.push({
    severity: 'error',
    code,
    message,
    span: spanOf(state.sourceFile, state.file, node),
    origin,
  });
}

export function warning(state: BuildState, code: string, message: string, node: ts.Node): void {
  state.diagnostics.push({
    severity: 'warning',
    code,
    message,
    span: spanOf(state.sourceFile, state.file, node),
    origin: 'source',
  });
}

export function nextOwner(
  state: BuildState,
  parent: string | null,
  reason: IrOwner['reason'],
): IrOwner {
  state.ownerCounter += 1;
  const owner: IrOwner = {
    id: `${state.componentId}#owner${state.ownerCounter}`,
    parent,
    reason,
  };
  state.owners.push(owner);
  return owner;
}
