/**
 * The generated metadata of a component package: the
 * `componentManifest` document, its published `./manifest` module, the
 * generated `package.json`, and the staged-tree guards that run before the
 * staging directory is published.
 *
 * Everything here is derived from facts the rest of the build already produced:
 * the discovered modules (published identity), the recipe lane's returned
 * `entryName`/`classCandidates`, the authored sheet list, the source
 * `package.json` allowlist, and the installed exact runtime version. The
 * producer then validates its own output with the SHIPPED consumer validator
 * (`readComponentManifest` + `witnessComponentEntry`, one implementation and two
 * call sites), so generator drift fails at build time instead of at the
 * consumer's bundler.
 *
 * The published form is compiled JS (`node` cannot execute TypeScript inside
 * `node_modules`): the document is a literal in `dist/manifest.js`, exactly
 * `JSON.stringify(document, null, 2)` with a stable key order. The C3 harness's
 * text mutators depend on that formatting; the producer unit suite pins it.
 */

import { existsSync, readFileSync } from 'node:fs';
import { isAbsolute, resolve } from 'node:path';
import {
  COMPONENT_ABI_VERSION,
  COMPONENT_MANIFEST_SCHEMA_VERSION,
  type ComponentManifest,
  type ComponentManifestComponent,
  type ComponentManifestPhase,
} from '@openelement/protocol/manifest';
import { CompiledElementError } from '../semantic-core/compiler-diagnostics.ts';
import {
  readComponentManifest,
  witnessComponentEntry,
} from '../semantic-ir/generated-element/component-package.ts';
import { COMPONENT_PACKAGE_BUILD_DIAGNOSTIC, buildFail } from './diagnostics.ts';
import { managedPeerDependencies } from './managed-peers.ts';

/** ABI v1 freezes exactly these phases, in this order. */
export const COMPONENT_PACKAGE_PHASES: readonly ComponentManifestPhase[] = [
  'mount',
  'claim',
  'ssr',
];

/** One discovered component module's published identity. */
export interface PublishedModule {
  /** The published package specifier, e.g. `@acme/leaf-kit/leaf`. */
  readonly moduleSpecifier: string;
  /** The package.json `exports` key, `'.'` or `'./leaf'`. */
  readonly exportKey: string;
  /** The staged compiled module path under the publish root, e.g. `dist/leaf.js`. */
  readonly distModulePath: string;
  /** The staged declaration path, e.g. `dist/leaf.d.ts`. */
  readonly distDeclarationPath: string;
}

/**
 * The source `package.json` fields a component package carries through — the
 * ONE allowlist behind BOTH halves of the source-facts contract:
 *
 * - the authored-input facts `readSourceInput` returns (`SourcePackageFacts`),
 * - the generated publish `package.json` (`assemblePublishedPackageJson`).
 *
 * A field the producer must not leak (`private`, `scripts`, `devDependencies`,
 * the authored `.tsx` exports, …) is simply not in the list; adding a
 * pass-through field is ONE edit here, never a second list that can drift.
 */
export const SOURCE_PACKAGE_FIELDS = [
  'name',
  'version',
  'description',
  'license',
  'repository',
  'homepage',
  'author',
  'keywords',
  'engines',
] as const;

/** One carried-through source `package.json` field. */
export type SourcePackageField = (typeof SOURCE_PACKAGE_FIELDS)[number];

/** The carried fields the producer validates as non-empty strings. */
export type SourcePackageIdentityField = 'name' | 'version';

/** The carried fields that pass through with their authored JSON value. */
export type SourcePackageOptionalField = Exclude<SourcePackageField, SourcePackageIdentityField>;

/** The source `package.json` facts the producer may carry through. */
export type SourcePackageFacts = {
  readonly [K in SourcePackageIdentityField]: string;
} & {
  readonly [K in SourcePackageOptionalField]?: unknown;
};

/**
 * Read the carried-through half of an authored `package.json` from the ONE
 * allowlist: the caller passes the already-validated identity and every other
 * carried field is copied in allowlist order. Absent fields stay absent (the
 * generated manifest omits the key instead of inventing a value).
 */
export function pickSourcePackageFacts(
  record: Readonly<Record<string, unknown>>,
  identity: { readonly name: string; readonly version: string },
): SourcePackageFacts {
  const facts: Record<string, unknown> = { name: identity.name, version: identity.version };
  for (const field of SOURCE_PACKAGE_FIELDS) {
    if (field === 'name' || field === 'version') continue;
    if (record[field] !== undefined) facts[field] = record[field];
  }
  // The loop copies exactly the allowlist over a validated identity, so the
  // value IS `SourcePackageFacts`; the cast only teaches the compiler the keys
  // it cannot narrow from the runtime loop.
  return facts as SourcePackageFacts;
}

/** The root metadata files npm auto-includes; copied verbatim when present. */
const ROOT_METADATA_FILE = /^(?:README|LICENSE|LICENCE|CHANGELOG|CHANGES|NOTICE)(?:\.[^/]*)?$/i;

/** Whether a source-root file is npm root metadata the producer copies verbatim. */
export function isRootMetadataFile(fileName: string): boolean {
  return !fileName.includes('/') && ROOT_METADATA_FILE.test(fileName);
}

/**
 * Build the v1 `componentManifest` document. The caller supplies rows already
 * built from the compiler's own return values and sorted by `(module, export)`;
 * this function fixes only the document envelope.
 */
export function assembleComponentManifest(input: {
  readonly packageName: string;
  readonly packageVersion: string;
  readonly runtimeVersion: string;
  readonly rows: readonly ComponentManifestComponent[];
}): ComponentManifest {
  return {
    schemaVersion: COMPONENT_MANIFEST_SCHEMA_VERSION,
    abiVersion: COMPONENT_ABI_VERSION,
    packageName: input.packageName,
    packageVersion: input.packageVersion,
    runtime: {
      package: '@openelement/element',
      version: input.runtimeVersion,
    },
    components: [...input.rows],
  };
}

/**
 * The published `./manifest` module: compiled JS (the document literal) plus its
 * declaration. The JS line shape is load-bearing: the C3 harness mutators
 * rewrite `export const componentManifest = {` and the JSON property spellings.
 */
export function renderManifestModule(document: ComponentManifest): {
  readonly js: string;
  readonly dts: string;
} {
  return {
    js:
      '// <generated by OpenElement component build; do not edit>\n' +
      `export const componentManifest = ${JSON.stringify(document, null, 2)};\n`,
    dts:
      "import type { ComponentManifest } from '@openelement/element/package';\n\n" +
      'export declare const componentManifest: ComponentManifest;\n',
  };
}

/** One authored sheet's published exports (its src-relative alias and the literal path). */
export interface PublishedSheet {
  /** Path relative to `src/`, POSIX, e.g. `leaf.css`. */
  readonly relToSrc: string;
  /** Package-relative published specifier, e.g. `./styles/leaf.css`. */
  readonly published: string;
}

/**
 * The generated publish `package.json`: source identity + rows + the installed
 * runtime fact. Never the source manifest (which is a build input: `private`,
 * `scripts`, `devDependencies` and the authored `.tsx` exports must not leak).
 */
export function assemblePublishedPackageJson(input: {
  readonly source: SourcePackageFacts;
  readonly modules: readonly PublishedModule[];
  readonly sheets: readonly PublishedSheet[];
  /** Staged JS modules that self-register a custom element on import. */
  readonly sideEffectModules?: readonly string[];
  readonly runtimeVersion: string;
  readonly dependencies: Readonly<Record<string, string>>;
}): Record<string, unknown> {
  const source = input.source as unknown as Record<string, unknown>;
  const pkg: Record<string, unknown> = {};
  for (const field of SOURCE_PACKAGE_FIELDS) {
    if (source[field] !== undefined) pkg[field] = source[field];
  }
  pkg['type'] = 'module';
  const exports: Record<string, unknown> = {};
  for (const module of input.modules) {
    exports[module.exportKey] = {
      types: `./${module.distDeclarationPath}`,
      default: `./${module.distModulePath}`,
    };
  }
  exports['./manifest'] = {
    types: './dist/manifest.d.ts',
    default: './dist/manifest.js',
  };
  for (const sheet of input.sheets.toSorted((left, right) =>
    left.published < right.published ? -1 : left.published > right.published ? 1 : 0,
  )) {
    // Fixture parity: the sheet's authored name is importable directly
    // (`@acme/leaf-kit/leaf.css`), and the literal package path the manifest
    // declares is exported too, so a host may resolve either form verbatim.
    for (const key of [`./${sheet.relToSrc}`, sheet.published]) {
      const existing = exports[key];
      if (existing !== undefined && existing !== sheet.published) {
        buildFail(
          COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STYLE_INVALID,
          `the sheet ${JSON.stringify(sheet.published)} claims export ${JSON.stringify(key)}, ` +
            `which already points to ${exportTargets(existing)
              .map((target) => JSON.stringify(target))
              .join(', ')}. ` +
            'Rename the source sheet or the conflicting export subpath.',
          { file: `src/${sheet.relToSrc}` },
        );
      }
      exports[key] = sheet.published;
    }
  }
  pkg['exports'] = exports;
  pkg['files'] = input.sheets.length === 0 ? ['dist'] : ['dist', 'styles'];
  pkg['sideEffects'] = [
    '**/*.css',
    ...(input.sideEffectModules ?? []).map((modulePath) => `./${modulePath}`),
  ];
  pkg['peerDependencies'] = managedPeerDependencies({
    '@openelement/element': input.runtimeVersion,
  });
  const dependencies: Record<string, string> = {};
  for (const name of Object.keys(input.dependencies).sort()) {
    dependencies[name] = input.dependencies[name]!;
  }
  if (Object.keys(dependencies).length > 0) pkg['dependencies'] = dependencies;
  checkNoBuildTimePackageReferences(JSON.stringify(pkg), 'package.json');
  return pkg;
}

/** Fail closed on a non-relative, backslashed or machine-absolute generated string. */
function checkGeneratedStrings(
  value: unknown,
  path: string,
  root: string,
  seen: Set<object>,
): void {
  if (typeof value === 'string') {
    if (value.includes('\\')) {
      buildFail(
        COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STAGING_INVALID,
        `the generated field ${path} contains a backslash: ${JSON.stringify(value)}. ` +
          'Published identities are POSIX so a Windows build cannot change the contract.',
      );
    }
    if (isAbsolute(value) || /^[A-Za-z]:[\\/]/.test(value) || value.includes(root)) {
      buildFail(
        COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STAGING_INVALID,
        `the generated field ${path} leaks a machine path: ${JSON.stringify(value)}. ` +
          'Published strings are package-relative.',
      );
    }
    return;
  }
  if (typeof value !== 'object' || value === null) return;
  if (seen.has(value)) return;
  seen.add(value);
  if (Array.isArray(value)) {
    value.forEach((entry, index) => checkGeneratedStrings(entry, `${path}[${index}]`, root, seen));
    return;
  }
  for (const [key, entry] of Object.entries(value)) {
    if (typeof entry === 'undefined') continue;
    checkGeneratedStrings(entry, `${path}.${key}`, root, seen);
  }
}

/** The staged tree facts the publish guard checks. */
export interface StagedPackageGuardInput {
  readonly root: string;
  readonly stagedRoot: string;
  readonly packageJson: Readonly<Record<string, unknown>>;
  readonly manifest: ComponentManifest;
  readonly runtimeVersion: string;
  readonly modules: readonly PublishedModule[];
  /** Every staged package-relative POSIX path, sorted. */
  readonly files: readonly string[];
  /** Root metadata files copied verbatim (outside `files`). */
  readonly rootMetadataFiles: readonly string[];
}

/** Resolve one `exports` entry target to staged package-relative paths. */
function exportTargets(entry: unknown): readonly string[] {
  if (typeof entry === 'string') return [entry];
  if (typeof entry === 'object' && entry !== null) {
    const record = entry as Record<string, unknown>;
    const targets: string[] = [];
    for (const condition of ['types', 'default', 'import', 'require']) {
      const value = record[condition];
      if (typeof value === 'string') targets.push(value);
    }
    return targets;
  }
  return [];
}

/** `./dist/leaf.js` → `dist/leaf.js`; null when the target is not package-relative. */
function packageRelativeTarget(target: string): string | null {
  if (!target.startsWith('./')) return null;
  return target.slice(2);
}

/**
 * Build-time packages excluded from the Beta 3 three-package npm closure. A
 * published component package (`package.json`, `.js`, `.d.ts`) that referenced
 * either of these would fail `npm install` or `tsc` for an isolated consumer.
 */
const UNPUBLISHED_BUILD_PACKAGES = ['@openelement/protocol', '@openelement/compiler'] as const;

/** Fail closed when published text names an unpublished build-time package. */
function checkNoBuildTimePackageReferences(text: string, file: string): void {
  for (const name of UNPUBLISHED_BUILD_PACKAGES) {
    if (text.includes(name)) {
      buildFail(
        COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STAGING_INVALID,
        `the generated file ${file} references ${JSON.stringify(name)}, which is not published ` +
          'for component-package consumers. Import public runtime values and types from ' +
          '@openelement/element (and ComponentManifest from @openelement/element/package) instead.',
        { file },
      );
    }
  }
}

/**
 * The fail-closed staged-tree guard: the produced package must be exactly what
 * its own `package.json`, `componentManifest` and module bytes claim, with no
 * raw TypeScript, no machine paths, no missing declared file, and every entry
 * witnessed by the SHIPPED consumer validator.
 */
export function validateStagedPackage(input: StagedPackageGuardInput): void {
  const stagedRoot = resolve(input.stagedRoot);
  const fileSet = new Set(input.files);
  for (const file of input.files) {
    if (!existsSync(resolve(stagedRoot, file))) {
      buildFail(
        COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STAGING_INVALID,
        `the staged tree is missing the file ${file} it lists`,
      );
    }
    if ((file.endsWith('.ts') || file.endsWith('.tsx')) && !file.endsWith('.d.ts')) {
      buildFail(
        COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STAGING_INVALID,
        `the staged tree ships raw TypeScript (${file}); a component package ships compiled ` +
          'modules and declarations only, never library source.',
      );
    }
    if (file.endsWith('.js') || file.endsWith('.d.ts')) {
      let text: string;
      try {
        text = readFileSync(resolve(stagedRoot, file), 'utf8');
      } catch (cause) {
        buildFail(
          COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STAGING_INVALID,
          `the staged file ${file} cannot be read for the build-time package reference check`,
          { file, cause },
        );
      }
      checkNoBuildTimePackageReferences(text, file);
    }
    const segment = file.includes('/') ? file.slice(0, file.indexOf('/')) : file;
    const filesField = input.packageJson['files'];
    const covered =
      file === 'package.json' ||
      input.rootMetadataFiles.includes(file) ||
      (Array.isArray(filesField) && filesField.includes(segment));
    if (!covered) {
      buildFail(
        COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STAGING_INVALID,
        `the staged file ${file} is not covered by the generated package.json "files" field ` +
          `(${JSON.stringify(filesField)}); a published file must be declared.`,
      );
    }
  }
  const packageName = input.packageJson['name'];
  const packageVersion = input.packageJson['version'];
  if (packageName !== input.manifest.packageName) {
    buildFail(
      COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STAGING_INVALID,
      `the generated package.json name ${JSON.stringify(packageName)} disagrees with the ` +
        `manifest packageName ${JSON.stringify(input.manifest.packageName)}`,
    );
  }
  if (packageVersion !== input.manifest.packageVersion) {
    buildFail(
      COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STAGING_INVALID,
      `the generated package.json version ${JSON.stringify(packageVersion)} disagrees with the ` +
        `manifest packageVersion ${JSON.stringify(input.manifest.packageVersion)}`,
    );
  }
  const exportsField = input.packageJson['exports'];
  if (typeof exportsField !== 'object' || exportsField === null) {
    buildFail(
      COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STAGING_INVALID,
      'the generated package.json has no exports map',
    );
  }
  const exportsMap = exportsField as Record<string, unknown>;
  for (const [key, entry] of Object.entries(exportsMap)) {
    const targets = exportTargets(entry);
    if (targets.length === 0) {
      buildFail(
        COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STAGING_INVALID,
        `the generated exports entry ${JSON.stringify(key)} has no resolvable target`,
      );
    }
    for (const target of targets) {
      const relativeTarget = packageRelativeTarget(target);
      if (relativeTarget === null || !fileSet.has(relativeTarget)) {
        buildFail(
          COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STAGING_INVALID,
          `the generated exports entry ${JSON.stringify(key)} points at ${JSON.stringify(target)}, ` +
            'which does not ship in the staged tree',
        );
      }
    }
  }
  const moduleBySpecifier = new Map(
    input.modules.map((module) => [module.moduleSpecifier, module]),
  );
  for (const row of input.manifest.components) {
    const module = moduleBySpecifier.get(row.module);
    if (module === undefined) {
      buildFail(
        COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STAGING_INVALID,
        `the manifest row ${JSON.stringify(`${row.module}#${row.export}`)} names a module the ` +
          'build did not publish',
      );
    }
    const exportEntry = exportsMap[module.exportKey];
    const defaultTarget = exportTargets(exportEntry).find((target) => target.endsWith('.js'));
    if (defaultTarget === undefined || defaultTarget !== `./${module.distModulePath}`) {
      buildFail(
        COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STAGING_INVALID,
        `the exports entry ${JSON.stringify(module.exportKey)} does not resolve ` +
          `${JSON.stringify(row.module)} to ./${module.distModulePath}`,
      );
    }
    if (!fileSet.has(module.distDeclarationPath)) {
      buildFail(
        COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STAGING_INVALID,
        `the component module ${JSON.stringify(row.module)} ships no declaration ` +
          `(${module.distDeclarationPath}); a published component subpath must carry types.`,
      );
    }
    for (const style of row.styles ?? []) {
      const styleFile = style.slice(2);
      if (!fileSet.has(styleFile)) {
        buildFail(
          COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STAGING_INVALID,
          `the manifest row ${JSON.stringify(`${row.module}#${row.export}`)} declares the sheet ` +
            `${JSON.stringify(style)}, which does not ship in the staged tree`,
        );
      }
    }
  }
  checkNoBuildTimePackageReferences(JSON.stringify(input.packageJson), 'package.json');
  for (const machineRoot of new Set([stagedRoot, resolve(input.root)])) {
    checkGeneratedStrings(input.manifest, 'componentManifest', machineRoot, new Set());
    checkGeneratedStrings(input.packageJson, 'package.json', machineRoot, new Set());
  }
  // Self-check with the shipped consumer validator: one implementation, two
  // call sites (the producer at build time, the host at consumer build time).
  let validated: ComponentManifest;
  try {
    validated = readComponentManifest(input.manifest, {
      packageName: String(packageName),
      packageVersion: String(packageVersion),
      runtimeVersion: input.runtimeVersion,
    });
  } catch (cause) {
    throwManifestRejected(cause);
  }
  for (const row of validated.components) {
    const module = moduleBySpecifier.get(row.module)!;
    let moduleText: string;
    try {
      moduleText = readFileSync(resolve(stagedRoot, module.distModulePath), 'utf8');
    } catch (cause) {
      buildFail(
        COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.STAGING_INVALID,
        `the staged module bytes for ${JSON.stringify(row.module)} cannot be read from ` +
          module.distModulePath,
        { file: module.distModulePath, cause },
      );
    }
    try {
      witnessComponentEntry(moduleText, row.module, row);
    } catch (cause) {
      throwManifestRejected(cause);
    }
  }
}

/** Wrap a shipped-validator refusal as one producer MANIFEST_REJECTED failure. */
function throwManifestRejected(cause: unknown): never {
  const codes =
    cause instanceof CompiledElementError
      ? cause.diagnostics.map((diagnostic) => diagnostic.code).join(', ')
      : String((cause as { code?: unknown } | null)?.code ?? 'unknown');
  buildFail(
    COMPONENT_PACKAGE_BUILD_DIAGNOSTIC.MANIFEST_REJECTED,
    `the shipped consumer validator rejected the producer's own output (${codes}). The ` +
      'generated metadata and the compiled bytes disagree; fix the generator before ' +
      'publishing — a consumer must never see this package.',
    { cause },
  );
}
