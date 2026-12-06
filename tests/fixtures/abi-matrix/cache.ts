/**
 * A18-05 ABI matrix — the content-addressed artifact cache.
 *
 * Every matrix input lives in a git-ignored cache directory and is verified by
 * sha256 before a cell may use it (owner artifact policy: no committed
 * tarballs; the cache is the only durable copy between runs, and CI restores it
 * with `actions/cache`). The rules this module enforces:
 *
 *  - a CACHED file that disagrees with the cache manifest is TAMPERED: the run
 *    fails closed and never silently re-downloads over it;
 *  - a file whose manifest hash disagrees with the LOCK's pinned sha256 is a
 *    stale reviewed pin: fail closed (regenerate and re-pin deliberately, in a
 *    commit that shows the new hash);
 *  - a missing file or a changed cache key (different commit/integrity/tree) is
 *    a cache MISS: fetch or generate it (or fail closed when offline);
 *  - every key owns a separate directory and manifest entry. A cache-wide,
 *    cross-process mutex covers read/generate/write so two candidates cannot
 *    overwrite one another and two runners cannot generate the same key twice;
 *  - bytes are rehashed on every cache hit and again immediately before a cell
 *    uses the returned paths.
 *
 * The fetch/generate work is injected so the rules are unit-testable without
 * network, git or npm; `fetch-artifacts.ts` supplies the real implementations.
 */

import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import type { ArtifactEntry } from './lock.ts';

/** Cache directory name under the fixture (git-ignored; CI caches it). */
export const CACHE_DIR_NAME = '.cache';
/** Cache layout generation; format 1 shared paths across keys and is unsafe. */
export const CACHE_FORMAT = 2;
/** Generator format generation; part of every cache key so a generator change misses. */
export const GENERATOR_FORMAT = 1;

const LOCK_TIMEOUT_MS = 20 * 60_000;
const LOCK_STALE_MS = 30 * 60_000;

/** One artifact's recorded cache state. */
export interface CacheEntry {
  readonly artifactId: string;
  /** Content key the entry was made under (source identity + generator format). */
  readonly key: string;
  /** `registry` = downloaded/verified external bytes; `generated` = built locally. */
  readonly provenance: 'registry' | 'generated';
  /** The generator command the entry records, for evidence. */
  readonly generator: string;
  readonly recordedAt: string;
  /** fileName -> sha256 for every file the artifact materialized. */
  readonly files: Readonly<Record<string, string>>;
}

export interface CacheManifest {
  readonly cacheFormat: number;
  readonly entries: Record<string, CacheEntry>;
}

/** A cache-level refusal (corrupt manifest, incomplete offline cache, tampered file). */
export class CacheError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CacheError';
  }
}

/** A cached file no longer matches the hash the cache recorded for it. */
export class ArtifactTamperedError extends CacheError {
  readonly artifactId: string;
  readonly file: string;
  readonly expectedSha256: string;
  readonly actualSha256: string;

  constructor(artifactId: string, file: string, expectedSha256: string, actualSha256: string) {
    super(
      `cached artifact ${artifactId}/${file} is TAMPERED: recorded sha256 ${expectedSha256}, ` +
        `found ${actualSha256}. The matrix fails closed; delete the cache directory only after ` +
        'reviewing how the bytes changed (a committed artifact would have hidden this).',
    );
    this.name = 'ArtifactTamperedError';
    this.artifactId = artifactId;
    this.file = file;
    this.expectedSha256 = expectedSha256;
    this.actualSha256 = actualSha256;
  }
}

/** An artifact the lock pins could not be materialized from its declared source. */
export class ArtifactHashMismatchError extends CacheError {
  readonly artifactId: string;
  readonly file: string;
  readonly expectedSha256: string;
  readonly actualSha256: string;

  constructor(artifactId: string, file: string, expectedSha256: string, actualSha256: string) {
    super(
      `artifact ${artifactId}/${file} has sha256 ${actualSha256} but the lock pins ${expectedSha256}. ` +
        'The generator or registry bytes changed: fail closed, re-run the generator, review the diff ' +
        'and re-pin the lock in a commit that records the new hash.',
    );
    this.name = 'ArtifactHashMismatchError';
    this.artifactId = artifactId;
    this.file = file;
    this.expectedSha256 = expectedSha256;
    this.actualSha256 = actualSha256;
  }
}

/** Offline mode was requested and the cache cannot satisfy the committed lock. */
export class OfflineCacheIncompleteError extends CacheError {
  readonly artifactId: string;
  readonly key: string;

  constructor(artifactId: string, key: string) {
    super(
      `offline cache is incomplete: artifact ${artifactId} (key ${key}) is absent or stale. ` +
        'Run the matrix once online to populate the cache, or point --from-cache at a complete ' +
        'artifact directory. The matrix never passes on a partial cache.',
    );
    this.name = 'OfflineCacheIncompleteError';
    this.artifactId = artifactId;
    this.key = key;
  }
}

/** sha256 of one buffer, lowercase hex. */
export function sha256Bytes(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

/** sha256 of one file, lowercase hex. */
export function sha256File(file: string): string {
  return sha256Bytes(readFileSync(file));
}

function keyDigest(key: string): string {
  return sha256Bytes(Buffer.from(key, 'utf8'));
}

/** Stable manifest key. Unlike format 1, changing a candidate key retains both entries. */
export function cacheEntryKey(artifactId: string, key: string): string {
  return `${artifactId}:${keyDigest(key)}`;
}

/** Cache path of one materialized file, isolated by the complete content key. */
export function cacheFilePath(
  cacheDir: string,
  artifactId: string,
  key: string,
  fileName: string,
): string {
  return join(cacheDir, 'artifacts', artifactId, keyDigest(key), fileName);
}

/** An absent cache directory reads as an empty manifest (first run). */
export function readCacheManifest(cacheDir: string): CacheManifest {
  const file = join(cacheDir, 'manifest.json');
  if (!existsSync(file)) return { cacheFormat: CACHE_FORMAT, entries: {} };
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    throw new CacheError(
      `cache manifest ${file} is not readable JSON (${(error as Error).message}); fail closed — ` +
        'delete the cache directory to rebuild it from source.',
    );
  }
  if (
    typeof parsed !== 'object' ||
    parsed === null ||
    (parsed as { cacheFormat?: unknown }).cacheFormat !== CACHE_FORMAT ||
    typeof (parsed as { entries?: unknown }).entries !== 'object' ||
    (parsed as { entries?: unknown }).entries === null ||
    Array.isArray((parsed as { entries?: unknown }).entries)
  ) {
    throw new CacheError(
      `cache manifest ${file} is not a format-${String(CACHE_FORMAT)} manifest; fail closed — ` +
        'rebuild the cache from source. Format-1 paths were not key-isolated and are not reused.',
    );
  }
  return parsed as CacheManifest;
}

/** Write the manifest atomically (tmp + rename) so a killed run cannot truncate it. */
export function writeCacheManifest(cacheDir: string, manifest: CacheManifest): void {
  mkdirSync(cacheDir, { recursive: true });
  const file = join(cacheDir, 'manifest.json');
  const tmp = `${file}.tmp-${String(process.pid)}-${randomUUID()}`;
  writeFileSync(tmp, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  renameSync(tmp, file);
}

/**
 * Serialize the full read/generate/write transaction across processes. Key-only
 * locks would still lose unrelated manifest entries during concurrent writes.
 */
async function withCacheLock<T>(cacheDir: string, work: () => Promise<T>): Promise<T> {
  mkdirSync(cacheDir, { recursive: true });
  const lockDir = join(cacheDir, '.mutex');
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  for (;;) {
    try {
      mkdirSync(lockDir);
      writeFileSync(
        join(lockDir, 'owner.json'),
        `${JSON.stringify({ pid: process.pid, acquiredAt: new Date().toISOString() })}\n`,
        'utf8',
      );
      break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      try {
        if (Date.now() - statSync(lockDir).mtimeMs > LOCK_STALE_MS) {
          throw new CacheError(
            `cache mutex ${lockDir} is stale; inspect the interrupted matrix process before ` +
              "deleting it. The matrix does not steal an active writer's lock.",
          );
        }
      } catch (error) {
        if (error instanceof CacheError) throw error;
        if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      }
      if (Date.now() >= deadline) {
        throw new CacheError(
          `timed out waiting for cache mutex ${lockDir}; the matrix is UNRUN-safe`,
        );
      }
      await delay(20);
    }
  }
  try {
    return await work();
  } finally {
    rmSync(lockDir, { recursive: true, force: true });
  }
}

/**
 * The cache key of one artifact, or `undefined` for candidate-tree artifacts
 * (their key also needs the candidate tree's content key, supplied by the caller).
 * The generator format is part of the key so a changed generator misses instead
 * of serving stale bytes.
 */
export function artifactKey(
  artifactId: string,
  artifact: ArtifactEntry,
  options: { readonly candidateTreeKey?: string } = {},
): string {
  const suffix = `g${String(GENERATOR_FORMAT)}`;
  switch (artifact.source.type) {
    case 'npm':
      if ('spec' in artifact.source) {
        return `npm:${artifact.source.spec}:${artifact.source.integrity}:${suffix}`;
      }
      return `npm:${artifact.outputs.map((out) => `${String(out.spec)}:${String(out.integrity)}`).join(',')}:${suffix}`;
    case 'repo':
      return `repo:${artifact.source.commit}:${suffix}`;
    case 'candidate-tree': {
      const treeKey = options.candidateTreeKey;
      if (treeKey === undefined || treeKey.length === 0) {
        throw new CacheError(
          `artifact ${artifactId} comes from the candidate tree but no candidate content key was ` +
            'supplied; the cache cannot key it safely.',
        );
      }
      return `candidate:${treeKey}:${artifact.source.targetVersion}:${suffix}`;
    }
  }
}

/** One artifact materialized and verified, ready for a cell. */
export interface MaterializedArtifact {
  readonly artifactId: string;
  readonly key: string;
  readonly outcome: 'cache-hit' | 'fetched' | 'generated';
  /** fileName -> absolute path + verified sha256. */
  readonly files: Readonly<Record<string, { readonly path: string; readonly sha256: string }>>;
}

export interface EnsureRequest {
  readonly artifactId: string;
  readonly artifact: ArtifactEntry;
  readonly cacheDir: string;
  /** Content key (see {@link artifactKey}). */
  readonly key: string;
  readonly offline: boolean;
  /** Fetch the immutable external bytes (npm artifacts only). */
  readonly fetch?: () => Promise<Map<string, Buffer>>;
  /** Generate the bytes (repo / candidate-tree artifacts). */
  readonly generate?: () => Promise<Map<string, Buffer>>;
}

/** The pinned sha256 for one output, or null when the artifact is recorded per run. */
function pinnedSha(artifactId: string, artifact: ArtifactEntry, fileName: string): string | null {
  const output = artifact.outputs.find((candidate) => candidate.fileName === fileName);
  if (output === undefined) {
    throw new CacheError(
      `artifact ${artifactId} produced ${fileName}, which the lock does not declare — the generator ` +
        'and the lock disagree; fail closed.',
    );
  }
  return output.sha256;
}

/** Check the cache entry's files against the manifest hashes and the lock pins. */
function verifyCachedFiles(
  request: EnsureRequest,
  entry: CacheEntry,
):
  | { ok: true; files: Record<string, { path: string; sha256: string }> }
  | { ok: false; reason: 'missing' } {
  if (entry.artifactId !== request.artifactId || entry.key !== request.key) {
    throw new CacheError(
      `cache entry ${cacheEntryKey(request.artifactId, request.key)} names the wrong artifact/key; ` +
        'fail closed rather than following a corrupt manifest pointer.',
    );
  }
  const files: Record<string, { path: string; sha256: string }> = {};
  for (const [fileName, recorded] of Object.entries(entry.files)) {
    const pinned = pinnedSha(request.artifactId, request.artifact, fileName);
    if (pinned !== null && pinned !== recorded) {
      throw new CacheError(
        `artifact ${request.artifactId}/${fileName}: the cache records sha256 ${recorded} but the lock ` +
          `pins ${pinned}. The reviewed pin and the cached bytes disagree; fail closed and rebuild ` +
          'the cache from the declared source.',
      );
    }
    const path = cacheFilePath(request.cacheDir, request.artifactId, request.key, fileName);
    if (!existsSync(path)) return { ok: false, reason: 'missing' };
    const actual = sha256File(path);
    if (actual !== recorded) {
      throw new ArtifactTamperedError(request.artifactId, fileName, recorded, actual);
    }
    files[fileName] = { path, sha256: actual };
  }
  const declared = new Set(request.artifact.outputs.map((output) => output.fileName));
  const recorded = new Set(Object.keys(entry.files));
  if (declared.size !== recorded.size || [...declared].some((name) => !recorded.has(name))) {
    throw new CacheError(
      `artifact ${request.artifactId}: the cache entry and the lock declare different files ` +
        `(${[...recorded].join(', ')} vs ${[...declared].join(', ')}); fail closed — the lock and the ` +
        'cache were produced by different generator versions.',
    );
  }
  return { ok: true, files };
}

/** Rehash returned paths immediately before consumption, outside the cache lock too. */
export function verifyMaterializedArtifact(
  artifact: Pick<MaterializedArtifact, 'artifactId' | 'files'>,
): void {
  for (const [fileName, file] of Object.entries(artifact.files)) {
    if (!existsSync(file.path)) {
      throw new CacheError(
        `artifact ${artifact.artifactId}/${fileName} disappeared before use; fail closed.`,
      );
    }
    const actual = sha256File(file.path);
    if (actual !== file.sha256) {
      throw new ArtifactTamperedError(artifact.artifactId, fileName, file.sha256, actual);
    }
  }
}

/** Verify the bytes a fetch/generate step produced, then commit them to the cache. */
function storeProduced(
  request: EnsureRequest,
  produced: Map<string, Buffer>,
  provenance: CacheEntry['provenance'],
): CacheEntry {
  const recorded: Record<string, string> = {};
  const declared = new Set(request.artifact.outputs.map((output) => output.fileName));
  for (const fileName of produced.keys()) {
    if (!declared.has(fileName)) {
      throw new CacheError(
        `artifact ${request.artifactId} produced undeclared file ${fileName}; fail closed — the ` +
          'generator and the lock disagree.',
      );
    }
  }
  for (const fileName of declared) {
    const bytes = produced.get(fileName);
    if (bytes === undefined) {
      throw new CacheError(
        `artifact ${request.artifactId} did not produce ${fileName}; fail closed — the generator and ` +
          'the lock disagree.',
      );
    }
    const sha256 = sha256Bytes(bytes);
    const pinned = pinnedSha(request.artifactId, request.artifact, fileName);
    if (pinned !== null && pinned !== sha256) {
      throw new ArtifactHashMismatchError(request.artifactId, fileName, pinned, sha256);
    }
    const path = cacheFilePath(request.cacheDir, request.artifactId, request.key, fileName);
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.tmp-${String(process.pid)}-${randomUUID()}`;
    writeFileSync(tmp, bytes);
    renameSync(tmp, path);
    recorded[fileName] = sha256;
  }
  return {
    artifactId: request.artifactId,
    key: request.key,
    provenance,
    generator: request.artifact.generator,
    recordedAt: new Date().toISOString(),
    files: recorded,
  };
}

function cacheHit(request: EnsureRequest, entry: CacheEntry): MaterializedArtifact | undefined {
  const verified = verifyCachedFiles(request, entry);
  if (!verified.ok) return undefined;
  return {
    artifactId: request.artifactId,
    key: request.key,
    outcome: 'cache-hit',
    files: verified.files,
  };
}

function mirrorManifest(target: CacheManifest, source: CacheManifest): void {
  for (const key of Object.keys(target.entries)) delete target.entries[key];
  Object.assign(target.entries, source.entries);
}

/** Materialize one artifact under the fail-closed, cross-process cache rules. */
export async function ensureArtifact(
  request: EnsureRequest,
  manifest: CacheManifest = readCacheManifest(request.cacheDir),
): Promise<MaterializedArtifact> {
  if (request.offline) {
    const current = readCacheManifest(request.cacheDir);
    const entry = current.entries[cacheEntryKey(request.artifactId, request.key)];
    if (entry !== undefined) {
      const hit = cacheHit(request, entry);
      if (hit !== undefined) {
        mirrorManifest(manifest, current);
        return hit;
      }
    }
    throw new OfflineCacheIncompleteError(request.artifactId, request.key);
  }

  return await withCacheLock(request.cacheDir, async () => {
    // Always re-read after acquiring the mutex: the caller's object may predate
    // another process's committed artifact and must never overwrite its entries.
    const current = readCacheManifest(request.cacheDir);
    const entryId = cacheEntryKey(request.artifactId, request.key);
    const entry = current.entries[entryId];
    if (entry !== undefined) {
      const hit = cacheHit(request, entry);
      if (hit !== undefined) {
        mirrorManifest(manifest, current);
        return hit;
      }
      // A lost file is a cache miss, not tampering: fall through and rebuild.
    }

    const produce = request.fetch ?? request.generate;
    if (produce === undefined) {
      throw new CacheError(`artifact ${request.artifactId} has no source to materialize it from.`);
    }
    const produced = await produce();
    const recorded = storeProduced(
      request,
      produced,
      request.fetch === undefined ? 'generated' : 'registry',
    );
    current.entries[entryId] = recorded;
    writeCacheManifest(request.cacheDir, current);
    const verified = verifyCachedFiles(request, recorded);
    if (!verified.ok) {
      throw new CacheError(
        `artifact ${request.artifactId} disappeared while it was being committed; fail closed.`,
      );
    }
    mirrorManifest(manifest, current);
    return {
      artifactId: request.artifactId,
      key: request.key,
      outcome: request.fetch === undefined ? 'generated' : 'fetched',
      files: verified.files,
    };
  });
}

/** Remove every key's cache directory for one artifact. */
export function dropArtifact(cacheDir: string, artifactId: string, manifest: CacheManifest): void {
  rmSync(join(cacheDir, 'artifacts', artifactId), { recursive: true, force: true });
  for (const [entryId, entry] of Object.entries(manifest.entries)) {
    if (entry.artifactId === artifactId) delete manifest.entries[entryId];
  }
}
