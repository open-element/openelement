/**
 * Beta 3 component-package closure and runtime-range contract (spec 05, spec 03):
 *
 * 1. Generated component packages never reference `@openelement/protocol` or
 *    `@openelement/compiler` in staged `.js`, `.d.ts` or `package.json` files
 *    (nor in any other staged file), because neither package is published to
 *    npm in the Beta 3 three-package closure. `manifest.runtime.version` keeps
 *    the exact compiled-against version fact while `peerDependencies` uses a
 *    compatible range and `dist/manifest.d.ts` imports `ComponentManifest` from
 *    `@openelement/element/package`.
 * 2. `runtimeVersionRange` + `satisfiesVersionRange` (the ONE range
 *    implementation shared by `peerDependencies` and `readComponentManifest`)
 *    include the compiled prerelease and later prereleases on its line
 *    (`1.0.0-beta.3` → `>=1.0.0-beta.3 <1.0.0` admits `beta.3`, `beta.4`,
 *    `beta.10` and excludes `beta.2`, `alpha.20`, `1.0.0`, `1.0.1-beta.1`).
 * 3. `src/vite.ts` exports standalone `element(options?)` with zero-argument
 *    `element()` support and no Router/SSG/deployment transitive imports.
 */

import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterAll, describe, expect, test } from 'vitest';
import {
  buildComponentPackage,
  type ComponentManifest as PublicComponentManifest,
} from '../../src/package.ts';
import { COMPONENT_PACKAGE_BUILD_DIAGNOSTIC } from '../../src/package.ts';
import {
  readComponentManifest,
  runtimeVersionRange,
  satisfiesVersionRange,
} from '../../src/internal/compiler/semantic-ir/generated-element/component-package.ts';
import { managedPeerDependencies } from '../../src/internal/compiler/component-package-build/managed-peers.ts';
import {
  assemblePublishedPackageJson,
  validateStagedPackage,
  type PublishedModule,
} from '../../src/internal/compiler/component-package-build/publish-manifest.ts';
import { element, type CompiledElementPluginOptions } from '../../src/vite.ts';
import {
  cleanupLibraries,
  createLibrary,
  defaultLibraryFiles,
  expectBuildError,
  readStaged,
  REPO_ROOT,
  withFile,
  type LibraryFile,
} from './testlib.ts';

const CODES = COMPONENT_PACKAGE_BUILD_DIAGNOSTIC;

afterAll(() => cleanupLibraries());

function elementVersion(): string {
  const parsed = JSON.parse(
    readFileSync(join(REPO_ROOT, 'packages/element/package.json'), 'utf8'),
  ) as { version: string };
  return parsed.version;
}

function publishedModules(built: ReturnType<typeof buildComponentPackage>): PublishedModule[] {
  const packageName = String(built.packageJson['name']);
  return built.modules.map((module) => {
    const stem = module.subpath === '.' ? 'index' : module.subpath.slice(2);
    return {
      moduleSpecifier: module.subpath === '.' ? packageName : `${packageName}/${stem}`,
      exportKey: module.subpath,
      distModulePath: `dist/${stem}.js`,
      distDeclarationPath: `dist/${stem}.d.ts`,
    };
  });
}

function expectRangeMatrix(
  compiled: string,
  expectedRange: string,
  accepted: readonly string[],
  refused: readonly string[],
): void {
  const range = runtimeVersionRange(compiled);
  expect(range).toBe(expectedRange);
  for (const version of accepted) {
    expect(satisfiesVersionRange(version, range), `${version} should satisfy ${range}`).toBe(true);
  }
  for (const version of refused) {
    expect(satisfiesVersionRange(version, range), `${version} should NOT satisfy ${range}`).toBe(
      false,
    );
  }
}

describe('runtimeVersionRange and satisfiesVersionRange (spec 05 runtime range)', () => {
  test('beta prerelease ranges are >=exact <core: include self and later prereleases, exclude stable and other lines', () => {
    expectRangeMatrix(
      '1.0.0-beta.3',
      '>=1.0.0-beta.3 <1.0.0',
      ['1.0.0-beta.3', '1.0.0-beta.4', '1.0.0-beta.10', '1.0.0-rc.1', '1.0.0-beta.3+build.7'],
      ['1.0.0-beta.2', '1.0.0-alpha.20', '1.0.0', '1.0.1-beta.1', '1.0.1-alpha.0', '0.9.0'],
    );
    // Upper bound `<X.Y.Z` (not `<X.(Y+1).0`): 0.2.0-beta.1 must be bounded by
    // `<0.2.0`, never `<0.2.1` or `<0.3.0`.
    expectRangeMatrix(
      '0.2.0-beta.1',
      '>=0.2.0-beta.1 <0.2.0',
      ['0.2.0-beta.1', '0.2.0-beta.2', '0.2.0-beta.10'],
      ['0.2.0-beta.0', '0.2.0-alpha.9', '0.2.0', '0.2.1-beta.1', '0.3.0'],
    );
    // Patch-level prerelease cores use their own core (`1.2.3`) as the upper
    // bound, so `<core` never inverts below the lower bound.
    expectRangeMatrix(
      '1.2.3-beta.1',
      '>=1.2.3-beta.1 <1.2.3',
      ['1.2.3-beta.1', '1.2.3-beta.2', '1.2.3-rc.1'],
      ['1.2.3-alpha.1', '1.2.3', '1.2.4-beta.1'],
    );
    expectRangeMatrix(
      '1.0.0-alpha.16',
      '>=1.0.0-alpha.16 <1.0.0',
      ['1.0.0-alpha.16', '1.0.0-alpha.17', '1.0.0-beta.1'],
      ['1.0.0-alpha.15', '1.0.0'],
    );
  });

  test('stable ranges follow same-major (>0) and 0.x minor boundaries', () => {
    expectRangeMatrix(
      '1.2.3',
      '>=1.2.3 <2.0.0',
      ['1.2.3', '1.2.4', '1.9.9'],
      ['1.2.2', '2.0.0', '2.1.0'],
    );
    expectRangeMatrix('0.2.3', '>=0.2.3 <0.3.0', ['0.2.3', '0.2.99'], ['0.2.2', '0.3.0']);
    // Node-semver's prerelease tuple rule: a prerelease candidate is admitted
    // only when a comparator on the same [major, minor, patch] tuple carries a
    // prerelease tag. A stable range rejects next-major and next-minor
    // prereleases even though they sort below the exclusive upper bound.
    expect(satisfiesVersionRange('2.0.0-beta.1', '>=1.2.3 <2.0.0')).toBe(false);
    expect(satisfiesVersionRange('1.3.0-beta.1', '>=1.2.3 <2.0.0')).toBe(false);
    expect(satisfiesVersionRange('2.0.0', '>=1.2.3 <2.0.0')).toBe(false);
    // A beta range keeps the same-tuple prerelease channel open.
    expect(satisfiesVersionRange('1.0.0-rc.1', '>=1.0.0-beta.3 <1.0.0')).toBe(true);
  });

  test('semver precedence details: numeric vs string identifiers, ASCII case, leading zeroes, build metadata', () => {
    // Numeric identifiers compare numerically, never lexicographically.
    expect(satisfiesVersionRange('1.0.0-beta.10', '>=1.0.0-beta.9 <1.0.0')).toBe(true);
    expect(satisfiesVersionRange('1.0.0-beta.9', '>=1.0.0-beta.10 <1.0.0')).toBe(false);
    // Numeric identifiers have lower precedence than non-numeric identifiers.
    expect(satisfiesVersionRange('1.0.0-alpha', '>=1.0.0-2 <1.0.0')).toBe(true);
    expect(satisfiesVersionRange('1.0.0-2', '>=1.0.0-alpha <1.0.0')).toBe(false);
    // Shorter identifier list with equal prefix has lower precedence.
    expect(satisfiesVersionRange('1.0.0-alpha', '>=1.0.0-alpha.1 <1.0.0')).toBe(false);
    expect(satisfiesVersionRange('1.0.0-alpha.1', '>=1.0.0-alpha <1.0.0')).toBe(true);
    // ASCII code-unit order (uppercase 'B' < lowercase 'a'), not locale order.
    expect(satisfiesVersionRange('1.0.0-a', '>=1.0.0-B <1.0.0')).toBe(true);
    expect(satisfiesVersionRange('1.0.0-B', '>=1.0.0-a <1.0.0')).toBe(false);
    // Prerelease sorts before its release; build metadata is ignored.
    expect(satisfiesVersionRange('1.0.0-rc.1', '>=1.0.0 <1.1.0')).toBe(false);
    expect(satisfiesVersionRange('1.0.0', '>=1.0.0-beta.3 <1.0.0')).toBe(false);
    expect(satisfiesVersionRange('1.0.0-beta.4+sha.abcdef', '>=1.0.0-beta.3 <1.0.0')).toBe(true);
    // Unparseable candidate or malformed range fails closed (returns false).
    for (const bad of ['1.0', 'v1.0.0-beta.4', '1.0.0-beta.01', '', '1.0.0 ']) {
      expect(satisfiesVersionRange(bad, '>=1.0.0-beta.3 <1.0.0'), bad).toBe(false);
    }
    expect(satisfiesVersionRange('1.0.0-beta.4', '')).toBe(false);
    expect(satisfiesVersionRange('1.0.0-beta.4', '^1.0.0-beta.3')).toBe(false);
    expect(satisfiesVersionRange('1.0.0-beta.4', '>=not-semver <1.0.0')).toBe(false);
  });

  test('runtimeVersionRange throws TypeError on non-semver input', () => {
    for (const bad of ['', 'latest', 'workspace:*', '1.0', '01.0.0', '1.0.0-01', '1.0.0-beta..1']) {
      expect(() => runtimeVersionRange(bad), bad).toThrow(TypeError);
    }
  });

  test('peerDependencies range and readComponentManifest share one range computation and agree', () => {
    const row = {
      module: '@acme/kit/leaf',
      export: 'Leaf',
      entry: '__oe_component_Leaf',
      phases: ['mount', 'claim', 'ssr'] as const,
    };
    const candidates = [
      '1.0.0-alpha.19',
      '1.0.0-alpha.20',
      '1.0.0-beta.2',
      '1.0.0-beta.3',
      '1.0.0-beta.4',
      '1.0.0-beta.10',
      '1.0.0-rc.1',
      '1.0.0',
      '1.0.1-beta.1',
      '0.2.0-beta.1',
      '0.2.0-beta.2',
      '0.2.0',
      '1.2.2',
      '1.2.3',
      '1.4.0',
      '2.0.0',
    ];
    for (const compiled of ['1.0.0-beta.3', '0.2.0-beta.1', '1.0.0-alpha.20', '1.2.3', '0.2.3']) {
      const peerRange = managedPeerDependencies({ '@openelement/element': compiled })[
        '@openelement/element'
      ];
      expect(peerRange).toBe(runtimeVersionRange(compiled));
      const manifest = {
        schemaVersion: 1,
        abiVersion: 1,
        packageName: '@acme/kit',
        packageVersion: '1.0.0',
        runtime: { package: '@openelement/element', version: compiled },
        components: [row],
      };
      for (const consumer of candidates) {
        const satisfies = satisfiesVersionRange(consumer, peerRange);
        let accepted = true;
        try {
          readComponentManifest(manifest, {
            packageName: '@acme/kit',
            packageVersion: '1.0.0',
            runtimeVersion: consumer,
          });
        } catch {
          accepted = false;
        }
        expect(accepted, `compiled ${compiled}, consumer ${consumer}`).toBe(satisfies);
      }
    }
  });
});

describe('generated component package: zero protocol/compiler references', () => {
  test('staged .js, .d.ts, package.json (and every other staged file) never name protocol or compiler', () => {
    const files = withFile(
      defaultLibraryFiles(),
      'src/leaf.tsx',
      "import './leaf.css';\n" +
        "import type { TrustedHtml } from '@openelement/element';\n\n" +
        'export interface LeafProps {\n  readonly label: string;\n  readonly html?: TrustedHtml;\n}\n\n' +
        'export function Leaf(props: LeafProps) {\n' +
        "  return <p class='leaf'>{props.label}{props.html}</p>;\n" +
        '}\n',
    );
    const library = createLibrary(files);
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });

    // Every staged file is clean (including CSS, manifest and package.json).
    expect(built.files.length).toBeGreaterThan(0);
    for (const file of built.files) {
      const text = readStaged(built.packageRoot, file);
      expect(text, file).not.toContain('@openelement/protocol');
      expect(text, file).not.toContain('@openelement/compiler');
    }
    // Specific shape assertions on the publish artifacts.
    const pkgOnDisk = JSON.parse(readStaged(built.packageRoot, 'package.json')) as Record<
      string,
      unknown
    >;
    expect(pkgOnDisk).toEqual(built.packageJson);
    expect(pkgOnDisk['peerDependencies']).toEqual({
      '@openelement/element': runtimeVersionRange(elementVersion()),
    });
    expect(pkgOnDisk['dependencies']).toEqual({ 'acme-shared': '^1.0.0' });

    const manifestDts = readStaged(built.packageRoot, 'dist/manifest.d.ts');
    expect(manifestDts).toBe(
      "import type { ComponentManifest } from '@openelement/element/package';\n\n" +
        'export declare const componentManifest: ComponentManifest;\n',
    );
    const manifestJs = readStaged(built.packageRoot, 'dist/manifest.js');
    expect(
      manifestJs.startsWith('// <generated by OpenElement component build; do not edit>\n'),
    ).toBe(true);
    expect(manifestJs).not.toContain('import ');

    // User imports of `@openelement/element` public values/types remain and
    // are the ONLY `@openelement/*` references allowed to survive in code/d.ts.
    const leafJs = readStaged(built.packageRoot, 'dist/leaf.js');
    expect(leafJs).toContain('@openelement/element');
    const leafDts = readStaged(built.packageRoot, 'dist/leaf.d.ts');
    expect(leafDts).toContain('@openelement/element');

    // `manifest.runtime.version` is still the exact compiled-against fact while
    // peerDependencies is the compatible range derived from it.
    const manifestTypeCheck: PublicComponentManifest = built.componentManifest;
    expect(manifestTypeCheck.runtime.version).toBe(elementVersion());
    expect(built.componentManifest.runtime).toEqual({
      package: '@openelement/element',
      version: elementVersion(),
    });

    // Exports/files/sideEffects and staged guard remain self-consistent.
    expect(built.packageJson['files']).toEqual(['dist', 'styles']);
    expect(built.packageJson['sideEffects']).toEqual(['**/*.css']);
    expect(() =>
      validateStagedPackage({
        root: library.root,
        stagedRoot: built.packageRoot,
        packageJson: built.packageJson,
        manifest: built.componentManifest,
        runtimeVersion: elementVersion(),
        modules: publishedModules(built),
        files: built.files,
        rootMetadataFiles: [],
      }),
    ).not.toThrow();
  });

  test('consumer with a later beta runtime version passes the staged guard self-check', () => {
    const library = createLibrary(defaultLibraryFiles());
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
    // Simulate a consumer resolving `1.0.0-beta.4` when compiled against a beta
    // runtime (compute range from a beta version for the check input).
    const range = runtimeVersionRange('1.0.0-beta.3');
    expect(satisfiesVersionRange('1.0.0-beta.4', range)).toBe(true);
    const betaManifest = {
      ...built.componentManifest,
      runtime: { package: '@openelement/element' as const, version: '1.0.0-beta.3' },
    };
    expect(() =>
      validateStagedPackage({
        root: library.root,
        stagedRoot: built.packageRoot,
        packageJson: built.packageJson,
        manifest: betaManifest,
        runtimeVersion: '1.0.0-beta.4',
        modules: publishedModules(built),
        files: built.files,
        rootMetadataFiles: [],
      }),
    ).not.toThrow();
  });
});

describe('protocol/compiler imports and leakage fail closed', () => {
  function filesWithLeafImport(specifier: string): LibraryFile[] {
    const base = withFile(
      defaultLibraryFiles(),
      'package.json',
      JSON.stringify({
        name: '@acme/leaf-kit',
        version: '1.0.0',
        type: 'module',
        exports: { './leaf': './src/leaf.tsx' },
      }),
    );
    return withFile(
      base,
      'src/leaf.tsx',
      `import type { Marker } from '${specifier}';\n` +
        'export interface LeafProps {\n  readonly label: string;\n}\n' +
        'export function Leaf(props: LeafProps) {\n' +
        "  return <p class='leaf'>{props.label}</p>;\n" +
        '}\n' +
        'export type Ref = Marker;\n',
    );
  }

  test.each([
    '@openelement/protocol/manifest',
    '@openelement/protocol',
    '@openelement/compiler',
    '@openelement/compiler/package',
  ])('undeclared bare import of %s is DEPENDENCY_UNDECLARED (not a managed peer)', (specifier) => {
    const library = createLibrary(filesWithLeafImport(specifier));
    const outDir = library.outDir();
    expectBuildError(
      () => buildComponentPackage({ root: library.root, outDir }),
      CODES.DEPENDENCY_UNDECLARED,
    );
    expect(() => readStaged(outDir, 'package.json')).toThrow();
  });

  test('even a source-declared protocol dependency cannot leak into the published package.json', () => {
    const files = withFile(
      defaultLibraryFiles(),
      'package.json',
      JSON.stringify({
        name: '@acme/leaf-kit',
        version: '1.0.0',
        type: 'module',
        exports: { './leaf': './src/leaf.tsx' },
        dependencies: { '@openelement/protocol': '1.0.0-beta.3' },
      }),
    );
    const library = createLibrary(files);
    const outDir = library.outDir();
    expectBuildError(
      () => buildComponentPackage({ root: library.root, outDir }),
      CODES.STAGING_INVALID,
    );
    expectBuildError(
      () =>
        assemblePublishedPackageJson({
          source: { name: '@acme/leaf-kit', version: '1.0.0' },
          modules: [],
          sheets: [],
          runtimeVersion: '1.0.0-beta.3',
          dependencies: { '@openelement/compiler': '1.0.0-beta.3' },
        }),
      CODES.STAGING_INVALID,
    );
  });

  test('validateStagedPackage refuses tampered staged .d.ts/.js or package.json naming protocol/compiler', () => {
    const library = createLibrary(defaultLibraryFiles());
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
    const runGuard = (packageJson: Readonly<Record<string, unknown>>): void =>
      validateStagedPackage({
        root: library.root,
        stagedRoot: built.packageRoot,
        packageJson,
        manifest: built.componentManifest,
        runtimeVersion: elementVersion(),
        modules: publishedModules(built),
        files: built.files,
        rootMetadataFiles: [],
      });

    expectBuildError(
      () =>
        runGuard({
          ...built.packageJson,
          dependencies: { '@openelement/protocol': '^1.0.0' },
        }),
      CODES.STAGING_INVALID,
    );

    const dtsPath = join(built.packageRoot, 'dist', 'leaf.d.ts');
    const originalDts = readFileSync(dtsPath, 'utf8');
    try {
      writeFileSync(
        dtsPath,
        `${originalDts}\nimport type { C } from '@openelement/protocol/manifest';\n`,
        'utf8',
      );
      expectBuildError(() => runGuard(built.packageJson), CODES.STAGING_INVALID);
    } finally {
      writeFileSync(dtsPath, originalDts, 'utf8');
    }

    const jsPath = join(built.packageRoot, 'dist', 'badge.js');
    const originalJs = readFileSync(jsPath, 'utf8');
    try {
      writeFileSync(jsPath, `${originalJs}\nexport * from '@openelement/compiler';\n`, 'utf8');
      expectBuildError(() => runGuard(built.packageJson), CODES.STAGING_INVALID);
    } finally {
      writeFileSync(jsPath, originalJs, 'utf8');
    }

    // Clean bytes pass again after restoring files (no collateral damage).
    expect(() => runGuard(built.packageJson)).not.toThrow();
  });
});

describe('src/vite.ts standalone `element(options?)` entry (spec 05)', () => {
  test('element() works with zero arguments and with options, returning the standalone plugin', () => {
    // Type-shape check (enforced when tests are type-checked, plus runtime below):
    // `options` is optional in the exported function type.
    const typed: (options?: CompiledElementPluginOptions) => ReturnType<typeof element> = element;
    const zeroArg = typed();
    const withOpts = element({ workspaceRoot: REPO_ROOT });
    for (const plugin of [zeroArg, withOpts]) {
      expect(plugin).toBeDefined();
      expect(plugin.name).toBe('open:compiled-element');
      expect((plugin as { enforce?: string }).enforce).toBe('pre');
    }
  });

  test('plugin.ts transitive import closure has no @openelement/router or SSG/deployment modules', () => {
    const entry = fileURLToPath(new URL('../../src/vite.ts', import.meta.url));
    const seen = new Set<string>();
    const queue: string[] = [entry];
    const externalSpecifiers = new Set<string>();
    while (queue.length > 0) {
      const file = queue.pop()!;
      if (seen.has(file)) continue;
      seen.add(file);
      const text = readFileSync(file, 'utf8');
      const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
      for (const statement of source.statements) {
        if (
          (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) &&
          statement.moduleSpecifier !== undefined &&
          ts.isStringLiteral(statement.moduleSpecifier)
        ) {
          const specifier = statement.moduleSpecifier.text;
          if (specifier.startsWith('.')) {
            const resolved = resolve(dirname(file), specifier);
            queue.push(resolved);
          } else {
            externalSpecifiers.add(specifier);
          }
        }
      }
    }
    expect(seen.size).toBeGreaterThan(50);
    expect([...seen].some((file) => file.endsWith('/internal/compiler/plugin.ts'))).toBe(true);
    expect([...seen].filter((file) => file.includes('packages/router'))).toEqual([]);
    expect([...seen].filter((file) => /(?:^|\/)(?:ssg|deployment)(?:\/|\.)/i.test(file))).toEqual(
      [],
    );
    const routerSpecifiers = [...externalSpecifiers].filter(
      (specifier) =>
        specifier === '@openelement/router' || specifier.startsWith('@openelement/router/'),
    );
    expect(routerSpecifiers).toEqual([]);
  });
});
