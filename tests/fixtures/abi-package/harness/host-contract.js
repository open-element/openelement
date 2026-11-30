/**
 * The independent harness's HOST-CONTRACT SIMULATOR (ADR-0186 §2.3) — not a
 * consumer requirement and not part of the fixture app.
 *
 * The stock consumer story (`app/`) never carries a host adapter: the Router's
 * own build/dev resolver reads the installed package, validates it and answers
 * the compiler's `generatedComponentModule` capability (A18-04 I2). This file
 * exists for the INDEPENDENT harness (`run-consumer.ts`), which qualifies the
 * compiler and the shared validator WITHOUT trusting the Router: it feeds the
 * compiler's host capability by hand, so a Router regression cannot make the
 * ABI contract proof pass by construction.
 *
 * The simulator implements the package I/O the compiler must not perform and
 * delegates the contract half to the ONE shared compiler validator
 * (`validateComponentPackage`): read the installed package's `componentManifest`,
 * feed it the installed package identity and the runtime version the fresh app
 * resolves, then witness the declared entries in the resolved compiled module's
 * static text. Then it resolves the declared sheets inside the package and
 * answers the compiler's `generatedComponentModule` host capability.
 *
 * It is copied into the fresh app's `.harness/` directory by `run-consumer.ts`,
 * so every bare specifier below resolves from the app's installed tarballs and
 * no workspace import is possible.
 *
 * The two host-owned code tokens are declared here as literals on purpose: the
 * harness must not import router internals, and the production home of these
 * identities is `packages/router/src/internal/error-codes.ts`
 * (`PackageComponentErrorCode`). The C2 harness cross-checks both literals
 * against that module, so the two can never drift.
 */

import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, sep } from 'node:path';
import { validateComponentPackage } from '@openelement/compiler';

/** Host-owned package-I/O diagnostics (ADR-0186 §3.5). */
export const CONSUMER_HOST_CODES = {
  MANIFEST_MISSING: 'OE_PACKAGE_COMPONENT_MANIFEST_MISSING',
  STYLES_MISSING: 'OE_PACKAGE_COMPONENT_STYLES_MISSING',
};

function hostError(code, message) {
  const error = new Error(`[${code}] ${message}`);
  error.code = code;
  return error;
}

function readJson(file) {
  return JSON.parse(readFileSync(file, 'utf8'));
}

/** Walk up from `start` looking for an installed package by name. */
function findInstalledPackage(start, packageName) {
  let dir = start;
  for (;;) {
    const candidate = join(dir, 'node_modules', ...packageName.split('/'));
    if (existsSync(join(candidate, 'package.json'))) return candidate;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

/** `@scope/name/sub/path` -> `{ packageName: '@scope/name', subpath: 'sub/path' }`. */
function splitPackageSpecifier(specifier) {
  const segments = specifier.split('/');
  const packageLength = specifier.startsWith('@') ? 2 : 1;
  if (
    segments.length < packageLength ||
    segments.slice(0, packageLength).some((part) => part === '')
  ) {
    return null;
  }
  return {
    packageName: segments.slice(0, packageLength).join('/'),
    subpath: segments.slice(packageLength).join('/'),
  };
}

/** The file a package export key resolves to (condition objects included). */
function exportFile(packageRoot, pkg, exportKey) {
  const target = pkg.exports?.[exportKey];
  if (typeof target === 'string') return join(packageRoot, target);
  if (target !== null && typeof target === 'object') {
    for (const condition of ['default', 'import', 'require']) {
      const value = target[condition];
      if (typeof value === 'string') return join(packageRoot, value);
    }
  }
  return null;
}

/**
 * Read the package's `componentManifest` export through Node's synchronous
 * `require` of the published compiled-JS manifest module. Returns `undefined`
 * when the package ships no readable manifest (the host reports the coded
 * missing-manifest diagnostic for a module that is provably a component).
 */
function loadComponentManifest(packageRoot, pkg, appRequire) {
  const manifestFile =
    exportFile(packageRoot, pkg, './manifest') ?? join(packageRoot, 'manifest.js');
  if (!existsSync(manifestFile)) return undefined;
  try {
    const namespace = appRequire(manifestFile);
    return namespace.componentManifest;
  } catch {
    return undefined;
  }
}

/**
 * Resolve the authored specifier to the package's PUBLISHED module: the
 * package root, its parsed `package.json`, the canonical published specifier
 * (`<packageName>/<subpath>`, the manifest row's `module`) and the compiled
 * file. Returns null when the specifier does not resolve to an installed
 * package export, so the compiler keeps its own refusal.
 */
function resolvePublishedModule(appRoot, specifier) {
  const split = splitPackageSpecifier(specifier);
  if (split === null || split.packageName.startsWith('node:')) return null;
  const packageRoot = findInstalledPackage(appRoot, split.packageName);
  if (packageRoot === null) return null;
  const pkg = readJson(join(packageRoot, 'package.json'));
  const exportKey = split.subpath === '' ? '.' : `./${split.subpath}`;
  const moduleFile = exportFile(packageRoot, pkg, exportKey);
  if (moduleFile === null || !existsSync(moduleFile)) return null;
  return {
    packageRoot,
    pkg,
    moduleSpecifier:
      split.subpath === '' ? split.packageName : `${split.packageName}/${split.subpath}`,
    moduleFile,
  };
}

/**
 * Build the `generatedComponentModule` resolver for one fresh app:
 * `appRoot` anchors package resolution (the app's own `node_modules`) and the
 * runtime version is the `@openelement/element` the app installed.
 */
export function createHostContractResolver({ appRoot }) {
  const runtimeRoot = findInstalledPackage(appRoot, '@openelement/element');
  if (runtimeRoot === null) {
    throw new Error(
      `the consumer app has no installed @openelement/element under ${appRoot}; ` +
        'install the element tarball the component manifest pins',
    );
  }
  const runtimePkg = readJson(join(runtimeRoot, 'package.json'));
  const appRequire = createRequire(join(appRoot, 'package.json'));

  return function generatedComponentModule(specifier, _importerModuleId) {
    const resolved = resolvePublishedModule(appRoot, specifier);
    if (resolved === null) return null;
    const { packageRoot, pkg, moduleSpecifier, moduleFile } = resolved;
    const moduleText = readFileSync(moduleFile, 'utf8');
    const manifest = loadComponentManifest(packageRoot, pkg, appRequire);
    if (manifest === undefined) {
      // Only a module that is PROVABLY a component artifact (it carries the
      // frozen compiler-private entry prefix) turns a missing document into the
      // coded host failure; any other module keeps the compiler's own refusal.
      if (moduleText.includes('__oe_component_')) {
        throw hostError(
          CONSUMER_HOST_CODES.MANIFEST_MISSING,
          `package ${pkg.name}@${pkg.version} resolves ${JSON.stringify(moduleSpecifier)} to a ` +
            'component module but ships no readable `componentManifest` on its `./manifest` ' +
            'channel, so its ABI/runtime compatibility cannot be proven. Rebuild the package ' +
            'so its `./manifest` module exports `componentManifest`.',
        );
      }
      return null;
    }
    const rows = validateComponentPackage({
      manifest,
      moduleSpecifier,
      moduleText,
      packageName: pkg.name,
      packageVersion: pkg.version,
      runtimeVersion: runtimePkg.version,
      runtimeRoot,
    });
    if (rows.length === 0) return null;
    for (const row of rows) {
      for (const style of row.styles ?? []) {
        if (!existsSync(join(packageRoot, style))) {
          throw hostError(
            CONSUMER_HOST_CODES.STYLES_MISSING,
            `component ${JSON.stringify(`${row.module}#${row.export}`)} of package ` +
              `${pkg.name}@${pkg.version} declares the sheet ${JSON.stringify(style)}, but it ` +
              'does not resolve inside the installed package. Add the sheet to the tarball ' +
              '(or remove the declaration) and rebuild the package.',
          );
        }
      }
    }
    return {
      moduleId: relative(appRoot, moduleFile).split(sep).join('/'),
      components: rows.map((row) => row.export),
    };
  };
}
