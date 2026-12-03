/**
 * Shared plumbing for the component-package producer suite.
 *
 * The libraries under test are created in `<repo>/.tmp/…` on purpose: the
 * producer resolves `@openelement/element` (declaration JSX types + the exact
 * runtime pin) from the LIBRARY's own installed tree, and an OS temp directory
 * would have no `node_modules` on the way up. `.tmp/` is git-ignored.
 */

import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ComponentPackageBuildError } from '../../src/internal/compiler/component-package-build/diagnostics.ts';

/** The repository root, anchored at this file's location (never `process.cwd()`). */
export const REPO_ROOT = fileURLToPath(new URL('../../../../', import.meta.url));

/** One authored file of a created library. */
export interface LibraryFile {
  /** Package-relative path, e.g. `src/leaf.tsx`. */
  readonly path: string;
  readonly content: string;
}

/** A library created for one test. */
export interface TestLibrary {
  readonly root: string;
  /** Build into a sibling directory (the producer atomically recreates it). */
  outDir(name?: string): string;
}

const createdRoots: string[] = [];

/** Create a temp library under `<repo>/.tmp/component-package-build/`. */
export function createLibrary(files: readonly LibraryFile[]): TestLibrary {
  const tmpRoot = join(REPO_ROOT, '.tmp', 'component-package-build');
  mkdirSync(tmpRoot, { recursive: true });
  const root = mkdtempSync(join(tmpRoot, 'lib-'));
  createdRoots.push(root);
  for (const file of files) {
    const target = join(root, file.path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, file.content, 'utf8');
  }
  return {
    root,
    outDir: (name = 'dist-package') => join(root, name),
  };
}

/** Remove every library this suite created. */
export function cleanupLibraries(): void {
  for (const root of createdRoots.splice(0)) rmSync(root, { recursive: true, force: true });
}

/** Read a staged file by its package-relative POSIX path. */
export function readStaged(packageRoot: string, relativePath: string): string {
  return readFileSync(join(packageRoot, ...relativePath.split('/')), 'utf8');
}

/** Whether a staged file exists. */
export function stagedExists(packageRoot: string, relativePath: string): boolean {
  return existsSync(join(packageRoot, ...relativePath.split('/')));
}

/** The default two-component library (the fixture shape, no tsconfig). */
export function defaultLibraryFiles(): LibraryFile[] {
  return [
    {
      path: 'package.json',
      content: JSON.stringify(
        {
          name: '@acme/leaf-kit',
          version: '1.0.0',
          private: true,
          type: 'module',
          description: 'unit-test component package',
          license: 'MIT',
          exports: {
            './leaf': './src/leaf.tsx',
            './badge': './src/badge.tsx',
          },
          dependencies: { 'acme-shared': '^1.0.0' },
        },
        null,
        2,
      ),
    },
    {
      path: 'src/leaf.tsx',
      content:
        "import './leaf.css';\n" +
        '\n' +
        'export interface LeafProps {\n' +
        '  readonly label: string;\n' +
        '}\n' +
        '\n' +
        'export function Leaf(props: LeafProps) {\n' +
        "  return <p class='leaf'>{props.label}</p>;\n" +
        '}\n',
    },
    {
      path: 'src/badge.tsx',
      content:
        "import './badge.css';\n" +
        '\n' +
        'export interface BadgeProps {\n' +
        '  readonly text: string;\n' +
        '}\n' +
        '\n' +
        'export function Badge(props: BadgeProps) {\n' +
        '  return (\n' +
        "    <span class='badge' data-kind='static'>\n" +
        '      {props.text}\n' +
        '    </span>\n' +
        '  );\n' +
        '}\n',
    },
    { path: 'src/leaf.css', content: '.leaf {\n  color: #123456;\n}\n' },
    { path: 'src/badge.css', content: '.badge {\n  color: #654321;\n}\n' },
  ];
}

/** Replace one default file's content. */
export function withFile(
  files: readonly LibraryFile[],
  path: string,
  content: string,
): LibraryFile[] {
  return files.map((file) => (file.path === path ? { path, content } : file));
}

/** Catch a producer failure and assert its coded diagnostic. */
export function expectBuildError(action: () => unknown, code: string): ComponentPackageBuildError {
  try {
    action();
  } catch (error) {
    if (error instanceof ComponentPackageBuildError) {
      if (error.code !== code) throw error;
      return error;
    }
    throw error;
  }
  throw new Error(`expected the producer to fail with ${code}, but the build succeeded`);
}
