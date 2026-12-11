import { glob, readFile } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { satisfies } from 'semver';
import { expect, test } from 'vitest';
import { loadRootDevPin } from '../lib/root-dev-pins.ts';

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
