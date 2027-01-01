/**
 * @openelement/compiler — Element compiler tooling entry (#1160, #1557).
 *
 * Host-side build tooling: the TSX compiler semantic core (diagnostics, module
 * analysis, function frontend) plus the Vite integration boundary
 * (`compiledElementPlugin`). This subpath is NOT part of the browser/runtime
 * graph — it imports the TypeScript compiler API and (type-only) Vite, and must
 * never be reached from the runtime entry points.
 */
export {
  compiledElementPlugin,
  generatedSiteRootIsShadow,
  stableModuleId,
} from './internal/compiler/plugin.ts';
// `defineElement` compilation shared by the build plugin and the Router dev
// transform: normalize the authored declaration to the generated-element
// contract, merge a mixed page/element module, and append the one
// self-registration tail. Exposed through the private compiler facade so both
// hosts execute the SAME implementation.
export {
  definedElementSite,
  finalizeDefinedElementModule,
  isNodeModulesModuleId,
  normalizeZeroConfigStandaloneComponent,
  normalizeDefinedElement,
  resolveDefinedElementBaseSource,
  type DefinedElementMerge,
  type DefinedElementSource,
  type FinalizedDefinedElementModule,
  type NormalizeDefinedElementOptions,
} from './internal/compiler/defined-element.ts';
export {
  migratableGlobalThisAccesses,
  type MigratableGlobalThisAccess,
  type MigratableGlobalThisOptions,
} from './internal/compiler/defined-element-codemod.ts';
export { isJsxModuleId } from './internal/compiler/semantic-core/jsx-module-id.ts';
// Shared semantic-core helpers consumed by the Router build/CLI analysis so a
// single rule cannot drift across the package seam.
export { unwrapExpression } from './internal/compiler/semantic-core/scope-resolution-contract.ts';
export {
  findIslandPolicyStatement,
  type IslandPolicyStatement,
} from './internal/compiler/semantic-core/island-policy-statement.ts';
export {
  COMPONENT_LIVENESS_DIAGNOSTIC,
  analyzeModuleLiveness,
  analyzeSourceFileLiveness,
  collectSideEffectCssImports,
  detectNativeDsdRoot,
  type ComponentLiveness,
  type ComponentLivenessFact,
  type ComponentLocation,
  type LivenessRootMode,
  type ModuleLivenessAnalysis,
  type ModuleLivenessOptions,
  type NativeDsdRootFacts,
} from './internal/compiler/semantic-core/component-liveness.ts';
// ADR-0207 §4/§5 (B4-03): deterministic short tags, unified live-component
// JSX call-site analysis, reserved call-site hydrate control and tiered props
// serializability.
export {
  COMPONENT_TAG_DIAGNOSTIC,
  deriveComponentTag,
  deriveDeterministicTag,
  findTagCollisions,
  kebabCaseComponentName,
  legacyPathTagName,
  tagCollisionDiagnostic,
  type TagClaim,
  type TagCollision,
} from './internal/compiler/semantic-core/component-tag.ts';
export {
  analyzeComponentJsxCallSites,
  analyzeComponentJsxSource,
  analyzeComponentPropsContract,
  checkSerializablePropExpression,
  COMPONENT_JSX_DIAGNOSTIC,
  findReservedHydratePropDeclaration,
  ISLAND_HYDRATE_ATTRIBUTE,
  ISLAND_HYDRATE_STRATEGIES,
  isIslandHydrateStrategy,
  parseHydrateAttribute,
  readSidecarComponentTag,
  reservedHydratePropDiagnostic,
  type AnalyzeComponentJsxCallsOptions,
  type ComponentCallSiteFact,
  type ComponentCallSitePropFact,
  type ComponentImportBindingResolver,
  type ComponentJsxAnalysis,
  type ComponentJsxBoundary,
  type ComponentJsxSourceAnalysis,
  type ComponentPropsContractFact,
  type IslandHydrateStrategy,
  type LiveComponentTarget,
} from './internal/compiler/semantic-core/component-jsx.ts';
// The artifact adoption read (#1558/KR-10): the style edges of a shipped
// compiled module. Host builds whose compiled-element binding is not
// `compiledElementPlugin` (the router dev transform, plugin-hmr.ts) register
// these the same way the plugin does.
export { compiledArtifactClassCandidates } from './internal/compiler/compiled-artifact-class-candidates.ts';
// The compiler's fail-closed error carrier and its diagnostic record: both
// lanes throw this one class, and the hosts catch it to project the structured
// record instead of parsing a joined message.
export {
  CompiledElementError,
  type ElementCompilerDiagnostic,
} from './internal/compiler/semantic-core/compiler-diagnostics.ts';
export type { CompilerDiagnostic } from './internal/compiler/semantic-core/diagnostics/index.ts';
// The server-only TSX function component lane (alpha15): the admission and
// generative lowering entry, emitting `__h`/`__t`/`__ssr` constructor code.
// Discovery facts ride analyzeModuleSemantics (serverFunctionComponents); the
// host build calls this entry for the modules its graph walk finds.
// `compileServerComponentIfAdmitted` is the host-side admission bridge:
// component-less modules answer null, everything else compiles through the
// lane.
export {
  compileServerComponentIfAdmitted,
  compileServerComponentModule,
  prepareServerComponentImports,
  type CompileServerComponentResult,
  type ResolvedServerComponentSource,
  type ServerComponentCompileOptions,
} from './internal/compiler/semantic-core/server-component.ts';
// The generated Native Custom Element lane host bridge (M09-1b): the ONE
// admission entry a host whose compiler binding is not the Vite plugin (the
// Router's dev transform, plugin-hmr.ts) calls with its island-derived site
// fact. It returns null for a module the lane does not own (no site fact, a
// non-JSX-bearing id, or a module still carrying the retired `@element` decorator
// facts) and fails closed with the internal `OEIR_GENERATED_ELEMENT_*` codes
// when it owns a module it must refuse.
// `GeneratedElementSite` is the host-supplied fact (a tag plus the root mode
// the shell will adopt); it is a host capability, never author syntax.
export { compileGeneratedElementIfAdmitted } from './internal/compiler/semantic-ir/generated-element/compile.ts';
export type { GeneratedElementSite } from './internal/compiler/semantic-ir/generated-element/contract.ts';
// ADR-0185 D-1/D-2 (PR2 B4): the host-side cross-module recipe seam. The two
// lane entries and the graph-analysis fact projection are INTERNAL compiler
// entries — they ride this facade because the Router's dev transform
// (`vite/plugin-hmr.ts`) binds through `@openelement/compiler` and is not the
// Vite plugin. No export subpath and no ABI version are added: the seam is the
// unsnapshotted lane contract ADR-0185 D-7 keeps internal until PR3 freezes it.
export { compileGeneratedElementCrossModuleIfAdmitted } from './internal/compiler/semantic-ir/generated-element/compile.ts';
export {
  analyzeGeneratedComponentModule,
  type GeneratedComponentImportRef,
  type GeneratedComponentModuleAnalysis,
} from './internal/compiler/semantic-ir/generated-element/component-modules.ts';
export {
  compileGeneratedRecipeModuleIfAdmitted,
  // BL-10 / #1818: the in-build recipe admission policy, ONE source shared by
  // the Vite transform and a host build's style discovery (both compile the
  // same recipe module; a private copy in either host would silently drop the
  // shapes the other admits).
  IN_BUILD_RECIPE_MODULE_OPTIONS,
} from './internal/compiler/semantic-ir/generated-element/recipe-module.ts';
// ADR-0186 (PR3 C2): the consumer-side validator for a package's
// `componentManifest` (protocol manifest types + the two frozen constants).
// A host that consumes PRECOMPILED component packages reads the package's
// manifest value and the resolved module's static text and calls this ONE
// implementation, instead of re-implementing schema/ABI/runtime matching and
// the artifact witness per host (ADR-0186 §2.3/§3.5). Build-time only: it
// imports no runtime and reads no filesystem (the host owns package I/O).
export {
  COMPONENT_ABI_DIAGNOSTIC,
  componentManifestRows,
  readComponentManifest,
  validateComponentPackage,
  witnessComponentEntry,
  type ComponentAbiDiagnosticCode,
  type ComponentPackageFacts,
  type ComponentPackageValidationInput,
} from './internal/compiler/semantic-ir/generated-element/component-package.ts';
export type {
  GeneratedComponentModuleFact,
  GeneratedComponentModuleResolver,
  GeneratedRecipeCycleFact,
  GeneratedRecipeModuleAdmission,
  GeneratedRecipeRootKind,
} from './internal/compiler/semantic-ir/generated-element/contract.ts';
// The ONE diagnostic projection every host of the compiler reports through
// (the standalone Vite plugin and the Router's `open:core` transform): a
// structured `{id, loc, frame, diagnostics}` record, so a consumer reads the
// authored location instead of parsing a pre-joined string back apart.
export {
  diagnosticPluginError,
  type PluginDiagnosticError,
  // The ONE authored code a host outside this package gates on: the Router's
  // island style admission reads the compiler's refusal record by this shared
  // symbol (GH issue #1847), so the literal cannot drift across the seam.
  UNKNOWN_COMPONENT_DIAGNOSTIC_CODE,
} from './internal/compiler/semantic-core/diagnostics/index.ts';
// The unified machine-readable consumption surface (#1612): the compiler's
// already-structured OEC diagnostics projected onto the protocol envelope the
// build exit aggregates, plus the exit-side record — rolldown flattens the
// structured record off the thrown error, so the hosts of the projection
// record at the `this.error()` boundary and the exit drains.
export {
  clearCompilerDiagnostics,
  compilerDiagnosticsToEnvelopes,
  recordCompilerDiagnostics,
  takeCompilerDiagnostics,
} from './internal/compiler/semantic-core/diagnostics/index.ts';
export {
  analyzeModuleSemantics,
  type ModuleSemanticFacts,
  type ModuleSemanticsOptions,
  type ModuleVocabularyDescriptor,
  type SemanticCoreOptions,
  type StaticSidecarDescriptor,
} from './internal/compiler/semantic-core/module-analysis.ts';
// The statically admitted class-candidate channel (alpha15 S lane): opaque
// class tokens travel from the compiled-element transform to the host build,
// which forwards them to the official Tailwind compiler as explicit
// candidates. The compiler never interprets Tailwind's class grammar. The
// registry is created by its OWNER (one per build, one per dev server), so two
// live builds in one process never share facts (defect C).
export {
  type ClassCandidateRegistry,
  createClassCandidateRegistry,
} from './internal/compiler/tailwind-candidates.ts';
export {
  type EmittedModuleDiagnostic,
  type EmittedModuleTypeCheckOptions,
  emittedModuleTypeChecks,
  typeCheckEmittedModule,
} from './internal/compiler/semantic-core/type-check.ts';
