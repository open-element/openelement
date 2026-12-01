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
 *
 * Layout (Alpha18 wave 5, L2): the authored package.json contract and the
 * module discovery live in `source-manifest.ts`; the per-module import
 * validation and the recipe-lane compile live in `module-compilation.ts`;
 * this module keeps the public options/result contracts, the staging
 * filesystem helpers and the atomic publish step.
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
import type { ComponentManifest } from '@openelement/protocol/manifest';
import { COMPONENT_PACKAGE_BUILD_DIAGNOSTIC, buildFail } from './diagnostics.ts';
import { emitPackageDeclarations } from './declarations.ts';
import { resolveProtocolVersion, resolveRuntimeFromLibrary } from './installed-package.ts';
import { compileModule, validateModuleImports, type CompiledModule } from './module-compilation.ts';
import {
  assembleComponentManifest,
  assemblePublishedPackageJson,
  isRootMetadataFile,
  renderManifestModule,
  validateStagedPackage,
  type PublishedModule,
  type PublishedSheet,
} from './publish-manifest.ts';
import { readSourceInput } from './source-manifest.ts';
import { stagedSheetPath, type ModuleSheet } from './styles.ts';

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
