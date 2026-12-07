/**
 * A18-05 ABI compatibility matrix (#1837) — run the four exact-version cells.
 *
 * Cell grid (real artifacts only, no fabricated compatibility):
 *
 *                       Alpha18 element     candidate A19 element
 *   Alpha18 package     green (consume)     fail closed (runtime pin)
 *   candidate A19 pkg   fail closed         green (consume)
 *
 * Each cell installs verified `file:` tarballs into a fresh app outside the
 * repository, proves the exact-pin contract through the independent compiler
 * validator/witness AND the stock Router build, and asserts the declared
 * outcome: matching cells build and render; cross-version cells fail closed with
 * `OEIR_COMPONENT_PACKAGE_RUNTIME_MISMATCH`, name expected/actual versions and
 * emit nothing. schemaVersion, abiVersion and runtime.version are reported
 * independently — this matrix does not promise an N−1 window or ABI v2.
 *
 * Skip-loud policy: when the registry/network or a pinned commit is unavailable
 * the run reports UNRUN and exits 3. UNRUN is never PASS — a compatibility claim
 * is not made on a partial environment.
 *
 * Usage:
 *   node tests/fixtures/abi-matrix/run-matrix.ts [--evidence <path>]
 *        [--cache <dir>] [--from-cache <dir>] [--offline]
 *        [--keep] [--keep-temp]
 *
 * Exit codes: 0 = every cell passed; 1 = a cell/artifact assertion failed;
 * 2 = lock/usage error; 3 = UNRUN (artifact unavailable, never a pass).
 */

import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  ArtifactUnavailableError,
  REPO_ROOT,
  resolveAllArtifacts,
  type ResolvedArtifacts,
} from './fetch-artifacts.ts';
import { CacheError, verifyMaterializedArtifact } from './cache.ts';
import {
  LockValidationError,
  compareCell,
  loadLock,
  type MatrixCell,
  type MatrixLock,
} from './lock.ts';
import { OfflineInstallIncompleteError } from './matrix-install.ts';
import { runCell, type CellArtifactPaths, type CellRun } from './matrix-support.ts';

const FIXTURE_DIR = dirname(fileURLToPath(import.meta.url));
const DEFAULT_EVIDENCE = join(REPO_ROOT, '.tmp/component-abi-matrix-evidence.json');

interface CliOptions {
  readonly evidence: string;
  readonly cacheDir?: string;
  readonly offline: boolean;
  readonly keep: boolean;
  readonly keepTemp: boolean;
}

function parseArgs(argv: readonly string[]): CliOptions {
  let evidence = DEFAULT_EVIDENCE;
  let cacheDir: string | undefined;
  let offline = false;
  let keep = false;
  let keepTemp = false;
  for (let index = 0; index < argv.length; index += 1) {
    const flag = argv[index]!;
    if (flag === '--evidence') {
      const value = argv[++index];
      if (value === undefined) throw new Error('--evidence requires a path');
      evidence = resolve(value);
    } else if (flag === '--cache') {
      cacheDir = argv[++index];
      if (cacheDir === undefined) throw new Error('--cache requires a directory');
    } else if (flag === '--from-cache') {
      cacheDir = argv[++index];
      if (cacheDir === undefined) throw new Error('--from-cache requires a directory');
      offline = true;
    } else if (flag === '--offline') {
      offline = true;
    } else if (flag === '--keep') {
      keep = true;
    } else if (flag === '--keep-temp') {
      keepTemp = true;
    } else {
      throw new Error(`unknown flag ${flag}`);
    }
  }
  return { evidence, cacheDir, offline, keep, keepTemp };
}

/**
 * Classify a matrix failure for the evidence and the process exit code.
 * UNRUN (exit 3) is the skip-loud verdict for an environment that cannot provide
 * an artifact — it is NEVER promoted to PASS, and it is distinct from an
 * assertion failure so CI logs say which happened.
 */
export interface MatrixFailureClassification {
  readonly status: 'FAIL' | 'UNRUN';
  readonly exitCode: 1 | 2 | 3;
  readonly reason: string;
}

export function classifyMatrixFailure(error: unknown): MatrixFailureClassification {
  const message = error instanceof Error ? (error.stack ?? error.message) : String(error);
  if (error instanceof ArtifactUnavailableError || error instanceof OfflineInstallIncompleteError) {
    return { status: 'UNRUN', exitCode: 3, reason: error.message };
  }
  if (error instanceof LockValidationError) {
    return { status: 'FAIL', exitCode: 2, reason: error.message };
  }
  if (error instanceof CacheError) {
    return { status: 'FAIL', exitCode: 1, reason: message };
  }
  return { status: 'FAIL', exitCode: 1, reason: message };
}

/** The verified tarball paths one cell installs (every path came from the hash-checked cache). */
function artifactPaths(
  lock: MatrixLock,
  cell: MatrixCell,
  resolved: ResolvedArtifacts,
): CellArtifactPaths {
  const packageArtifact = resolved.artifacts[cell.package];
  const runtimeArtifact = resolved.artifacts[cell.runtime];
  const runtimeGeneration = lock.artifacts[cell.runtime]?.generation;
  const toolchainId =
    Object.entries(lock.artifacts).find(
      ([, entry]) => entry.kind === 'runtime-toolchain' && entry.generation === runtimeGeneration,
    )?.[0] ??
    Object.entries(lock.artifacts).find(([, entry]) => entry.kind === 'runtime-toolchain')?.[0];
  const toolchain = toolchainId === undefined ? undefined : resolved.artifacts[toolchainId];
  if (packageArtifact === undefined || runtimeArtifact === undefined || toolchain === undefined) {
    throw new Error(
      `cell ${cell.id} references an artifact the resolver did not materialize ` +
        `(${cell.package}, ${cell.runtime}, ${String(toolchainId)})`,
    );
  }
  // Resolution verified these paths once; rehash immediately before this cell
  // consumes them so post-resolution tampering cannot slip through.
  verifyMaterializedArtifact(packageArtifact);
  verifyMaterializedArtifact(runtimeArtifact);
  verifyMaterializedArtifact(toolchain);
  // Outputs are addressed by the release tarball name prefix the lock records.
  const byName = (files: Record<string, { path: string }>, prefix: string): string => {
    const entry = Object.entries(files).find(([fileName]) => fileName.startsWith(prefix));
    if (entry === undefined) throw new Error(`artifact carries no ${prefix} file`);
    return entry[1].path;
  };
  return {
    packageTarball: byName(packageArtifact.files, 'acme-leaf-kit-'),
    elementTarball: byName(runtimeArtifact.files, 'openelement-element-'),
    protocolTarball: byName(toolchain.files, 'openelement-protocol-'),
    compilerTarball: byName(toolchain.files, 'openelement-compiler-'),
    routerTarball: byName(toolchain.files, 'openelement-router-'),
  };
}

function artifactEvidence(
  lock: MatrixLock,
  cell: MatrixCell,
  resolved: ResolvedArtifacts,
): CellRun['artifacts'] {
  const packageArtifact = lock.artifacts[cell.package]!;
  const runtimeArtifact = lock.artifacts[cell.runtime]!;
  const shas = (id: string): string[] =>
    Object.values(resolved.artifacts[id]?.files ?? {}).map((file) => file.sha256);
  return {
    package: {
      id: cell.package,
      version: packageArtifact.version,
      runtimePin: packageArtifact.runtimePin!,
      sha256: shas(cell.package),
    },
    runtime: {
      id: cell.runtime,
      version: runtimeArtifact.version,
      sha256: shas(cell.runtime),
    },
  };
}

function writeEvidence(path: string, evidence: Record<string, unknown>): void {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
}

/** Repository state the evidence pins (a compatibility claim is about a tree). */
function repoState(): { commit: string | undefined; dirtyFiles: string[] } {
  const commit = spawnSync('git', ['-C', REPO_ROOT, 'rev-parse', 'HEAD'], { encoding: 'utf8' });
  const dirty = spawnSync('git', ['-C', REPO_ROOT, 'status', '--porcelain'], { encoding: 'utf8' });
  return {
    commit: commit.stdout?.trim(),
    dirtyFiles: (dirty.stdout ?? '').split('\n').filter(Boolean),
  };
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  const evidence: Record<string, unknown> = {
    task: 'A18-05 ABI compatibility matrix (#1837) — four exact-version cells',
    generatedAt: new Date().toISOString(),
    node: process.version,
    worktree: REPO_ROOT,
    ...repoState(),
    mode: options.offline ? 'offline (from-cache)' : 'online',
    claim:
      'exact-version pins only: matching-version cells consume, cross-version cells fail closed ' +
      'with the coded diagnostic; no N−1 window and no ABI v2 promise',
  };
  let scratch = '';
  try {
    const lock = loadLock();
    evidence.lock = {
      path: join(FIXTURE_DIR, 'abi-matrix.lock.json'),
      versions: lock.versions,
      claims: lock.claims,
      candidate: lock.candidate,
      cells: lock.cells.map((cell) => ({ id: cell.id, label: cell.label, expect: cell.expect })),
    };
    console.log(
      `A18-05 ABI matrix: ${String(lock.cells.length)} cells, schema v${String(lock.versions.schema.published)}/` +
        `v${String(lock.versions.schema.candidate)}, ABI v${String(lock.versions.abi.published)}/` +
        `v${String(lock.versions.abi.candidate)}, runtime ${lock.versions.runtime.published} / ` +
        `${lock.versions.runtime.candidate}`,
    );

    const resolved = await resolveAllArtifacts({
      cacheDir: options.cacheDir,
      offline: options.offline,
      keepTemp: options.keepTemp,
    });
    evidence.lock = { ...(evidence.lock as Record<string, unknown>), sha256: resolved.lockSha256 };
    evidence.cache = { dir: resolved.cacheDir, mode: options.offline ? 'offline' : 'online' };
    evidence.candidate = resolved.candidate;
    evidence.pinnedTree = resolved.pinnedTree;
    evidence.artifacts = Object.fromEntries(
      Object.entries(resolved.artifacts).map(([id, artifact]) => [
        id,
        {
          source: artifact.source,
          version: artifact.version,
          generator: artifact.generator,
          cacheKey: artifact.key,
          cacheOutcome: artifact.outcome,
          files: Object.fromEntries(
            Object.entries(artifact.files).map(([fileName, file]) => [fileName, file.sha256]),
          ),
        },
      ]),
    );

    scratch = realpathSync(mkdtempSync(join(realpathSync(tmpdir()), 'oe-abi-matrix-cells-')));
    console.log(`A18-05 matrix scratch: ${scratch}`);
    const cells: CellRun[] = [];
    for (const cell of lock.cells) {
      console.log(`\n── cell ${cell.id}: ${cell.label}`);
      try {
        const run = await runCell({
          lock,
          cell,
          artifacts: artifactPaths(lock, cell, resolved),
          artifactShas: artifactEvidence(lock, cell, resolved),
          root: join(scratch, cell.id),
          cacheDir: resolved.cacheDir,
          offline: options.offline,
        });
        const problems = [...run.problems, ...compareCell(lock, cell, run.observation)];
        const status = problems.length === 0 ? 'PASS' : 'FAIL';
        cells.push({ ...run, problems, status });
        for (const row of run.rows) {
          console.log(
            `${row.status === 'PASS' ? 'PASS' : 'FAIL'} ${cell.id} ${row.row} — ${row.observed}`,
          );
        }
        for (const problem of problems) console.error(`FAIL ${cell.id}: ${problem}`);
      } catch (error) {
        if (error instanceof OfflineInstallIncompleteError) throw error;
        const message = error instanceof Error ? error.message : String(error);
        cells.push(failedCell(lock, cell, resolved, message));
        console.error(`FAIL ${cell.id}: ${message}`);
      }
    }

    evidence.cells = cells;
    const passed = cells.filter((cell) => cell.status === 'PASS').length;
    evidence.summary = { cells: cells.length, passed, failed: cells.length - passed, unrun: 0 };
    evidence.status =
      passed === cells.length && cells.length === lock.cells.length ? 'PASS' : 'FAIL';
    console.log(
      `\nA18-05 matrix summary: ${String(passed)}/${String(cells.length)} cells PASS, ` +
        `${String(cells.length - passed)} FAIL`,
    );
    if (evidence.status !== 'PASS') process.exitCode = 1;
  } catch (error) {
    const classification = classifyMatrixFailure(error);
    evidence.status = classification.status;
    evidence.failure = classification.reason;
    if (classification.status === 'UNRUN') {
      // Skip-loud: the matrix cannot make its claim in this environment. UNRUN,
      // never PASS — the gate must go red rather than green on missing artifacts.
      evidence.unrun = {
        stage: 'artifacts',
        reason: classification.reason,
        artifactId: error instanceof ArtifactUnavailableError ? error.artifactId : 'unknown',
      };
      evidence.cells = [];
      evidence.summary = { cells: 0, passed: 0, failed: 0, unrun: 1 };
      console.error(`UNRUN A18-05 ABI matrix — ${classification.reason}`);
    } else {
      console.error(`FAIL A18-05 ABI matrix — ${classification.reason}`);
    }
    process.exitCode = classification.exitCode;
  } finally {
    writeEvidence(options.evidence, evidence);
    console.log(`evidence written: ${options.evidence}`);
    if (scratch.length > 0 && !options.keep) rmSync(scratch, { recursive: true, force: true });
    else if (scratch.length > 0) console.log(`kept scratch: ${scratch}`);
  }
}

/** A cell whose setup threw still appears in the evidence with its failure named. */
function failedCell(
  lock: MatrixLock,
  cell: MatrixCell,
  resolved: ResolvedArtifacts,
  message: string,
): CellRun {
  return {
    id: cell.id,
    label: cell.label,
    expected: {
      outcome: cell.expect.outcome,
      code: cell.expect.code,
      expectedVersion: lock.artifacts[cell.package]!.runtimePin!,
      actualVersion: lock.artifacts[cell.runtime]!.version,
      emitted: cell.expect.outcome === 'green',
    },
    artifacts: artifactEvidence(lock, cell, resolved),
    install: {
      mode: 'plain',
      plainRefused: false,
      plainOutput: '',
      plain: { status: null, signal: null, timedOut: false, spawnError: message },
      installed: { status: null, signal: null, timedOut: false, spawnError: message },
    },
    installed: { packageName: '', packageVersion: '', runtimeVersion: '', runtimeRoot: '' },
    versions: {
      schema: { declared: 0, supported: lock.versions.schema.candidate, match: false },
      abi: { declared: 0, supported: lock.versions.abi.candidate, match: false },
      runtime: {
        packagePin: lock.artifacts[cell.package]!.runtimePin!,
        resolved: lock.artifacts[cell.runtime]!.version,
        match: lock.artifacts[cell.package]!.runtimePin === lock.artifacts[cell.runtime]!.version,
      },
    },
    witness: { entry: '', accepted: false },
    validator: { accepted: false, rows: 0 },
    stockBuild: {
      exitCode: null,
      completed: false,
      timedOut: false,
      signal: null,
      spawnError: message,
      outcome: 'refused',
      rendered: false,
      emitted: false,
    },
    observation: {
      outcome: cell.expect.outcome,
      code: cell.expect.code,
      expectedVersion: lock.artifacts[cell.package]!.runtimePin!,
      actualVersion: lock.artifacts[cell.runtime]!.version,
      emitted: false,
    },
    rows: [],
    problems: [message],
    status: 'FAIL',
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main().catch((error: unknown) => {
    console.error(error instanceof Error ? (error.stack ?? error.message) : String(error));
    process.exitCode = 2;
  });
}
