/**
 * Package-island admission into the generated-element site fact (Slice 0).
 *
 * The site fact used to admit only modules under the app's `islandsDir`. A
 * workspace/installed package island (`source: 'package'`, `openElement.module`
 * specifier) is admitted through the declaration list the island pipeline
 * already builds: the specifier is resolved with the app root's own Node
 * resolution and the resulting file is keyed by the SAME `stableModuleId` the
 * compiler transform uses, so the tag can only ever come from the package
 * manifest — never from a path derivation.
 *
 * LOCAL unit rows: a temporary installed component package is the fixture; no
 * browser, no build.
 */

import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  collectPackageIslandModuleSites,
  createGeneratedElementSiteResolver,
} from '../src/vite/generated-element-site.ts';

let fixtureRoot: string;
let appRoot: string;

const MODULE_IDS = {
  button: 'node_modules/@probe/ui/src/open-button.tsx',
  themeToggle: 'node_modules/@probe/ui/src/open-theme-toggle.tsx',
  packageIndex: 'node_modules/@probe/ui/src/index.ts',
};

interface Decl {
  tagName: string;
  modulePath?: string;
  source?: 'local' | 'package' | 'nested';
}

const BUTTON: Decl = {
  tagName: 'open-button',
  modulePath: '@probe/ui/open-button',
  source: 'package',
};
const THEME: Decl = {
  tagName: 'open-theme-toggle',
  modulePath: '@probe/ui/open-theme-toggle',
  source: 'package',
};
const LOCAL_ISLAND: Decl = {
  tagName: 'profile-card',
  modulePath: 'app/components/profile-card.tsx',
  source: 'local',
};
const MISSING: Decl = {
  tagName: 'open-missing',
  modulePath: '@probe/ui/does-not-exist',
  source: 'package',
};

beforeAll(async () => {
  const created = await mkdtemp(join(tmpdir(), 'oe-site-package-'));
  fixtureRoot = await realpath(created);
  appRoot = join(fixtureRoot, 'app');
  const packageRoot = join(fixtureRoot, 'node_modules', '@probe', 'ui');
  await mkdir(join(packageRoot, 'src'), { recursive: true });
  await writeFile(
    join(packageRoot, 'package.json'),
    JSON.stringify({
      name: '@probe/ui',
      version: '1.0.0',
      type: 'module',
      exports: {
        './open-button': './src/open-button.tsx',
        './open-theme-toggle': './src/open-theme-toggle.tsx',
        './index': './src/index.ts',
      },
    }),
  );
  await writeFile(join(packageRoot, 'src', 'open-button.tsx'), 'export default 1;\n');
  await writeFile(join(packageRoot, 'src', 'open-theme-toggle.tsx'), 'export default 1;\n');
  await writeFile(join(packageRoot, 'src', 'index.ts'), 'export default 1;\n');
});

afterAll(async () => {
  await rm(fixtureRoot, { recursive: true, force: true });
});

describe('package island site facts', () => {
  test('resolves package declarations to the compiler stable module id', () => {
    const sites = collectPackageIslandModuleSites([BUTTON, THEME], {
      root: appRoot,
      workspaceRoot: fixtureRoot,
    });
    expect([...sites.entries()].sort()).toEqual([
      [MODULE_IDS.button, 'open-button'],
      [MODULE_IDS.themeToggle, 'open-theme-toggle'],
    ]);
  });

  test('ignores local declarations and skips specifiers the host cannot resolve', () => {
    const sites = collectPackageIslandModuleSites([LOCAL_ISLAND, MISSING], {
      root: appRoot,
      workspaceRoot: fixtureRoot,
    });
    expect(sites.size).toBe(0);
  });

  test('the resolver admits the mapped package module and keeps local admission', () => {
    const resolver = createGeneratedElementSiteResolver(
      'app/components',
      collectPackageIslandModuleSites([BUTTON], { root: appRoot, workspaceRoot: fixtureRoot }),
    );
    expect(resolver(MODULE_IDS.button)).toEqual({ tag: 'open-button' });
    // An unmapped module of the same package is still not an island.
    expect(resolver(MODULE_IDS.packageIndex)).toBeNull();
    // The local path derivation is unchanged for modules under islandsDir.
    expect(resolver('app/components/profile-card.tsx')).toEqual({ tag: 'profile-card' });
    // A local file that merely shares a package island's basename is not the
    // package module: identity is the stable module id, not the file name.
    expect(resolver('www/app/site-ui/open-button.tsx')).toBeNull();
  });

  test('the lazy provider form is re-read by the resolver (dev host)', () => {
    let sites: ReadonlyMap<string, string> = new Map();
    const resolver = createGeneratedElementSiteResolver('app/components', () => sites);
    expect(resolver(MODULE_IDS.button)).toBeNull();
    // The dev host re-reads the scan's declaration list, so a module resolved
    // after the first transform is admitted on the next call.
    sites = collectPackageIslandModuleSites([BUTTON], {
      root: appRoot,
      workspaceRoot: fixtureRoot,
    });
    expect(resolver(MODULE_IDS.button)).toEqual({ tag: 'open-button' });
  });
});
