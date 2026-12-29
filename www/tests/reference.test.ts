import { expect, test } from 'vitest';
import { trimEdges } from '../reference.ts';

test('trimEdges matches the edge-trim regex while staying linear on long runs', () => {
  for (const value of ['', '-', '--', '--a--', 'a-b', '-a-', 'a---', '---a', 'a--b--c']) {
    expect(trimEdges(value, '-'), value).toBe(value.replace(/^-+|-+$/g, ''));
  }
  // A quadratic backtracking trim stalls on a long run followed by a
  // nonmatching character; a linear scan handles both cases in milliseconds.
  const longHyphenRun = 'a' + '-'.repeat(200_000) + 'b';
  expect(trimEdges(longHyphenRun, '-')).toBe(longHyphenRun);
  const longWhitespace = ' '.repeat(200_000) + 'word' + ' '.repeat(200_000);
  expect(trimEdges(longWhitespace, ' ')).toBe('word');
  expect(trimEdges('-'.repeat(200_000) + 'word' + '-'.repeat(200_000), '-')).toBe('word');
});
