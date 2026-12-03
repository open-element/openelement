/**
 * ADR-0187 — the per-module half of the component-package producer.
 *
 * Extracted verbatim from `build.ts` (Alpha18 wave 5, L2): validate one
 * authored module's runtime imports under the v1 self-contained-leaf rule,
 * then compile it through the SAME recipe lane the Vite plugin calls
 * (`analyzeGeneratedComponentModule` + `compileGeneratedRecipeModuleIfAdmitted`),
 * copying the emitted bytes verbatim and the manifest row's `entry`/
 * `classCandidates` from the lane's own return values. Any disagreement between
 * the two compiler projections fails the build closed.
 *
 * The authored-input contract lives in `source-manifest.ts`; the staging and
 * atomic publish stay in `build.ts`.
 */

import type { ComponentManifestComponent } from '@openelement/protocol/manifest';
import ts from 'typescript';
import { CompiledElementError } from '../semantic-core/compiler-diagnostics.ts';
import { analyzeGeneratedComponentModule } from '../semantic-ir/generated-element/component-modules.ts';
import { compileGeneratedRecipeModuleIfAdmitted } from '../semantic-ir/generated-element/recipe-module.ts';
import { COMPONENT_PACKAGE_BUILD_DIAGNOSTIC, buildFail } from './diagnostics.ts';
import { COMPONENT_PACKAGE_PHASES } from './publish-manifest.ts';
import { scanModuleStyles, type ModuleSheet } from './styles.ts';
import type { DiscoveredModule } from './source-manifest.ts';

/** One compiled module's facts, before metadata assembly. */
export interface CompiledModule {
  readonly discovered: DiscoveredModule;
  readonly moduleText: string;
  readonly rows: readonly ComponentManifestComponent[];
  readonly sheets: readonly ModuleSheet[];
}

/** The managed `@openelement/*` peers the generated package declares exactly. */
const MANAGED_PEER_PACKAGES: readonly string[] = ['@openelement/element', '@openelement/protocol'];

/** `@scope/name/sub` → `@scope/name`; `name/sub` → `name`; null when malformed. */
function barePackageNameOf(specifier: string): string | null {
  const segments = specifier.split('/');
  const length = specifier.startsWith('@') ? 2 : 1;
  if (segments.length < length || segments.slice(0, length).some((segment) => segment === '')) {
    return null;
  }
  return segments.slice(0, length).join('/');
}

function isRelativeSpecifier(specifier: string): boolean {
  return specifier.startsWith('./') || specifier.startsWith('../');
}

/**
 * The v1 runtime-import rule for one authored module: a package module is a
 * self-contained leaf (ADR-0186 "no composition depth"). Relative VALUE imports
 * are refused (shipping a module graph would be the linker shape the scope
 * freeze forbids); type-only relative imports are allowed and their declaration
 * closure ships in `dist/`. Bare imports must be declared dependencies or the
 * managed exact peers the generated package pins.
 */
export function validateModuleImports(input: {
  readonly sourceFile: string;
  readonly sourceText: string;
  readonly dependencies: Readonly<Record<string, string>>;
}): void {
  const parsed = ts.createSourceFile(
    input.sourceFile,
    input.sourceText,
    ts.ScriptTarget.Latest,
    true,
  );
  const check = (specifier: string, typeOnly: boolean): void => {
    if (isRelativeSpecifier(specifier)) {
      if (typeOnly) return;
      buildFail(
        COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.RUNTIME_IMPORT_UNSUPPORTED,
        `the component module imports ${JSON.stringify(specifier)} as a runtime value. A ` +
          'precompiled package module is a self-contained leaf: relative runtime imports would ' +
          'require shipping a module graph, which is not part of this generation. Inline the ' +
          'helper, import a declared package, or make the import type-only.',
        { file: input.sourceFile },
      );
    }
    const packageName = barePackageNameOf(specifier);
    if (packageName === null) {
      buildFail(
        COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.DEPENDENCY_UNDECLARED,
        `the component module imports the bare specifier ${JSON.stringify(specifier)}, which is ` +
          'not a resolvable package name',
        { file: input.sourceFile },
      );
    }
    if (MANAGED_PEER_PACKAGES.includes(packageName)) return;
    if (Object.prototype.hasOwnProperty.call(input.dependencies, packageName)) return;
    buildFail(
      COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.DEPENDENCY_UNDECLARED,
      `the component module imports ${JSON.stringify(specifier)}, but ${JSON.stringify(packageName)} ` +
        'is not declared in the authored package.json "dependencies". Declare the dependency ' +
        '(the published package copies the declared dependencies) or remove the import.',
      { file: input.sourceFile },
    );
  };
  const namedBindingsAreTypeOnly = (bindings: ts.NamedImportBindings): boolean => {
    if (ts.isNamespaceImport(bindings)) return false;
    return (
      bindings.elements.length > 0 &&
      bindings.elements.every((element) => element.isTypeOnly === true)
    );
  };
  for (const statement of parsed.statements) {
    if (ts.isImportDeclaration(statement)) {
      const specifier = statement.moduleSpecifier;
      if (!ts.isStringLiteral(specifier) || specifier.text.endsWith('.css')) continue;
      const clause = statement.importClause;
      const typeOnly =
        clause !== undefined &&
        (clause.isTypeOnly ||
          (clause.name === undefined &&
            clause.namedBindings !== undefined &&
            namedBindingsAreTypeOnly(clause.namedBindings)));
      check(specifier.text, typeOnly);
      continue;
    }
    if (ts.isExportDeclaration(statement) && statement.moduleSpecifier !== undefined) {
      const specifier = statement.moduleSpecifier;
      if (!ts.isStringLiteral(specifier) || specifier.text.endsWith('.css')) continue;
      const clause = statement.exportClause;
      const typeOnly =
        statement.isTypeOnly ||
        (clause !== undefined &&
          ts.isNamedExports(clause) &&
          clause.elements.length > 0 &&
          clause.elements.every((element) => element.isTypeOnly === true));
      check(specifier.text, typeOnly);
    }
  }
}

/** Compile one authored module through the same recipe lane the Vite plugin calls. */
export function compileModule(input: {
  readonly root: string;
  readonly discovered: DiscoveredModule;
  readonly sourceText: string;
}): CompiledModule {
  const { discovered, sourceText } = input;
  // The authored CSS carrier is producer-owned syntax: read it before the
  // compiler lane so a binding CSS import is the producer's coded style
  // failure, not a downstream "unclassified binding" compiler refusal.
  const styles = scanModuleStyles({
    root: input.root,
    sourceFile: discovered.sourceFile,
    sourceText,
  });
  const analysis = analyzeGeneratedComponentModule(sourceText, discovered.sourceFile);
  if (analysis === null || analysis.components.length === 0) {
    // The analysis projection is deliberately lossy for a module the frontend
    // refuses; ask the recipe lane itself (the same entry the plugin calls) so
    // the author sees the lane's own coded, source-located diagnostic instead of
    // the producer flattening it. A null lane result is a module the lane does
    // not own at all, which is the producer's `MODULE_REFUSED`.
    try {
      const refusal = compileGeneratedRecipeModuleIfAdmitted(sourceText, discovered.sourceFile, {
        recipeModule: {},
      });
      if (refusal !== null) {
        buildFail(
          COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.MODULE_REFUSED,
          `the authored module ${discovered.sourceFile} compiled but the component-module ` +
            'analysis reports no component export; the two compiler projections disagree',
          { file: discovered.sourceFile },
        );
      }
    } catch (cause) {
      if (cause instanceof CompiledElementError) throw cause;
      buildFail(
        COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.MODULE_REFUSED,
        `the component compiler refused ${discovered.sourceFile} without a coded diagnostic`,
        { file: discovered.sourceFile, cause },
      );
    }
    buildFail(
      COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.MODULE_REFUSED,
      `the authored module ${discovered.sourceFile} is not admitted by the component compiler ` +
        '(it must be a .tsx module with parseable source and at least one exported named ' +
        'function component). A package subpath must resolve to a compiled component module.',
      { file: discovered.sourceFile },
    );
  }
  let compiled: ReturnType<typeof compileGeneratedRecipeModuleIfAdmitted>;
  try {
    compiled = compileGeneratedRecipeModuleIfAdmitted(sourceText, discovered.sourceFile, {
      recipeModule: { components: [...analysis.components] },
    });
  } catch (cause) {
    if (cause instanceof CompiledElementError) throw cause;
    buildFail(
      COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.MODULE_REFUSED,
      `the component compiler refused ${discovered.sourceFile} without a coded diagnostic`,
      { file: discovered.sourceFile, cause },
    );
  }
  if (compiled === null) {
    buildFail(
      COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.MODULE_REFUSED,
      `the recipe lane did not compile ${discovered.sourceFile}; the module must be a JSX '.tsx' ` +
        'component module',
      { file: discovered.sourceFile },
    );
  }
  const requested = new Set(analysis.components);
  for (const admitted of compiled.components) {
    if (!requested.has(admitted.name)) {
      buildFail(
        COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.MODULE_REFUSED,
        `the recipe lane admitted the component ${admitted.name}, which the module analysis did ` +
          `not report for ${discovered.sourceFile}`,
        { file: discovered.sourceFile },
      );
    }
  }
  if (compiled.components.length !== requested.size) {
    buildFail(
      COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.MODULE_REFUSED,
      `the recipe lane compiled ${compiled.components.length} of the ` +
        `${requested.size} exported component(s) of ${discovered.sourceFile}; a published module ` +
        'must contain every component it declares',
      { file: discovered.sourceFile },
    );
  }
  const classCandidates = compiled.classCandidates;
  const rows: ComponentManifestComponent[] = compiled.components
    .map((component) => ({
      module: discovered.moduleSpecifier,
      export: component.name,
      entry: component.entryName,
      phases: [...COMPONENT_PACKAGE_PHASES],
      source: `${discovered.sourceFile}#${component.name}`,
      styles: [...styles.styles],
      classCandidates: [...classCandidates],
    }))
    .sort((left, right) => (left.export < right.export ? -1 : left.export > right.export ? 1 : 0));
  return {
    discovered,
    moduleText: `${compiled.code}\n`,
    rows,
    sheets: styles.sheets,
  };
}
