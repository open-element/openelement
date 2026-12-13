import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, onTestFinished, test } from 'vitest';
import { OpenElementError } from '@openelement/element/authoring';
import { PackageIslandErrorCode } from '../src/internal/error-codes.ts';
import {
  loadPackageManifest,
  scanPackageManifests,
} from '../src/vite/internal/ssg/island-scanner.ts';

test('scanPackageManifests: a package that is not installed fails as missing, not as a scan failure', async () => {
  let thrown: unknown;
  try {
    await scanPackageManifests(['oe-scan-probe-definitely-not-installed']);
  } catch (error) {
    thrown = error;
  }
  expect(thrown, 'a missing package must fail loudly').toBeInstanceOf(OpenElementError);
  const error = thrown as OpenElementError;
  expect(error.code).toEqual(PackageIslandErrorCode.PACKAGE_MISSING);
  expect(error.message).toContain('"oe-scan-probe-definitely-not-installed"');
  expect(error.message).toContain('is not installed');
  expect(error.message).not.toContain('Failed to scan package manifest');
});

test('scanPackageManifests rejects packages without a ./manifest export', async () => {
  let thrown: unknown;
  try {
    await scanPackageManifests(['@openelement/element']);
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(OpenElementError);
  const error = thrown as OpenElementError;
  expect(error.code).toEqual('PACKAGE_MANIFEST_ERROR');
  expect(error.message).toContain('@openelement/element');
  expect(error.message).toContain('does not export a manifest');
});

test('an installed package without a manifest and a manifest with a missing dependency fail differently', async () => {
  const root = mkdtempSync(join(tmpdir(), 'oe-manifest-resolution-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const pkg = '@oe-probe/widgets';
  const dir = join(root, 'node_modules', pkg);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: pkg, type: 'module' }));

  await expect(scanPackageManifests([pkg], root)).rejects.toHaveProperty(
    'code',
    'PACKAGE_MANIFEST_ERROR',
  );

  writeFileSync(join(dir, 'root.js'), "throw new Error('unexpected package import');");
  const metadata = { name: pkg, type: 'module', exports: { '.': './root.js' } };
  writeFileSync(join(dir, 'package.json'), JSON.stringify(metadata));
  writeFileSync(join(dir, 'manifest.js'), "throw new Error('unexpected private import');");
  for (const anchor of [{ from: root }, { packageRoot: dir }]) {
    await expect(loadPackageManifest(pkg, anchor)).resolves.toMatchObject({
      status: 'no-manifest',
    });
  }
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({
      ...metadata,
      exports: { './manifest': './manifest.js' },
    }),
  );
  writeFileSync(join(dir, 'manifest.js'), "import '@oe-probe/widgets-helper';");
  const failure = scanPackageManifests([pkg], root);
  await expect(failure).rejects.toHaveProperty('code', 'PACKAGE_SCAN_ERROR');
  await expect(failure).rejects.toHaveProperty(
    'cause.message',
    expect.stringContaining('@oe-probe/widgets-helper'),
  );
});

test('a missing declared manifest file preserves its cause even with a conventional file present', async () => {
  const root = mkdtempSync(join(tmpdir(), 'oe-missing-manifest-target-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  const pkg = '@oe-probe/widgets';
  const dir = join(root, 'node_modules', pkg);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: pkg, type: 'module', exports: { './manifest': './declared.js' } }),
  );
  writeFileSync(
    join(dir, 'manifest.js'),
    `export const manifest = { packageName: '${pkg}', declarations: [] };`,
  );

  await expect(scanPackageManifests([pkg], root)).rejects.toMatchObject({
    code: 'PACKAGE_SCAN_ERROR',
    cause: { code: 'MODULE_NOT_FOUND', message: expect.stringContaining('declared.js') },
  });
  await expect(loadPackageManifest(pkg, { packageRoot: dir })).resolves.toMatchObject({
    status: 'transport',
    error: { code: 'ENOENT', message: expect.stringContaining('declared.js') },
  });
});

test.each([
  ['import before default', { import: './i.js', default: './d.js' }, 'i'],
  ['default before import', { default: './d.js', import: './i.js' }, 'd'],
  ['require and import', { require: './r.js', import: './i.js' }, 'i'],
  ['nested import', { node: { import: './i.js' }, default: './d.js' }, 'invalid'],
  ['node', { node: './i.js', default: './d.js' }, 'i'],
  ['generated channel', { types: './types.d.ts', default: './d.js' }, 'd'],
  ['array fallback', ['./i.js', './d.js'], 'invalid'],
  ['unsupported condition', { 'module-sync': './i.js', default: './d.js' }, 'invalid'],
  ['no public channel', null, 'no-manifest'],
  ['missing import target', { import: './absent.js', default: './d.js' }, 'transport'],
] as const)(
  'the supported manifest channel selects or explicitly declines %s',
  async (_, entry, expected) => {
    const app = mkdtempSync(join(tmpdir(), 'oe-export-order-'));
    onTestFinished(() => rmSync(app, { recursive: true, force: true }));
    const pkg = '@oe-probe/exports';
    const root = join(app, 'node_modules', pkg);
    mkdirSync(root, { recursive: true });
    writeFileSync(
      join(root, 'package.json'),
      JSON.stringify({ name: pkg, type: 'module', exports: { './manifest': entry } }),
    );
    for (const id of ['i', 'd', 'r']) {
      writeFileSync(
        join(root, id + '.js'),
        'export const manifest = ' +
          JSON.stringify({ packageName: pkg, declarations: [], id }) +
          ';',
      );
    }
    for (const anchor of [{ packageRoot: root }, { from: app }, { from: app, packageRoot: root }]) {
      const result = await loadPackageManifest(pkg, anchor);
      if (expected !== 'i' && expected !== 'd') expect(result.status).toBe(expected);
      else expect(result).toMatchObject({ status: 'ok', manifest: { id: expected } });
    }
  },
);
