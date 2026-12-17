import { loadRootDevPin, loadRootDevPins, ROOT_DEV_PINS } from './root-dev-pins.ts';
import { expect, test } from 'vitest';
import { join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtemp, rm, writeFile, glob, readFile } from 'node:fs/promises';
import { satisfies } from 'semver';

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

const root = resolve(import.meta.dirname, '../..');

test('CI qualifies the workspace with the repository toolchain pins', async () => {
  const nodeVersion = (await readFile(resolve(root, '.node-version'), 'utf8')).trim();
  const { packageManager, engines } = JSON.parse(
    await readFile(resolve(root, 'package.json'), 'utf8'),
  ) as { packageManager: string; engines: { node: string } };
  const playwright = loadRootDevPin('playwright');
  expect(nodeVersion).toMatch(/^\d+\.\d+\.\d+$/u);
  expect(satisfies(nodeVersion, engines.node), '.node-version must satisfy engines.node').toBe(
    true,
  );
  expect(packageManager).toMatch(/^pnpm@\d+\.\d+\.\d+$/u);
  expect(playwright).toMatch(/^\d+\.\d+\.\d+$/u);
  expect(loadRootDevPin('@playwright/test')).toBe(playwright);
  for (const name of ['playwright', '@playwright/test']) {
    const { version } = JSON.parse(
      await readFile(resolve(root, 'node_modules', name, 'package.json'), 'utf8'),
    ) as { version: string };
    expect(version, name).toBe(playwright);
  }

  const paths = glob(['.github/workflows/*.{yml,yaml}', '.github/actions/*/action.{yml,yaml}'], {
    cwd: root,
  });
  const workflowDir = join('.github', 'workflows');
  let sawWorkflow = false;
  let usesNodeVersionFile = false;
  for await (const path of paths) {
    sawWorkflow ||= dirname(path) === workflowDir;
    const yaml = await readFile(resolve(root, path), 'utf8');
    usesNodeVersionFile ||= /node-version-file:\s*['"]?\.node-version\b/u.test(yaml);
    for (const [, version] of yaml.matchAll(/node-version:\s*['"]?(\d+(?:\.\d+)*)/gu)) {
      expect(version.split('.')[0], path).toBe(nodeVersion.split('.')[0]);
    }
    for (const [pin] of yaml.matchAll(/pnpm@\d+\.\d+\.\d+/gu)) {
      expect(pin, path).toBe(packageManager);
    }
    expect(yaml, path).not.toMatch(/(?:npx|pnpm\s+dlx)\s+(?:--yes\s+)?playwright\b/u);
  }
  expect(sawWorkflow, 'expected GitHub workflow YAML files to qualify').toBe(true);
  expect(usesNodeVersionFile, 'CI must read its Node version from .node-version').toBe(true);
});
