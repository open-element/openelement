/**
 * scanPackageManifests — the import-failure discrimination:
 *   - a package that is not installed fails with its own classified error
 *     (OE_PACKAGE_ISLAND_PACKAGE_MISSING) BEFORE the root-entry fallback can
 *     run and bury the cause under a second import failure;
 *   - a package installed without a ./manifest subpath export still falls
 *     back to the root entry (the root-entry contract), failing with the
 *     manifest-shape error when the root entry exports no manifest.
 * Both paths stay fail-loud: nothing is silently skipped.
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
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
  // The old shape surfaced the root-entry fallback failure instead; the two
  // failure modes must stay distinguishable in the final message.
  expect(error.message).not.toContain('Failed to scan package manifest');
});

test('scanPackageManifests: a package without a ./manifest subpath falls back to the root entry', async () => {
  // @openelement/element has an exports map without ./manifest; its root
  // entry imports cleanly but exports no manifest, so the fallback lands on
  // the manifest-shape error — the fallback ran, not a missing package.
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

  // A prefix match on the package name would mistake this dependency for the package itself.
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

test('bare discovery skips a browser-only legacy root and fails on a manifest dependency miss', () => {
  const root = mkdtempSync(join(tmpdir(), 'oe-bare-manifest-resolution-'));
  onTestFinished(() => rmSync(root, { recursive: true, force: true }));
  for (const [pkg, exports, filename, source] of [
    [
      'legacy',
      { '.': './root.js' },
      'root.js',
      'throw new ReferenceError("window is not defined");',
    ],
    [
      'broken',
      { './manifest': './manifest.js' },
      'manifest.js',
      "import '@oe-probe/missing-helper';",
    ],
  ] as const) {
    const dir = join(root, 'node_modules', '@oe-probe', pkg);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ type: 'module', exports }));
    writeFileSync(join(dir, filename), source);
  }
  const scanner = new URL('../src/vite/internal/ssg/island-scanner.ts', import.meta.url).href;
  const parentURL = pathToFileURL(join(root, 'app.js')).href;
  const run = spawnSync(
    process.execPath,
    [
      '--input-type=module',
      '--eval',
      `
    import assert from 'node:assert/strict';
    import { registerHooks } from 'node:module';
    import { scanPackageManifests } from ${JSON.stringify(scanner)};

    // Resolve the two fixture packages from the isolated install using Node's resolver.
    const parentURL = process.argv[1];
    registerHooks({
      resolve(specifier, context, nextResolve) {
        const fromFixture = /^@oe-probe\\/(legacy|broken)(\\/|$)/.test(specifier);
        return nextResolve(specifier, fromFixture ? { ...context, parentURL } : context);
      },
    });
    assert.deepEqual(await scanPackageManifests(['@oe-probe/legacy']), []);
    await assert.rejects(scanPackageManifests(['@oe-probe/broken']), (error) => {
      assert.equal(error.code, 'PACKAGE_SCAN_ERROR');
      assert.equal(error.cause?.code, 'ERR_MODULE_NOT_FOUND');
      assert.match(error.cause?.message, /missing-helper/);
      return true;
    });
  `,
      parentURL,
    ],
    { encoding: 'utf8' },
  );
  expect(run.status, run.stderr).toEqual(0);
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
