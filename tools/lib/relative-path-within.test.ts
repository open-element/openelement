import { posix, win32 } from 'node:path';
import { expect, test } from 'vitest';
import { relativePathWithin } from './relative-path-within.ts';

test('Windows repository keys normalize separators and drive casing', () => {
  const root = 'D:\\workspace\\repo\\';
  expect(relativePathWithin(root, 'd:/workspace/repo/packages/ui/index.ts', win32)).toBe(
    'packages/ui/index.ts',
  );
  expect(relativePathWithin(root, 'D:\\workspace\\repo', win32)).toBe('');
  expect(relativePathWithin(root, 'D:\\workspace\\repo\\..local', win32)).toBe('..local');
  expect(relativePathWithin(root, 'D:\\workspace\\repo-other\\index.ts', win32)).toBeUndefined();
  expect(relativePathWithin(root, 'C:\\workspace\\repo\\index.ts', win32)).toBeUndefined();
});

test('POSIX repository keys preserve pathname boundaries', () => {
  expect(relativePathWithin('/workspace/repo', '/workspace/repo/packages/ui/index.ts', posix)).toBe(
    'packages/ui/index.ts',
  );
  expect(relativePathWithin('/workspace/repo', '/workspace', posix)).toBeUndefined();
  expect(
    relativePathWithin('/workspace/repo', '/workspace/repo-other/index.ts', posix),
  ).toBeUndefined();
});
