/**
 * O4: boundary trims must be linear.
 *
 * `replace(/^-+|-+$/gu, '')` on a long middle hyphen run and
 * `replace(/\s*$/u, '')` on a long whitespace run followed by content both
 * backtrack quadratically. The shared helpers scan once and keep the exact
 * regex semantics.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { tagNameFromModule } from '../src/config.ts';
import { trimCharacterEdges, trimTrailingWhitespace } from '../src/internal/text-trim.ts';
import { resolveAppConfig } from '../src/vite/app-config.ts';

const BOUND_MS = 1000;

test('trimCharacterEdges matches edge-hyphen semantics and stays linear', () => {
  expect(trimCharacterEdges('---a--b---', '-')).toBe('a--b');
  expect(trimCharacterEdges('---', '-')).toBe('');
  expect(trimCharacterEdges('abc', '-')).toBe('abc');
  expect(trimCharacterEdges('', '-')).toBe('');
  expect(trimCharacterEdges('-a-', '-')).toBe('a');

  // A long hyphen run in the MIDDLE is the quadratic shape of /^-+|-+$/:
  // the trailing alternative retries at every hyphen before failing.
  const middle = 'a' + '-'.repeat(80_000) + 'a';
  const started = performance.now();
  expect(trimCharacterEdges(middle, '-')).toBe(middle);
  expect(performance.now() - started).toBeLessThan(BOUND_MS);

  const startedTag = performance.now();
  expect(tagNameFromModule(`./components/${middle}.tsx`)).toBe(middle);
  expect(performance.now() - startedTag).toBeLessThan(BOUND_MS);
});

test('trimTrailingWhitespace matches \\s semantics and stays linear', () => {
  for (const [input, expected] of [
    ['abc   ', 'abc'],
    ['abc\u00a0\u2028\t\n', 'abc'],
    [' \t\nabc \t\n', ' \t\nabc'],
    ['abc', 'abc'],
    ['', ''],
  ] as const) {
    expect(trimTrailingWhitespace(input), JSON.stringify(input)).toBe(expected);
  }

  // Whitespace followed by content is the quadratic shape of /\s*$/.
  const leadingWhitespace = ' '.repeat(60_000) + 'x';
  const started = performance.now();
  expect(trimTrailingWhitespace(leadingWhitespace)).toBe(leadingWhitespace);
  expect(performance.now() - started).toBeLessThan(BOUND_MS);
});

test('tokens convention trims trailing whitespace linearly through resolveAppConfig', async () => {
  const root = await mkdtemp(join(tmpdir(), 'oe-trim-'));
  try {
    await mkdir(join(root, 'app/styles'), { recursive: true });
    await writeFile(join(root, 'app/styles/tokens.css'), ':root{--a:1}\n\n');
    const small = resolveAppConfig({ root, configFile: null });
    expect(small.headAssets.headFragments[0]).toBe('<style>\n:root{--a:1}\n</style>');

    // Whitespace at the start followed by CSS exercises the trailing-trim
    // pattern on input that cannot match the end anchor quickly.
    const css = ' '.repeat(60_000) + ':root{--b:2}';
    await writeFile(join(root, 'app/styles/tokens.css'), css);
    const started = performance.now();
    const resolved = resolveAppConfig({ root, configFile: null });
    expect(resolved.headAssets.headFragments[0]).toBe(`<style>\n${css}\n</style>`);
    expect(performance.now() - started).toBeLessThan(BOUND_MS);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
