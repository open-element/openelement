import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, describe, expect, test } from 'vitest';
import { buildComponentPackage } from '../../src/package.ts';
import { COMPONENT_PACKAGE_BUILD_DIAGNOSTIC } from '../../src/package.ts';
import {
  stripCssSideEffectImports,
  validateDeclarationClosure,
  rewriteRelativeDeclarationSpecifiers,
  isVirtualCssShimPath,
} from '../../src/internal/compiler/component-package-build/declarations.ts';
import {
  cleanupLibraries,
  createLibrary,
  expectBuildError,
  readStaged,
  withFile,
  type LibraryFile,
} from './testlib.ts';

const CODES = COMPONENT_PACKAGE_BUILD_DIAGNOSTIC;

/** A one-component library with a type-only relative helper and an author tsconfig. */
function libraryWithTypeHelper(tsconfig: string): LibraryFile[] {
  return [
    {
      path: 'package.json',
      content: JSON.stringify({
        name: '@acme/leaf-kit',
        version: '1.0.0',
        type: 'module',
        exports: { './leaf': './src/leaf.tsx' },
      }),
    },
    { path: 'tsconfig.json', content: tsconfig },
    {
      path: 'src/shared/props.ts',
      content: 'export interface SharedProps {\n  readonly label: string;\n}\n',
    },
    {
      path: 'src/leaf.tsx',
      content:
        "import './leaf.css';\n" +
        "import type { SharedProps } from './shared/props.ts';\n" +
        '\n' +
        'export interface LeafProps extends SharedProps {}\n' +
        '\n' +
        'export function Leaf(props: LeafProps) {\n' +
        "  return <p class='leaf'>{props.label}</p>;\n" +
        '}\n',
    },
    { path: 'src/leaf.css', content: '.leaf {\n  color: #123456;\n}\n' },
  ];
}

const TSCONFIG = JSON.stringify({
  compilerOptions: {
    target: 'ES2022',
    module: 'ESNext',
    moduleResolution: 'bundler',
    jsx: 'react-jsx',
    jsxImportSource: '@openelement/element',
    lib: ['ES2023', 'DOM'],
    strict: true,
    skipLibCheck: true,
    noEmit: true,
    allowImportingTsExtensions: true,
    types: [],
  },
});

afterAll(() => cleanupLibraries());

describe('declaration emit', () => {
  test('emits the type-only helper closure and rewrites `.ts` specifiers to `.js`', () => {
    const library = createLibrary(libraryWithTypeHelper(TSCONFIG));
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
    expect(built.files).toContain('dist/shared/props.d.ts');
    const leaf = readStaged(built.packageRoot, 'dist/leaf.d.ts');
    expect(leaf).toContain("import type { SharedProps } from './shared/props.js';");
    expect(leaf).toContain('export interface LeafProps extends SharedProps {');
    expect(leaf).toContain('export declare function Leaf');
    expect(leaf).not.toContain('.css');
    expect(leaf).not.toContain('./shared/props.ts');
    expect(readStaged(built.packageRoot, 'dist/shared/props.d.ts')).toContain(
      'export interface SharedProps',
    );
  });

  test('refuses a helper declaration that would overwrite the published manifest', () => {
    const files = libraryWithTypeHelper(TSCONFIG).map((file) =>
      file.path === 'src/shared/props.ts'
        ? { ...file, path: 'src/manifest.ts' }
        : { ...file, content: file.content.replace('./shared/props.ts', './manifest.ts') },
    );
    const library = createLibrary(files);
    const previous = createLibrary([{ path: 'dist/manifest.d.ts', content: 'previous output' }]);
    const failure = expectBuildError(
      () => buildComponentPackage({ root: library.root, outDir: previous.root }),
      CODES.STAGING_INVALID,
    );
    expect(failure.file).toBe('dist/manifest.d.ts');
    expect(readStaged(previous.root, 'dist/manifest.d.ts')).toBe('previous output');
  });

  test('accepts an inline type-only relative import (`import { type X }`)', () => {
    const files = libraryWithTypeHelper(TSCONFIG).map((file) =>
      file.path === 'src/leaf.tsx'
        ? {
            ...file,
            content: file.content.replace(
              "import type { SharedProps } from './shared/props.ts';",
              "import { type SharedProps } from './shared/props.ts';",
            ),
          }
        : file,
    );
    const library = createLibrary(files);
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
    expect(readStaged(built.packageRoot, 'dist/leaf.d.ts')).toContain("from './shared/props.js'");
  });

  test('extends an author tsconfig include with the discovered modules', () => {
    const config = JSON.stringify({
      ...(JSON.parse(TSCONFIG) as Record<string, unknown>),
      include: [],
    });
    const library = createLibrary(libraryWithTypeHelper(config));
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
    expect(stagedExists(built.packageRoot, 'dist/leaf.d.ts')).toBe(true);
    expect(stagedExists(built.packageRoot, 'dist/shared/props.d.ts')).toBe(true);
  });

  test('honours an explicit tsconfig option', () => {
    const library = createLibrary(
      withFile(libraryWithTypeHelper(TSCONFIG), 'tsconfig.json', TSCONFIG),
    );
    const built = buildComponentPackage({
      root: library.root,
      outDir: library.outDir(),
      tsconfig: 'tsconfig.json',
    });
    expect(stagedExists(built.packageRoot, 'dist/leaf.d.ts')).toBe(true);
  });

  test('an unreadable tsconfig is a coded declaration failure', () => {
    const library = createLibrary(libraryWithTypeHelper(TSCONFIG));
    const outDir = library.outDir();
    expectBuildError(
      () =>
        buildComponentPackage({
          root: library.root,
          outDir,
          tsconfig: 'missing-tsconfig.json',
        }),
      CODES.DECLARATION_FAILED,
    );
    expect(existsSync(outDir)).toBe(false);
  });

  test('never writes declarations back into the authored tree', () => {
    const library = createLibrary(libraryWithTypeHelper(TSCONFIG));
    buildComponentPackage({ root: library.root, outDir: library.outDir() });
    expect(existsSync(join(library.root, 'src', 'leaf.d.ts'))).toBe(false);
    expect(existsSync(join(library.root, 'src', 'shared', 'props.d.ts'))).toBe(false);
  });

  test('synthesized defaults emit typed declarations without an author tsconfig', () => {
    const library = createLibrary(
      withFile(libraryWithTypeHelper(TSCONFIG), 'tsconfig.json', '').filter(
        (file) => file.path !== 'tsconfig.json',
      ),
    );
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
    expect(readStaged(built.packageRoot, 'dist/leaf.d.ts')).toContain('export interface LeafProps');
  });
});

describe('declaration text transforms', () => {
  test('strips authored CSS side-effect imports from emitted declarations', () => {
    expect(
      stripCssSideEffectImports("import './leaf.css';\nexport declare function Leaf(): void;\n"),
    ).toBe('export declare function Leaf(): void;\n');
    expect(
      stripCssSideEffectImports("import type { X } from './x.js';\nexport declare const x: X;\n"),
    ).toBe("import type { X } from './x.js';\nexport declare const x: X;\n");
  });

  test('rewrites relative `.ts`/`.tsx` specifiers in imports and import types', () => {
    const text =
      "import type { A } from './a.ts';\n" +
      "export type { B } from '../b.tsx';\n" +
      "export declare const c: import('./c.ts').C;\n" +
      "import type { D } from './d.js';\n";
    expect(rewriteRelativeDeclarationSpecifiers(text)).toBe(
      "import type { A } from './a.js';\n" +
        "export type { B } from '../b.js';\n" +
        "export declare const c: import('./c.js').C;\n" +
        "import type { D } from './d.js';\n",
    );
  });

  test('declaration closure preserves a parent-relative specifier inside dist', () => {
    expect(() =>
      validateDeclarationClosure([
        {
          distPath: 'dist/nested/leaf.d.ts',
          text: "import type { SharedProps } from '../shared/props.js';\nexport declare function Leaf(): void;\n",
        },
        { distPath: 'dist/shared/props.d.ts', text: 'export interface SharedProps {}\n' },
      ]),
    ).not.toThrow();
  });

  test('declaration closure refuses a relative import that escapes dist', () => {
    expectBuildError(
      () =>
        validateDeclarationClosure([
          {
            distPath: 'dist/leaf.d.ts',
            text: "import type { Outside } from '../outside.js';\nexport declare function Leaf(): void;\n",
          },
          // This decoy is where the old slice(2) resolution incorrectly looked.
          { distPath: 'dist/outside.d.ts', text: 'export interface Outside {}\n' },
        ]),
      CODES.DECLARATION_CLOSURE,
    );
  });

  test('declaration closure refuses a relative import with no shipped target', () => {
    try {
      validateDeclarationClosure([
        {
          distPath: 'dist/leaf.d.ts',
          text: "import type { Helper } from './missing.js';\nexport declare function Leaf(): void;\n",
        },
      ]);
      throw new Error('expected the declaration closure check to fail');
    } catch (error) {
      expect((error as { code?: string }).code).toBe(CODES.DECLARATION_CLOSURE);
    }
    expect(() =>
      validateDeclarationClosure([
        {
          distPath: 'dist/leaf.d.ts',
          text: "import type { Helper } from './helper.js';\nexport declare function Leaf(): void;\n",
        },
        { distPath: 'dist/helper.d.ts', text: 'export interface Helper {}\n' },
      ]),
    ).not.toThrow();
  });
});

function stagedExists(packageRoot: string, relativePath: string): boolean {
  return existsSync(join(packageRoot, ...relativePath.split('/')));
}

test('the virtual CSS shim path is recognised on win32 TS-normalised names', () => {
  const shim = join('D:\\a\\openelement', 'src', '__oe_package_css_shim.d.ts');
  // TS echoes root file names with forward slashes and/or different drive casing on Windows.
  expect(
    isVirtualCssShimPath('D:/a/openelement/src/__oe_package_css_shim.d.ts', shim, 'win32'),
  ).toBe(true);
  expect(
    isVirtualCssShimPath('d:/A/openelement/src/__oe_package_css_shim.d.ts', shim, 'win32'),
  ).toBe(true);
  expect(isVirtualCssShimPath(shim, shim, 'win32')).toBe(true);
  // A different file (including a different shim directory) is never served the shim text.
  expect(isVirtualCssShimPath('D:/a/openelement/src/other.d.ts', shim, 'win32')).toBe(false);
  expect(
    isVirtualCssShimPath('D:/a/openelement/lib/__oe_package_css_shim.d.ts', shim, 'win32'),
  ).toBe(false);
  // POSIX keeps exact comparison.
  expect(
    isVirtualCssShimPath(
      '/tmp/pkg/src/__oe_package_css_shim.d.ts',
      '/tmp/pkg/src/__oe_package_css_shim.d.ts',
      'linux',
    ),
  ).toBe(true);
  expect(
    isVirtualCssShimPath(
      '/tmp/pkg/src/OTHER.d.ts',
      '/tmp/pkg/src/__oe_package_css_shim.d.ts',
      'linux',
    ),
  ).toBe(false);
});
