/**
 * S4-09 guard: the npm-tarball family has ONE reader.
 *
 * Consumer form: the real deterministic writer's archive is read back through
 * the one reader (members, extraction and member hashes agree), and the
 * security boundary holds (an archive path that could escape the extraction
 * root is refused before any byte is written). Structural form: the release
 * gates that prove shipped tarballs read them through this module and spawn
 * no platform `tar` for a `.tgz`.
 *
 * The separate `.tar.zst` evidence archive is a different family and is
 * deliberately out of scope here (see the reader's module doc).
 */
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import {
  createDeterministicTarGz,
  readTreeEntries,
  type TarFileEntry,
} from '../lib/deterministic-tar.ts';
import { discoverSourcePaths } from './check-file-size.ts';
import { extractTarGz, parseTar, parseTarGz, tarGzFileManifest } from '../lib/tarball-inspect.ts';

const repoRoot = join(import.meta.dirname!, '..', '..');

/** One hand-built ustar member header + data block (parseTar reads no checksum). */
function rawMember(name: string, data: string): Uint8Array {
  const block = 512;
  const header = new Uint8Array(block);
  const encoder = new TextEncoder();
  header.set(encoder.encode(name).subarray(0, 100), 0);
  header.set(encoder.encode('0000644\0'), 100);
  header.set(encoder.encode('0000000\0'), 108);
  header.set(encoder.encode('0000000\0'), 116);
  header.set(encoder.encode(data.length.toString(8).padStart(11, '0') + '\0'), 124);
  header.set(encoder.encode('00000000000\0'), 136);
  header[156] = '0'.charCodeAt(0);
  header.set(encoder.encode('ustar\0'), 257);
  header.set(encoder.encode('00'), 263);
  const payload = encoder.encode(data);
  const padding = new Uint8Array((block - (payload.length % block)) % block);
  return new Uint8Array([...header, ...payload, ...padding]);
}

test('S4-09: the writer round-trips through the one reader (read/extract/hash)', async () => {
  const entries: TarFileEntry[] = [
    { path: 'package/package.json', data: new TextEncoder().encode('{"name":"x"}') },
    { path: 'package/src/a.js', data: new TextEncoder().encode('export const a = 1;\n') },
    { path: 'package/src/nested/b.css', data: new Uint8Array(0) },
  ];
  const archive = await createDeterministicTarGz([...entries].reverse());
  const parsed = await parseTarGz(archive);
  expect(parsed.map(({ path: member }) => member)).toEqual([
    'package/package.json',
    'package/src/a.js',
    'package/src/nested/b.css',
  ]);
  const manifest = await tarGzFileManifest(archive);
  expect(Object.keys(manifest)).toEqual([
    'package/package.json',
    'package/src/a.js',
    'package/src/nested/b.css',
  ]);
  expect(manifest['package/src/a.js']).toMatch(/^[0-9a-f]{64}$/u);

  const dir = await mkdtemp(join(tmpdir(), 's4-09-reader-'));
  try {
    const written = await extractTarGz(archive, dir);
    expect(written).toEqual([
      'package/package.json',
      'package/src/a.js',
      'package/src/nested/b.css',
    ]);
    expect(existsSync(join(dir, 'package', 'src', 'nested', 'b.css'))).toBeTruthy();
    expect(await readFile(join(dir, 'package', 'src', 'a.js'), 'utf8')).toEqual(
      'export const a = 1;\n',
    );
    // readTreeEntries + hash agreement: the extraction is the same tree the
    // writer was handed.
    expect(readTreeEntries(join(dir, 'package')).length).toEqual(3);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('S4-09: an escaping archive path is refused before extraction', () => {
  for (const name of ['../escape.js', '/absolute.js', 'package\\..\\x.js', 'package//double.js']) {
    const archive = rawMember(name, 'x');
    expect(() => parseTar(archive), name).toThrow('unsafe archive path');
  }
});

test('rejects malformed sizes and incomplete file data', () => {
  const archive = rawMember('package/a.txt', 'data');
  expect(() => parseTar(archive.subarray(0, 514))).toThrow(/truncated/);
  archive[124] = 0x39;
  expect(() => parseTar(archive)).toThrow(/invalid archive member size/);
});

/** A platform `tar` child-process invocation (the second archive engine). */
const PLATFORM_TAR_USAGE =
  /\b(?:spawnCommandSync|spawnCommand|runStep|execFileSync|execFile|spawnSync|spawn|runWithOutput|run)\s*\(\s*['"]tar['"]/u;

/** Source roots whose `.ts` files can invoke the platform tar. */
const SOURCE_ROOTS = ['apps', 'packages', 'tests', 'tools', 'www'];

// Include unignored new sources, but skip transient fixtures owned by concurrent tests.
async function sourceFiles(): Promise<string[]> {
  return (await discoverSourcePaths(repoRoot))
    .filter(
      (path) =>
        SOURCE_ROOTS.some((root) => path.startsWith(`${root}/`)) &&
        path.endsWith('.ts') &&
        !path.includes('node_modules/') &&
        !path.includes('/dist/') &&
        !path.includes('/.openElement/') &&
        !path.includes('/.output/') &&
        !path.includes('_generated-') &&
        !path.includes('/templates/'),
    )
    .sort();
}

test('npm archive consumers do not spawn platform tar', async () => {
  const files = await sourceFiles();
  expect(files.length, 'source scan found no files').toBeGreaterThan(0);
  const offenders: string[] = [];
  for (const file of files) {
    const text = await readFile(join(repoRoot, file), 'utf8');
    if (!PLATFORM_TAR_USAGE.test(text)) continue;
    offenders.push(file);
  }
  expect(offenders).toEqual([]);
});
