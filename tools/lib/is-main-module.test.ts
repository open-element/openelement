import { realpathSync } from 'node:fs';
import { mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import process from 'node:process';
import { afterEach, describe, expect, test } from 'vitest';
import { isMainModule } from './is-main-module.ts';

const selfPath = fileURLToPath(import.meta.url);
const scratchDirectories: string[] = [];

/**
 * The helper accepts any ImportMeta-shaped object. `main` is absent on the
 * Node 22.12 floor, so tests inject a metadata object without it to force the
 * fallback regardless of the Node the suite runs on.
 */
function meta(fields: { main?: boolean; url?: string }): ImportMeta {
  return fields as unknown as ImportMeta;
}

function fallbackMeta(url = import.meta.url): ImportMeta {
  return meta({ url });
}

async function makeScratchDirectory(): Promise<string> {
  const directory = await mkdtemp(join(tmpdir(), 'oe-is-main-module-'));
  scratchDirectories.push(directory);
  return directory;
}

afterEach(async () => {
  await Promise.all(
    scratchDirectories
      .splice(0)
      .map((directory) => rm(directory, { recursive: true, force: true })),
  );
});

describe('isMainModule', () => {
  test('trusts a boolean meta.main when the runtime exposes it', () => {
    expect(
      isMainModule(meta({ main: true, url: 'file:///not-this-module.ts' }), '/missing/entry.ts'),
    ).toBe(true);
    expect(isMainModule(meta({ main: false, url: import.meta.url }), selfPath)).toBe(false);
  });

  test('falls back to entry-path resolution when meta.main is absent', () => {
    expect(isMainModule(fallbackMeta(), selfPath)).toBe(true);
  });

  test('resolves a relative entry path against the process cwd', () => {
    const relativeEntry = relative(process.cwd(), selfPath);
    expect(isAbsolute(relativeEntry)).toBe(false);
    expect(isMainModule(fallbackMeta(), relativeEntry)).toBe(true);
  });

  test('follows a bin symlink to the module it points at', async () => {
    const directory = await makeScratchDirectory();
    const bin = join(directory, 'openelement');
    await symlink(selfPath, bin);
    expect(bin).not.toBe(selfPath);
    expect(realpathSync(bin)).toBe(realpathSync(selfPath));
    expect(isMainModule(fallbackMeta(), bin)).toBe(true);
  });

  test('returns false when argv[1] is missing', () => {
    const original = process.argv[1];
    Reflect.deleteProperty(process.argv, 1);
    try {
      expect(process.argv[1]).toBeUndefined();
      expect(isMainModule(fallbackMeta())).toBe(false);
    } finally {
      if (original !== undefined) process.argv[1] = original;
    }
    expect(isMainModule(fallbackMeta(), '')).toBe(false);
  });

  test('returns false for a missing entry path instead of throwing', async () => {
    const directory = await makeScratchDirectory();
    const missing = join(directory, 'does-not-exist.ts');
    expect(() => isMainModule(fallbackMeta(), missing)).not.toThrow();
    expect(isMainModule(fallbackMeta(), missing)).toBe(false);
  });

  test('returns false for a directory entry', async () => {
    const directory = await makeScratchDirectory();
    expect(() => isMainModule(fallbackMeta(), directory)).not.toThrow();
    expect(isMainModule(fallbackMeta(), directory)).toBe(false);
  });

  test('returns false when the module is imported rather than executed', () => {
    // On Node 24 `import.meta.main` is a boolean (false in the test worker); on
    // Node 22 it is undefined and the fallback compares argv[1] with this test
    // module. Both runtimes must report "not the entry".
    expect(isMainModule(import.meta)).toBe(false);
    expect(isMainModule(fallbackMeta())).toBe(false);
  });
});
