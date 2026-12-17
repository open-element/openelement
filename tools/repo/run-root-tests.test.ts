import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { focusTests } from './run-root-tests.ts';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

test('focus requires every path to match an exact discovered Node test before execution', () => {
  const file = 'tools/repo/run-root-tests.test.ts';
  const other = 'packages/router/__tests__/router-browser.test.ts';
  const tests = [file, other, 'more/' + file].map((path) => ({
    moduleId: join(repoRoot, path),
    project: { name: 'node' },
  }));
  expect(focusTests(tests, [file, other, file])).toEqual(tests.slice(0, 2));
  const secondProject = { moduleId: join(repoRoot, file), project: { name: 'second' } };
  expect(focusTests([...tests, secondProject], [file])).toEqual([tests[0], secondProject]);
  expect(() => focusTests(tests, [])).toThrow('at least one');
  for (const invalid of ['--update', 'run-root-tests.test.ts', 'ghost.test.ts', '../' + file]) {
    expect(() => focusTests(tests, [file, invalid])).toThrow(invalid);
  }
  const site = { moduleId: join(repoRoot, 'www/build.test.ts'), project: { name: 'www' } };
  expect(() => focusTests([...tests, site], [file, 'www/build.test.ts'])).toThrow('site:build');
});
