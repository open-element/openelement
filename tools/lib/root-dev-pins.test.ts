import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { loadRootDevPin, loadRootDevPins, ROOT_DEV_PINS } from './root-dev-pins.ts';

test('ROOT_DEV_PINS resolves exact versions from the workspace root manifest', () => {
  const exactSemver = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
  expect(ROOT_DEV_PINS.typescript).toMatch(exactSemver);
  expect(ROOT_DEV_PINS.vite).toMatch(exactSemver);
});

test('loadRootDevPins fails closed on missing or range-prefixed devDependencies', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'root-dev-pins-'));
  try {
    await writeFile(
      join(dir, 'package.json'),
      JSON.stringify({
        devDependencies: {
          typescript: '^6.0.3',
          vite: '8.1.6',
        },
      }),
    );
    expect(() => loadRootDevPins(dir)).toThrow(/devDependencies\['typescript'\]/);

    await writeFile(
      join(dir, 'package.json'),
      JSON.stringify({
        devDependencies: {
          typescript: '6.0.3',
          vite: '8.1.6',
        },
      }),
    );
    expect(loadRootDevPins(dir)).toEqual({
      typescript: '6.0.3',
      vite: '8.1.6',
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('the packed probe requires an exact Playwright devDependency', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'root-playwright-pin-'));
  const manifest = join(dir, 'package.json');
  try {
    for (const invalid of [undefined, '^1.59.1']) {
      await writeFile(
        manifest,
        JSON.stringify({ devDependencies: { '@playwright/test': invalid } }),
      );
      expect(() => loadRootDevPin('@playwright/test', dir)).toThrow(
        /devDependencies\['@playwright\/test'\] must be an exact version/,
      );
    }
    await writeFile(
      manifest,
      JSON.stringify({ devDependencies: { '@playwright/test': '1.59.1' } }),
    );
    expect(loadRootDevPin('@playwright/test', dir)).toBe('1.59.1');
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
