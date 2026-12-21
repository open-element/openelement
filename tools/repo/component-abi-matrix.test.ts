/**
 * A18-05 ABI compatibility matrix — unit tests for the lock/cache/runner contract.
 *
 * The four end-to-end cells need the npm registry, a pinned git history, git
 * worktrees and ~90 s of builds, so they run as the matrix task
 * (`@openelement/tools-repo#component-abi:matrix:check`) rather than in this
 * suite. Everything that can fail the matrix for a wrong REASON is unit-tested
 * here without network, artifacts or npm:
 *
 *  - the committed lock is internally consistent (pins, cells, versions) and a
 *    hand-edited lock that weakens the claim fails closed;
 *  - the expected coded diagnostic is the one the shipped compiler validator
 *    declares (a renamed shipped code fails here, not silently in CI);
 *  - cache materialization is hash-verified: a tampered cached artifact fails
 *    closed, a pinned-sha mismatch fails closed, an incomplete offline cache
 *    fails closed (UNRUN, never a pass), and a same-key cache hit never
 *    regenerates;
 *  - cell observations are compared against the declared green/mismatch
 *    outcome including the named versions and "nothing emitted";
 *  - an unavailable artifact classifies as UNRUN with a non-zero exit code.
 */

import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  symlinkSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { createScratchFixture } from './component-abi-matrix-test-helpers.ts';
import { COMPONENT_ABI_DIAGNOSTIC } from '../../packages/compiler/src/internal/compiler/semantic-ir/generated-element/component-package.ts';
import {
  ArtifactHashMismatchError,
  ArtifactTamperedError,
  CACHE_FORMAT,
  CacheError,
  OfflineCacheIncompleteError,
  artifactKey,
  cacheEntryKey,
  cacheFilePath,
  ensureArtifact,
  readCacheManifest,
  sha256Bytes,
  sha256File,
  verifyMaterializedArtifact,
  writeCacheManifest,
  type CacheManifest,
} from '../../tests/fixtures/abi-matrix/cache.ts';
import {
  ArtifactUnavailableError,
  candidateKey,
  createCandidateTree,
  describeCandidate,
  parseArgs,
  type CandidateState,
} from '../../tests/fixtures/abi-matrix/fetch-artifacts.ts';
import {
  EXPECTED_MISMATCH_CODES,
  LockValidationError,
  compareCell,
  deriveExpectation,
  loadLock,
  validateLock,
  type ArtifactEntry,
  type MatrixCell,
  type MatrixLock,
} from '../../tests/fixtures/abi-matrix/lock.ts';
import { classifyMatrixFailure } from '../../tests/fixtures/abi-matrix/run-matrix.ts';

const MATRIX_DIR = join(import.meta.dirname!, '..', '..', 'tests/fixtures/abi-matrix');
const scratch = createScratchFixture();

/** A mutable view of the lock for the failure-injection tests (the validated document is readonly). */
interface MutableLock {
  versions: { runtime: { published: string; candidate: string } };
  candidate: { targetVersion: string };
  artifacts: Record<
    string,
    {
      source: Record<string, unknown>;
      outputs: Array<{ sha256: string | null }>;
      sha256Policy?: string;
    }
  >;
  cells: Array<{ id: string; package: string; runtime: string; expect: Record<string, unknown> }>;
}

function cloneLock(): MutableLock {
  return structuredClone(loadLock()) as unknown as MutableLock;
}

function cell(lock: MatrixLock, id: string): MatrixCell {
  const found = lock.cells.find((candidate) => candidate.id === id);
  expect(found, `cell ${id}`).toBeDefined();
  return found!;
}

function mutableCell(lock: MutableLock, id: string): MutableLock['cells'][number] {
  const found = lock.cells.find((entry) => entry.id === id);
  expect(found, `cell ${id}`).toBeDefined();
  return found!;
}

function expectLockRefusal(lock: MutableLock, path: string): void {
  try {
    validateLock(lock);
    throw new Error('validateLock accepted an invalid lock');
  } catch (error) {
    expect(error, `expected a LockValidationError for ${path}`).toBeInstanceOf(LockValidationError);
    expect((error as LockValidationError).message).toContain(path);
  }
}

// ─── committed lock ────────────────────────────────────────────────────────

describe('committed abi-matrix lock', () => {
  test('is valid and covers the four package×runtime cells', () => {
    const lock = loadLock();
    expect(lock.lockFormat).toBe(1);
    expect(Object.keys(lock.artifacts)).toHaveLength(6);
    expect(lock.cells).toHaveLength(4);
    const outcomes = lock.cells.map((entry) => entry.expect.outcome).sort();
    expect(outcomes).toEqual(['green', 'green', 'mismatch', 'mismatch']);
    // The claim text must not promise an N−1 window or ABI v2.
    expect(lock.claims.nMinusOne).toMatch(/not promised/i);
    expect(lock.claims.abiV2).toMatch(/not established/i);
  });

  test('pins the immutable Alpha18 inputs and records the candidate sha policy', () => {
    const lock = loadLock();
    const elementA18 = lock.artifacts['element-a18']!;
    expect(elementA18.source.type).toBe('npm');
    expect(elementA18.source).toMatchObject({
      spec: '@openelement/element@1.0.0-alpha.18',
      integrity: expect.stringMatching(/^sha512-/),
    });
    expect(elementA18.outputs[0]!.sha256).toMatch(/^[0-9a-f]{64}$/);
    const toolchainA18 = lock.artifacts['toolchain-a18']!;
    expect(toolchainA18.source.type).toBe('npm');
    expect(toolchainA18.outputs.map((output) => output.role)).toEqual([
      'protocol',
      'compiler',
      'router',
    ]);
    expect(toolchainA18.outputs.every((output) => /^[0-9a-f]{64}$/.test(output.sha256 ?? ''))).toBe(
      true,
    );
    const packageA18 = lock.artifacts['component-package-a18']!;
    expect(packageA18.source).toMatchObject({
      type: 'repo',
      commit: '4c9d1c300072314a2244d53f089a06a02334fa78',
      producerEntry: true,
    });
    expect(packageA18.runtimePin).toBe('1.0.0-alpha.18');
    for (const id of ['element-a20', 'toolchain-a20', 'component-package-a20']) {
      const artifact = lock.artifacts[id]!;
      expect(artifact.source.type, id).toBe('candidate-tree');
      expect(
        artifact.outputs.every((output) => output.sha256 === null),
        id,
      ).toBe(true);
      expect(artifact.sha256Policy, id).toMatch(/recorded per run/);
    }
  });

  test('the three version generations are reported independently', () => {
    const lock = loadLock();
    expect(lock.versions.schema.published).toBe(lock.versions.schema.candidate);
    expect(lock.versions.abi.published).toBe(lock.versions.abi.candidate);
    expect(lock.versions.runtime.published).not.toBe(lock.versions.runtime.candidate);
    expect(lock.versions.schema.constant).toBe('COMPONENT_MANIFEST_SCHEMA_VERSION');
    expect(lock.versions.abi.constant).toBe('COMPONENT_ABI_VERSION');
  });

  test('the declared mismatch codes must be the shipped compiler legitimately emits', () => {
    // Drift guard: the lock's allowlist is local (no compiler import in the data
    // module), so this test is what pins it to the shipped diagnostic family.
    const shipped = Object.values(COMPONENT_ABI_DIAGNOSTIC).sort();
    expect([...EXPECTED_MISMATCH_CODES].sort()).toEqual(shipped);
    const lock = loadLock();
    for (const entry of lock.cells) {
      if (entry.expect.outcome === 'mismatch') expect(shipped).toContain(entry.expect.code);
    }
  });

  test('the artifact cache directory is git-ignored', () => {
    const ignored = spawnSync(
      'git',
      [
        '-C',
        join(MATRIX_DIR, '..', '..', '..'),
        'check-ignore',
        '-q',
        'tests/fixtures/abi-matrix/.cache/x.tgz',
      ],
      { encoding: 'utf8' },
    );
    expect(ignored.status, 'tests/fixtures/abi-matrix/.cache/ must be git-ignored').toBe(0);
  });
});

// ─── lock validation fails closed ─────────────────────────────────────────

describe('lock validation rejects weakened claims', () => {
  test('a green cell whose pins differ', () => {
    const lock = cloneLock();
    mutableCell(lock, 'a18-package__a18-element').expect = {
      outcome: 'mismatch',
      code: 'OEIR_COMPONENT_PACKAGE_RUNTIME_MISMATCH',
    };
    expectLockRefusal(lock, '/cells[0]/expect/outcome');
  });

  test('a mismatch cell with an unshipped diagnostic code', () => {
    const lock = cloneLock();
    mutableCell(lock, 'a18-package__a20-element').expect.code = 'OEIR_NOT_A_SHIPPED_CODE';
    expectLockRefusal(lock, '/cells[1]/expect/code');
  });

  test('a mismatch cell that tolerates emitted output', () => {
    const lock = cloneLock();
    mutableCell(lock, 'a18-package__a20-element').expect.emitted = true;
    expectLockRefusal(lock, '/cells[1]/expect/emitted');
  });

  test('a mismatch cell that names the wrong expected version', () => {
    const lock = cloneLock();
    mutableCell(lock, 'a20-package__a18-element').expect.expectedVersion = '1.0.0-alpha.18';
    expectLockRefusal(lock, '/cells[2]/expect/expectedVersion');
  });

  test('a dropped matrix cell (the claim would silently shrink)', () => {
    const lock = cloneLock();
    lock.cells = lock.cells.filter((entry) => entry.id !== 'a20-package__a20-element');
    expectLockRefusal(lock, '/cells');
  });

  test('a duplicated cell pair / duplicate id', () => {
    const duplicated = cloneLock();
    duplicated.cells.push(structuredClone(duplicated.cells[0]));
    expectLockRefusal(duplicated, '/cells[4]');
  });

  test('an npm artifact without its pinned sha256', () => {
    const lock = cloneLock();
    lock.artifacts['element-a18'].outputs[0].sha256 = null;
    lock.artifacts['element-a18'].sha256Policy = 'recorded per run';
    expectLockRefusal(lock, '/artifacts/element-a18/outputs');
  });

  test('a candidate-tree artifact with a fixed sha256 (a pin that would qualify a different tree)', () => {
    const lock = cloneLock();
    lock.artifacts['element-a20'].outputs[0].sha256 = 'a'.repeat(64);
    expectLockRefusal(lock, '/artifacts/element-a20/outputs');
  });

  test('a repo artifact without its pinned sha256', () => {
    const lock = cloneLock();
    lock.artifacts['component-package-a18'].outputs[0].sha256 = null;
    lock.artifacts['component-package-a18'].sha256Policy = 'recorded per run';
    expectLockRefusal(lock, '/artifacts/component-package-a18/outputs');
  });

  test('a cell that references the wrong artifact kind', () => {
    const lock = cloneLock();
    lock.cells[0].runtime = 'toolchain-a20';
    expectLockRefusal(lock, '/cells[0]/runtime');
  });

  test('a candidate plan whose target is not the candidate runtime version', () => {
    const lock = cloneLock();
    lock.candidate.targetVersion = '1.0.0-alpha.18';
    expectLockRefusal(lock, '/candidate/targetVersion');
  });

  test('an npm source whose tarball URL is not https', () => {
    const lock = cloneLock();
    lock.artifacts['element-a18'].source.tarballUrl =
      'http://registry.npmjs.org/@openelement/element/-/element-1.0.0-alpha.18.tgz';
    expectLockRefusal(lock, '/artifacts/element-a18/source/tarballUrl');
  });
});

// ─── expected-cell outcomes ───────────────────────────────────────────────

describe('cell expectation algebra', () => {
  test('the satisfaction relation of every declared cell matches its versions', () => {
    const lock = loadLock();
    for (const entry of lock.cells) {
      const expectation = deriveExpectation(lock, entry);
      const matches = expectation.expectedVersion === expectation.actualVersion;
      expect(expectation.outcome === 'green', entry.id).toBe(matches);
      expect(expectation.emitted, entry.id).toBe(expectation.outcome === 'green');
    }
  });

  test('a matching observation passes and a wrong outcome fails', () => {
    const lock = loadLock();
    const green = cell(lock, 'a18-package__a18-element');
    const expected = deriveExpectation(lock, green);
    expect(compareCell(lock, green, { ...expected, outcome: 'green' })).toEqual([]);
    expect(compareCell(lock, green, { ...expected, outcome: 'mismatch' })).toContain(
      'outcome mismatch != expected green',
    );
    expect(compareCell(lock, green, { ...expected, outcome: 'green', code: 'OEIR_X' })).toContain(
      'green cell produced diagnostic OEIR_X',
    );
  });

  test('a cross-version observation must name the declared code and both versions', () => {
    const lock = loadLock();
    const cross = cell(lock, 'a18-package__a20-element');
    const expected = deriveExpectation(lock, cross);
    expect(compareCell(lock, cross, { ...expected, outcome: 'mismatch' })).toEqual([]);
    const wrongCode = compareCell(lock, cross, {
      ...expected,
      outcome: 'mismatch',
      code: 'OEIR_COMPONENT_PACKAGE_ABI_UNSUPPORTED',
    });
    expect(wrongCode.join(' ')).toContain('diagnostic OEIR_COMPONENT_PACKAGE_ABI_UNSUPPORTED');
    const swapped = compareCell(lock, cross, {
      ...expected,
      outcome: 'mismatch',
      expectedVersion: expected.actualVersion,
      actualVersion: expected.expectedVersion,
    });
    expect(swapped.join(' ')).toContain('expectedVersion');
    expect(swapped.join(' ')).toContain('actualVersion');
    const emitted = compareCell(lock, cross, { ...expected, outcome: 'mismatch', emitted: true });
    expect(emitted.join(' ')).toContain('emitted true != declared false');
  });
});

// ─── cache: hash-verified, fail-closed ────────────────────────────────────

interface CacheWorkerResult {
  readonly outcome: string;
  readonly path: string;
}

/** Run a real independent Node process against the cache (not Promise-only locking). */
function runCacheWorker(options: {
  cacheDir: string;
  artifact: ArtifactEntry;
  key: string;
  fileName: string;
  bytes: string;
  marker: string;
}): Promise<CacheWorkerResult> {
  const cacheModule = pathToFileURL(join(MATRIX_DIR, 'cache.ts')).href;
  const source = `
    import { appendFileSync } from 'node:fs';
    import { ensureArtifact } from ${JSON.stringify(cacheModule)};
    const result = await ensureArtifact({
      artifactId: 'component-package-a20',
      artifact: ${JSON.stringify(options.artifact)},
      cacheDir: ${JSON.stringify(options.cacheDir)},
      key: ${JSON.stringify(options.key)},
      offline: false,
      generate: async () => {
        appendFileSync(${JSON.stringify(options.marker)}, ${JSON.stringify(`${options.key}\n`)});
        await new Promise((resolve) => setTimeout(resolve, 150));
        return new Map([[${JSON.stringify(options.fileName)}, Buffer.from(${JSON.stringify(options.bytes)})]]);
      },
    });
    console.log(JSON.stringify({ outcome: result.outcome, path: result.files[${JSON.stringify(options.fileName)}].path }));
  `;
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '--eval', source]);
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => (stdout += chunk));
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => (stderr += chunk));
    child.on('error', reject);
    child.on('close', (status, signal) => {
      if (status !== 0) {
        reject(
          new Error(`cache worker status=${String(status)} signal=${String(signal)}\n${stderr}`),
        );
      } else {
        resolve(JSON.parse(stdout) as CacheWorkerResult);
      }
    });
  });
}

describe('artifact cache', () => {
  const artifact: ArtifactEntry = loadLock().artifacts['component-package-a20']!;
  const key = 'candidate:tree:overlay:1.0.0-alpha.20:g1';
  const fileName = artifact.outputs[0]!.fileName;
  const bytes = Buffer.from('component package bytes\n');

  function request(cacheDir: string, offline = false) {
    return {
      artifactId: 'component-package-a20',
      artifact,
      cacheDir,
      key,
      offline,
      generate: (): Promise<Map<string, Buffer>> =>
        Promise.resolve(new Map([[fileName, Buffer.from('component package bytes\n')]])),
    };
  }

  test('generates once, then serves a verified cache hit without regenerating', async () => {
    const cacheDir = scratch();
    const manifest = readCacheManifest(cacheDir);
    const first = await ensureArtifact(request(cacheDir), manifest);
    expect(first.outcome).toBe('generated');
    writeCacheManifest(cacheDir, manifest);
    expect(sha256File(cacheFilePath(cacheDir, 'component-package-a20', key, fileName))).toBe(
      sha256Bytes(bytes),
    );

    const reloaded = readCacheManifest(cacheDir);
    let regenerated = 0;
    const second = await ensureArtifact(
      {
        ...request(cacheDir),
        generate: () => {
          regenerated += 1;
          return Promise.resolve(new Map([[fileName, bytes]]));
        },
      },
      reloaded,
    );
    expect(second.outcome).toBe('cache-hit');
    expect(regenerated).toBe(0);
    expect(second.files[fileName]!.sha256).toBe(sha256Bytes(bytes));
  });

  test('a TAMPERED cached artifact fails closed and is never silently overwritten', async () => {
    const cacheDir = scratch();
    const manifest = readCacheManifest(cacheDir);
    await ensureArtifact(request(cacheDir), manifest);
    writeCacheManifest(cacheDir, manifest);
    writeFileSync(
      cacheFilePath(cacheDir, 'component-package-a20', key, fileName),
      'tampered bytes',
    );

    let regenerated = 0;
    const outcome = ensureArtifact(
      {
        ...request(cacheDir),
        generate: () => {
          regenerated += 1;
          return Promise.resolve(new Map([[fileName, bytes]]));
        },
      },
      readCacheManifest(cacheDir),
    );
    await expect(outcome).rejects.toBeInstanceOf(ArtifactTamperedError);
    await expect(outcome).rejects.toThrow(/TAMPERED/);
    expect(regenerated).toBe(0);
    expect(
      readFileSync(cacheFilePath(cacheDir, 'component-package-a20', key, fileName), 'utf8'),
    ).toBe('tampered bytes');
  });

  test('a pinned artifact generated with the wrong bytes fails closed before caching', async () => {
    const cacheDir = scratch();
    const pinned = loadLock().artifacts['component-package-a18']!;
    const pinnedName = pinned.outputs[0]!.fileName;
    await expect(
      ensureArtifact(
        {
          artifactId: 'component-package-a18',
          artifact: pinned,
          cacheDir,
          key: artifactKey('component-package-a18', pinned),
          offline: false,
          generate: () =>
            Promise.resolve(new Map([[pinnedName, Buffer.from('not the pinned bytes')]])),
        },
        readCacheManifest(cacheDir),
      ),
    ).rejects.toBeInstanceOf(ArtifactHashMismatchError);
    // Nothing was committed to the cache: no manifest entry, no file.
    expect(
      readCacheManifest(cacheDir).entries[
        cacheEntryKey('component-package-a18', artifactKey('component-package-a18', pinned))
      ],
    ).toBeUndefined();
  });

  test('an incomplete offline cache is UNRUN-shaped, never a pass', async () => {
    const cacheDir = scratch();
    await expect(
      ensureArtifact(request(cacheDir, true), readCacheManifest(cacheDir)),
    ).rejects.toBeInstanceOf(OfflineCacheIncompleteError);
    await expect(
      ensureArtifact(request(cacheDir, true), readCacheManifest(cacheDir)),
    ).rejects.toThrow(/offline cache is incomplete/);
  });

  test('an offline run with a complete, verified cache succeeds', async () => {
    const cacheDir = scratch();
    const manifest = readCacheManifest(cacheDir);
    await ensureArtifact(request(cacheDir), manifest);
    writeCacheManifest(cacheDir, manifest);
    const offline = await ensureArtifact(request(cacheDir, true), readCacheManifest(cacheDir));
    expect(offline.outcome).toBe('cache-hit');
    expect(offline.files[fileName]!.sha256).toBe(sha256Bytes(bytes));
  });

  test('a changed cache key regenerates instead of serving stale bytes', async () => {
    const cacheDir = scratch();
    const manifest = readCacheManifest(cacheDir);
    await ensureArtifact(request(cacheDir), manifest);
    const changed = await ensureArtifact(
      {
        ...request(cacheDir),
        key: `${key}-next`,
        generate: () => Promise.resolve(new Map([[fileName, Buffer.from('second generation')]])),
      },
      manifest,
    );
    expect(changed.outcome).toBe('generated');
    expect(changed.files[fileName]!.sha256).toBe(sha256Bytes(Buffer.from('second generation')));
    expect(changed.files[fileName]!.path).not.toBe(
      cacheFilePath(cacheDir, 'component-package-a20', key, fileName),
    );
    expect(
      readFileSync(cacheFilePath(cacheDir, 'component-package-a20', key, fileName), 'utf8'),
    ).toBe('component package bytes\n');
    expect(Object.keys(manifest.entries)).toHaveLength(2);
  });

  test('a generator producing an undeclared file fails closed', async () => {
    const cacheDir = scratch();
    await expect(
      ensureArtifact(
        {
          ...request(cacheDir),
          generate: () =>
            Promise.resolve(
              new Map([
                [fileName, bytes],
                ['extra.tgz', Buffer.from('x')],
              ]),
            ),
        },
        readCacheManifest(cacheDir),
      ),
    ).rejects.toBeInstanceOf(CacheError);
  });

  test('rehashes an artifact again immediately before use', async () => {
    const cacheDir = scratch();
    const materialized = await ensureArtifact(request(cacheDir), readCacheManifest(cacheDir));
    writeFileSync(materialized.files[fileName]!.path, 'changed after materialization');
    expect(() => verifyMaterializedArtifact(materialized)).toThrow(ArtifactTamperedError);
  });

  test('separate processes cannot overwrite different candidate keys', async () => {
    const cacheDir = scratch();
    const marker = join(cacheDir, 'generations.log');
    const [first, second] = await Promise.all([
      runCacheWorker({ cacheDir, artifact, key, fileName, bytes: 'first key', marker }),
      runCacheWorker({
        cacheDir,
        artifact,
        key: `${key}-other`,
        fileName,
        bytes: 'second key',
        marker,
      }),
    ]);
    expect(first.path).not.toBe(second.path);
    expect(readFileSync(first.path, 'utf8')).toBe('first key');
    expect(readFileSync(second.path, 'utf8')).toBe('second key');
    expect(Object.keys(readCacheManifest(cacheDir).entries)).toHaveLength(2);
  });

  test('the cross-process mutex generates a shared key exactly once', async () => {
    const cacheDir = scratch();
    const marker = join(cacheDir, 'generations.log');
    const worker = () =>
      runCacheWorker({ cacheDir, artifact, key, fileName, bytes: 'one generation', marker });
    const results = await Promise.all([worker(), worker()]);
    expect(results.map((result) => result.outcome).sort()).toEqual(['cache-hit', 'generated']);
    expect(readFileSync(marker, 'utf8').trim().split('\n')).toHaveLength(1);
    expect(readFileSync(results[0]!.path, 'utf8')).toBe('one generation');
  });

  test('a format-1 cache is refused instead of reusing non-isolated paths', () => {
    const cacheDir = scratch();
    mkdirSync(cacheDir, { recursive: true });
    writeFileSync(join(cacheDir, 'manifest.json'), '{"cacheFormat":1,"entries":{}}\n');
    expect(() => readCacheManifest(cacheDir)).toThrow(/Format-1 paths were not key-isolated/);
  });

  test('a corrupt cache manifest fails closed (never reads as empty)', () => {
    const cacheDir = scratch();
    writeCacheManifest(cacheDir, {
      cacheFormat: CACHE_FORMAT,
      entries: {},
    } satisfies CacheManifest);
    writeFileSync(join(cacheDir, 'manifest.json'), '{not json');
    expect(() => readCacheManifest(cacheDir)).toThrow(/not readable JSON/);
  });
});

// ─── candidate keys & CLI ─────────────────────────────────────────────────

describe('candidate artifact keys', () => {
  const lock = loadLock();
  const base: CandidateState = {
    commit: 'a'.repeat(40),
    treeSha: 'b'.repeat(40),
    overlayKey: sha256Bytes(Buffer.from('clean')),
    dirtyFiles: [],
    untrackedFiles: [],
    version: lock.candidate.targetVersion,
  };

  test('same tree + overlay + target yields the same key; any input change misses', () => {
    const first = candidateKey(lock, base, 'element-a20');
    expect(candidateKey(lock, base, 'element-a20')).toBe(first);
    expect(candidateKey(lock, { ...base, treeSha: 'c'.repeat(40) }, 'element-a20')).not.toBe(first);
    expect(
      candidateKey(lock, { ...base, overlayKey: sha256Bytes(Buffer.from('dirty')) }, 'element-a20'),
    ).not.toBe(first);
    expect(candidateKey(lock, { ...base, version: '1.0.0-alpha.21' }, 'element-a20')).not.toBe(
      first,
    );
    expect(first).toContain(base.version);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  function candidateRepo() {
    const repo = scratch();
    // Setup, candidate discovery and replay must all see the fixture's own Git state.
    for (const key of Object.keys(process.env)) {
      if (key.startsWith('GIT_')) vi.stubEnv(key, undefined);
    }
    const git = (...args: string[]) => execFileSync('git', ['-C', repo, ...args]);
    git('init', '--quiet');
    mkdirSync(join(repo, 'packages/element'), { recursive: true });
    writeFileSync(
      join(repo, 'packages/element/package.json'),
      JSON.stringify({ version: lock.candidate.targetVersion }),
    );
    writeFileSync(join(repo, 'large.txt'), 'initial\n');
    git('add', '.');
    git(
      '-c',
      'user.name=Fixture',
      '-c',
      'user.email=fixture@example.org',
      'commit',
      '--quiet',
      '--no-gpg-sign',
      '-m',
      'base',
    );
    return { repo, git };
  }

  test('the source version must match the locked candidate before qualifying artifacts', () => {
    const { repo } = candidateRepo();
    writeFileSync(
      join(repo, 'packages/element/package.json'),
      JSON.stringify({ version: lock.versions.runtime.published }),
    );
    expect(() => describeCandidate(repo, lock)).toThrow('does not match locked target');
  });

  test('candidate overlays distinguish links from files and skip embedded repositories', () => {
    const { repo, git } = candidateRepo();
    git('init', '--quiet', 'nested');
    mkdirSync(join(repo, 'source'));
    const file = join(repo, 'source/extra');
    writeFileSync(file, 'first');
    const link = join(repo, 'link');
    symlinkSync('source', link, 'dir');
    const before = describeCandidate(repo, lock);
    expect(before.untrackedFiles).toEqual(['link', 'source/extra']);
    writeFileSync(file, 'second');
    const changed = describeCandidate(repo, lock);
    expect(changed.overlayKey).not.toBe(before.overlayKey);
    unlinkSync(link);
    symlinkSync('nested', link, 'dir');
    expect(describeCandidate(repo, lock).overlayKey).not.toBe(changed.overlayKey);
  });

  test('replays staged, untracked and linked paths without copying nested repositories', () => {
    const { repo, git } = candidateRepo();
    git('init', '--quiet', 'nested');
    writeFileSync(join(repo, 'added.txt'), 'staged');
    git('add', 'added.txt');
    writeFileSync(join(repo, 'added.txt'), 'edited');
    mkdirSync(join(repo, 'source'));
    writeFileSync(join(repo, 'source/data'), 'draft');
    symlinkSync('source', join(repo, 'link'), 'dir');
    symlinkSync('missing', join(repo, 'dangling'), 'file');
    const outside = scratch();
    symlinkSync(outside, join(repo, 'outside'), 'dir');
    const candidate = describeCandidate(repo, lock);
    writeFileSync(join(outside, 'ignored'), 'outside the candidate');
    const tree = createCandidateTree(repo, candidate, scratch(), lock);
    expect(readlinkSync(join(tree, 'link'))).toBe('source');
    expect(readlinkSync(join(tree, 'dangling'))).toBe('missing');
    expect(readlinkSync(join(tree, 'outside'))).toBe(outside);
    expect(readFileSync(join(tree, 'link/data'), 'utf8')).toBe('draft');
    expect(readFileSync(join(tree, 'added.txt'), 'utf8')).toBe('edited');
    expect(existsSync(join(tree, 'nested'))).toBe(false);
    expect(describeCandidate(tree, lock).overlayKey).toBe(candidate.overlayKey);
  });

  test.each(['large.txt', 'draft.txt', 'link'])(
    'rejects stale candidate bytes when %s changes before replay',
    (file) => {
      const { repo } = candidateRepo();
      writeFileSync(join(repo, 'draft.txt'), 'original');
      symlinkSync('draft.txt', join(repo, 'link'), 'file');
      const candidate = describeCandidate(repo, lock);
      const path = join(repo, file);
      if (file === 'link') {
        unlinkSync(path);
        symlinkSync('large.txt', path, 'file');
      } else writeFileSync(path, 'changed');
      expect(() => createCandidateTree(repo, candidate, scratch(), lock)).toThrow(
        /candidate overlay changed/,
      );
    },
  );

  test('the overlay key covers the entire patch beyond the default subprocess buffer', () => {
    const { repo, git } = candidateRepo();
    writeFileSync(join(repo, 'large.txt'), 'x'.repeat(2 ** 20) + '\n');
    const patch = join(scratch(), 'overlay.patch');
    git('diff', 'HEAD', '--binary', '--output', patch);
    const expected = sha256Bytes(Buffer.from(`patch:${sha256File(patch)}`));
    expect(describeCandidate(repo, lock).overlayKey).toBe(expected);
  });

  test('a candidate-tree key requires the candidate tree key', () => {
    expect(() => artifactKey('element-a20', lock.artifacts['element-a20']!)).toThrow(/content key/);
  });
});

describe('fetch CLI parsing', () => {
  test('--from-cache implies offline; --offline uses the default cache', () => {
    const offline = parseArgs(['--from-cache', '/tmp/cache']);
    expect(offline.offline).toBe(true);
    expect(offline.cacheDir).toBe('/tmp/cache');
    expect(parseArgs(['--offline']).offline).toBe(true);
    expect(parseArgs([]).offline).toBe(false);
  });

  test('unknown flags are rejected', () => {
    expect(() => parseArgs(['--nope'])).toThrow(/unknown flag/);
    expect(() => parseArgs(['--cache'])).toThrow(/requires/);
  });
});

// ─── fetch CLI (offline path) ────────────────────────────────────────────

describe('fetch CLI', () => {
  test('an empty offline cache fails closed and names the missing artifact', () => {
    const cacheDir = scratch();
    const result = spawnSync(
      process.execPath,
      [join(MATRIX_DIR, 'fetch-artifacts.ts'), '--from-cache', cacheDir],
      { encoding: 'utf8', timeout: 120_000, cwd: MATRIX_DIR },
    );
    expect(result.status).not.toBe(0);
    expect(`${result.stdout}${result.stderr}`).toContain('offline cache is incomplete');
    expect(`${result.stdout}${result.stderr}`).toMatch(/element-a18|component-package-a18/);
  });
});

// ─── skip-loud classification ────────────────────────────────────────────

describe('matrix failure classification (UNRUN is never PASS)', () => {
  test('an unavailable artifact is UNRUN with a non-zero exit code', () => {
    const classification = classifyMatrixFailure(
      new ArtifactUnavailableError('element-a18', 'npm registry unreachable'),
    );
    expect(classification.status).toBe('UNRUN');
    expect(classification.exitCode).toBe(3);
    expect(classification.exitCode).not.toBe(0);
    expect(classification.reason).toContain('npm registry unreachable');
  });

  test('an offline artifact miss is unavailable, not a corrupt archive', () => {
    const error = new OfflineCacheIncompleteError('element-a20', 'stale');
    expect(classifyMatrixFailure(error)).toEqual({
      status: 'UNRUN',
      exitCode: 3,
      reason: error.message,
    });
  });

  test('an invalid lock is a usage failure (exit 2), other failures exit 1', () => {
    expect(classifyMatrixFailure(new LockValidationError('/cells', 'broken')).exitCode).toBe(2);
    expect(classifyMatrixFailure(new CacheError('tampered')).exitCode).toBe(1);
    expect(classifyMatrixFailure(new Error('assertion')).status).toBe('FAIL');
  });
});
