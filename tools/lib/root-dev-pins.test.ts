import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import { loadRootDevPins, ROOT_DEV_PINS } from './root-dev-pins.ts';

test('ROOT_DEV_PINS resolves exact versions from the workspace root manifest and lockfile', () => {
  const exactSemver = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
  expect(ROOT_DEV_PINS.typescript).toMatch(exactSemver);
  expect(ROOT_DEV_PINS.vite).toMatch(exactSemver);
  expect(ROOT_DEV_PINS.vitePlus).toMatch(exactSemver);
  expect(ROOT_DEV_PINS.vitePlusCore).toMatch(exactSemver);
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
          'vite-plus': '1.5.1',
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
          'vite-plus': '1.5.1',
        },
      }),
    );
    await writeFile(join(dir, 'pnpm-lock.yaml'), "  '@voidzero-dev/vite-plus-core@1.5.2':\n");
    expect(loadRootDevPins(dir)).toEqual({
      typescript: '6.0.3',
      vite: '8.1.6',
      vitePlus: '1.5.1',
      vitePlusCore: '1.5.2',
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
