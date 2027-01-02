export {
  parseSource,
  offsetToLocation,
  walkAst,
  detectSourceLang,
  transformTypeScript,
  parseErrorsToDiagnostics,
  throwIfErrorDiagnostics,
  unwrapExpression,
} from './parse.ts';
export type {
  AstNode,
  ParsedModule,
  ProgramNode,
  SourceLang,
  FunctionNode,
  IdentifierNode,
  JSXElementNode,
  JSXExpressionContainerNode,
  JSXOpeningElementNode,
  JSXTextNode,
} from './parse.ts';
export { kebabCaseComponentName, deriveComponentTag, detectTagCollisions } from './tag.ts';
export type { TagClaim } from './tag.ts';
export {
  analyzeModule,
  LIVE_PRIMITIVES,
  STANDARD_GLOBALS,
  BROWSER_DOM_GLOBALS,
} from './liveness.ts';
export type {
  AnalyzeModuleOptions,
  AnalyzedComponent,
  ModuleAnalysis,
  ModuleImportBinding,
  PropInfo,
} from './liveness.ts';
export { compileComponent, compileServerModule, extractCem } from './compile.ts';
export type {
  CemModuleInput,
  CompileComponentOptions,
  CompileComponentResult,
  CompileServerModuleOptions,
  CompileServerModuleResult,
} from './compile.ts';
export type { ResolveImport, ResolvedComponentTarget, SsrCodegenOptions } from './codegen-ssr.ts';
export type { ClientCodegenOptions } from './codegen-client.ts';
export { element, compileServerComponentIfAdmitted } from './vite.ts';
export type { ElementPluginOptions } from './vite.ts';
export { buildComponentPackage } from './package.ts';
export type { BuiltComponentPackage, ComponentPackageBuildOptions } from './package.ts';
