import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { readPackages, type PackageInfo } from './package-graph.ts';
import { synthesizedPackedManifest, vpPackEntries } from './vp-pack-entries.ts';

const PACKAGES_DIR = fileURLToPath(new URL('../../packages', import.meta.url));

function synthetic(overrides: Partial<PackageInfo>): PackageInfo {
  return {
    name: '@openelement/synthetic',
    version: '0.0.0',
    dir: '/tmp/synthetic',
    deps: [],
    exports: undefined,
    importKeys: new Set(),
    importValues: {},
    ...overrides,
  };
}

test('a bin-only package compiles from bin targets and has no library manifest entry', async () => {
  const create = (await readPackages(PACKAGES_DIR)).find(
    (pkg) => pkg.name === '@openelement/create',
  );
  expect(create, '@openelement/create must be a workspace package').toBeDefined();
  expect(create!.exports).toBeUndefined();
  expect(create!.bin).toEqual({
    'openelement-create': './src/cli.ts',
    'create-openelement': './src/cli.ts',
  });
  expect(vpPackEntries(create!)).toEqual(['src/cli.ts']);

  const manifest = synthesizedPackedManifest(create!);
  expect(manifest).toMatchObject({
    name: '@openelement/create',
    version: create!.version,
    type: 'module',
  });
  expect(manifest).not.toHaveProperty('main');
  expect(manifest).not.toHaveProperty('types');
  expect(manifest).not.toHaveProperty('exports');
});

test('library exports keep main/types and bin targets join the compile entries', async () => {
  const router = (await readPackages(PACKAGES_DIR)).find(
    (pkg) => pkg.name === '@openelement/router',
  );
  expect(router, '@openelement/router must be a workspace package').toBeDefined();
  const entries = vpPackEntries(router!);
  expect(entries).toContain('src/index.ts');
  expect(entries).toContain('src/http.ts');
  expect(entries).toContain('src/cli/cli.ts');
  expect(entries).not.toContain('src/router.ts');

  const manifest = synthesizedPackedManifest(router!);
  expect(manifest.main).toEqual('./src/index.js');
  expect(manifest.types).toEqual('./src/index.d.ts');
  expect(manifest.exports).not.toHaveProperty('./router');
  expect(manifest.exports).not.toHaveProperty('./router/client');
  expect(manifest.exports).toMatchObject({
    './http': { types: './src/http.d.ts', import: './src/http.js', default: './src/http.js' },
    './client': {
      types: './src/client/router.d.ts',
      import: './src/client/router.js',
      default: './src/client/router.js',
    },
    './vite': {
      types: './src/vite/index.d.ts',
      import: './src/vite/index.js',
      default: './src/vite/index.js',
    },
  });
});

test('a package with neither exports nor a bin fails closed', () => {
  const pkg = synthetic({});
  expect(() => vpPackEntries(pkg)).toThrow(/exports must define the "\." entry or .* bin/);
  expect(() => synthesizedPackedManifest(pkg)).toThrow(
    /exports must define the "\." entry or .* bin/,
  );
});

test('bin-only manifest synthesis requires the bin target to be a src TypeScript module', () => {
  const pkg = synthetic({ bin: { cli: './bin/cli.js' } });
  expect(() => vpPackEntries(pkg)).toThrow(/bin 'cli' target '\.\/bin\/cli\.js' is not a src/);
  expect(() => synthesizedPackedManifest(pkg)).toThrow(/bin 'cli' target/);
});
