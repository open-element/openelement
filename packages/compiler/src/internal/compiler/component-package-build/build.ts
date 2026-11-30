/**
 * ADR-0187 — the component-package producer build.
 *
 * `buildComponentPackage` turns an AUTHORED component library into a staged,
 * publishable package with ONE supported entry (`@openelement/compiler/package`),
 * reusing the shipped compiler and the shipped package channel:
 *
 * 1. discover: the source `package.json` `exports` map is the module identity
 *    (`./leaf` → `./src/leaf.tsx`, ADR-0186 D-3); there is no per-component
 *    table and no second registry;
 * 2. compile: every module goes through the SAME recipe lane the Vite plugin
 *    calls (`analyzeGeneratedComponentModule` + `compileGeneratedRecipeModuleIfAdmitted`);
 *    the emitted bytes are copied verbatim, and the manifest row's `entry`/
 *    `classCandidates` are copied from the lane's own return values;
 * 3. types: declaration emit from the typed TSX (see `declarations.ts`);
 * 4. styles: authored side-effect `.css` imports become declared sheets copied
 *    under `styles/` (see `styles.ts`);
 * 5. metadata: the `componentManifest` document, the published `./manifest`
 *    module and the generated `package.json` (see `publish-manifest.ts`);
 * 6. self-check + atomic publish: the staged tree is validated with the shipped
 *    consumer validator before the staging directory replaces the previous
 *    output; any failure leaves no partial package behind.
 *
 * No bundler, no linker, no partial compilation, no registry, no publish. The
 * producer stages; `npm pack`/`npm publish` stay npm's job.
 */

import { randomBytes } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import type { ComponentManifest, ComponentManifestComponent } from '@openelement/protocol/manifest';
import ts from 'typescript';
import { CompiledElementError } from '../semantic-core/compiler-diagnostics.ts';
import { analyzeGeneratedComponentModule } from '../semantic-ir/generated-element/component-modules.ts';
import { compileGeneratedRecipeModuleIfAdmitted } from '../semantic-ir/generated-element/recipe-module.ts';
import { emitPackageDeclarations } from './declarations.ts';
import { COMPONENT_PACKAGE_BUILD_DIAGNOSTIC, buildFail } from './diagnostics.ts';
import { resolveProtocolVersion, resolveRuntimeFromLibrary } from './installed-package.ts';
import {
  COMPONENT_PACKAGE_PHASES,
  assembleComponentManifest,
  assemblePublishedPackageJson,
  isRootMetadataFile,
  renderManifestModule,
  validateStagedPackage,
  type PublishedModule,
  type PublishedSheet,
  type SourcePackageFacts,
} from './publish-manifest.ts';
import { scanModuleStyles, stagedSheetPath, type ModuleSheet } from './styles.ts';

/** The producer input: a component-library root and the staged publish root. */
export interface ComponentPackageBuildOptions {
  /** Component-library root: the directory holding the AUTHORED package.json. */
  readonly root: string;
  /**
   * Staged publish root (recreated atomically; never the source root and never
   * inside `<root>/src`). `npm publish <outDir>` or `npm pack` consume it.
   */
  readonly outDir: string;
  /**
   * Author tsconfig for declaration emit. Defaults to `<root>/tsconfig.json`
   * when present and to synthesized options otherwise.
   */
  readonly tsconfig?: string;
}

/** One published component module and the components it admits. */
export interface BuiltComponentModule {
  /** The source `exports` key: `'.'` or `'./leaf'`. */
  readonly subpath: string;
  /** Package-relative authored source, e.g. `src/leaf.tsx`. */
  readonly sourceFile: string;
  /** One entry per admitted component, in the lane's order. */
  readonly components: ReadonlyArray<{ readonly name: string; readonly entryName: string }>;
}

/** The staged package the producer returns (the call is synchronous, no watcher). */
export interface BuiltComponentPackage {
  /** The staged publish root (`=== options.outDir`). */
  readonly packageRoot: string;
  /** The generated publish `package.json` (never the source manifest). */
  readonly packageJson: Readonly<Record<string, unknown>>;
  /** The generated `componentManifest` document. */
  readonly componentManifest: ComponentManifest;
  /** Every staged package-relative POSIX path, sorted. */
  readonly files: readonly string[];
  /** The published modules, sorted by subpath. */
  readonly modules: readonly BuiltComponentModule[];
}

/** One discovered module: the source export identity plus its published paths. */
interface DiscoveredModule {
  readonly exportKey: string;
  /** `''` for the `'.'` entry, else the subpath without the `./` prefix. */
  readonly subpath: string;
  readonly moduleSpecifier: string;
  readonly sourceFile: string;
  readonly distStem: string;
  readonly distModulePath: string;
  readonly distDeclarationPath: string;
}

/** The validated source-manifest build input. */
interface SourceBuildInput {
  readonly facts: SourcePackageFacts;
  readonly dependencies: Record<string, string>;
  readonly modules: readonly DiscoveredModule[];
}

/** One compiled module's facts, before metadata assembly. */
interface CompiledModule {
  readonly discovered: DiscoveredModule;
  readonly moduleText: string;
  readonly rows: readonly ComponentManifestComponent[];
  readonly sheets: readonly ModuleSheet[];
}

/** A discovered export subpath must be a clean package-relative POSIX path. */
const VALID_SUBPATH = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

/** The managed `@openelement/*` peers the generated package declares exactly. */
const MANAGED_PEER_PACKAGES: readonly string[] = ['@openelement/element', '@openelement/protocol'];

function sourceManifestFail(message: string, cause?: unknown): never {
  buildFail(COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.SOURCE_MANIFEST_INVALID, message, { cause });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0;
}

/**
 * Read and validate the authored `package.json` (the build input) and discover
 * the component modules from its string `exports` map. Anything this v1 cannot
 * precompile fails closed with a `SOURCE_MANIFEST_INVALID` code: there is no
 * fallback interpretation.
 */
function readSourceInput(root: string): SourceBuildInput {
  let raw: string;
  try {
    raw = readFileSync(join(root, 'package.json'), 'utf8');
  } catch (cause) {
    sourceManifestFail(
      `the library root ${root} has no readable package.json; a component-package build ` +
        'input is the authored package.json (name, version, type: module, exports → src/*.tsx)',
      cause,
    );
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (cause) {
    sourceManifestFail('the authored package.json is not valid JSON', cause);
  }
  if (!isRecord(parsed)) sourceManifestFail('the authored package.json is not an object');
  const record = parsed;
  const name = record['name'];
  const version = record['version'];
  if (!nonEmptyString(name)) sourceManifestFail('the authored package.json has no "name"');
  if (!nonEmptyString(version)) sourceManifestFail('the authored package.json has no "version"');
  if (record['type'] !== 'module') {
    sourceManifestFail(
      'the authored package.json must declare "type": "module"; a component package ships ' +
        'ESM compiled modules and its manifest channel as compiled JS',
    );
  }
  const dependencies: Record<string, string> = {};
  const rawDependencies = record['dependencies'];
  if (rawDependencies !== undefined) {
    if (!isRecord(rawDependencies)) {
      sourceManifestFail('the authored package.json "dependencies" is not an object');
    }
    for (const [dependency, range] of Object.entries(rawDependencies)) {
      if (typeof range !== 'string') {
        sourceManifestFail(
          `the authored package.json dependency ${JSON.stringify(dependency)} is not a string range`,
        );
      }
      dependencies[dependency] = range;
    }
  }
  const exportsField = record['exports'];
  if (!isRecord(exportsField)) {
    sourceManifestFail(
      'the authored package.json must declare an "exports" map whose string entries name the ' +
        'component modules (`"./leaf": "./src/leaf.tsx"`); the exports map IS the v1 identity ' +
        'rule, so there is no per-component table',
    );
  }
  const modules: DiscoveredModule[] = [];
  const seenSources = new Set<string>();
  for (const [exportKey, target] of Object.entries(exportsField)) {
    if (typeof target !== 'string') {
      sourceManifestFail(
        `the authored package.json export ${JSON.stringify(exportKey)} is not a string target. ` +
          'Conditional/nested export targets are not supported in the precompiled component ' +
          'package generation; list the authored module as "./<subpath>": "./src/<subpath>.tsx".',
      );
    }
    let subpath: string;
    let sourceFile: string;
    let distStem: string;
    let moduleSpecifier: string;
    if (exportKey === '.') {
      if (target !== './src/index.tsx') {
        sourceManifestFail(
          'the authored package.json "." export must be "./src/index.tsx" (the only v1 root ' +
            'component module shape), ' +
            `got ${JSON.stringify(target)}`,
        );
      }
      subpath = '';
      sourceFile = 'src/index.tsx';
      distStem = 'index';
      moduleSpecifier = name;
    } else {
      if (!exportKey.startsWith('./')) {
        sourceManifestFail(
          `the authored package.json export key ${JSON.stringify(exportKey)} is not package-relative ` +
            '("./<subpath>")',
        );
      }
      subpath = exportKey.slice(2);
      const segments = subpath.split('/');
      if (
        subpath === '' ||
        !VALID_SUBPATH.test(subpath) ||
        segments.some((segment) => segment === '' || segment === '.' || segment === '..')
      ) {
        sourceManifestFail(
          `the authored package.json export ${JSON.stringify(exportKey)} is not a clean relative ` +
            'subpath (no empty, dot or backslash segments)',
        );
      }
      sourceFile = `src/${subpath}.tsx`;
      distStem = subpath;
      moduleSpecifier = `${name}/${subpath}`;
    }
    if (target !== `./${sourceFile}`) {
      sourceManifestFail(
        `the authored package.json export ${JSON.stringify(exportKey)} targets ` +
          `${JSON.stringify(target)}; the v1 identity rule requires the same stem ` +
          `(expected ${JSON.stringify(`./${sourceFile}`)}). Non-.tsx component targets are not ` +
          'supported in the precompiled component package generation.',
      );
    }
    if (seenSources.has(sourceFile)) {
      sourceManifestFail(
        `the authored package.json exports two subpaths from the same source module ` +
          `(${sourceFile}); one authored module is one published module`,
      );
    }
    seenSources.add(sourceFile);
    modules.push({
      exportKey,
      subpath,
      moduleSpecifier,
      sourceFile,
      distStem,
      distModulePath: `dist/${distStem}.js`,
      distDeclarationPath: `dist/${distStem}.d.ts`,
    });
  }
  if (modules.length === 0) {
    sourceManifestFail(
      'the authored package.json exports no component modules; a component package must declare ' +
        'at least one "./<subpath>": "./src/<subpath>.tsx" entry',
    );
  }
  modules.sort((left, right) =>
    left.exportKey < right.exportKey ? -1 : left.exportKey > right.exportKey ? 1 : 0,
  );
  return {
    facts: {
      name,
      version,
      description: record['description'],
      license: record['license'],
      repository: record['repository'],
      homepage: record['homepage'],
      author: record['author'],
      keywords: record['keywords'],
      engines: record['engines'],
    },
    dependencies,
    modules,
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
 * self-contained leaf (ADR-0186 "no composition depth"). Relative VALUE imports
 * are refused (shipping a module graph would be the linker shape the scope
 * freeze forbids); type-only relative imports are allowed and their declaration
 * closure ships in `dist/`. Bare imports must be declared dependencies or the
 * managed exact peers the generated package pins.
 */
function validateModuleImports(input: {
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
function compileModule(input: {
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

/** Refuse an outDir that would delete the source tree or stage inside `src/`. */
function guardOutputDirectory(root: string, outDir: string): void {
  if (outDir === root) {
    buildFail(
      COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STAGING_INVALID,
      'the staged publish root must not be the source root; stage to a separate directory ' +
        '(`dist-package`) and publish that',
    );
  }
  const rootInsideOut = relative(outDir, root);
  if (!rootInsideOut.startsWith('..') && !isAbsolute(rootInsideOut)) {
    buildFail(
      COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STAGING_INVALID,
      `the staged publish root ${outDir} contains the library root; publishing would delete the ` +
        'authored tree. Stage to a child directory instead.',
    );
  }
  const outFromRoot = relative(root, outDir);
  if (outFromRoot === 'src' || outFromRoot.startsWith(`src${sep}`)) {
    buildFail(
      COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STAGING_INVALID,
      'the staged publish root must not live inside the authored src/ tree',
    );
  }
}

/** Every file under `directory`, package-relative POSIX, sorted. */
function listStagedFiles(directory: string, prefix = ''): string[] {
  const entries = readdirSync(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries.sort((left, right) =>
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
  )) {
    const rel = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) files.push(...listStagedFiles(join(directory, entry.name), rel));
    else files.push(rel);
  }
  return files;
}

/** Write one text file, creating parents. */
function writeStagedText(stagedRoot: string, relativePath: string, text: string): void {
  const target = join(stagedRoot, ...relativePath.split('/'));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, text, 'utf8');
}

function writeStagedBytes(stagedRoot: string, relativePath: string, bytes: Buffer): void {
  const target = join(stagedRoot, ...relativePath.split('/'));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, bytes);
}

/**
 * Build a component package into `options.outDir`.
 *
 * Synchronous on purpose: one build, no watcher. The staging directory is
 * recreated atomically; on any failure the previous output is left untouched
 * and no partial package remains.
 */
export function buildComponentPackage(
  options: ComponentPackageBuildOptions,
): BuiltComponentPackage {
  const root = resolve(options.root);
  const outDir = resolve(options.outDir);
  if (!existsSync(root) || !statSync(root).isDirectory()) {
    buildFail(
      COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.SOURCE_MANIFEST_INVALID,
      `the component-library root ${root} is not a directory`,
    );
  }
  guardOutputDirectory(root, outDir);
  const source = readSourceInput(root);
  const runtime = resolveRuntimeFromLibrary(root);
  const protocolVersion = resolveProtocolVersion();
  const tsconfig =
    options.tsconfig ?? (existsSync(join(root, 'tsconfig.json')) ? 'tsconfig.json' : undefined);
  const compiled: CompiledModule[] = [];
  for (const module of source.modules) {
    let sourceText: string;
    try {
      sourceText = readFileSync(join(root, module.sourceFile), 'utf8');
    } catch (cause) {
      buildFail(
        COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.MODULE_UNREADABLE,
        `the authored module ${module.sourceFile} declared by the package.json export ` +
          `${JSON.stringify(module.exportKey)} is not readable. Create the module or fix the ` +
          'exports target.',
        { file: module.sourceFile, cause },
      );
    }
    validateModuleImports({
      sourceFile: module.sourceFile,
      sourceText,
      dependencies: source.dependencies,
    });
    compiled.push(compileModule({ root, discovered: module, sourceText }));
  }
  // Sheet register: one copy per published path, every row of a module that
  // imports a sheet declares it (multiple components in one module share it).
  const sheetsByPublished = new Map<string, ModuleSheet>();
  for (const module of compiled) {
    for (const sheet of module.sheets) {
      const existing = sheetsByPublished.get(sheet.published);
      if (existing !== undefined && existing.absolute !== sheet.absolute) {
        buildFail(
          COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STYLE_INVALID,
          `two authored sheets publish to the same specifier ${JSON.stringify(sheet.published)} ` +
            `(${existing.absolute} and ${sheet.absolute}); published sheet paths are unique`,
        );
      }
      sheetsByPublished.set(sheet.published, sheet);
    }
  }
  const sheets = [...sheetsByPublished.values()].sort((left, right) =>
    left.published < right.published ? -1 : left.published > right.published ? 1 : 0,
  );
  const rows = compiled
    .flatMap((module) => [...module.rows])
    .sort((left, right) => {
      if (left.module !== right.module) return left.module < right.module ? -1 : 1;
      return left.export < right.export ? -1 : left.export > right.export ? 1 : 0;
    });
  const manifest = assembleComponentManifest({
    packageName: source.facts.name,
    packageVersion: source.facts.version,
    runtimeVersion: runtime.version,
    rows,
  });
  const publishedModules: PublishedModule[] = compiled.map((module) => ({
    moduleSpecifier: module.discovered.moduleSpecifier,
    exportKey: module.discovered.exportKey,
    distModulePath: module.discovered.distModulePath,
    distDeclarationPath: module.discovered.distDeclarationPath,
  }));
  const rootMetadata = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isFile() && isRootMetadataFile(entry.name))
    .map((entry) => entry.name)
    .sort();
  const packageJson = assemblePublishedPackageJson({
    source: source.facts,
    modules: publishedModules,
    sheets: sheets.map((sheet): PublishedSheet => ({
      relToSrc: sheet.relToSrc,
      published: sheet.published,
    })),
    runtimeVersion: runtime.version,
    protocolVersion,
    dependencies: source.dependencies,
  });
  const manifestModule = renderManifestModule(manifest);
  const tempRoot = `${outDir}.tmp-${process.pid}-${randomBytes(4).toString('hex')}`;
  rmSync(tempRoot, { recursive: true, force: true });
  mkdirSync(tempRoot, { recursive: true });
  let published = false;
  try {
    for (const module of compiled) {
      writeStagedText(tempRoot, module.discovered.distModulePath, module.moduleText);
    }
    const declarations = emitPackageDeclarations({
      root,
      modules: source.modules.map((module) => ({ sourceFile: module.sourceFile })),
      tsconfig,
      emitOutDir: join(tempRoot, '__oe_types'),
    });
    const declarationPaths = new Set(declarations.map((declaration) => declaration.distPath));
    for (const module of compiled) {
      if (!declarationPaths.has(module.discovered.distDeclarationPath)) {
        buildFail(
          COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.DECLARATION_FAILED,
          `the declaration emit produced no ${module.discovered.distDeclarationPath} for the ` +
            `published component module ${module.discovered.moduleSpecifier}; a published ` +
            'component subpath must carry types.',
          { file: module.discovered.sourceFile },
        );
      }
    }
    for (const declaration of declarations) {
      writeStagedText(tempRoot, declaration.distPath, declaration.text);
    }
    writeStagedText(tempRoot, 'dist/manifest.js', manifestModule.js);
    writeStagedText(tempRoot, 'dist/manifest.d.ts', manifestModule.dts);
    for (const sheet of sheets) {
      writeStagedBytes(tempRoot, stagedSheetPath(sheet), sheet.bytes);
    }
    for (const metadata of rootMetadata) {
      copyFileSync(join(root, metadata), join(tempRoot, metadata));
    }
    writeStagedText(tempRoot, 'package.json', `${JSON.stringify(packageJson, null, 2)}\n`);
    const files = listStagedFiles(tempRoot);
    const moduleTexts = new Map<string, string>();
    for (const module of compiled) {
      moduleTexts.set(module.discovered.moduleSpecifier, module.moduleText);
    }
    validateStagedPackage({
      root,
      stagedRoot: tempRoot,
      packageJson,
      manifest,
      runtimeVersion: runtime.version,
      modules: publishedModules,
      moduleTexts,
      files,
      rootMetadataFiles: rootMetadata,
    });
    // Publish the staging directory: move the previous output aside, rename the
    // new tree into place, then drop the backup. A failed rename restores the
    // previous output instead of leaving no package at all.
    const backup = `${outDir}.old-${process.pid}`;
    rmSync(backup, { recursive: true, force: true });
    let hadPrevious = false;
    if (existsSync(outDir)) {
      try {
        renameSync(outDir, backup);
        hadPrevious = true;
      } catch (cause) {
        buildFail(
          COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.OUTPUT_EXISTS,
          `the previous staged output ${outDir} cannot be moved aside, so the new staging ` +
            'directory cannot be published atomically',
          { cause },
        );
      }
    }
    try {
      renameSync(tempRoot, outDir);
      published = true;
    } catch (cause) {
      if (hadPrevious) renameSync(backup, outDir);
      buildFail(
        COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.OUTPUT_EXISTS,
        `the staging directory cannot be renamed into ${outDir}`,
        { cause },
      );
    }
    if (hadPrevious) rmSync(backup, { recursive: true, force: true });
    return {
      packageRoot: outDir,
      packageJson,
      componentManifest: manifest,
      files,
      modules: compiled.map((module) => ({
        subpath: module.discovered.exportKey,
        sourceFile: module.discovered.sourceFile,
        components: module.rows.map((row) => ({ name: row.export, entryName: row.entry })),
      })),
    };
  } finally {
    if (!published) rmSync(tempRoot, { recursive: true, force: true });
  }
}
