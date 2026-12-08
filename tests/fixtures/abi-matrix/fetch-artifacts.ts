/**
 * A18-05 ABI compatibility matrix — materialize the four cells' artifacts.
 *
 * Inputs (owner artifact policy, reports/r20-a18-05-artifact-policy.md — no
 * committed tarballs or binaries):
 *
 *  - `element-a18`: the published `@openelement/element@1.0.0-alpha.18` tarball
 *    from the npm registry, pinned by `dist.integrity` (sha512) AND a sha256 in
 *    the lock. The registry is the source of truth, not the repository.
 *  - `component-package-a18`: generated in CI from the pinned Alpha18 published
 *    tree `4c9d1c300072` (reachable on origin/main) using its
 *    `@openelement/compiler/package` producer entry. Output sha256 is pinned.
 *  - Candidate artifacts (`element-a19`, `toolchain-a19`, `component-package-a19`):
 *    built from the candidate tree. The tree is reconstructed in a DETACHED
 *    temporary worktree (HEAD plus every uncommitted tracked change and
 *    untracked, non-ignored file, so a developer's working tree is what is
 *    qualified) and, when the candidate is still at a prior version, stamped to
 *    the lock's candidate target with the release tooling (`version-bump --write`) in
 *    that temporary tree only — the repository version is never changed. Once
 *    the real candidate bump lands the same code path runs without the
 *    bump and the matrix must be re-run (the lock records that obligation).
 *
 * Everything is written under a git-ignored cache directory and hash-verified
 * fail-closed (see cache.ts). Any hash mismatch aborts; the matrix never uses an
 * unverified byte. When an artifact cannot be obtained because the registry,
 * network or a required commit is unavailable, this module throws
 * {@link ArtifactUnavailableError} and the matrix reports UNRUN — never PASS.
 *
 * Usage:
 *   node tests/fixtures/abi-matrix/fetch-artifacts.ts [--cache <dir>]
 *        [--from-cache <dir>] [--offline] [--json-out <path>] [--keep-temp]
 */

import { spawnSync } from 'node:child_process';
import { parseTarGz } from '../../../tools/repo/tarball-inspect.ts';
import { createHash } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnCommandSync } from '../../../tools/repo/node-command.ts';
import {
  CACHE_DIR_NAME,
  CacheError,
  artifactKey,
  ensureArtifact,
  readCacheManifest,
  sha256Bytes,
  type CacheManifest,
  type MaterializedArtifact,
} from './cache.ts';
import { loadLock, type ArtifactEntry, type MatrixLock } from './lock.ts';

const FIXTURE_DIR = dirname(fileURLToPath(import.meta.url));
/** Repository root of the checkout the matrix runs in. */
export const REPO_ROOT = resolve(FIXTURE_DIR, '../../..');
/** Git-ignored cache directory (CI restores it with actions/cache). */
export const DEFAULT_CACHE_DIR = join(FIXTURE_DIR, CACHE_DIR_NAME);

const SUBPROCESS_TIMEOUT_MS = 15 * 60_000;
const NETWORK_TIMEOUT_MS = 3 * 60_000;

/** An input the environment cannot provide right now: the matrix reports UNRUN, never PASS. */
export class ArtifactUnavailableError extends Error {
  readonly artifactId: string;

  constructor(artifactId: string, message: string, options?: { cause?: unknown }) {
    super(`artifact ${artifactId} is unavailable: ${message}`, options);
    this.name = 'ArtifactUnavailableError';
    this.artifactId = artifactId;
  }
}

/** The committed candidate tree the A18 artifacts are built from. */
export interface CandidateState {
  /** `git rev-parse HEAD` of the repository the matrix runs in. */
  readonly commit: string;
  /** HEAD's tree object id (a merkle content hash of the committed tree). */
  readonly treeSha: string;
  /** sha256 over the uncommitted overlay (empty hash when the tree is clean). */
  readonly overlayKey: string;
  /** Tracked files with uncommitted changes (advisory evidence). */
  readonly dirtyFiles: readonly string[];
  /** Untracked, non-ignored files carried into the temporary tree. */
  readonly untrackedFiles: readonly string[];
  /** The candidate tree's package version before staging. */
  readonly version: string;
  /** The version the A18 artifacts are stamped to. */
  readonly stagedVersion: string;
  /** `direct` when the candidate already is the target version; else a temp-tree bump. */
  readonly mode: 'direct' | 'temp-version-bump';
}

/** One materialized artifact plus the provenance the evidence reports. */
export interface ResolvedArtifact {
  readonly artifactId: string;
  readonly key: string;
  readonly outcome: 'cache-hit' | 'fetched' | 'generated';
  readonly source: ArtifactEntry['source'];
  readonly version: string;
  readonly generator: string;
  /** fileName -> { sha256, path } as verified. */
  readonly files: Readonly<Record<string, { readonly sha256: string; readonly path: string }>>;
}

/** Provenance of the pinned Alpha17 published tree (the A17 package generator input). */
export interface PinnedTreeProvenance {
  readonly commit: string;
  /** `origin/main` when the local checkout proves reachability; `by-sha` when it cannot. */
  readonly reachability: 'origin/main' | 'by-sha';
  readonly detail: string;
}

export interface ResolvedArtifacts {
  readonly cacheDir: string;
  readonly candidate: CandidateState;
  readonly artifacts: Readonly<Record<string, ResolvedArtifact>>;
  /** Bytes of the lock document (sha256 recorded in evidence). */
  readonly lockSha256: string;
  /** Provenance of the pinned Alpha17 tree the A17 package was generated from. */
  readonly pinnedTree: PinnedTreeProvenance;
}

export interface ResolveOptions {
  readonly cacheDir?: string;
  /** Read-only offline mode: never fetch, generate or write outside the cache. */
  readonly offline?: boolean;
  /** Keep temporary worktrees (debugging). */
  readonly keepTemp?: boolean;
  /** Progress sink (defaults to console.log). */
  readonly log?: (message: string) => void;
}

function sha256Text(text: string): string {
  return sha256Bytes(Buffer.from(text, 'utf8'));
}

function git(repoRoot: string, args: readonly string[], timeoutMs = 60_000) {
  const result = spawnSync('git', ['-C', repoRoot, ...args], {
    encoding: 'buffer',
    timeout: timeoutMs,
  });
  if (result.error !== undefined) {
    throw new ArtifactUnavailableError('git', `cannot run git (${String(result.error)})`);
  }
  return {
    code: result.status,
    stdout: result.stdout ?? Buffer.alloc(0),
    stderr: (result.stderr ?? Buffer.alloc(0)).toString('utf8'),
  };
}

function gitText(repoRoot: string, args: readonly string[]): string {
  const result = git(repoRoot, args);
  if (result.code !== 0) {
    throw new CacheError(`git ${args.join(' ')} failed (${String(result.code)}): ${result.stderr}`);
  }
  return result.stdout.toString('utf8');
}

function readPackageVersion(file: string): string {
  const parsed = JSON.parse(readFileSync(file, 'utf8')) as { version?: unknown };
  if (typeof parsed.version !== 'string' || parsed.version.length === 0) {
    throw new CacheError(`${file} declares no version`);
  }
  return parsed.version;
}

/**
 * Describe the candidate tree: its committed identity PLUS the uncommitted
 * overlay the temporary build tree will reproduce. The overlay hash is part of
 * every A18 cache key, so an uncommitted change can never be served stale bytes.
 */
export function describeCandidate(repoRoot: string, lock: MatrixLock): CandidateState {
  const commit = gitText(repoRoot, ['rev-parse', 'HEAD']).trim();
  const treeSha = gitText(repoRoot, ['rev-parse', 'HEAD^{tree}']).trim();
  const diff = git(repoRoot, ['diff', 'HEAD', '--binary']);
  if (diff.code !== 0) {
    throw new CacheError(`cannot read the working-tree diff: ${diff.stderr}`);
  }
  const untracked = git(repoRoot, ['ls-files', '--others', '--exclude-standard', '-z']);
  if (untracked.code !== 0) {
    throw new CacheError(`cannot enumerate untracked files: ${untracked.stderr}`);
  }
  const untrackedFiles = untracked.stdout
    .toString('utf8')
    .split('\0')
    .filter((file) => file.length > 0)
    .sort();
  const version = readPackageVersion(join(repoRoot, 'packages/element/package.json'));
  const target = lock.candidate.targetVersion;
  const mode = version === target ? 'direct' : 'temp-version-bump';
  if (mode === 'temp-version-bump' && !lock.candidate.versionBump.fromVersions.includes(version)) {
    throw new CacheError(
      `the candidate tree is at ${version}, which the lock does not stage to ${target} ` +
        `(known staging sources: ${lock.candidate.versionBump.fromVersions.join(', ')}). Re-pin ` +
        'tests/fixtures/abi-matrix/abi-matrix.lock.json for this release train — the matrix refuses ' +
        'to guess which version the candidate side should be.',
    );
  }
  const overlayParts = [
    `patch:${sha256Bytes(diff.stdout)}`,
    ...untrackedFiles.map((file) => {
      const bytes = readFileSync(join(repoRoot, file));
      return `untracked:${file}:${sha256Bytes(bytes)}`;
    }),
  ];
  const dirtyFiles = gitText(repoRoot, ['diff', '--name-only', 'HEAD']).split('\n').filter(Boolean);
  return {
    commit,
    treeSha,
    overlayKey: sha256Text(overlayParts.join('\n')),
    dirtyFiles,
    untrackedFiles,
    version,
    stagedVersion: target,
    mode,
  };
}

/** The cache key of a candidate-tree artifact (tree + overlay + staged version). */
export function candidateKey(
  lock: MatrixLock,
  candidate: CandidateState,
  artifactId: string,
): string {
  const artifact = lock.artifacts[artifactId]!;
  return artifactKey(artifactId, artifact, {
    candidateTreeKey: `${candidate.treeSha}:${candidate.overlayKey}:${candidate.stagedVersion}`,
  });
}

/** Download one npm artifact (single tarball or multi-tarball toolchain) and verify integrity + version. */
async function fetchNpmArtifact(
  artifactId: string,
  artifact: ArtifactEntry,
): Promise<Map<string, Buffer>> {
  if (artifact.source.type !== 'npm') throw new CacheError(`${artifactId} is not an npm artifact`);
  const targets =
    'spec' in artifact.source
      ? [
          {
            fileName: artifact.outputs[0]!.fileName,
            tarballUrl: artifact.source.tarballUrl,
            integrity: artifact.source.integrity,
          },
        ]
      : artifact.outputs.map((output) => ({
          fileName: output.fileName,
          tarballUrl: output.tarballUrl!,
          integrity: output.integrity!,
        }));
  const files = new Map<string, Buffer>();
  for (const { fileName, tarballUrl, integrity } of targets) {
    let response: Response;
    try {
      response = await fetch(tarballUrl, {
        redirect: 'follow',
        signal: AbortSignal.timeout(NETWORK_TIMEOUT_MS),
      });
    } catch (error) {
      throw new ArtifactUnavailableError(
        artifactId,
        `npm registry unreachable at ${tarballUrl} (${(error as Error).message})`,
        {
          cause: error,
        },
      );
    }
    if (!response.ok) {
      throw new ArtifactUnavailableError(
        artifactId,
        `npm registry returned HTTP ${String(response.status)} for ${tarballUrl}; the pinned version ` +
          'is not obtainable right now — the matrix does not pass on a missing artifact',
      );
    }
    const bytes = Buffer.from(await response.arrayBuffer());
    const sri = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
    if (sri !== integrity) {
      throw new CacheError(
        `${artifactId} (${fileName}): registry sha512 integrity ${sri} does not match the lock's ${integrity}; fail closed.`,
      );
    }
    // A tarball is a gzip stream; confirm the published package's version
    // matches the lock without trusting the file name. The npm-tarball family
    // has ONE reader (audit S4-09): the registry bytes are parsed in-process,
    // so the artifact proof never depends on a second archive engine.
    let published: { name?: unknown; version?: unknown };
    try {
      const entries = await parseTarGz(bytes);
      const manifestEntry = entries.find(
        (entry) => entry.type === 'file' && entry.path === 'package/package.json',
      );
      if (!manifestEntry) throw new Error('package/package.json member is absent');
      published = JSON.parse(new TextDecoder().decode(manifestEntry.data)) as {
        name?: unknown;
        version?: unknown;
      };
    } catch (error) {
      throw new CacheError(
        `${artifactId} (${fileName}): downloaded tarball is not a readable npm package tarball ` +
          `(${(error as Error).message})`,
      );
    }
    if (published.version !== artifact.version) {
      throw new CacheError(
        `${artifactId} (${fileName}): the registry tarball declares version ${String(published.version)}, the lock ` +
          `pins ${artifact.version}; fail closed.`,
      );
    }
    files.set(fileName, bytes);
  }
  return files;
}

/** Create a detached temporary worktree at `commit` and reproduce the candidate overlay. */
function createCandidateTree(repoRoot: string, candidate: CandidateState, scratch: string): string {
  const tree = join(scratch, 'candidate-tree');
  const added = git(repoRoot, ['worktree', 'add', '--detach', tree, candidate.commit], 120_000);
  if (added.code !== 0) {
    throw new ArtifactUnavailableError(
      'candidate-tree',
      `cannot create a detached worktree at ${candidate.commit}: ${added.stderr.trim()}`,
    );
  }
  const diff = git(repoRoot, ['diff', 'HEAD', '--binary']);
  if (diff.stdout.length > 0) {
    const patchFile = join(scratch, 'candidate-overlay.patch');
    writeFileSync(patchFile, diff.stdout);
    const applied = git(tree, ['apply', '--binary', '--whitespace=nowarn', patchFile]);
    if (applied.code !== 0) {
      throw new CacheError(
        `cannot replay the uncommitted working-tree changes into the temporary candidate tree: ` +
          `${applied.stderr.trim()}. Commit or stash them, or use --from-cache with a complete cache.`,
      );
    }
  }
  for (const file of candidate.untrackedFiles) {
    mkdirSync(dirname(join(tree, file)), { recursive: true });
    copyFileSync(join(repoRoot, file), join(tree, file));
  }
  return tree;
}

function runStep(label: string, command: string, args: readonly string[], cwd: string): void {
  const result = spawnCommandSync(command, {
    args: [...args],
    cwd,
    stdin: 'null',
    timeoutMs: SUBPROCESS_TIMEOUT_MS,
  });
  if (!result.success) {
    const decoder = new TextDecoder();
    throw new CacheError(
      `${label} failed (exit ${String(result.code)}) in ${cwd}:\n` +
        `${decoder.decode(result.stdout)}\n${decoder.decode(result.stderr)}`,
    );
  }
}

/** Install and, when the tree is still the previous version, stamp it to the target. */
function prepareCandidateTree(tree: string, candidate: CandidateState): void {
  try {
    runStep('candidate tree pnpm install', 'pnpm', ['install', '--frozen-lockfile'], tree);
  } catch (error) {
    throw new ArtifactUnavailableError(
      'candidate-tree',
      `cannot install the candidate tree (registry/store unavailable or the uncommitted changes ` +
        `altered dependencies): ${(error as Error).message}`,
      { cause: error },
    );
  }
  if (candidate.mode === 'temp-version-bump') {
    runStep(
      'candidate version bump',
      process.execPath,
      ['tools/repo/version-bump.ts', candidate.stagedVersion, '--write'],
      tree,
    );
  }
}

function collectTarball(tree: string, packageDir: string, name: string, version: string): Buffer {
  const file = join(tree, 'packages', packageDir, `openelement-${name}-${version}.tgz`);
  if (!existsSync(file)) {
    throw new CacheError(
      `pack:dry-run did not produce ${file}; the candidate tree's release tooling changed shape`,
    );
  }
  return readFileSync(file);
}

/**
 * Build the candidate artifacts (runtime tarballs + producer-built component package)
 * from one temporary candidate tree. Returns artifactId -> fileName -> bytes.
 */
function buildCandidateArtifacts(
  lock: MatrixLock,
  candidate: CandidateState,
  options: ResolveOptions,
  log: (message: string) => void,
): Map<string, Map<string, Buffer>> {
  const scratch = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), 'oe-abi-matrix-cand-')));
  log(`candidate build tree: ${scratch} (${candidate.mode})`);
  try {
    const tree = createCandidateTree(REPO_ROOT, candidate, scratch);
    prepareCandidateTree(tree, candidate);
    runStep(
      'candidate pack:dry-run',
      process.execPath,
      ['tools/release/publish-npm.ts', 'pack:dry-run'],
      tree,
    );

    if (candidate.dirtyFiles.length > 0 || candidate.untrackedFiles.length > 0) {
      log(
        `candidate overlay: ${String(candidate.dirtyFiles.length)} modified, ` +
          `${String(candidate.untrackedFiles.length)} untracked file(s) replayed into the build tree`,
      );
    }

    const out = join(scratch, 'package-out');
    mkdirSync(out, { recursive: true });
    runStep(
      'candidate component package build',
      process.execPath,
      [join(tree, 'tests/fixtures/abi-package/build-fixture.ts'), out],
      tree,
    );
    const packageFile = join(out, 'acme-leaf-kit-1.0.0.tgz');
    if (!existsSync(packageFile)) {
      throw new CacheError(
        `the producer did not emit the component package tarball at ${packageFile}`,
      );
    }

    const version = candidate.stagedVersion;
    const result = new Map<string, Map<string, Buffer>>();
    for (const [artifactId, artifact] of Object.entries(lock.artifacts)) {
      if (artifact.source.type !== 'candidate-tree') continue;
      if (artifact.kind === 'element-runtime') {
        result.set(
          artifactId,
          new Map([
            [
              `openelement-element-${version}.tgz`,
              collectTarball(tree, 'element', 'element', version),
            ],
          ]),
        );
      } else if (artifact.kind === 'runtime-toolchain') {
        result.set(
          artifactId,
          new Map([
            [
              `openelement-protocol-${version}.tgz`,
              collectTarball(tree, 'protocol', 'protocol', version),
            ],
            [
              `openelement-compiler-${version}.tgz`,
              collectTarball(tree, 'compiler', 'compiler', version),
            ],
            [
              `openelement-router-${version}.tgz`,
              collectTarball(tree, 'router', 'router', version),
            ],
          ]),
        );
      } else if (artifact.kind === 'component-package') {
        result.set(artifactId, new Map([['acme-leaf-kit-1.0.0.tgz', readFileSync(packageFile)]]));
      }
    }
    return result;
  } finally {
    if (options.keepTemp === true) log(`kept candidate build tree: ${scratch}`);
    else {
      try {
        git(REPO_ROOT, ['worktree', 'remove', '--force', join(scratch, 'candidate-tree')], 120_000);
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    }
  }
}

/**
 * Prove the pinned published commit is the published tree the lock names:
 * when the checkout carries `origin/main`, the commit must be an ancestor of it
 * (the lock's `reachableFrom` claim); a shallow checkout that cannot see the ref
 * falls back to the SHA itself, which is still pinned by the artifact hash.
 */
function verifyPinnedTreeProvenance(
  artifactId: string,
  commit: string,
  lock: MatrixLock,
): PinnedTreeProvenance {
  const hasOriginMain = git(REPO_ROOT, ['rev-parse', '--verify', '--quiet', 'origin/main']);
  if (hasOriginMain.code !== 0) {
    return {
      commit,
      reachability: 'by-sha',
      detail: 'origin/main is not present in this checkout; the commit is fetched by pinned sha',
    };
  }
  const ancestor = git(REPO_ROOT, ['merge-base', '--is-ancestor', commit, 'origin/main']);
  if (ancestor.code !== 0) {
    throw new CacheError(
      `the pinned published commit ${commit} is not reachable from origin/main, but the lock claims ` +
        `it is (${String(lock.artifacts[artifactId]?.source.type === 'repo' ? 'reachableFrom' : '')}). ` +
        'Fail closed: the pinned artifact would not be reproducible from the published line.',
    );
  }
  return {
    commit,
    reachability: 'origin/main',
    detail: `${commit.slice(0, 12)} is an ancestor of origin/main`,
  };
}

/** Generate the published component package from the pinned published tree. */
function buildPinnedPackage(
  artifactId: string,
  artifact: ArtifactEntry,
  options: ResolveOptions,
  log: (message: string) => void,
): Map<string, Buffer> {
  if (artifact.source.type !== 'repo') {
    throw new CacheError(`${artifactId} is not a repo artifact`);
  }
  const commit = artifact.source.commit;
  let presence = git(REPO_ROOT, ['cat-file', '-e', `${commit}^{commit}`]);
  if (presence.code !== 0) {
    log(`pinned tree ${commit.slice(0, 12)} is not in the local object store; fetching it`);
    const fetched = git(
      REPO_ROOT,
      ['fetch', '--no-tags', '--depth=1', 'origin', commit],
      5 * 60_000,
    );
    presence = git(REPO_ROOT, ['cat-file', '-e', `${commit}^{commit}`]);
    if (fetched.code !== 0 || presence.code !== 0) {
      throw new ArtifactUnavailableError(
        artifact.outputs[0]!.fileName,
        `the pinned published tree ${commit} cannot be fetched from origin (${fetched.stderr.trim()}); ` +
          'the matrix does not pass without the pinned generator input',
      );
    }
  }
  const scratch = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), 'oe-abi-matrix-pinned-')));
  const tree = join(scratch, 'pinned-tree');
  log(`pinned published tree: ${scratch} (detached ${commit.slice(0, 12)})`);
  const added = git(REPO_ROOT, ['worktree', 'add', '--detach', tree, commit], 120_000);
  if (added.code !== 0) {
    rmSync(scratch, { recursive: true, force: true });
    throw new ArtifactUnavailableError(
      artifact.outputs[0]!.fileName,
      `cannot create a detached worktree at ${commit}: ${added.stderr.trim()}`,
    );
  }
  try {
    try {
      runStep('pinned tree pnpm install', 'pnpm', ['install', '--frozen-lockfile'], tree);
    } catch (error) {
      throw new ArtifactUnavailableError(
        artifact.outputs[0]!.fileName,
        `cannot install the pinned published tree: ${(error as Error).message}`,
        { cause: error },
      );
    }
    const out = join(scratch, 'package-out');
    mkdirSync(out, { recursive: true });
    runStep(
      'pinned package build',
      process.execPath,
      [join(tree, 'tests/fixtures/abi-package/build-fixture.ts'), out],
      tree,
    );
    const tarball = join(out, 'acme-leaf-kit-1.0.0.tgz');
    if (!existsSync(tarball)) throw new CacheError(`pinned build did not emit ${tarball}`);
    return new Map([[artifact.outputs[0]!.fileName, readFileSync(tarball)]]);
  } finally {
    if (options.keepTemp === true) log(`kept pinned build tree: ${scratch}`);
    else {
      try {
        git(REPO_ROOT, ['worktree', 'remove', '--force', tree], 120_000);
      } finally {
        rmSync(scratch, { recursive: true, force: true });
      }
    }
  }
}

/**
 * Materialize every artifact the lock declares, in declaration order, and
 * return their verified locations. `artifacts()` is the single entry point the
 * matrix runner and the standalone CLI share.
 */
export async function resolveAllArtifacts(
  options: ResolveOptions = {},
): Promise<ResolvedArtifacts> {
  const log = options.log ?? ((message: string) => console.log(message));
  const lockPath = join(FIXTURE_DIR, 'abi-matrix.lock.json');
  const lock = loadLock(lockPath);
  const lockSha256 = sha256Bytes(readFileSync(lockPath));
  const cacheDir = resolve(options.cacheDir ?? DEFAULT_CACHE_DIR);
  if (options.offline !== true) mkdirSync(cacheDir, { recursive: true });
  const manifest: CacheManifest = readCacheManifest(cacheDir);
  const candidate = describeCandidate(REPO_ROOT, lock);
  if (candidate.mode === 'temp-version-bump') {
    log(
      `candidate tree is ${candidate.version}; the candidate side is staged to ` +
        `${candidate.stagedVersion} in a temporary worktree (no repository version change)`,
    );
  } else {
    log(
      `candidate tree is already ${candidate.version}; the candidate side is built directly from it`,
    );
  }

  let pinnedTree: PinnedTreeProvenance = {
    commit: '',
    reachability: 'by-sha',
    detail: 'no pinned-commit artifact was declared',
  };
  const artifacts: Record<string, ResolvedArtifact> = {};
  const resolveArtifact = async (
    artifactId: string,
    produce: {
      fetch?: () => Promise<Map<string, Buffer>>;
      generate?: () => Promise<Map<string, Buffer>>;
    },
  ): Promise<void> => {
    const artifact = lock.artifacts[artifactId]!;
    const key =
      artifact.source.type === 'candidate-tree'
        ? candidateKey(lock, candidate, artifactId)
        : artifactKey(artifactId, artifact);
    const materialized: MaterializedArtifact = await ensureArtifact(
      {
        artifactId,
        artifact,
        cacheDir,
        key,
        offline: options.offline === true,
        ...produce,
      },
      manifest,
    );
    artifacts[artifactId] = {
      artifactId,
      key,
      outcome: materialized.outcome,
      source: artifact.source,
      version: artifact.version,
      generator: artifact.generator,
      files: materialized.files,
    };
    const shas = Object.values(materialized.files)
      .map((file) => file.sha256.slice(0, 12))
      .join(', ');
    log(`PASS ${artifactId}: ${materialized.outcome} (sha256 ${shas})`);
  };

  for (const [artifactId, artifact] of Object.entries(lock.artifacts)) {
    if (artifact.source.type === 'candidate-tree') continue; // grouped below (one build tree)
    if (artifact.source.type === 'npm') {
      await resolveArtifact(artifactId, { fetch: () => fetchNpmArtifact(artifactId, artifact) });
    } else {
      if (artifact.source.type === 'repo') {
        pinnedTree = verifyPinnedTreeProvenance(artifactId, artifact.source.commit, lock);
        log(`PASS pinned tree provenance: ${pinnedTree.detail}`);
      }
      await resolveArtifact(artifactId, {
        generate: () => Promise.resolve(buildPinnedPackage(artifactId, artifact, options, log)),
      });
    }
  }

  const candidateIds = Object.entries(lock.artifacts)
    .filter(([, artifact]) => artifact.source.type === 'candidate-tree')
    .map(([id]) => id);
  if (candidateIds.length > 0) {
    let built: Map<string, Map<string, Buffer>> | undefined;
    const buildOnce = (): Map<string, Map<string, Buffer>> => {
      built ??= buildCandidateArtifacts(lock, candidate, options, log);
      return built;
    };
    for (const artifactId of candidateIds) {
      await resolveArtifact(artifactId, {
        generate: () => {
          const produced = buildOnce().get(artifactId);
          if (produced === undefined) {
            throw new CacheError(`the candidate build tree produced no bytes for ${artifactId}`);
          }
          return Promise.resolve(produced);
        },
      });
    }
  }

  return { cacheDir, candidate, artifacts, lockSha256, pinnedTree };
}

export interface FetchCliOptions {
  readonly cacheDir?: string;
  readonly offline: boolean;
  readonly jsonOut?: string;
  readonly keepTemp: boolean;
}

export function parseArgs(argv: readonly string[]): FetchCliOptions {
  let cacheDir: string | undefined;
  let offline = false;
  let jsonOut: string | undefined;
  let keepTemp = false;
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]!;
    if (flag === '--cache') {
      cacheDir = argv[++index];
      if (cacheDir === undefined) throw new Error('--cache requires a directory');
    } else if (flag === '--from-cache') {
      cacheDir = argv[++index];
      if (cacheDir === undefined) throw new Error('--from-cache requires a directory');
      offline = true;
    } else if (flag === '--offline') {
      offline = true;
    } else if (flag === '--json-out') {
      jsonOut = argv[++index];
      if (jsonOut === undefined) throw new Error('--json-out requires a path');
    } else if (flag === '--keep-temp') {
      keepTemp = true;
    } else {
      throw new Error(`unknown flag ${flag}`);
    }
  }
  return { cacheDir, offline, jsonOut, keepTemp };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const resolved = await resolveAllArtifacts({
    cacheDir: options.cacheDir,
    offline: options.offline,
    keepTemp: options.keepTemp,
  });
  const summary = {
    cacheDir: resolved.cacheDir,
    lockSha256: resolved.lockSha256,
    candidate: resolved.candidate,
    artifacts: resolved.artifacts,
  };
  if (options.jsonOut !== undefined) {
    mkdirSync(dirname(resolve(options.jsonOut)), { recursive: true });
    writeFileSync(resolve(options.jsonOut), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
    console.log(`artifact summary written: ${resolve(options.jsonOut)}`);
  }
  console.log(
    `PASS artifacts: ${String(Object.keys(resolved.artifacts).length)} verified in ${resolved.cacheDir}`,
  );
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main().catch((error: unknown) => {
    if (error instanceof ArtifactUnavailableError) {
      console.error(`UNRUN ${error.message}`);
      process.exitCode = 3;
      return;
    }
    console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    process.exitCode = error instanceof CacheError ? 1 : 2;
  });
}
