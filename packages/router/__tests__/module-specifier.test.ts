import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { assertThrowsIncludes } from '../../../tests/lib/vitest-asserts.ts';
import { fsPathToModuleSpecifier } from '../src/vite/internal/ssg/module-specifier.ts';
import { validateIslandModuleSpecifier } from '../src/vite/internal/ssg/entry-generators.ts';
import { scanIslands } from '../src/vite/internal/ssg/island-scanner.ts';
import { normalizeSeparators } from '@openelement/element/internal/build-utils';

// #460: published starter builds rejected Windows island paths. These tests
// pin the path -> specifier conversion for both POSIX and Win32 input forms
// without needing a Windows host.

test('fsPathToModuleSpecifier omits the project directory on POSIX', () => {
  const root = '/home/u/Project with spaces ~';
  expect(fsPathToModuleSpecifier(`${root}/app/components/counter.ts`, root)).toEqual(
    '/app/components/counter.ts',
  );
  expect(fsPathToModuleSpecifier(`${root}-other/counter.ts`, root)).toEqual(
    `${root}-other/counter.ts`,
  );
});

test('fsPathToModuleSpecifier rewrites Win32 paths under root as root-relative', () => {
  expect(
    fsPathToModuleSpecifier(
      'C:\\Users\\u\\proj\\app\\components\\counter.ts',
      'C:\\Users\\u\\proj',
    ),
  ).toEqual('/app/components/counter.ts');
});

test('fsPathToModuleSpecifier accepts mixed separators and trailing root slash', () => {
  expect(
    fsPathToModuleSpecifier(
      'C:/Users/u/proj/app/components/nested\\deep.tsx',
      'C:\\Users\\u\\proj\\',
    ),
  ).toEqual('/app/components/nested/deep.tsx');
});

test('fsPathToModuleSpecifier uses the Vite /@fs/ convention outside root', () => {
  expect(fsPathToModuleSpecifier('D:\\shared\\islands\\widget.ts', 'C:\\Users\\u\\proj')).toEqual(
    '/@fs/D:/shared/islands/widget.ts',
  );
});

test('validateIslandModuleSpecifier admits converted Win32 forms', () => {
  // Root-relative conversion output.
  validateIslandModuleSpecifier('/app/components/counter.ts');
  // /@fs/ conversion output with a drive letter.
  validateIslandModuleSpecifier('/@fs/D:/shared/islands/widget.ts');
});

test('validateIslandModuleSpecifier still rejects raw Windows paths', () => {
  // Regression pin: the pre-fix build fed these straight into the validator.
  assertThrowsIncludes(
    () => validateIslandModuleSpecifier('C:\\Users\\u\\proj\\app\\components\\counter.ts'),
    Error,
    'Invalid island modulePath',
  );
  assertThrowsIncludes(
    () => validateIslandModuleSpecifier('C:/Users/u/proj/app/components/counter.ts'),
    Error,
    'Invalid island modulePath',
  );
});

test('normalizeSeparators turns scanned Win32 island segments into valid specifiers', () => {
  // scanIslands uses node:path join(), which emits backslashes on Windows.
  const scanned = 'posts\\archive\\counter.ts';
  const specifier = `/app/components/${normalizeSeparators(scanned)}`;
  expect(specifier).toEqual('/app/components/posts/archive/counter.ts');
  validateIslandModuleSpecifier(specifier);
});

test('scanIslands returns POSIX-separator relative paths', async () => {
  const root = await mkdtemp(join(tmpdir(), 'island-scan-'));
  try {
    await mkdir(`${root}/posts/archive`, { recursive: true });
    await writeFile(`${root}/counter.ts`, 'export {}');
    await writeFile(`${root}/posts/archive/deep.ts`, 'export {}');

    const files = await scanIslands(root);
    expect(files).toEqual(['counter.ts', 'posts/archive/deep.ts']);
    for (const file of files) {
      validateIslandModuleSpecifier(`/app/components/${file}`);
    }
  } finally {
    await rm(root, { recursive: true });
  }
});
