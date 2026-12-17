/**
 * Resolve the generated-element lane's imported JSX targets.
 *
 * A JSX tag the module does not declare locally may still be an ADMITTED
 * cross-module function component: `<Child label="x"/>` where `Child` is a
 * static named import of a module the host compiled as a recipe module. This
 * step turns each such tag into one `ExternalComponentTarget` (identity =
 * resolved module id + named export) or a coded refusal at the authored tag.
 *
 * The compiler never reads the filesystem and never guesses that a file is a
 * recipe module: resolution is a host capability (`componentModules`), the same
 * way the island lane receives its site fact. Everything here is a pre-emission
 * analysis over the function model — no emitted byte depends on a host answer
 * that arrived after generation started.
 */

import ts from 'typescript';
import type { PrecomputedProjectFrontend } from '../../project-module-cache.ts';
import {
  compileParsedFunctionModule,
  type FunctionModelComponentRef,
  type FunctionModelModule,
  type FunctionModelNode,
} from '../../semantic-core/function-frontend.ts';
import {
  ANONYMOUS_RECIPE_DEFAULT,
  anonymousDefaultFunction,
} from '../../semantic-core/function-frontend-support.ts';
import { isJsxModuleId } from '../../semantic-core/jsx-module-id.ts';
import { typescriptParser } from '../../semantic-core/parse-module.ts';
import type { PropsTypeModuleResolver } from '../../semantic-core/props-type.ts';
import type { IrDiagnostic } from '../types.ts';
import type { ExternalComponentTarget } from '../generated-leaf/emission-context.ts';
import { componentProjectsChildren } from '../generated-leaf/structure-emission-view.ts';
import {
  GENERATED_ELEMENT_DIAGNOSTIC,
  GENERATED_ELEMENT_IMPORT_CLASSIFIER,
  type GeneratedComponentModuleFact,
  type GeneratedComponentModuleResolver,
  recipeEntryName,
} from './contract.ts';

/** The emitted local binding prefix; the `__oe_` prefix is reserved for the compiler. */
export const EXTERNAL_COMPONENT_ALIAS_PREFIX = '__oe_extComponent';

export interface ResolvedExternalComponents {
  /** Authored JSX tag (the import local) → canonical target. Empty without a resolver. */
  readonly targets: ReadonlyMap<string, ExternalComponentTarget>;
  /** Authored-location refusals; any entry means no module may be emitted. */
  readonly diagnostics: readonly IrDiagnostic[];
}

/** A target before the deterministic alias index is assigned. */
type UnaliasedTarget = Omit<ExternalComponentTarget, 'alias'>;

function refusal(
  module: FunctionModelModule,
  code: string,
  message: string,
  span: FunctionModelComponentRef['span'],
): IrDiagnostic {
  return {
    severity: 'error',
    code,
    message,
    span: { ...span, file: module.file },
    origin: 'ir-object',
  };
}

/** Collect every component-ref node of a tree in authored order. */
export function collectComponentRefs(
  nodes: readonly FunctionModelNode[],
  into: FunctionModelComponentRef[],
): void {
  for (const node of nodes) {
    if (node.kind === 'component-ref') {
      into.push(node);
      continue;
    }
    if (node.kind === 'element' || node.kind === 'fragment') {
      collectComponentRefs(node.children, into);
      continue;
    }
    if (node.kind === 'condition') {
      collectComponentRefs(node.consequent, into);
      if (node.alternate !== null) collectComponentRefs(node.alternate, into);
      continue;
    }
    if (node.kind === 'list') collectComponentRefs(node.template, into);
  }
}

/**
 * Map exported functions to their lexical declarations. Component shape is
 * still decided by the frontend's component model. The precompiled producer
 * requests the ABI v1 surface of directly exported named functions.
 */
export function exportedFunctionBindings(
  sourceFile: ts.SourceFile,
  includeLocalAliases: boolean,
): Map<string, string> {
  const bindings = new Map<string, string>();
  for (const statement of sourceFile.statements) {
    if (includeLocalAliases && anonymousDefaultFunction(statement) !== undefined) {
      bindings.set('default', ANONYMOUS_RECIPE_DEFAULT);
      continue;
    }
    if (
      includeLocalAliases &&
      ts.isExportDeclaration(statement) &&
      statement.moduleSpecifier === undefined &&
      !statement.isTypeOnly &&
      statement.exportClause !== undefined &&
      ts.isNamedExports(statement.exportClause)
    ) {
      for (const element of statement.exportClause.elements) {
        if (
          !element.isTypeOnly &&
          ts.isIdentifier(element.name) &&
          ts.isIdentifier(element.propertyName ?? element.name)
        ) {
          bindings.set(element.name.text, (element.propertyName ?? element.name).text);
        }
      }
      continue;
    }
    if (
      includeLocalAliases &&
      ts.isExportAssignment(statement) &&
      !statement.isExportEquals &&
      ts.isIdentifier(statement.expression)
    ) {
      bindings.set('default', statement.expression.text);
      continue;
    }
    const modifiers = ts.canHaveModifiers(statement) ? (ts.getModifiers(statement) ?? []) : [];
    if (!modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.ExportKeyword)) continue;
    const isDefault = modifiers.some((modifier) => modifier.kind === ts.SyntaxKind.DefaultKeyword);
    if (isDefault && !includeLocalAliases) continue;
    if (ts.isFunctionDeclaration(statement) && statement.name !== undefined) {
      bindings.set(isDefault ? 'default' : statement.name.text, statement.name.text);
      continue;
    }
    if (!ts.isVariableStatement(statement)) continue;
    for (const declaration of statement.declarationList.declarations) {
      const initializer = declaration.initializer;
      if (
        ts.isIdentifier(declaration.name) &&
        initializer !== undefined &&
        (ts.isArrowFunction(initializer) || ts.isFunctionExpression(initializer))
      ) {
        bindings.set(declaration.name.text, declaration.name.text);
      }
    }
  }
  return bindings;
}

/** One imported JSX tag a module statically names through an import binding. */
export interface GeneratedComponentImportRef {
  /** The authored JSX tag (the import's local name). */
  readonly local: string;
  /** The imported export name (`default`/`*` for the refused forms). */
  readonly imported: string;
  /** The authored specifier the binding was imported from. */
  readonly specifier: string;
  /** The static import form; only `named` carries a usable identity (D-1). */
  readonly form: 'named' | 'default' | 'namespace';
}

/**
 * The host's import graph scan and recipe compilation share the same
 * function frontend. The scan reads two sets of facts from each module.
 *
 * - `components` are the module's statically named function exports (shape
 *   only; whether the recipe lane ADMITS one is the lane's decision);
 * - `imports` are the static import bindings the module uses as JSX component
 *   tags, in authored reference order, so the host can resolve each one through
 *   the bundler and build the authoritative recipe-module edge set.
 *
 * Null means the module could not be analyzed (syntax error or a frontend
 * refusal): the transform that owns the module reports the authored diagnostic,
 * so a scan never invents a second one.
 */
export interface GeneratedComponentModuleAnalysis {
  readonly components: readonly string[];
  /**
   * The exported components whose body projects `props.children` (A18-06). The
   * children channel is a caller-owned recipe, so its presence is a property of
   * the child's body the parent must know before it emits a reference with no
   * JSX children; it is projected from the SAME function model the lanes emit.
   */
  readonly children: readonly string[];
  readonly imports: readonly GeneratedComponentImportRef[];
}

/**
 * Analyze ONE authored module for the host's cross-module recipe graph.
 *
 * The lifecycle admission matches the generated lanes (`admission: 'module'`):
 * an island root may legitimately carry lifecycle intrinsics and still export
 * the components its importers compose with; the module-level admission keeps
 * the model readable for this fact projection. The frontend's own diagnostics
 * are discarded (null) because the transform is their authoritative reporter.
 */
export function analyzeGeneratedComponentModule(
  code: string,
  id: string,
): GeneratedComponentModuleAnalysis | null {
  return analyzeComponentExports(code, id, true);
}

export function analyzeGeneratedComponentModuleInProject(
  code: string,
  id: string,
  resolveTypeModule: PropsTypeModuleResolver,
  precomputed?: PrecomputedProjectFrontend,
): GeneratedComponentModuleAnalysis | null {
  return analyzeComponentExports(code, id, true, resolveTypeModule, precomputed);
}

/** The package producer keeps the direct named function surface of ABI v1. */
export function analyzePackagedComponentModule(
  code: string,
  id: string,
  /**
   * The producer's ONE shared parse (DUP-05): when supplied, the analysis reads
   * this AST instead of parsing the module again. Internal to the producer
   * path; every other caller omits it and gets the module parsed here.
   */
  precomputed?: PrecomputedProjectFrontend,
): GeneratedComponentModuleAnalysis | null {
  return analyzeComponentExports(code, id, false, undefined, precomputed);
}

function analyzeComponentExports(
  code: string,
  id: string,
  includeLocalAliases: boolean,
  resolveTypeModule?: PropsTypeModuleResolver,
  precomputed?: PrecomputedProjectFrontend,
): GeneratedComponentModuleAnalysis | null {
  if (!isJsxModuleId(id)) return null;
  const parsed =
    precomputed !== undefined ? precomputed.parsed() : typescriptParser.parseModule(code, id);
  if (parsed.syntaxDiagnostics.length > 0) return null;
  const frontend =
    precomputed !== undefined
      ? precomputed.frontend(includeLocalAliases)
      : compileParsedFunctionModule(
          parsed,
          {
            importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
            lifecycleAdmission: { admission: 'module' },
            resolveTypeModule,
          },
          includeLocalAliases,
        );
  if (frontend.module === null) return null;
  const module = frontend.module;
  const localComponents = new Set(module.components.map((component) => component.name));
  const byName = new Map(module.components.map((component) => [component.name, component]));
  const exported = exportedFunctionBindings(parsed.sourceFile, includeLocalAliases);
  const components: string[] = [];
  const children: string[] = [];
  for (const [exportedName, localName] of exported) {
    const component = byName.get(localName);
    if (component === undefined) continue;
    components.push(exportedName);
    if (componentProjectsChildren(component)) children.push(exportedName);
  }
  components.sort();
  children.sort();
  const importsByLocal = new Map((module.imports ?? []).map((entry) => [entry.local, entry]));
  // Refs are collected in authored order; a binding used twice is ONE import
  // edge, so the analysis keeps one entry per local name.
  const refs: FunctionModelComponentRef[] = [];
  for (const component of module.components) {
    collectComponentRefs(component.roots, refs);
    for (const recipe of component.recipes) collectComponentRefs([recipe.target], refs);
  }
  const imports: GeneratedComponentImportRef[] = [];
  const seen = new Set<string>();
  for (const ref of refs) {
    if (localComponents.has(ref.name) || seen.has(ref.name)) continue;
    const binding = importsByLocal.get(ref.name);
    if (binding === undefined) continue;
    seen.add(ref.name);
    imports.push({
      local: binding.local,
      imported: binding.imported,
      specifier: binding.specifier,
      form: binding.form,
    });
  }
  return { components, children, imports };
}

/**
 * Resolve every non-local JSX tag to a recipe-module target.
 *
 * Legacy refusals stay legacy: a tag that is not a static import at all (a
 * runtime alias, a namespace member) keeps the existing
 * `OEIR_LEAF_UNKNOWN_COMPONENT` raised by the emitters, because there is no
 * specifier to resolve and the authored fix is different. Every tag that IS a
 * static import but cannot compose gets a coded refusal here.
 *
 * Two names (aliases) and two specifiers that resolve to one
 * `(module id, export)` produce ONE canonical target, so the emitted header has
 * exactly one import row per identity.
 */
export function resolveExternalComponents(
  module: FunctionModelModule,
  importerModuleId: string,
  resolve: GeneratedComponentModuleResolver | null,
): ResolvedExternalComponents {
  if (resolve === null) return { targets: new Map(), diagnostics: [] };
  const localNames = new Set(module.components.map((component) => component.name));
  const importsByLocal = new Map((module.imports ?? []).map((entry) => [entry.local, entry]));
  const readsByName = new Set<string>();
  for (const record of module.expressions.expressions) {
    for (const read of record.reads) readsByName.add(read.name);
  }
  const refs: FunctionModelComponentRef[] = [];
  const recipeRefs: FunctionModelComponentRef[] = [];
  for (const component of module.components) {
    collectComponentRefs(component.roots, refs);
    for (const recipe of component.recipes) {
      collectComponentRefs([recipe.target], recipeRefs);
    }
  }
  const diagnostics: IrDiagnostic[] = [];
  // Recipe bodies first: an imported tag inside a reusable JSX value is outside
  // the slice even when it would resolve, so it never reaches the import table.
  for (const ref of recipeRefs) {
    if (localNames.has(ref.name)) continue;
    if (!importsByLocal.has(ref.name)) continue;
    diagnostics.push(
      refusal(
        module,
        'OEIR_LEAF_UNSUPPORTED_COMPONENT',
        `cross-module component '<${ref.name}>' inside a reusable JSX value body is outside the B2 slice; keep the reference in the component's own JSX`,
        ref.span,
      ),
    );
  }
  const facts = new Map<string, GeneratedComponentModuleFact | null | undefined>();
  const identityOfLocal = new Map<string, string>();
  const canonical = new Map<string, UnaliasedTarget>();
  for (const ref of refs) {
    if (localNames.has(ref.name)) continue;
    const binding = importsByLocal.get(ref.name);
    if (binding === undefined) continue;
    const cacheKey = `${importerModuleId}\u0000${binding.specifier}`;
    if (!facts.has(cacheKey)) facts.set(cacheKey, resolve(binding.specifier, importerModuleId));
    const fact = facts.get(cacheKey);
    if (fact === null || fact === undefined) {
      diagnostics.push(
        refusal(
          module,
          GENERATED_ELEMENT_DIAGNOSTIC.COMPONENT_MODULE_UNRESOLVED,
          `component '<${ref.name}>' is imported from ${JSON.stringify(binding.specifier)}, but the host resolved no recipe module in this build; only modules this build compiles are composable`,
          ref.span,
        ),
      );
      continue;
    }
    if (fact.moduleId === importerModuleId || fact.island === true) {
      diagnostics.push(
        refusal(
          module,
          GENERATED_ELEMENT_DIAGNOSTIC.MODULE_ROLE_CONFLICT,
          fact.moduleId === importerModuleId
            ? `component '<${ref.name}>' resolves to this module itself; a module cannot be both the island and its own cross-module recipe`
            : `component '<${ref.name}>' resolves to ${JSON.stringify(fact.moduleId)}, which the host also admitted as a generated element island; island and recipe roles are exclusive`,
          ref.span,
        ),
      );
      continue;
    }
    if (binding.form === 'namespace') {
      diagnostics.push(
        refusal(
          module,
          GENERATED_ELEMENT_DIAGNOSTIC.COMPONENT_IMPORT_FORM,
          `component '<${ref.name}>' is a namespace import; use a static import binding for the component's export`,
          ref.span,
        ),
      );
      continue;
    }
    if (readsByName.has(ref.name)) {
      diagnostics.push(
        refusal(
          module,
          GENERATED_ELEMENT_DIAGNOSTIC.COMPONENT_IMPORT_FORM,
          `component '<${ref.name}>' is also read as a value; a cross-module component import is used only as a JSX tag in this slice (the parent's emitted module no longer carries the authored binding)`,
          ref.span,
        ),
      );
      continue;
    }
    if (!fact.components.includes(binding.imported)) {
      diagnostics.push(
        refusal(
          module,
          GENERATED_ELEMENT_DIAGNOSTIC.COMPONENT_EXPORT_REFUSED,
          `component '<${ref.name}>' names export '${binding.imported}' of ${JSON.stringify(fact.moduleId)}, which the recipe module did not admit as a function component; a listed export must bind a function component`,
          ref.span,
        ),
      );
      continue;
    }
    const identity = `${fact.moduleId}#${binding.imported}`;
    identityOfLocal.set(ref.name, identity);
    if (!canonical.has(identity)) {
      canonical.set(identity, {
        identity,
        projectsChildren: fact.children?.includes(binding.imported) === true,
        // ADR-0186 D-3: a host that read a precompiled package's
        // `componentManifest` answers the DECLARED entry for this export; the
        // naming convention is only the in-build lane's fallback (its host is
        // the same emitter the convention describes) and keeps every existing
        // host's bytes identical.
        entryName: fact.entries?.[binding.imported] ?? recipeEntryName(binding.imported),
        // The FIRST authored specifier for this identity is the emitted one; the
        // resolved identity stays the dedupe key.
        specifier: binding.specifier,
        componentName: binding.imported,
      });
    }
  }
  // Deterministic alias assignment: identities sorted, so the emitted bytes do
  // not depend on reference order.
  const aliased = new Map<string, ExternalComponentTarget>();
  let index = 0;
  for (const identity of [...canonical.keys()].sort()) {
    aliased.set(identity, {
      ...canonical.get(identity)!,
      alias: `${EXTERNAL_COMPONENT_ALIAS_PREFIX}${index}`,
    });
    index += 1;
  }
  const targets = new Map<string, ExternalComponentTarget>();
  for (const [local, identity] of identityOfLocal) targets.set(local, aliased.get(identity)!);
  return { targets, diagnostics };
}
