/**
 * ADR-0187 — the per-module half of the component-package producer.
 *
 * Extracted verbatim from `build.ts` (Alpha18 wave 5, L2): validate one
 * authored module's runtime imports under the v1 self-contained-leaf rule,
 * then compile it through the SAME recipe lane the Vite plugin calls
 * (`analyzePackagedComponentModule` + `compileGeneratedRecipeModuleIfAdmitted`),
 * copying the emitted bytes verbatim and the manifest row's `entry`/
 * `classCandidates` from the lane's own return values. Any disagreement between
 * the two compiler projections fails the build closed.
 *
 * The authored-input contract lives in `source-manifest.ts`; the staging and
 * atomic publish stay in `build.ts`.
 */

import type { ComponentManifestComponent } from '@openelement/protocol/manifest';
import { dirname, relative, resolve, sep } from 'node:path';
import ts from 'typescript';
import { CompiledElementError } from '../semantic-core/compiler-diagnostics.ts';
import { compileParsedFunctionModule } from '../semantic-core/function-frontend.ts';
import { typescriptParser, type ParsedModule } from '../semantic-core/parse-module.ts';
import type { PrecomputedProjectFrontend } from '../project-module-cache.ts';
import {
  DEFINED_ELEMENT_DIAGNOSTIC,
  definedElementSite,
  finalizeDefinedElementModule,
  normalizeDefinedElement,
  normalizeZeroConfigStandaloneComponent,
  type DefinedElementSource,
} from '../defined-element.ts';
import { compileGeneratedElementForVite } from '../semantic-ir/generated-element/compile.ts';
import { analyzePackagedComponentModule } from '../semantic-ir/generated-element/component-modules.ts';
import { GENERATED_ELEMENT_IMPORT_CLASSIFIER } from '../semantic-ir/generated-element/contract.ts';
import {
  compileGeneratedRecipeModuleWithPrecomputed,
  type CompiledGeneratedRecipeModule,
} from '../semantic-ir/generated-element/recipe-module.ts';
import { COMPONENT_PACKAGE_BUILD_DIAGNOSTIC, buildFail } from './diagnostics.ts';
import { MANAGED_PEER_PACKAGES } from './managed-peers.ts';
import { COMPONENT_PACKAGE_PHASES } from './publish-manifest.ts';
import { scanModuleStyles, type ModuleSheet } from './styles.ts';
import type { DiscoveredModule } from './source-manifest.ts';

/** One compiled module's facts, before metadata assembly. */
export interface CompiledModule {
  readonly discovered: DiscoveredModule;
  readonly moduleText: string;
  readonly rows: readonly ComponentManifestComponent[];
  readonly sheets: readonly ModuleSheet[];
  /** True when this module self-registers a generated custom element. */
  readonly live?: true;
}

/** The public component export name a live package module publishes. */
function liveExportName(definition: DefinedElementSource, component: string): string {
  return definition.named ?? component;
}

function packageRelativeFromDist(modulePath: string, published: string): string {
  const target = published.startsWith('./') ? published.slice(2) : published;
  const rel = relative(dirname(modulePath), target).split(sep).join('/');
  return rel.startsWith('.') ? rel : `./${rel}`;
}

/**
 * Rewrite authored `import './x.css'` specifiers in the compiled view to the
 * published `styles/...` location relative to the staged dist module. The
 * authored declaration/type source is untouched.
 */
function rewriteLiveCssSpecifiers(input: {
  readonly root: string;
  readonly discovered: DiscoveredModule;
  readonly definition: DefinedElementSource;
  readonly sheets: readonly ModuleSheet[];
}): { readonly source: string; readonly styles: readonly string[] } {
  const { root, discovered, definition, sheets } = input;
  if (sheets.length === 0) return { source: definition.source, styles: [] };
  const sourceFile = ts.createSourceFile(
    discovered.sourceFile,
    definition.source,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX,
  );
  const edits: Array<{ start: number; end: number; value: string }> = [];
  const styles: string[] = [];
  for (const statement of sourceFile.statements) {
    if (
      !ts.isImportDeclaration(statement) ||
      !ts.isStringLiteral(statement.moduleSpecifier) ||
      !statement.moduleSpecifier.text.endsWith('.css')
    ) {
      continue;
    }
    const authored = statement.moduleSpecifier.text;
    const absolute = resolve(root, dirname(discovered.sourceFile), authored);
    const sheet = sheets.find((candidate) => candidate.absolute === absolute);
    if (sheet === undefined) continue;
    const rewritten = packageRelativeFromDist(discovered.distModulePath, sheet.published);
    styles.push(rewritten);
    edits.push({
      start: statement.moduleSpecifier.getStart(sourceFile),
      end: statement.moduleSpecifier.getEnd(),
      value: JSON.stringify(rewritten),
    });
  }
  let source = definition.source;
  for (const edit of edits.sort((left, right) => right.start - left.start)) {
    source = source.slice(0, edit.start) + edit.value + source.slice(edit.end);
  }
  return { source, styles };
}

/**
 * Compile one live component package module through the generated-element
 * lane and emit the frozen ABI v1 entry alongside the self-registering custom
 * element. The entry reuses the generated leaf's own phase functions so the
 * package remains consumable by the existing ABI v1 consumer.
 */
function compileLiveElementModule(input: {
  readonly root: string;
  readonly discovered: DiscoveredModule;
  readonly definition: DefinedElementSource;
  readonly styles: ReturnType<typeof scanModuleStyles>;
}): CompiledModule {
  const { discovered, definition } = input;
  if (definition.merge !== undefined) {
    buildFail(
      COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.MODULE_REFUSED,
      `the live component module ${discovered.sourceFile} uses defineElement alongside other ` +
        'exports; a published live component module must default-export defineElement(Comp, { tag }) ' +
        'as its only public component contract',
      { file: discovered.sourceFile },
    );
  }
  const css = rewriteLiveCssSpecifiers({
    root: input.root,
    discovered,
    definition,
    sheets: input.styles.sheets,
  });
  const packageDefinition =
    definition.sideEffectImports === undefined || css.styles.length === 0
      ? definition
      : {
          ...definition,
          sideEffectImports: {
            ...definition.sideEffectImports,
            styles: css.styles,
          },
        };
  const compiled = compileGeneratedElementForVite(
    css.source,
    discovered.sourceFile,
    { site: definedElementSite(packageDefinition), componentModules: null },
    () => undefined,
    true,
  );
  if (compiled === null) {
    buildFail(
      COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.MODULE_REFUSED,
      `the live component module ${discovered.sourceFile} was not admitted by the generated-element lane`,
      { file: discovered.sourceFile },
    );
  }
  const finalized = finalizeDefinedElementModule({
    definition,
    generatedCode: compiled.code,
  });
  const component = compiled.component;
  const exportName = liveExportName(definition, component);
  const entryName = `__oe_component_${exportName}`;
  const sourceLabel = `${discovered.sourceFile}#${component}`;
  const existingAlias = new RegExp('\\bas\\s+' + exportName + '\\s*}').test(finalized.code);
  const alias =
    existingAlias || exportName === finalized.elementLocal
      ? ''
      : `export { ${finalized.elementLocal} as ${exportName} };\n`;
  const entry =
    `export const ${entryName} = Object.freeze({\n` +
    `  mount: ${component}__mount,\n` +
    `  claim: ${component}__claim,\n` +
    `  ssr: ${component}__ssr,\n` +
    `  source: ${JSON.stringify(sourceLabel)},\n` +
    `});\n`;
  const moduleText = `${alias}${finalized.code}\n${entry}`;
  const row = {
    module: discovered.moduleSpecifier,
    export: exportName,
    entry: entryName,
    phases: [...COMPONENT_PACKAGE_PHASES],
    source: sourceLabel,
    styles: [...input.styles.styles],
    classCandidates: [...compiled.classCandidates],
    tag: definition.tag,
    ...(definition.hydrate === undefined ? {} : { hydrate: definition.hydrate }),
  } as ComponentManifestComponent;
  return {
    discovered,
    moduleText,
    rows: [row],
    sheets: input.styles.sheets,
    live: true,
  };
}

/** Convert the compiler's missing-tag refusal into the producer diagnostic family. */
function tagRequiredError(error: unknown, sourceFile: string): never {
  if (
    error instanceof CompiledElementError &&
    error.diagnostics[0]?.code === DEFINED_ELEMENT_DIAGNOSTIC.TAG_REQUIRED
  ) {
    const first = error.diagnostics[0]!;
    const loc = {
      file: first.loc?.file ?? first.file ?? sourceFile,
      line: first.loc?.line ?? first.line,
      column: first.loc?.column ?? first.character,
    };
    const reason =
      first.reason ??
      'a published live component module must declare an explicit public tag through defineElement(Component, { tag })';
    const fix =
      first.fix ?? "add a static tag such as { tag: 'acme-counter' } to the defineElement options";
    const code = COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.TAG_REQUIRED;
    const message = `${code}: ${reason}; fix: ${fix}`;
    buildFail(code, message, {
      file: loc.file,
      loc,
      reason,
      fix,
      diagnostics: [
        {
          code,
          severity: 'error',
          message,
          loc,
          reason,
          fix,
        },
      ],
    });
  }
  throw error;
}

/**
 * Parse one authored module ONCE for the whole producer build (DUP-05).
 *
 * The producer reads each authored module's bytes once and four pre-emit stages
 * want the same AST: the runtime-import validation, the authored-CSS scan, the
 * component-project analysis and the recipe-lane compile. Before this helper each
 * stage called `ts.createSourceFile`/`typescriptParser.parseModule` for itself —
 * the same module was parsed 4-5 times per build (the fifth being the declaration
 * program's own parse, which the type checker requires and is ONE program for the
 * package). This function is the one parse the four stages share.
 */
export function parseAuthoredModule(sourceFile: string, sourceText: string): ParsedModule {
  return typescriptParser.parseModule(sourceText, sourceFile);
}

/**
 * The recipe lane's frontend over ONE parsed module: the shape
 * `PrecomputedProjectFrontend` expects, so both the component-project analysis
 * and the recipe compile read the producer's shared parse instead of reparsing.
 * The frontend itself is computed at most once per `admitAnonymousDefault` flag
 * (the producer only uses `false`), mirroring the compiler project cache.
 */
function precomputedFrontend(parsed: ParsedModule): PrecomputedProjectFrontend {
  const frontends = new Map<boolean, ReturnType<typeof compileParsedFunctionModule>>();
  return {
    parsed: () => parsed,
    frontend(admitAnonymousDefault) {
      let cached = frontends.get(admitAnonymousDefault);
      if (cached === undefined) {
        cached = compileParsedFunctionModule(
          parsed,
          {
            importClassifier: GENERATED_ELEMENT_IMPORT_CLASSIFIER,
            lifecycleAdmission: { admission: 'module' },
          },
          admitAnonymousDefault,
        );
        frontends.set(admitAnonymousDefault, cached);
      }
      return cached;
    },
  };
}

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
 * self-contained leaf. Relative VALUE imports
 * are refused (shipping a module graph would be the linker shape the scope
 * freeze forbids); type-only relative imports are allowed and their declaration
 * closure ships in `dist/`. Bare imports must be declared dependencies or a
 * managed peer the generated package declares in `peerDependencies` (only
 * `@openelement/element`, via `MANAGED_PEER_PACKAGES`). Build-time packages
 * (`@openelement/protocol`, `@openelement/compiler`) are not managed peers, so
 * importing them without a source dependency declaration fails here like any
 * other undeclared bare import (and declared protocol/compiler dependencies are
 * refused by the staged-tree guard before publish).
 */
export function validateModuleImports(input: {
  readonly sourceFile: string;
  /** The producer's ONE parse of this module (DUP-05). */
  readonly parsed: ParsedModule;
  readonly dependencies: Readonly<Record<string, string>>;
}): void {
  const parsed = input.parsed.sourceFile;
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
    if ((MANAGED_PEER_PACKAGES as readonly string[]).includes(packageName)) return;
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
  /** The producer's ONE parse of this module (DUP-05). */
  readonly parsed: ParsedModule;
}): CompiledModule {
  const { discovered, sourceText } = input;
  // The shared parse backs every stage below: the CSS scan, the analysis and
  // the recipe compile, so this module is parsed once per build.
  const precomputed = precomputedFrontend(input.parsed);
  // The authored CSS carrier is producer-owned syntax: read it before the
  // compiler lane so a binding CSS import is the producer's coded style
  // failure, not a downstream "unclassified binding" compiler refusal.
  const styles = scanModuleStyles({
    root: input.root,
    sourceFile: discovered.sourceFile,
    parsed: input.parsed,
  });
  let definition: DefinedElementSource | null;
  try {
    definition = normalizeDefinedElement(sourceText, discovered.sourceFile, { requireTag: true });
  } catch (cause) {
    tagRequiredError(cause, discovered.sourceFile);
  }
  const liveDefinition =
    definition ?? normalizeZeroConfigStandaloneComponent(sourceText, discovered.sourceFile);
  if (liveDefinition !== null) {
    return compileLiveElementModule({
      root: input.root,
      discovered,
      definition: liveDefinition,
      styles,
    });
  }
  const analysis = analyzePackagedComponentModule(sourceText, discovered.sourceFile, precomputed);
  if (analysis === null || analysis.components.length === 0) {
    // The analysis projection is deliberately lossy for a module the frontend
    // refuses; ask the recipe lane itself (the same entry the plugin calls) so
    // the author sees the lane's own coded, source-located diagnostic instead of
    // the producer flattening it. A null lane result is a module the lane does
    // not own at all, which is the producer's `MODULE_REFUSED`.
    try {
      const refusal = compileGeneratedRecipeModuleWithPrecomputed(
        sourceText,
        discovered.sourceFile,
        { recipeModule: {} },
        precomputed,
      );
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
  let compiled: CompiledGeneratedRecipeModule | null;
  try {
    compiled = compileGeneratedRecipeModuleWithPrecomputed(
      sourceText,
      discovered.sourceFile,
      { recipeModule: { components: [...analysis.components] } },
      precomputed,
    );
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
