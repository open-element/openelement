/** Standalone Element Vite integration and host-side build helpers. */
export { element } from '@openelement/compiler/vite';
export type { CompiledElementPluginOptions } from '@openelement/compiler/vite';
export { postcss } from '@openelement/compiler/internal/postcss';
export type { PostcssRoot } from '@openelement/compiler/internal/postcss';
export {
  installedPackageManifest,
  installedPackageRoot,
  nearestPackageRoot,
  owningPackageName,
  owningPackageRoot,
  packageNameAt,
} from '@openelement/compiler/internal/package-identity';
export {
  CompiledElementError,
  IN_BUILD_RECIPE_MODULE_OPTIONS,
  UNKNOWN_COMPONENT_DIAGNOSTIC_CODE,
  analyzeGeneratedComponentModule,
  analyzeModuleSemantics,
  clearCompilerDiagnostics,
  compileGeneratedElementCrossModuleIfAdmitted,
  compileGeneratedElementIfAdmitted,
  compileGeneratedRecipeModuleIfAdmitted,
  compileServerComponentIfAdmitted,
  compiledArtifactClassCandidates,
  compiledElementPlugin,
  componentManifestRows,
  createClassCandidateRegistry,
  diagnosticPluginError,
  isJsxModuleId,
  prepareServerComponentImports,
  readComponentManifest,
  recordCompilerDiagnostics,
  stableModuleId,
  takeCompilerDiagnostics,
  witnessComponentEntry,
} from '@openelement/compiler';
export type {
  ClassCandidateRegistry,
  ElementCompilerDiagnostic,
  GeneratedComponentModuleAnalysis,
  GeneratedComponentModuleResolver,
  GeneratedElementSite,
  GeneratedRecipeCycleFact,
  GeneratedRecipeModuleAdmission,
  GeneratedRecipeRootKind,
  ModuleSemanticFacts,
  ModuleVocabularyDescriptor,
  ResolvedServerComponentSource,
} from '@openelement/compiler';
export { normalizeSeparators } from '@openelement/protocol/app-model';
export { pathToTagName } from './internal/core/path-utils.ts';
export { transformIslandSource } from './internal/core/island-transform.ts';

/** Serialize a value as pretty-printed JSON with a trailing newline. */
export function formatJson(value: unknown): string {
  return JSON.stringify(value, null, 2) + '\n';
}
