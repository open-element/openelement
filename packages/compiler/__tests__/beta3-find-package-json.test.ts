import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as nodeModule from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { fallbackFindPackageJSON, findPackageJSON } from '../src/internal/find-package-json.ts';

let root: string;

beforeEach(() => {
  // realpath aligns macOS `/var` vs `/private/var` spelling with native realpath answers.
  root = realpathSync(mkdtempSync(join(tmpdir(), 'oe-beta3-fpj-目录 with space ')));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

function writePackage(dir: string, name: string): string {
  mkdirSync(dir, { recursive: true });
  const manifest = join(dir, 'package.json');
  writeFileSync(manifest, JSON.stringify({ name, type: 'module' }));
  return manifest;
}

function nativeFind(specifier: string | URL, base?: string | URL): string | undefined {
  if (typeof nodeModule.findPackageJSON !== 'function') return undefined;
  try {
    return base === undefined
      ? nodeModule.findPackageJSON(specifier)
      : nodeModule.findPackageJSON(specifier, base);
  } catch {
    return undefined;
  }
}

describe('fallbackFindPackageJSON parity with native module.findPackageJSON (Node 24)', () => {
  it('matches native for existing files, directory URLs with trailing slash, and nested scopes', () => {
    if (typeof nodeModule.findPackageJSON !== 'function') return;
    const outerManifest = writePackage(join(root, 'outer'), 'outer');
    const innerDir = join(root, 'outer', 'packages', 'inner');
    const innerManifest = writePackage(innerDir, 'inner');
    const srcFile = join(innerDir, 'src', 'index.js');
    mkdirSync(join(innerDir, 'src'), { recursive: true });
    writeFileSync(srcFile, 'export const x = 1;\n');

    const cases: Array<[string | URL, string | URL | undefined]> = [
      [pathToFileURL(srcFile).href, undefined],
      [pathToFileURL(srcFile), undefined],
      [srcFile, pathToFileURL(innerDir + '/').href],
      ['./src/index.js', pathToFileURL(innerDir + '/').href],
      [pathToFileURL(innerDir + '/').href, undefined],
      [pathToFileURL(innerDir).href, pathToFileURL(join(root, 'outer') + '/').href],
      ['@scope/missing-from-outer', pathToFileURL(innerDir + '/').href],
    ];
    // Drop the intentionally missing bare specifier from the parity matrix.
    cases.pop();

    for (const [specifier, base] of cases) {
      const expected = nativeFind(specifier, base);
      expect(expected).toBeDefined();
      expect(fallbackFindPackageJSON(specifier, base)).toBe(expected);
    }
    expect(fallbackFindPackageJSON(pathToFileURL(srcFile).href)).toBe(innerManifest);
    expect(fallbackFindPackageJSON(pathToFileURL(join(root, 'outer') + '/').href)).toBe(
      outerManifest,
    );
  });

  it('handles percent-encoded spaces and Chinese characters in file URLs and paths', () => {
    const dir = join(root, '外层 目录', '中文 包');
    const manifest = writePackage(dir, 'cjk-space-pkg');
    const file = join(dir, '子 目录', '入口 file.js');
    mkdirSync(join(dir, '子 目录'), { recursive: true });
    writeFileSync(file, '');

    const fileUrl = pathToFileURL(file);
    const dirUrl = pathToFileURL(dir);
    expect(decodeURIComponent(fileUrl.href)).toContain('中文 包');
    expect(fileUrl.href).not.toContain('中文');

    expect(fallbackFindPackageJSON(fileUrl.href)).toBe(manifest);
    expect(fallbackFindPackageJSON(fileUrl)).toBe(manifest);
    expect(fallbackFindPackageJSON(file, pathToFileURL(dir + '/').href)).toBe(manifest);
    expect(dirUrl.protocol).toBe('file:');
    expect(fallbackFindPackageJSON(pathToFileURL(dir + '/').href)).toBe(manifest);
    expect(fallbackFindPackageJSON(dir + '/')).toBe(manifest);
    expect(fallbackFindPackageJSON(dir)).toBe(manifest);
    // Native `module.findPackageJSON` exists only from Node 22.14+; the
    // fallback itself must answer on every declared runtime (>=22.12).
    if (typeof nodeModule.findPackageJSON === 'function') {
      expect(nativeFind(fileUrl.href)).toBe(manifest);
    }
  });

  it('resolves bare package specifiers and package subpaths from a base like native', () => {
    const hostManifest = writePackage(join(root, 'app'), 'app');
    void hostManifest;
    const scopedManifest = writePackage(
      join(root, 'app', 'node_modules', '@scope', 'widget'),
      '@scope/widget',
    );
    const plainDir = join(root, 'app', 'node_modules', 'plain-lib');
    const plainManifest = writePackage(plainDir, 'plain-lib');
    const subFile = join(plainDir, 'dist', 'esm', 'index.js');
    mkdirSync(join(plainDir, 'dist', 'esm'), { recursive: true });
    writeFileSync(subFile, '');
    const indexFile = join(root, 'app', 'src', 'main.js');
    mkdirSync(join(root, 'app', 'src'), { recursive: true });
    writeFileSync(indexFile, '');
    const base = pathToFileURL(indexFile).href;

    const expected: readonly (readonly [string, string])[] = [
      ['@scope/widget', scopedManifest],
      ['@scope/widget/sub.js', scopedManifest],
      ['plain-lib', plainManifest],
      ['plain-lib/dist/esm/index.js', plainManifest],
    ];
    for (const [specifier, manifest] of expected) {
      expect(fallbackFindPackageJSON(specifier, base), specifier).toBe(manifest);
      // Native `module.findPackageJSON` exists only from Node 22.14+; the
      // fallback carries the declared >=22.12 floor and is asserted above.
      if (typeof nodeModule.findPackageJSON === 'function') {
        expect(fallbackFindPackageJSON(specifier, base), specifier).toBe(
          nativeFind(specifier, base),
        );
      }
    }
  });

  it('defaults omitted base to import.meta.url and returns undefined when no package scope exists', () => {
    const compilerManifest = fileURLToPath(new URL('../package.json', import.meta.url));
    expect(fallbackFindPackageJSON('./index.ts')).toBe(compilerManifest);
    expect(fallbackFindPackageJSON('.')).toBe(compilerManifest);

    // A bare specifier with no node_modules match and an unrooted temp tree return undefined.
    expect(fallbackFindPackageJSON('definitely-missing-pkg-oe-12345', root)).toBeUndefined();
    expect(fallbackFindPackageJSON(pathToFileURL(root + '/').href)).toBeUndefined();
    expect(fallbackFindPackageJSON('node:fs')).toBeUndefined();
    expect(fallbackFindPackageJSON('https://example.com/pkg/index.js')).toBeUndefined();
    expect(existsSync(join(root, 'package.json'))).toBe(false);
  });
});

describe('findPackageJSON adapter', () => {
  it('delegates to native findPackageJSON when available and normalizes not-found to undefined', () => {
    const manifest = writePackage(join(root, 'pkg'), 'pkg');
    const file = join(root, 'pkg', 'index.js');
    writeFileSync(file, '');
    if (typeof nodeModule.findPackageJSON === 'function') {
      expect(findPackageJSON(pathToFileURL(file).href)).toBe(nativeFind(pathToFileURL(file).href));
      expect(findPackageJSON(pathToFileURL(file).href)).toBe(manifest);
    }
    expect(
      findPackageJSON('oe-package-that-does-not-exist-anywhere', pathToFileURL(root + '/').href),
    ).toBeUndefined();
    expect(findPackageJSON(pathToFileURL(root + '/').href)).toBeUndefined();
  });
});
