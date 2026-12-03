/**
 * ADR-0187 — the authored-input half of the component-package producer.
 *
 * Extracted verbatim from `build.ts` (Alpha18 wave 5, L2): read the authored
 * `package.json`, validate the v1 author contract and discover the published
 * modules from its string `exports` map. The exports map IS the module
 * identity rule (`./leaf` → `./src/leaf.tsx`, ADR-0186 D-3); there is no
 * per-component table and no second registry. Anything this v1 cannot
 * precompile fails closed with a `SOURCE_MANIFEST_INVALID` code — there is no
 * fallback interpretation.
 *
 * This module owns the input contract and the discovery records only; the
 * per-module compile lives in `module-compilation.ts` and the staging/publish
 * step stays in `build.ts`.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { COMPONENT_PACKAGE_BUILD_DIAGNOSTIC, buildFail } from './diagnostics.ts';
import type { SourcePackageFacts } from './publish-manifest.ts';

/** One discovered module: the source export identity plus its published paths. */
export interface DiscoveredModule {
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
export interface SourceBuildInput {
  readonly facts: SourcePackageFacts;
  readonly dependencies: Record<string, string>;
  readonly modules: readonly DiscoveredModule[];
}

/** A discovered export subpath must be a clean package-relative POSIX path. */
const VALID_SUBPATH = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;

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
export function readSourceInput(root: string): SourceBuildInput {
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
    if (exportKey === './manifest') {
      sourceManifestFail(
        'the authored package.json export "./manifest" is reserved for the generated protocol ' +
          'manifest; choose a different component subpath',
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
