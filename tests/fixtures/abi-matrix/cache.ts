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
 *  - a complete cache key entry is verified against its recorded hash before
 *    use; a partial same-key entry regenerates and re-records (no comparison
 *    with the prior manifest), so the recorded sha256 is provenance for a
 *    candidate-tree
 *    artifact regenerated from the same content key with a different sha256
 *    fails closed (non-deterministic generator or tamper).
 *
 * The fetch/generate work is injected so the rules are unit-testable without
 * network, git or npm; `fetch-artifacts.ts` supplies the real implementations.
 */

import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { ArtifactEntry } from './lock.ts';

/** Cache directory name under the fixture (git-ignored; CI caches it). */
export const CACHE_DIR_NAME = '.cache';
/** Cache layout generation; bump to invalidate every entry. */
export const CACHE_FORMAT = 1;
/** Generator format generation; part of every cache key so a generator change misses. */
export const GENERATOR_FORMAT = 1;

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

/** Cache path of one materialized file. */
export function cacheFilePath(cacheDir: string, artifactId: string, fileName: string): string {
  return join(cacheDir, artifactId, fileName);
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
    (parsed as { entries?: unknown }).entries === null
  ) {
    throw new CacheError(
      `cache manifest ${file} is not a format-${String(CACHE_FORMAT)} manifest; fail closed — ` +
        'delete the cache directory to rebuild it from source.',
    );
  }
  return parsed as CacheManifest;
}

/** Write the manifest atomically (tmp + rename) so a killed run cannot truncate it. */
export function writeCacheManifest(cacheDir: string, manifest: CacheManifest): void {
  mkdirSync(cacheDir, { recursive: true });
  const file = join(cacheDir, 'manifest.json');
  const tmp = `${file}.tmp-${String(process.pid)}`;
  writeFileSync(tmp, `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');
  renameSync(tmp, file);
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
      return `npm:${artifact.source.spec}:${artifact.source.integrity}:${suffix}`;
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
    const path = cacheFilePath(request.cacheDir, request.artifactId, fileName);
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

/** Verify the bytes a fetch/generate step produced, then commit them to the cache. */
function storeProduced(
  request: EnsureRequest,
  produced: Map<string, Buffer>,
  provenance: CacheEntry['provenance'],
): MaterializedArtifact {
  const files: Record<string, { path: string; sha256: string }> = {};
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
    const path = cacheFilePath(request.cacheDir, request.artifactId, fileName);
    mkdirSync(dirname(path), { recursive: true });
    const tmp = `${path}.tmp-${String(process.pid)}`;
    writeFileSync(tmp, bytes);
    renameSync(tmp, path);
    files[fileName] = { path, sha256 };
    recorded[fileName] = sha256;
  }
  return {
    artifactId: request.artifactId,
    key: request.key,
    outcome: provenance === 'registry' ? 'fetched' : 'generated',
    files,
  };
}

/**
 * Materialize one artifact under the fail-closed rules above.
 * Mutates `manifest.entries[artifactId]` on a miss; the caller persists it.
 */
export async function ensureArtifact(
  request: EnsureRequest,
  manifest: CacheManifest,
): Promise<MaterializedArtifact> {
  const entry = manifest.entries[request.artifactId];
  if (entry !== undefined && entry.key === request.key) {
    const verified = verifyCachedFiles(request, entry);
    if (verified.ok) {
      return {
        artifactId: request.artifactId,
        key: request.key,
        outcome: 'cache-hit',
        files: verified.files,
      };
    }
    // A lost file is a cache miss, not tampering: fall through and rebuild.
  }

  if (request.offline) throw new OfflineCacheIncompleteError(request.artifactId, request.key);

  const produce = request.fetch ?? request.generate;
  if (produce === undefined) {
    throw new CacheError(`artifact ${request.artifactId} has no source to materialize it from.`);
  }
  const produced = await produce();
  const materialized = storeProduced(
    request,
    produced,
    request.fetch === undefined ? 'generated' : 'registry',
  );
  manifest.entries[request.artifactId] = {
    artifactId: request.artifactId,
    key: request.key,
    provenance: request.fetch === undefined ? 'generated' : 'registry',
    generator: request.artifact.generator,
    recordedAt: new Date().toISOString(),
    files: Object.fromEntries(
      Object.entries(materialized.files).map(([fileName, file]) => [fileName, file.sha256]),
    ),
  };
  return materialized;
}

/** Remove one artifact's cache directory (used by an explicit --refresh of one artifact). */
export function dropArtifact(cacheDir: string, artifactId: string, manifest: CacheManifest): void {
  rmSync(join(cacheDir, artifactId), { recursive: true, force: true });
  delete manifest.entries[artifactId];
}
