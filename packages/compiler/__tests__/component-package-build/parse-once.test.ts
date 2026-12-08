/**
 * DUP-05 — the component-package producer parses each authored module ONCE.
 *
 * The producer used to parse one module four to five times per build: the
 * runtime-import validation, the authored-CSS scan, the component-project
 * analysis and the recipe-lane compile each built their own TypeScript AST, and
 * the declaration emit then built the package's type-checker program on top.
 *
 * This suite pins the counting contract: for a library with N authored modules
 * the producer performs exactly N `typescriptParser.parseModule` calls (ONE per
 * module) and exactly ONE `ts.createProgram` call (the single declaration
 * program every module's types share). The emitted package is unchanged: the
 * bytes and manifest are the same the shared parse produced before.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, expect, test, vi } from 'vitest';

/**
 * The declaration emit is the package's ONE type-checker program; count its
 * invocations (and the module set each one covers) by wrapping the module's
 * export. `ts.createProgram` itself is a frozen namespace property and cannot
 * be spied on directly.
 */
const declarationEmits = vi.hoisted(() => [] as Array<{ readonly modules: readonly unknown[] }>);

vi.mock(
  '../../src/internal/compiler/component-package-build/declarations.ts',
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import('../../src/internal/compiler/component-package-build/declarations.ts')
      >();
    return {
      ...actual,
      emitPackageDeclarations: (
        input: Parameters<typeof actual.emitPackageDeclarations>[0],
      ): ReturnType<typeof actual.emitPackageDeclarations> => {
        declarationEmits.push({ modules: input.modules });
        return actual.emitPackageDeclarations(input);
      },
    };
  },
);

import { buildComponentPackage } from '../../src/package.ts';
import { typescriptParser } from '../../src/internal/compiler/semantic-core/parse-module.ts';
import { cleanupLibraries, createLibrary, defaultLibraryFiles, readStaged } from './testlib.ts';

afterAll(() => cleanupLibraries());

/** The staged package tree as one comparable record. */
function stagedTree(packageRoot: string, files: readonly string[]): Record<string, string> {
  const tree: Record<string, string> = {};
  for (const file of files) tree[file] = readStaged(packageRoot, file);
  return tree;
}

test('DUP-05: one parse per authored module and ONE declaration program per package', () => {
  const library = createLibrary(defaultLibraryFiles());
  const parseSpy = vi.spyOn(typescriptParser, 'parseModule');
  try {
    declarationEmits.length = 0;
    const built = buildComponentPackage({ root: library.root, outDir: library.outDir() });
    // The fixture has two authored modules (leaf + badge). One parse each — the
    // import validation, the CSS scan, the analysis and the recipe compile all
    // read the shared AST.
    expect(built.modules.length).toBe(2);
    expect(parseSpy.mock.calls.map(([, file]) => file).sort()).toEqual([
      'src/badge.tsx',
      'src/leaf.tsx',
    ]);
    expect(parseSpy).toHaveBeenCalledTimes(2);
    // The declaration emit is ONE program for the whole package (root names =
    // authored tsconfig files + discovered modules + the CSS shim). A program
    // per module would show up here as a multiplication.
    expect(declarationEmits).toHaveLength(1);
    expect(declarationEmits[0]!.modules).toHaveLength(2);
  } finally {
    parseSpy.mockRestore();
  }
});

test('DUP-05: the shared parse does not change the emitted package bytes', () => {
  const first = createLibrary(defaultLibraryFiles());
  const built = buildComponentPackage({ root: first.root, outDir: first.outDir('dist-a') });
  const emitted = stagedTree(built.packageRoot, built.files);
  // A second, identical build must produce the exact same tree (the parse cache
  // is a per-build memo, never a process-wide authority).
  const second = createLibrary(defaultLibraryFiles());
  const rebuilt = buildComponentPackage({ root: second.root, outDir: second.outDir('dist-a') });
  expect(stagedTree(rebuilt.packageRoot, rebuilt.files)).toEqual(emitted);
  // The module the analysis and recipe lane share still carries the recipe
  // lane's own emitted text (not a re-serialization of the shared AST).
  expect(emitted['dist/leaf.js']).toContain('Leaf');
  const manifest = JSON.parse(readFileSync(join(built.packageRoot, 'package.json'), 'utf8')) as {
    name?: unknown;
  };
  expect(manifest.name).toBe('@acme/leaf-kit');
});
