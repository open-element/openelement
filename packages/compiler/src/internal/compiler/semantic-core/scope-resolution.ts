/**
 * Compiler-private lexical resolution. See docs/architecture/m03-scope-resolution.md.
 * The module pass reports declaration and context errors. Resolve each lowered
 * expression separately for unresolved, type-only, TDZ and unclassified reads.
 * Builtins are synthesized on first use and excluded from authored bindings.
 */
import ts from 'typescript';
import type { ResolvedModule, ResolveModuleOptions } from './scope-resolution-contract.ts';
import { ScopeResolver } from './scope-resolution-core.ts';

export type {
  SourceSpan,
  ScopeId,
  BindingId,
  DeclarationKind,
  ValueKind,
  SymbolRole,
  BindingOrigin,
  DeclarationRecord,
  ClassificationSource,
  ResolvedBinding,
  FactoryResult,
  ImportClassifier,
  EvaluationMode,
  ResolvedRead,
  UnresolvedRead,
  ExpressionResolution,
  ScopeDiagnosticOrigin,
  ScopeDiagnostic,
  ScopeKind,
  ScopeRecord,
  ComponentFunction,
  ResolveModuleOptions,
  ResolvedModule,
} from './scope-resolution-contract.ts';
export { bindingKey } from './scope-resolution-contract.ts';

/**
 * Resolve the lexical scopes, declarations, reads, captures and dependencies of
 * one module. Pure: the caller hands the parsed source file and the host
 * classifier; the resolver never touches a `ts.Program`, the filesystem or
 * ambient state.
 */
export function resolveModule(
  sourceFile: ts.SourceFile,
  options: ResolveModuleOptions = {},
): ResolvedModule {
  return new ScopeResolver(sourceFile, options).run();
}
