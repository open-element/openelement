/**
 * Compiler-boundary diagnostics for the semantic core: the element compiler's
 * error class, the syntax-diagnostic adapter, and the shared source-location
 * helpers every later stage (analysis, lowering, program and module emission)
 * consumes (#1473 split).
 */

import ts from 'typescript';
import {
  type CompilerDiagnostic,
  CompilerDiagnosticError,
  diagnosticAt,
} from './diagnostics/index.ts';

/** Admission diagnostic codes shared across the function-component frontend. */
export const CODES = {
  /** No component found / component shape outside the admitted model. */
  shape: 'OEC9040',
  /** A statement outside the admitted component body grammar. */
  statement: 'OEC9041',
  /** A declaration or JSX form outside the admitted component grammar. */
  form: 'OEC9042',
  /** A read/expression refused by A1/A2/A3 (original code kept in message). */
  expression: 'OEC9043',
  /** A security sink the function model refuses on its own. */
  security: 'OEC9044',
  /** A setup-time local captures a reactive value and is read in a tracked JSX/computed slot. */
  snapshot: 'OEC9045',
} as const;

/** A source-aware compiler diagnostic: stable OEC code, message and source range. */
export interface ElementCompilerDiagnostic extends CompilerDiagnostic {}

/** Error shape consumed by the Vite plugin and compiler tests. */
export class CompiledElementError extends CompilerDiagnosticError {
  constructor(diagnostics: ElementCompilerDiagnostic[]) {
    super(diagnostics);
    this.name = 'CompiledElementError';
  }
}

/**
 * The fail closure every compiler stage takes: locate `node` in the parsed
 * module's source file and fail closed with one source-located OEC diagnostic.
 */
export type CompilerFail = (node: ts.Node, code: string, message: string) => never;

/** Build the fail closure for one parsed module source file. */
export function failAt(sf: ts.SourceFile): CompilerFail {
  return (node, code, message) => {
    throw new CompiledElementError([diagnosticAt(sf, node, code, message)]);
  };
}
