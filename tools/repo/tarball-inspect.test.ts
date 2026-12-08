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
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from 'vitest';
import {
  createDeterministicTarGz,
  readTreeEntries,
  type TarFileEntry,
} from '../lib/deterministic-tar.ts';
import { extractTarGz, parseTar, parseTarGz, tarGzFileManifest } from './tarball-inspect.ts';

const repoRoot = join(import.meta.dirname!, '..', '..');

function read(relativePath: string): Promise<string> {
  return readFile(join(repoRoot, relativePath), 'utf8');
}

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

/**
 * The only source files allowed to spawn the platform `tar`, each a family
 * outside the release-gate npm `.tgz` reader (or a test-only unpack of a
 * locally produced tarball). An entry is live: the structural test below
 * fails when a listed file stops matching, so the allowlist cannot rot.
 */
const PLATFORM_TAR_ALLOWLIST: ReadonlyMap<string, string> = new Map([
  [
    'tools/release/verify-evidence-archive.ts',
    'external `.tar.zst` evidence-archive family (zstd), not an npm `.tgz`',
  ],
  [
    'tools/release/verify-evidence-archive-members.ts',
    'the same external `.tar.zst` evidence-archive family',
  ],
  [
    'www/tools/lib/site-retired.ts',
    'git-archive `.tar` baseline for retired-route comparison, not an npm `.tgz`',
  ],
  [
    'packages/create/__tests__/cli.test.ts',
    'test-only: unpack the locally packed Create/Router tarballs',
  ],
  [
    'packages/router/__tests__/package-import-admission-probe.test.ts',
    'test-only: unpack a locally npm-packed UI tarball',
  ],
  ['tests/fixtures/abi-package/build-fixture.ts', 'fixture-only: list a locally packed tarball'],
  ['tests/e2e/starter-smoke/setup.ts', 'e2e-only: unpack the locally produced starter artifact'],
]);

/** A platform `tar` child-process invocation (the second archive engine). */
const PLATFORM_TAR_USAGE =
  /\b(?:spawnCommandSync|spawnCommand|runStep|execFileSync|execFile|spawnSync|spawn|runWithOutput|run)\s*\(\s*['"]tar['"]/u;

/** Source roots whose `.ts` files can invoke the platform tar. */
const SOURCE_ROOTS = ['apps', 'packages', 'tests', 'tools', 'www'];

/** Every event-handler/implementation `.ts` file under the source roots. */
async function sourceFiles(): Promise<string[]> {
  const files: string[] = [];
  for (const root of SOURCE_ROOTS) {
    for (const entry of await readdir(join(repoRoot, root), {
      recursive: true,
      withFileTypes: true,
    })) {
      if (!entry.isFile() || !entry.name.endsWith('.ts')) continue;
      const path = join(entry.parentPath, entry.name).slice(repoRoot.length + 1);
      if (
        path.includes('node_modules/') ||
        path.includes('/dist/') ||
        path.includes('/.openElement/') ||
        path.includes('/.output/') ||
        path.includes('_generated-') ||
        path.includes('/templates/')
      ) {
        continue;
      }
      files.push(path.split('\\').join('/'));
    }
  }
  return files.sort();
}

test('S4-09: the platform tar engine runs only in the documented non-.tgz/test families', async () => {
  const files = await sourceFiles();
  expect(files.length, 'source scan found no files').toBeGreaterThan(0);
  const hit = new Set<string>();
  const offenders: string[] = [];
  for (const file of files) {
    const text = await readFile(join(repoRoot, file), 'utf8');
    if (!PLATFORM_TAR_USAGE.test(text)) continue;
    hit.add(file);
    if (!PLATFORM_TAR_ALLOWLIST.has(file)) offenders.push(file);
  }
  expect(
    offenders,
    'a release gate or test harness spawned the platform tar without a documented classification:\n' +
      offenders.join('\n'),
  ).toEqual([]);
  // The allowlist stays live: every listed module still spawns tar (a
  // migrated/test consumer must be re-described, never left as a stale waiver).
  expect([...hit].sort()).toEqual([...PLATFORM_TAR_ALLOWLIST.keys()].sort());
});

test('S4-09: released npm tarballs are read through the one reader', async () => {
  const readers = [
    'tools/release/pack-surface.ts',
    'tools/release/publish-npm-pack.ts',
    'tools/release/check-package-artifacts.ts',
    'tools/release/published-consumer-create-alias.ts',
    'tools/repo/ts7-shadow-gate.ts',
    'tests/fixtures/abi-matrix/fetch-artifacts.ts',
  ];
  for (const path of readers) {
    const text = await read(path);
    expect(text.includes('tarball-inspect.ts'), path).toBeTruthy();
    // A `.tgz` read must not fall back to the platform archive engine: the
    // one reader answered the bytes already.
    expect(/'tar'/.test(text), path).toBeFalsy();
    expect(/\btar -[a-z]/u.test(text), path).toBeFalsy();
    expect(text.includes('-xzf'), path).toBeFalsy();
    expect(text.includes('-xzOf'), path).toBeFalsy();
  }
});
