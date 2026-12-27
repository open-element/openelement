import { existsSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { buildComponentPackage } from '../../src/package.ts';
import {
  COMPONENT_PACKAGE_BUILD_DIAGNOSTIC,
  type ComponentPackageBuildDiagnosticCode,
} from '../../src/package.ts';
import { analyzeGeneratedComponentModule } from '../../src/internal/compiler/semantic-ir/generated-element/component-modules.ts';
import { compileGeneratedRecipeModuleIfAdmitted } from '../../src/internal/compiler/semantic-ir/generated-element/recipe-module.ts';
import {
  assembleComponentManifest,
  validateStagedPackage,
  type PublishedModule,
} from '../../src/internal/compiler/component-package-build/publish-manifest.ts';
import { runtimeVersionRange } from '../../src/internal/compiler/semantic-ir/generated-element/component-package-manifest.ts';
import {
  MANAGED_PEER_PACKAGES,
  managedPeerDependencies,
} from '../../src/internal/compiler/component-package-build/managed-peers.ts';
import {
  cleanupLibraries,
  createLibrary,
  defaultLibraryFiles,
  expectBuildError,
  readStaged,
  REPO_ROOT,
  stagedExists,
  withFile,
  type LibraryFile,
} from './testlib.ts';

const CODES = COMPONENT_PACKAGE_BUILD_DIAGNOSTIC;

function elementVersion(): string {
  const parsed: unknown = JSON.parse(
    readFileSync(join(REPO_ROOT, 'packages/element/package.json'), 'utf8'),
  );
  return (parsed as { version: string }).version;
}

/** The published module list the staged-tree guard needs (reconstructed from the result). */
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

afterAll(() => cleanupLibraries());

describe('buildComponentPackage — emitted package', () => {
  test('T1 stages the documented component-package tree', () => {
    const library = createLibrary(defaultLibraryFiles());
    const outDir = library.outDir();
    const built = buildComponentPackage({ root: library.root, outDir });
    expect(built.packageRoot).toBe(outDir);
    expect(built.files).toEqual([
      'dist/badge.d.ts',
      'dist/badge.js',
      'dist/leaf.d.ts',
      'dist/leaf.js',
      'dist/manifest.d.ts',
      'dist/manifest.js',
      'package.json',
      'styles/badge.css',
      'styles/leaf.css',
    ]);
    for (const file of built.files) expect(stagedExists(outDir, file)).toBe(true);
    expect(built.modules.map((module) => module.subpath)).toEqual(['./badge', './leaf']);
    expect(built.modules.map((module) => module.components.map((c) => c.name))).toEqual([
      ['Badge'],
      ['Leaf'],
    ]);
  });

  test('T2 ships the recipe lane bytes verbatim (one trailing newline only)', () => {
    const library = createLibrary(defaultLibraryFiles());
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
    for (const module of built.modules) {
      const sourceFile = module.sourceFile;
      const sourceText = readFileSync(join(library.root, sourceFile), 'utf8');
      const analysis = analyzeGeneratedComponentModule(sourceText, sourceFile);
      expect(analysis).not.toBeNull();
      const compiled = compileGeneratedRecipeModuleIfAdmitted(sourceText, sourceFile, {
        recipeModule: { components: analysis!.components },
      });
      expect(compiled).not.toBeNull();
      const stem = module.subpath === '.' ? 'index' : module.subpath.slice(2);
      expect(readStaged(built.packageRoot, `dist/${stem}.js`)).toBe(`${compiled!.code}\n`);
    }
  });

  test('keeps the ABI v1 named entries sorted independent of source order and local aliases', () => {
    const leaf = `export function B(props: { label: string }) { return <b>{props.label}</b>; }
export function A(props: { label: string }) { return <i>{props.label}</i>; }
export { A as Alias };
export default A;
`;
    const library = createLibrary(withFile(defaultLibraryFiles(), 'src/leaf.tsx', leaf));
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
    const staged = readStaged(built.packageRoot, 'dist/leaf.js');
    const names = built.componentManifest.components
      .filter((row) => row.module.endsWith('/leaf'))
      .map((row) => row.export);
    expect(names).toEqual(['A', 'B']);
    expect(staged.indexOf('const __oe_component_A')).toBeLessThan(
      staged.indexOf('const __oe_component_B'),
    );
    expect(staged).not.toContain('__oe_component_Alias');
    expect(staged).not.toContain('__oe_component_default');
  });

  test('T3 rows are generated from the compiler facts, never re-derived', () => {
    const library = createLibrary(defaultLibraryFiles());
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
    const rows = built.componentManifest.components;
    expect(rows.map((row) => `${row.module}#${row.export}`)).toEqual([
      '@acme/leaf-kit/badge#Badge',
      '@acme/leaf-kit/leaf#Leaf',
    ]);
    for (const module of built.modules) {
      const sourceText = readFileSync(join(library.root, module.sourceFile), 'utf8');
      const analysis = analyzeGeneratedComponentModule(sourceText, module.sourceFile);
      const compiled = compileGeneratedRecipeModuleIfAdmitted(sourceText, module.sourceFile, {
        recipeModule: { components: analysis!.components },
      });
      const specifier =
        module.subpath === '.' ? '@acme/leaf-kit' : `@acme/leaf-kit/${module.subpath.slice(2)}`;
      for (const admitted of compiled!.components) {
        const row = rows.find(
          (candidate) => candidate.module === specifier && candidate.export === admitted.name,
        );
        expect(row).toBeDefined();
        expect(row!.entry).toBe(admitted.entryName);
        expect(row!.phases).toEqual(['mount', 'claim', 'ssr']);
        expect(row!.source).toBe(`${module.sourceFile}#${admitted.name}`);
        expect(row!.classCandidates).toEqual(compiled!.classCandidates);
      }
    }
  });

  test('T4 the staged artifacts pass the shipped frozen-entry witness', () => {
    const library = createLibrary(defaultLibraryFiles());
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
    const modules = publishedModules(built);
    expect(() =>
      validateStagedPackage({
        root: library.root,
        stagedRoot: built.packageRoot,
        packageJson: built.packageJson,
        manifest: built.componentManifest,
        runtimeVersion: elementVersion(),
        modules,
        files: built.files,
        rootMetadataFiles: [],
      }),
    ).not.toThrow();
    // Pin the generated manifest module formatting the C3 text mutators rely on.
    const manifestJs = readStaged(built.packageRoot, 'dist/manifest.js');
    expect(manifestJs).toContain('export const componentManifest = {\n  "schemaVersion": 1,');
    expect(manifestJs).toContain(
      '"phases": [\n        "mount",\n        "claim",\n        "ssr"\n      ],',
    );
    expect(manifestJs).toContain('"classCandidates": [\n        "leaf"\n      ]');
    expect(manifestJs).toContain('"entry": "__oe_component_Leaf"');
    // The runtime pin is the exact installed element version.
    expect(built.componentManifest.runtime).toEqual({
      package: '@openelement/element',
      version: elementVersion(),
    });
  });

  test('T5 declares and copies authored sheets byte-for-byte', () => {
    const files = defaultLibraryFiles();
    const library = createLibrary(files);
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
    const leaf = built.componentManifest.components.find((row) => row.export === 'Leaf')!;
    expect(leaf.styles).toEqual(['./styles/leaf.css']);
    expect(readStaged(built.packageRoot, 'styles/leaf.css')).toBe(
      files.find((file) => file.path === 'src/leaf.css')!.content,
    );
    const exportsMap = built.packageJson['exports'] as Record<string, unknown>;
    expect(exportsMap['./leaf.css']).toBe('./styles/leaf.css');
    expect(exportsMap['./styles/leaf.css']).toBe('./styles/leaf.css');
    expect(built.packageJson['sideEffects']).toEqual(['**/*.css']);
  });

  test('T6 emits declaration files, no authored `.css` import survives', () => {
    const library = createLibrary(defaultLibraryFiles());
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
    const leaf = readStaged(built.packageRoot, 'dist/leaf.d.ts');
    expect(leaf).toContain('export interface LeafProps');
    expect(leaf).toContain('export declare function Leaf');
    expect(leaf).not.toContain('.css');
    expect(readStaged(built.packageRoot, 'dist/badge.d.ts')).toContain(
      'export declare function Badge',
    );
    expect(readStaged(built.packageRoot, 'dist/manifest.d.ts')).toContain(
      "import type { ComponentManifest } from '@openelement/element/package';",
    );
  });

  test('T7 generates a publishable package.json from source identity + facts', () => {
    const library = createLibrary(defaultLibraryFiles());
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
    const pkg = built.packageJson;
    expect(pkg['name']).toBe('@acme/leaf-kit');
    expect(pkg['version']).toBe('1.0.0');
    expect(pkg['private']).toBeUndefined();
    expect(pkg['scripts']).toBeUndefined();
    expect(pkg['devDependencies']).toBeUndefined();
    expect(pkg['type']).toBe('module');
    expect(pkg['files']).toEqual(['dist', 'styles']);
    expect(pkg['dependencies']).toEqual({ 'acme-shared': '^1.0.0' });
    const peers = pkg['peerDependencies'] as Record<string, string>;
    expect(Object.keys(peers)).toEqual(['@openelement/element']);
    expect(peers['@openelement/element']).toBe(runtimeVersionRange(elementVersion()));
    expect(peers).not.toHaveProperty('@openelement/protocol');
    expect(pkg['dependencies']).not.toHaveProperty('@openelement/element');
    expect(pkg['dependencies']).not.toHaveProperty('@openelement/protocol');
    expect(pkg['dependencies']).not.toHaveProperty('@openelement/compiler');
    const exportsMap = pkg['exports'] as Record<string, unknown>;
    expect(exportsMap['./leaf']).toEqual({
      types: './dist/leaf.d.ts',
      default: './dist/leaf.js',
    });
    expect(exportsMap['./manifest']).toEqual({
      types: './dist/manifest.d.ts',
      default: './dist/manifest.js',
    });
    for (const entry of Object.values(exportsMap)) {
      const targets = typeof entry === 'string' ? [entry] : Object.values(entry as object);
      for (const target of targets) {
        expect(typeof target).toBe('string');
        expect(stagedExists(built.packageRoot, (target as string).replace(/^\.\//, ''))).toBe(true);
      }
    }
  });

  test('T7b the generated peerDependencies block derives its keys from the ONE managed-peer set (S3-10)', () => {
    // peerDependencies side of the ONE-set contract. A hand-written second list
    // drifted: the import rule admitted a peer the generated manifest did not
    // declare (or the reverse). The generated block derives its KEYS from the
    // constant and its RANGES from `runtimeVersionRange` — the import-rule side
    // is pinned behaviourally by T7c and structurally by managed-peers-owner.test.ts.
    expect([...MANAGED_PEER_PACKAGES]).toEqual(['@openelement/element']);
    expect(
      managedPeerDependencies({
        '@openelement/element': '1.2.3',
      }),
    ).toEqual({ '@openelement/element': '>=1.2.3 <2.0.0' });
    expect(
      managedPeerDependencies({
        '@openelement/element': '1.0.0-beta.3',
      }),
    ).toEqual({ '@openelement/element': '>=1.0.0-beta.3 <1.0.0' });
    const library = createLibrary(defaultLibraryFiles());
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
    const peers = built.packageJson['peerDependencies'] as Record<string, string>;
    expect(Object.keys(peers).sort()).toEqual([...MANAGED_PEER_PACKAGES].sort());
  });

  test('T7c the import rule admits a managed peer without a source dependency declaration (S3-10)', () => {
    // import-rule side of the ONE-set contract: validateModuleImports consults
    // MANAGED_PEER_PACKAGES, so a bare import of a managed peer is legal even
    // though the authored package.json never declares it (the generated
    // package declares it as a peer range). The type-only form is the shape the recipe
    // lane can compile (value imports of non-component helpers are outside the
    // B2 slice), and it exercises the same bare-specifier admission branch.
    const managed = withFile(
      defaultLibraryFiles(),
      'src/leaf.tsx',
      "import './leaf.css';\nimport type { TrustedHtml } from '@openelement/element';\n\n" +
        'export interface LeafProps {\n  readonly label: string;\n}\n\n' +
        'export function Leaf(props: LeafProps) {\n' +
        "  return <p class='leaf'>{props.label}{null as unknown as TrustedHtml}</p>;\n}\n",
    );
    const managedLibrary = createLibrary(managed);
    const built = buildComponentPackage({
      root: managedLibrary.root,
      outDir: managedLibrary.outDir(),
    });
    expect(
      (built.packageJson['dependencies'] as Record<string, string> | undefined) ?? {},
    ).not.toHaveProperty('@openelement/element');
    expect(
      Object.keys(built.packageJson['peerDependencies'] as Record<string, string>).sort(),
    ).toEqual([...MANAGED_PEER_PACKAGES].sort());

    // Control: the SAME bare-import shape with a non-managed package is still
    // refused — the exemption is the managed set, not bare imports in general.
    const unmanaged = withFile(
      defaultLibraryFiles(),
      'src/leaf.tsx',
      "import './leaf.css';\nimport type { Helper } from 'unknown-pkg';\n\n" +
        'export interface LeafProps {\n  readonly label: string;\n}\n\n' +
        'export function Leaf(props: LeafProps) {\n' +
        "  return <p class='leaf'>{props.label as unknown as Helper as string}</p>;\n}\n",
    );
    const unmanagedLibrary = createLibrary(unmanaged);
    const unmanagedOutDir = unmanagedLibrary.outDir();
    expectBuildError(
      () => buildComponentPackage({ root: unmanagedLibrary.root, outDir: unmanagedOutDir }),
      CODES.DEPENDENCY_UNDECLARED,
    );
  });

  test('T8 staged-tree guards refuse machine paths, stale entries and raw TypeScript', () => {
    const library = createLibrary(defaultLibraryFiles());
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
    const modules = publishedModules(built);
    expect(
      built.files.some(
        (file) => (file.endsWith('.ts') || file.endsWith('.tsx')) && !file.endsWith('.d.ts'),
      ),
    ).toBe(false);
    expect(JSON.stringify(built.packageJson)).not.toContain(library.root);
    expect(JSON.stringify(built.componentManifest)).not.toContain(library.root);
    const guarded =
      (manifest: typeof built.componentManifest): (() => unknown) =>
      () =>
        validateStagedPackage({
          root: library.root,
          stagedRoot: built.packageRoot,
          packageJson: built.packageJson,
          manifest,
          runtimeVersion: elementVersion(),
          modules,
          files: built.files,
          rootMetadataFiles: [],
        });
    const machinePath = {
      ...built.componentManifest,
      components: built.componentManifest.components.map((row, index) =>
        index === 0 ? { ...row, source: '/machine/absolute/leaf.tsx' } : row,
      ),
    };
    expectBuildError(guarded(machinePath), CODES.STAGING_INVALID);
    const backslash = {
      ...built.componentManifest,
      components: built.componentManifest.components.map((row, index) =>
        index === 0 ? { ...row, source: 'src\\leaf.tsx' } : row,
      ),
    };
    expectBuildError(guarded(backslash), CODES.STAGING_INVALID);
    const staleEntry = {
      ...built.componentManifest,
      components: built.componentManifest.components.map((row, index) =>
        index === 0 ? { ...row, entry: '__oe_component_Other' } : row,
      ),
    };
    expectBuildError(guarded(staleEntry), CODES.MANIFEST_REJECTED);
  });

  test('T10 supports multiple components in one module (one row per component)', () => {
    const files = [
      {
        path: 'package.json',
        content: JSON.stringify({
          name: '@acme/pair-kit',
          version: '1.0.0',
          type: 'module',
          exports: { './pair': './src/pair.tsx' },
        }),
      },
      {
        path: 'src/pair.tsx',
        content:
          "import './pair.css';\n\nexport interface PairProps {\n  readonly label: string;\n}\n\n" +
          'export function PairA(props: PairProps) {\n' +
          "  return <span class='pair'>{props.label}</span>;\n}\n\n" +
          'export function PairB(props: PairProps) {\n' +
          "  return <b class='pair'>{props.label}</b>;\n}\n",
      },
      { path: 'src/pair.css', content: '.pair {\n  color: #abcdef;\n}\n' },
    ];
    const library = createLibrary(files);
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
    const rows = built.componentManifest.components;
    expect(rows).toHaveLength(2);
    expect(rows.map((row) => row.export)).toEqual(['PairA', 'PairB']);
    expect(new Set(rows.map((row) => row.module))).toEqual(new Set(['@acme/pair-kit/pair']));
    expect(rows[0]!.styles).toEqual(['./styles/pair.css']);
    expect(rows[0]!.classCandidates).toEqual(rows[1]!.classCandidates);
    expect(built.modules[0]!.components).toEqual([
      { name: 'PairA', entryName: '__oe_component_PairA' },
      { name: 'PairB', entryName: '__oe_component_PairB' },
    ]);
  });

  test('T11 supports the package root entry (`"."` -> ./src/index.tsx)', () => {
    const files = [
      {
        path: 'package.json',
        content: JSON.stringify({
          name: '@acme/root-kit',
          version: '1.0.0',
          type: 'module',
          exports: { '.': './src/index.tsx' },
        }),
      },
      {
        path: 'src/index.tsx',
        content:
          "import './index.css';\n\nexport function Root(props: { readonly label: string }) {\n" +
          "  return <p class='root'>{props.label}</p>;\n}\n",
      },
      { path: 'src/index.css', content: '.root {\n  color: #111111;\n}\n' },
    ];
    const library = createLibrary(files);
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
    expect(built.files).toContain('dist/index.js');
    expect(built.files).toContain('dist/index.d.ts');
    const row = built.componentManifest.components[0]!;
    expect(row.module).toBe('@acme/root-kit');
    expect(row.styles).toEqual(['./styles/index.css']);
    expect((built.packageJson['exports'] as Record<string, unknown>)['.']).toEqual({
      types: './dist/index.d.ts',
      default: './dist/index.js',
    });
  });

  test('T12 copies npm root metadata files verbatim', () => {
    const files = [
      ...defaultLibraryFiles(),
      { path: 'README.md', content: '# leaf-kit\n' },
      { path: 'LICENSE', content: 'MIT\n' },
    ];
    const library = createLibrary(files);
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
    expect(built.files.slice(0, 2)).toEqual(['LICENSE', 'README.md']);
    expect(readStaged(built.packageRoot, 'README.md')).toBe('# leaf-kit\n');
    expect(readStaged(built.packageRoot, 'LICENSE')).toBe('MIT\n');
  });

  test('T9 two builds of the same tree are byte-identical', () => {
    const library = createLibrary(defaultLibraryFiles());
    const first = buildComponentPackage({ root: library.root, outDir: library.outDir('first') });
    const second = buildComponentPackage({ root: library.root, outDir: library.outDir('second') });
    expect(second.files).toEqual(first.files);
    for (const file of first.files) {
      expect(readStaged(second.packageRoot, file)).toBe(readStaged(first.packageRoot, file));
    }
    expect(second.componentManifest).toEqual(first.componentManifest);
    expect(second.packageJson).toEqual(first.packageJson);
  });
});

describe('buildComponentPackage — fail-closed inputs', () => {
  /** Build a single-leaf library from the default files with one file replaced. */
  function leafOnly(files: LibraryFile[]): LibraryFile[] {
    return files
      .filter((file) => file.path !== 'src/badge.tsx' && file.path !== 'src/badge.css')
      .map((file) =>
        file.path === 'package.json'
          ? {
              path: 'package.json',
              content: JSON.stringify(
                {
                  name: '@acme/leaf-kit',
                  version: '1.0.0',
                  type: 'module',
                  exports: { './leaf': './src/leaf.tsx' },
                },
                null,
                2,
              ),
            }
          : file,
      );
  }

  function expectNoPartialOutput(outDir: string): void {
    expect(existsSync(outDir)).toBe(false);
  }

  test('source manifest: non-.tsx export target', () => {
    const files = withFile(
      defaultLibraryFiles(),
      'package.json',
      JSON.stringify({
        name: '@acme/leaf-kit',
        version: '1.0.0',
        type: 'module',
        exports: { './leaf': './src/leaf.js' },
      }),
    );
    const library = createLibrary(files);
    const outDir = library.outDir();
    expectBuildError(
      () => buildComponentPackage({ root: library.root, outDir }),
      CODES.SOURCE_MANIFEST_INVALID,
    );
    expectNoPartialOutput(outDir);
  });

  test('source manifest: stem mismatch', () => {
    const files = withFile(
      defaultLibraryFiles(),
      'package.json',
      JSON.stringify({
        name: '@acme/leaf-kit',
        version: '1.0.0',
        type: 'module',
        exports: { './leaf': './src/other.tsx' },
      }),
    );
    const library = createLibrary(files);
    expectBuildError(
      () => buildComponentPackage({ root: library.root, outDir: library.outDir() }),
      CODES.SOURCE_MANIFEST_INVALID,
    );
  });

  test('source manifest: the protocol ./manifest export is reserved', () => {
    const files = [
      ...withFile(
        defaultLibraryFiles(),
        'package.json',
        JSON.stringify({
          name: '@acme/leaf-kit',
          version: '1.0.0',
          type: 'module',
          exports: {
            './leaf': './src/leaf.tsx',
            './manifest': './src/manifest.tsx',
          },
        }),
      ),
      {
        path: 'src/manifest.tsx',
        content:
          'export function Manifest(props: { readonly label: string }) {\n' +
          '  return <p>{props.label}</p>;\n}\n',
      },
    ];
    const library = createLibrary(files);
    const outDir = library.outDir();
    const error = expectBuildError(
      () => buildComponentPackage({ root: library.root, outDir }),
      CODES.SOURCE_MANIFEST_INVALID,
    );
    expect(error.message).toContain('"./manifest"');
    expect(error.message).toContain('reserved');
    expectNoPartialOutput(outDir);
  });

  test('MODULE_UNREADABLE: the exports target does not exist', () => {
    const files = defaultLibraryFiles().filter((file) => file.path !== 'src/leaf.tsx');
    const library = createLibrary(files);
    const outDir = library.outDir();
    expectBuildError(
      () => buildComponentPackage({ root: library.root, outDir }),
      CODES.MODULE_UNREADABLE,
    );
    expectNoPartialOutput(outDir);
  });

  test('MODULE_REFUSED: a source module that does not parse', () => {
    const files = withFile(
      leafOnly(defaultLibraryFiles()),
      'src/leaf.tsx',
      "import './leaf.css';\n\nconst = ;\n",
    );
    const library = createLibrary(files);
    expectBuildError(
      () => buildComponentPackage({ root: library.root, outDir: library.outDir() }),
      CODES.MODULE_REFUSED,
    );
  });

  test('a module with no exported function component keeps the lane diagnostic', () => {
    const files = withFile(
      leafOnly(defaultLibraryFiles()),
      'src/leaf.tsx',
      "import './leaf.css';\n\nexport const notAComponent = 1;\n",
    );
    const library = createLibrary(files);
    try {
      buildComponentPackage({ root: library.root, outDir: library.outDir() });
      throw new Error('expected the compiler lane to refuse the module');
    } catch (error) {
      expect((error as { name?: string }).name).toBe('CompiledElementError');
      const diagnostics = (error as { diagnostics?: ReadonlyArray<{ code: string }> }).diagnostics;
      expect(diagnostics?.map((diagnostic) => diagnostic.code)).toContain('OEC9040');
    }
  });

  test('a recipe-lane refusal reaches the caller unchanged (coded OEIR diagnostic)', () => {
    const files = withFile(
      leafOnly(defaultLibraryFiles()),
      'src/leaf.tsx',
      "import './leaf.css';\n\nexport function Leaf(props) {\n  return <p>{props.children}</p>;\n}\n",
    );
    const library = createLibrary(files);
    try {
      buildComponentPackage({ root: library.root, outDir: library.outDir() });
      throw new Error('expected the recipe lane to refuse the component');
    } catch (error) {
      const name = (error as { name?: string }).name;
      expect(name).toBe('CompiledElementError');
      const diagnostics = (error as { diagnostics?: ReadonlyArray<{ code: string }> }).diagnostics;
      expect(diagnostics?.some((diagnostic) => diagnostic.code.startsWith('OEIR_'))).toBe(true);
    }
  });

  test('RUNTIME_IMPORT_UNSUPPORTED: a relative value import', () => {
    const files = [
      ...leafOnly(defaultLibraryFiles()),
      {
        path: 'src/helper.ts',
        content: 'export const suffix = "!";\n',
      },
      {
        path: 'src/leaf.tsx',
        content:
          "import './leaf.css';\nimport { suffix } from './helper.ts';\n\n" +
          'export function Leaf(props: { readonly label: string }) {\n' +
          "  return <p class='leaf'>{props.label + suffix}</p>;\n}\n",
      },
    ];
    const library = createLibrary(files);
    const outDir = library.outDir();
    expectBuildError(
      () => buildComponentPackage({ root: library.root, outDir }),
      CODES.RUNTIME_IMPORT_UNSUPPORTED,
    );
    expectNoPartialOutput(outDir);
  });

  test('DEPENDENCY_UNDECLARED: a bare import the source manifest does not declare', () => {
    const files = withFile(
      leafOnly(defaultLibraryFiles()),
      'src/leaf.tsx',
      "import './leaf.css';\nimport { helper } from 'unknown-pkg';\n\n" +
        'export function Leaf(props: { readonly label: string }) {\n' +
        "  return <p class='leaf'>{helper(props.label)}</p>;\n}\n",
    );
    const library = createLibrary(files);
    expectBuildError(
      () => buildComponentPackage({ root: library.root, outDir: library.outDir() }),
      CODES.DEPENDENCY_UNDECLARED,
    );
  });

  test('STYLE_INVALID: missing sheet', () => {
    const files = defaultLibraryFiles().filter((file) => file.path !== 'src/leaf.css');
    const library = createLibrary(files);
    expectBuildError(
      () => buildComponentPackage({ root: library.root, outDir: library.outDir() }),
      CODES.STYLE_INVALID,
    );
  });

  test('STYLE_INVALID: binding CSS import', () => {
    const files = withFile(
      leafOnly(defaultLibraryFiles()),
      'src/leaf.tsx',
      "import sheet from './leaf.css';\n\nexport function Leaf(props: { readonly label: string }) {\n" +
        "  return <p class='leaf'>{props.label}{sheet as unknown as string}</p>;\n}\n",
    );
    const library = createLibrary(files);
    expectBuildError(
      () => buildComponentPackage({ root: library.root, outDir: library.outDir() }),
      CODES.STYLE_INVALID,
    );
  });

  test('STYLE_INVALID: a sheet that escapes src/', () => {
    const files = [
      ...leafOnly(defaultLibraryFiles()),
      { path: 'outside.css', content: '.outside { color: red; }\n' },
      {
        path: 'src/leaf.tsx',
        content:
          "import '../outside.css';\n\nexport function Leaf(props: { readonly label: string }) {\n" +
          "  return <p class='leaf'>{props.label}</p>;\n}\n",
      },
    ];
    const library = createLibrary(files);
    expectBuildError(
      () => buildComponentPackage({ root: library.root, outDir: library.outDir() }),
      CODES.STYLE_INVALID,
    );
  });

  test('DECLARATION_FAILED: the authored types do not typecheck', () => {
    const files = withFile(
      leafOnly(defaultLibraryFiles()),
      'src/leaf.tsx',
      "import './leaf.css';\n\nexport interface LeafProps {\n  readonly label: string;\n" +
        '  readonly missing: DoesNotExist;\n}\n\n' +
        'export function Leaf(props: LeafProps) {\n' +
        "  return <p class='leaf'>{props.label}</p>;\n}\n",
    );
    const library = createLibrary(files);
    const outDir = library.outDir();
    expectBuildError(
      () => buildComponentPackage({ root: library.root, outDir }),
      CODES.DECLARATION_FAILED,
    );
    expectNoPartialOutput(outDir);
  });

  test('STAGING_INVALID: outDir is the source root, contains it, or lives in src', () => {
    const container = createLibrary(
      defaultLibraryFiles().map((file) => ({ ...file, path: `..library/${file.path}` })),
    );
    const root = join(container.root, '..library');
    const src = join(root, 'src');
    for (const outDir of [root, container.root, src, join(src, 'dist-package')]) {
      expectBuildError(() => buildComponentPackage({ root, outDir }), CODES.STAGING_INVALID);
    }
    expect(existsSync(join(src, 'leaf.tsx'))).toBe(true);
    expectNoPartialOutput(join(src, 'dist-package'));
  });

  test('STAGING_INVALID: directory aliases cannot bypass the authored tree guard', () => {
    const container = createLibrary(
      defaultLibraryFiles().map((file) => ({ ...file, path: `parent/library/${file.path}` })),
    );
    const parent = join(container.root, 'parent');
    const root = join(parent, 'library');
    const src = join(root, 'src');
    const parentAlias = join(container.root, 'parent-alias');
    const srcAlias = join(container.root, 'src-alias');
    symlinkSync(parent, parentAlias, 'junction');
    symlinkSync(src, srcAlias, 'junction');
    symlinkSync(createLibrary([]).root, join(src, 'outside-link'), 'junction');
    for (const outDir of [
      parentAlias,
      join(parentAlias, 'library'),
      srcAlias,
      join(srcAlias, 'new', 'dist-package'),
      join(srcAlias, 'outside-link'),
    ]) {
      expectBuildError(() => buildComponentPackage({ root, outDir }), CODES.STAGING_INVALID);
    }
    expectBuildError(
      () => buildComponentPackage({ root: join(parentAlias, 'library'), outDir: parent }),
      CODES.STAGING_INVALID,
    );
    expect(existsSync(join(src, 'leaf.tsx'))).toBe(true);
    expectNoPartialOutput(join(src, 'new'));
  });

  test('STAGING_INVALID: outDir cannot contain an aliased authored src tree', () => {
    const files = defaultLibraryFiles();
    const library = createLibrary(files.filter((file) => !file.path.startsWith('src/')));
    const source = createLibrary(files.filter((file) => file.path.startsWith('src/')));
    symlinkSync(join(source.root, 'src'), join(library.root, 'src'), 'junction');
    expectBuildError(
      () => buildComponentPackage({ root: library.root, outDir: source.root }),
      CODES.STAGING_INVALID,
    );
    expect(stagedExists(source.root, 'src/leaf.tsx')).toBe(true);
  });

  test('STAGING_INVALID: an existing file cannot be replaced by a publish directory', () => {
    const library = createLibrary(defaultLibraryFiles());
    const outDir = join(library.root, 'package.json');
    const authoredManifest = readFileSync(outDir, 'utf8');
    expectBuildError(
      () => buildComponentPackage({ root: library.root, outDir }),
      CODES.STAGING_INVALID,
    );
    expect(readFileSync(outDir, 'utf8')).toBe(authoredManifest);
  });

  test('publishes through a safe directory alias to a new nested directory', () => {
    const library = createLibrary(defaultLibraryFiles());
    const container = createLibrary([]);
    const alias = join(library.root, 'output-alias');
    symlinkSync(container.root, alias, 'junction');
    const outDir = join(alias, 'new', 'dist-package');
    const built = buildComponentPackage({ root: library.root, outDir });
    expect(built.packageRoot).toBe(outDir);
    expect(stagedExists(join(container.root, 'new', 'dist-package'), 'dist/manifest.js')).toBe(
      true,
    );
  });

  test('replacing an output leaves an authored sibling with a former backup name intact', () => {
    const libraryName = `dist-package.old-${process.pid}`;
    const files = defaultLibraryFiles();
    const container = createLibrary([
      ...files.map((file) => ({ ...file, path: `${libraryName}/${file.path}` })),
      { path: 'dist-package/old.txt', content: 'previous output' },
    ]);
    const root = join(container.root, libraryName);
    const outDir = container.outDir();
    buildComponentPackage({ root, outDir });
    expect(stagedExists(outDir, 'dist/manifest.js')).toBe(true);
    expect(readStaged(root, 'package.json')).toBe(files[0]!.content);
    expect(stagedExists(outDir, 'old.txt')).toBe(false);
    expect(readdirSync(container.root).sort()).toEqual(['dist-package', libraryName]);
  });

  test('the producer diagnostic family is exported and namespaced', () => {
    const codes: ComponentPackageBuildDiagnosticCode[] = Object.values(CODES);
    expect(codes.length).toBeGreaterThanOrEqual(10);
    for (const code of codes) expect(code.startsWith('OE_COMPONENT_PACKAGE_BUILD_')).toBe(true);
  });
});

describe('validateStagedPackage — self-check against the shipped consumer validator', () => {
  test('rejects a document the consumer validator would reject', () => {
    const library = createLibrary(defaultLibraryFiles());
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
    const modules = publishedModules(built);
    // A document whose declared phases disagree with the frozen lane bytes is
    // rejected by the same `readComponentManifest` the consumer host calls.
    const wrongPhases = assembleComponentManifest({
      packageName: built.componentManifest.packageName,
      packageVersion: built.componentManifest.packageVersion,
      runtimeVersion: built.componentManifest.runtime.version,
      rows: built.componentManifest.components.map((row, index) =>
        index === 0 ? { ...row, phases: ['mount', 'ssr'] } : row,
      ),
    });
    expectBuildError(
      () =>
        validateStagedPackage({
          root: library.root,
          stagedRoot: built.packageRoot,
          packageJson: built.packageJson,
          manifest: wrongPhases,
          runtimeVersion: built.componentManifest.runtime.version,
          modules,
          files: built.files,
          rootMetadataFiles: [],
        }),
      CODES.MANIFEST_REJECTED,
    );
  });

  test('witnesses the module bytes on disk, not the recorded in-memory text', () => {
    const library = createLibrary(defaultLibraryFiles());
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
    const modules = publishedModules(built);
    const leaf = modules.find((module) => module.exportKey === './leaf')!;
    const tampered = readStaged(built.packageRoot, leaf.distModulePath).replace(
      '__oe_component_Leaf',
      '__oe_component_Tampered',
    );
    expect(tampered).toContain('__oe_component_Tampered');
    writeFileSync(join(built.packageRoot, ...leaf.distModulePath.split('/')), tampered, 'utf8');
    expectBuildError(
      () =>
        validateStagedPackage({
          root: library.root,
          stagedRoot: built.packageRoot,
          packageJson: built.packageJson,
          manifest: built.componentManifest,
          runtimeVersion: built.componentManifest.runtime.version,
          modules,
          files: built.files,
          rootMetadataFiles: [],
        }),
      CODES.MANIFEST_REJECTED,
    );
  });
});
