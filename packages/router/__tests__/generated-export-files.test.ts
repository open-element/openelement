import { readdirSync, readFileSync } from 'node:fs';
import { expect, test } from 'vitest';
import { OPENELEMENT_EXPORT_FILES } from '../src/vite/generated-export-files.ts';

const PACKAGES_DIR = new URL('../../../packages/', import.meta.url);

/**
 * The alias table is generated from each workspace manifest's `exports`.
 * Keep it verifiable: any manifest change that is not mirrored here fails,
 * and a bin-only package (Create) is explicitly represented with no library
 * subpaths rather than silently omitted.
 */
test('OPENELEMENT_EXPORT_FILES matches every workspace package manifest exports', () => {
  const expected: Record<string, Record<string, string>> = {};
  for (const entry of readdirSync(PACKAGES_DIR, { withFileTypes: true })) {
    if (!entry.isDirectory()) continue;
    const manifest = JSON.parse(
      readFileSync(
        new URL(`../../../packages/${entry.name}/package.json`, import.meta.url),
        'utf8',
      ),
    ) as { exports?: Record<string, unknown> | string };
    const raw =
      typeof manifest.exports === 'string'
        ? { '.': manifest.exports }
        : (manifest.exports ?? ({} as Record<string, unknown>));
    const entries = Object.entries(raw)
      .filter((pair): pair is [string, string] => typeof pair[1] === 'string')
      .map(([subpath, target]): [string, string] => [
        subpath === '.' ? '.' : subpath.replace(/^\.\//, ''),
        target.replace(/^\.\//, ''),
      ])
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    expected[entry.name] = Object.fromEntries(entries);
  }
  expect(OPENELEMENT_EXPORT_FILES).toEqual(expected);
});
