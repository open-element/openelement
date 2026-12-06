/**
 * A18-05 ABI compatibility matrix — the lock document (schema, validation and
 * the exact-pin expectation algebra).
 *
 * The matrix is four cells: one of two compiled component packages (Alpha17 /
 * candidate A18) consumed by an app that resolves one of two `@openelement/element`
 * runtimes (Alpha17 / candidate A18). This module owns the DATA contract only —
 * which artifacts exist, where each comes from, which versions the lock pins and
 * what each cell must observe. It never reads the filesystem beyond the lock file,
 * never fetches and never generates: `fetch-artifacts.ts` materializes the
 * artifacts and `run-matrix.ts` executes the cells, so the lock stays testable
 * without network, git worktrees or npm.
 *
 * Why a separate dependency-free module: the lock is a reviewed data file whose
 * invariants are the matrix's claim. Keeping its validation pure means the unit
 * tests can prove (a) the committed lock is internally consistent, (b) a
 * hand-edited lock that widens a pin or weakens a cell fails closed, and (c) the
 * expected coded diagnostic is exactly the one the shipped compiler validator
 * emits — all before any artifact is built.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** The lock document shipped next to this module. */
export const LOCK_PATH = join(dirname(fileURLToPath(import.meta.url)), 'abi-matrix.lock.json');

/**
 * The component-ABI diagnostic family a cross-version cell must produce.
 * Kept as a local allowlist so this module has no compiler dependency; the unit
 * tests cross-check it against the shipped `COMPONENT_ABI_DIAGNOSTIC` values
 * (a changed shipped code fails the matrix instead of passing silently).
 */
export const EXPECTED_MISMATCH_CODES: readonly string[] = [
  'OEIR_COMPONENT_PACKAGE_MANIFEST_INVALID',
  'OEIR_COMPONENT_PACKAGE_SCHEMA_UNSUPPORTED',
  'OEIR_COMPONENT_PACKAGE_ABI_UNSUPPORTED',
  'OEIR_COMPONENT_PACKAGE_RUNTIME_MISMATCH',
  'OEIR_COMPONENT_PACKAGE_PHASE_UNSUPPORTED',
  'OEIR_COMPONENT_PACKAGE_ENTRY_MISSING',
  'OEIR_COMPONENT_PACKAGE_ENTRY_SHAPE',
];

/** The two release generations the matrix couples. */
export type Generation = 'published' | 'candidate';

export type ArtifactKind = 'element-runtime' | 'component-package' | 'runtime-toolchain';

/** One of the three independent version numbers ADR-0186 D-6 freezes. */
export interface VersionRow {
  readonly constant: string;
  readonly published: number;
  readonly candidate: number;
  readonly semantics: string;
}

export interface RuntimeVersionRow {
  readonly package: string;
  readonly published: string;
  readonly candidate: string;
  readonly semantics: string;
}

export interface VersionTable {
  readonly schema: VersionRow;
  readonly abi: VersionRow;
  readonly runtime: RuntimeVersionRow;
}

/** An artifact obtained from the npm registry by exact version + integrity. */
export interface NpmSingleArtifactSource {
  readonly type: 'npm';
  readonly spec: string;
  readonly registry: string;
  readonly tarballUrl: string;
  /** The registry `dist.integrity` SRI (sha512), verified on every download. */
  readonly integrity: string;
}

/** A multi-tarball toolchain artifact obtained from the npm registry. */
export interface NpmToolchainArtifactSource {
  readonly type: 'npm';
  readonly registry: string;
}

export type NpmArtifactSource = NpmSingleArtifactSource | NpmToolchainArtifactSource;

/** An artifact generated from a pinned repository commit. */
export interface RepoArtifactSource {
  readonly type: 'repo';
  readonly commit: string;
  readonly reachableFrom?: string;
  readonly producerEntry?: boolean;
  readonly note?: string;
}

/** An artifact generated from the candidate tree under test. */
export interface CandidateArtifactSource {
  readonly type: 'candidate-tree';
  readonly targetVersion: string;
}

export type ArtifactSource = NpmArtifactSource | RepoArtifactSource | CandidateArtifactSource;

/** One file an artifact materializes, with the hash the cache must prove. */
export interface ArtifactOutput {
  readonly role: string;
  readonly fileName: string;
  /** Pinned sha256 for immutable artifacts; null for candidate-tree artifacts (recorded per run). */
  readonly sha256: string | null;
  /** Optional per-output npm registry pin for multi-tarball `runtime-toolchain` artifacts. */
  readonly spec?: string;
  readonly tarballUrl?: string;
  readonly integrity?: string;
}

export interface ArtifactEntry {
  readonly kind: ArtifactKind;
  readonly generation: Generation;
  readonly source: ArtifactSource;
  readonly version: string;
  /** The exact `@openelement/element` version a component package was compiled against. */
  readonly runtimePin?: string;
  readonly outputs: readonly ArtifactOutput[];
  readonly generator: string;
  /** Present only for artifacts whose sha256 is recorded per run. */
  readonly sha256Policy?: string;
}

/** What one cell must observe. Green cells consume; mismatch cells fail closed. */
export interface CellExpectation {
  readonly outcome: 'green' | 'mismatch';
  /** The coded diagnostic a mismatch cell must produce (absent for green cells). */
  readonly code?: string;
  /** The runtime version the package pins (mismatch cells only). */
  readonly expectedVersion?: string;
  /** The runtime version the app resolves (mismatch cells only). */
  readonly actualVersion?: string;
  /** Mismatch cells must emit nothing; green cells must emit the build. */
  readonly emitted?: boolean;
}

export interface MatrixCell {
  readonly id: string;
  readonly label: string;
  /** Artifact id of the compiled component package. */
  readonly package: string;
  /** Artifact id of the element runtime the fresh app resolves. */
  readonly runtime: string;
  readonly expect: CellExpectation;
}

export interface CandidatePlan {
  readonly note: string;
  readonly targetVersion: string;
  readonly versionBump: {
    readonly when: string;
    readonly command: string;
    readonly fromVersions: readonly string[];
  };
  readonly finalQualification: string;
}

export interface MatrixLock {
  readonly lockFormat: number;
  readonly task: string;
  readonly policy: string;
  readonly versions: VersionTable;
  readonly claims: Readonly<Record<string, string>>;
  readonly candidate: CandidatePlan;
  readonly artifacts: Readonly<Record<string, ArtifactEntry>>;
  readonly cells: readonly MatrixCell[];
}

/** A lock document that cannot carry the matrix's claim. */
export class LockValidationError extends Error {
  readonly path: string;

  constructor(path: string, message: string) {
    super(`abi-matrix.lock.json ${path}: ${message}`);
    this.name = 'LockValidationError';
    this.path = path;
  }
}

function must(condition: unknown, path: string, message: string): asserts condition {
  if (!condition) throw new LockValidationError(path, message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function nonEmptyString(value: unknown, path: string): asserts value is string {
  must(typeof value === 'string' && value.length > 0, path, 'must be a non-empty string');
}

function positiveInteger(value: unknown, path: string): asserts value is number {
  must(
    typeof value === 'number' && Number.isInteger(value) && value > 0,
    path,
    'must be a positive integer',
  );
}

function sha256Hex(value: unknown, path: string): asserts value is string {
  must(
    typeof value === 'string' && /^[0-9a-f]{64}$/.test(value),
    path,
    'must be a 64-character lowercase sha256 hex digest',
  );
}

function commitSha(value: unknown, path: string): asserts value is string {
  must(
    typeof value === 'string' && /^[0-9a-f]{40}$/.test(value),
    path,
    'must be a 40-character lowercase commit sha',
  );
}

function sri(value: unknown, path: string): asserts value is string {
  must(
    typeof value === 'string' && /^sha512-[A-Za-z0-9+/]+={0,2}$/.test(value),
    path,
    'must be a sha512 Subresource-Integrity string',
  );
}

/** Read + validate the JSON document at `path` (default: the shipped lock). */
export function loadLock(path = LOCK_PATH): MatrixLock {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    throw new LockValidationError('', `is not readable JSON (${(error as Error).message})`);
  }
  validateLock(parsed);
  return parsed;
}

/**
 * Structural + semantic validation. Every rule either protects the matrix's
 * claim (the four cells, the exact pins, the coded expectation) or the artifact
 * fail-closed policy (integrity/sha256 present where immutable).
 */
export function validateLock(value: unknown): asserts value is MatrixLock {
  must(isRecord(value), '/', 'must be a JSON object');
  must(value.lockFormat === 1, '/lockFormat', 'must be 1');
  nonEmptyString(value.task, '/task');
  nonEmptyString(value.policy, '/policy');

  const versions = value.versions;
  must(isRecord(versions), '/versions', 'must be an object');
  validateVersionRow(versions.schema, '/versions/schema', 'COMPONENT_MANIFEST_SCHEMA_VERSION');
  validateVersionRow(versions.abi, '/versions/abi', 'COMPONENT_ABI_VERSION');
  const runtime = versions.runtime;
  must(isRecord(runtime), '/versions/runtime', 'must be an object');
  nonEmptyString(runtime.package, '/versions/runtime/package');
  nonEmptyString(runtime.published, '/versions/runtime/published');
  nonEmptyString(runtime.candidate, '/versions/runtime/candidate');
  nonEmptyString(runtime.semantics, '/versions/runtime/semantics');
  must(
    runtime.published !== runtime.candidate,
    '/versions/runtime',
    'published and candidate must be distinct runtime versions (the cells would not be distinct)',
  );
  const versionTable = versions as unknown as VersionTable;

  const claims = value.claims;
  must(isRecord(claims), '/claims', 'must be an object');
  for (const key of ['matrix', 'nMinusOne', 'abiV2', 'versionsIndependent']) {
    nonEmptyString(claims[key], `/claims/${key}`);
  }

  validateCandidate(value.candidate, versionTable);

  const artifacts = value.artifacts;
  must(isRecord(artifacts), '/artifacts', 'must be an object');
  must(Object.keys(artifacts).length > 0, '/artifacts', 'must declare at least one artifact');
  for (const [id, entry] of Object.entries(artifacts)) {
    validateArtifact(id, entry, versionTable);
  }

  validateCells(value.cells, artifacts as Record<string, ArtifactEntry>, versionTable.runtime);
}

function validateVersionRow(row: unknown, path: string, constant: string): void {
  must(isRecord(row), path, 'must be an object');
  must(row.constant === constant, `${path}/constant`, `must be ${constant}`);
  positiveInteger(row.published, `${path}/published`);
  positiveInteger(row.candidate, `${path}/candidate`);
  nonEmptyString(row.semantics, `${path}/semantics`);
}

function validateCandidate(value: unknown, versions: VersionTable): void {
  const path = '/candidate';
  must(isRecord(value), path, 'must be an object');
  nonEmptyString(value.note, `${path}/note`);
  nonEmptyString(value.targetVersion, `${path}/targetVersion`);
  must(
    value.targetVersion === versions.runtime.candidate,
    `${path}/targetVersion`,
    `must equal versions.runtime.candidate (${versions.runtime.candidate})`,
  );
  const bump = value.versionBump;
  must(isRecord(bump), `${path}/versionBump`, 'must be an object');
  nonEmptyString(bump.when, `${path}/versionBump/when`);
  nonEmptyString(bump.command, `${path}/versionBump/command`);
  must(Array.isArray(bump.fromVersions), `${path}/versionBump/fromVersions`, 'must be an array');
  for (const [index, from] of (bump.fromVersions as unknown[]).entries()) {
    nonEmptyString(from, `${path}/versionBump/fromVersions[${index}]`);
  }
  nonEmptyString(value.finalQualification, `${path}/finalQualification`);
}

function validateArtifact(id: string, value: unknown, versions: VersionTable): void {
  const path = `/artifacts/${id}`;
  must(isRecord(value), path, 'must be an object');
  must(
    value.kind === 'element-runtime' ||
      value.kind === 'component-package' ||
      value.kind === 'runtime-toolchain',
    `${path}/kind`,
    'must be element-runtime, component-package or runtime-toolchain',
  );
  must(
    value.generation === 'published' || value.generation === 'candidate',
    `${path}/generation`,
    'must be published or candidate',
  );
  const generation = value.generation;
  nonEmptyString(value.version, `${path}/version`);
  nonEmptyString(value.generator, `${path}/generator`);

  validateSource(id, value.kind, value.source, value.outputs, value.version, generation, versions);

  const outputs = value.outputs;
  must(
    Array.isArray(outputs) && outputs.length > 0,
    `${path}/outputs`,
    'must be a non-empty array',
  );
  const outputList = outputs as unknown[];
  const roles = new Set<string>();
  const files = new Set<string>();
  let pinned = 0;
  for (const [index, output] of outputList.entries()) {
    const outputPath = `${path}/outputs[${index}]`;
    must(isRecord(output), outputPath, 'must be an object');
    nonEmptyString(output.role, `${outputPath}/role`);
    nonEmptyString(output.fileName, `${outputPath}/fileName`);
    must(!roles.has(output.role), `${outputPath}/role`, `duplicates role ${output.role}`);
    must(
      !files.has(output.fileName),
      `${outputPath}/fileName`,
      `duplicates file ${output.fileName}`,
    );
    roles.add(output.role);
    files.add(output.fileName);
    if (output.sha256 !== null) {
      sha256Hex(output.sha256, `${outputPath}/sha256`);
      pinned += 1;
    }
  }
  must(
    pinned === 0 || pinned === outputList.length,
    `${path}/outputs`,
    'must pin every output or none',
  );
  const source = value.source as Record<string, unknown>;
  if (source.type === 'candidate-tree') {
    must(
      pinned === 0,
      `${path}/outputs`,
      'must not pin sha256: a candidate-tree artifact is rebuilt from the tested commit and its hash is ' +
        'recorded per run (a fixed pin would silently qualify a different tree)',
    );
  }
  if (source.type !== 'npm' && pinned !== outputList.length) {
    nonEmptyString((value as Record<string, unknown>).sha256Policy, `${path}/sha256Policy`);
  }
  if (source.type === 'repo') {
    must(
      pinned === outputList.length,
      `${path}/outputs`,
      'a pinned-commit artifact must pin every output sha256',
    );
  }

  const runtimeVersion = versions.runtime[generation];
  if (value.kind === 'component-package') {
    nonEmptyString(value.runtimePin, `${path}/runtimePin`);
    must(
      value.runtimePin === runtimeVersion,
      `${path}/runtimePin`,
      `must equal versions.runtime.${generation} (${runtimeVersion})`,
    );
    must(
      (roles as Set<string>).has('package'),
      `${path}/outputs`,
      'must expose a "package" output',
    );
  } else {
    must(
      value.runtimePin === undefined,
      `${path}/runtimePin`,
      'is only allowed on component-package artifacts',
    );
  }
  if (value.kind === 'element-runtime') {
    must(
      value.version === runtimeVersion,
      `${path}/version`,
      `must equal versions.runtime.${generation}`,
    );
    must(outputList.length === 1, `${path}/outputs`, 'an element runtime artifact is one tarball');
    must(roles.has('element'), `${path}/outputs`, 'must expose an "element" output');
  }
  if (value.kind === 'runtime-toolchain') {
    must(
      value.version === runtimeVersion,
      `${path}/version`,
      `must equal versions.runtime.${generation}`,
    );
    for (const role of ['protocol', 'compiler', 'router']) {
      must(roles.has(role), `${path}/outputs`, `must expose a "${role}" output`);
    }
  }
  // npm artifacts are the only immutable external input; they must pin bytes.
  if (source.type === 'npm') {
    must(
      pinned === outputList.length,
      `${path}/outputs`,
      'an npm artifact must pin every output sha256',
    );
  }
}

function validateSource(
  id: string,
  kind: unknown,
  value: unknown,
  outputs: unknown,
  version: unknown,
  generation: Generation,
  versions: VersionTable,
): void {
  const path = `/artifacts/${id}/source`;
  must(isRecord(value), path, 'must be an object');
  switch (value.type) {
    case 'npm': {
      must(
        typeof value.registry === 'string' && value.registry.startsWith('https://'),
        `${path}/registry`,
        'must be an https registry URL',
      );
      if (kind === 'runtime-toolchain' && value.spec === undefined) {
        must(
          Array.isArray(outputs) && outputs.length > 0,
          `/artifacts/${id}/outputs`,
          'must be a non-empty array',
        );
        for (const [index, output] of (outputs as unknown[]).entries()) {
          const outPath = `/artifacts/${id}/outputs[${index}]`;
          must(isRecord(output), outPath, 'must be an object');
          nonEmptyString(output.role, `${outPath}/role`);
          nonEmptyString(output.spec, `${outPath}/spec`);
          must(
            output.spec === `@openelement/${output.role}@${String(version)}`,
            `${outPath}/spec`,
            `must name @openelement/${output.role}@${String(version)}`,
          );
          must(
            typeof output.tarballUrl === 'string' &&
              output.tarballUrl.startsWith(value.registry) &&
              output.tarballUrl.endsWith('.tgz'),
            `${outPath}/tarballUrl`,
            'must be an https tarball URL under the declared registry',
          );
          sri(output.integrity, `${outPath}/integrity`);
        }
        return;
      }
      nonEmptyString(value.spec, `${path}/spec`);
      must(
        value.spec === `${versions.runtime.package}@${String(version)}`,
        `${path}/spec`,
        `must name ${versions.runtime.package}@${String(version)}`,
      );
      must(
        typeof value.tarballUrl === 'string' &&
          value.tarballUrl.startsWith(value.registry) &&
          value.tarballUrl.endsWith('.tgz'),
        `${path}/tarballUrl`,
        'must be an https tarball URL under the declared registry',
      );
      sri(value.integrity, `${path}/integrity`);
      return;
    }
    case 'repo': {
      commitSha(value.commit, `${path}/commit`);
      return;
    }
    case 'candidate-tree': {
      must(
        value.targetVersion === versions.runtime[generation],
        `${path}/targetVersion`,
        `must equal versions.runtime.${generation}`,
      );
      return;
    }
    default:
      must(false, `${path}/type`, 'must be npm, repo or candidate-tree');
  }
}

function validateCells(
  value: unknown,
  artifacts: Record<string, ArtifactEntry>,
  runtime: RuntimeVersionRow,
): void {
  must(Array.isArray(value) && value.length > 0, '/cells', 'must be a non-empty array');
  const cells = value as unknown[];
  const seenIds = new Set<string>();
  const seenPairs = new Set<string>();
  for (const [index, cell] of cells.entries()) {
    const path = `/cells[${index}]`;
    must(isRecord(cell), path, 'must be an object');
    nonEmptyString(cell.id, `${path}/id`);
    must(!seenIds.has(cell.id), `${path}/id`, `duplicates cell id ${cell.id}`);
    seenIds.add(cell.id);
    nonEmptyString(cell.label, `${path}/label`);
    nonEmptyString(cell.package, `${path}/package`);
    nonEmptyString(cell.runtime, `${path}/runtime`);
    const pkg = artifacts[cell.package];
    const element = artifacts[cell.runtime];
    must(pkg !== undefined, `${path}/package`, `references unknown artifact ${cell.package}`);
    must(element !== undefined, `${path}/runtime`, `references unknown artifact ${cell.runtime}`);
    must(
      pkg.kind === 'component-package',
      `${path}/package`,
      'must reference a component-package artifact',
    );
    must(
      element.kind === 'element-runtime',
      `${path}/runtime`,
      'must reference an element-runtime artifact',
    );
    const pair = `${cell.package}\u0000${cell.runtime}`;
    must(!seenPairs.has(pair), path, "duplicates another cell's package×runtime pair");
    seenPairs.add(pair);

    const expect = cell.expect;
    must(isRecord(expect), `${path}/expect`, 'must be an object');
    const matches = pkg.runtimePin === element.version;
    if (expect.outcome === 'green') {
      must(
        matches,
        `${path}/expect/outcome`,
        `says green but the pins differ (${String(pkg.runtimePin)} vs ${element.version})`,
      );
      must(expect.code === undefined, `${path}/expect/code`, 'is only allowed on mismatch cells');
      must(expect.emitted !== false, `${path}/expect/emitted`, 'a green cell emits the build');
      continue;
    }
    must(expect.outcome === 'mismatch', `${path}/expect/outcome`, 'must be green or mismatch');
    must(!matches, `${path}/expect/outcome`, 'says mismatch but the versions match');
    nonEmptyString(expect.code, `${path}/expect/code`);
    must(
      EXPECTED_MISMATCH_CODES.includes(expect.code),
      `${path}/expect/code`,
      `must be a shipped component-ABI code (${EXPECTED_MISMATCH_CODES.join(', ')})`,
    );
    must(
      expect.expectedVersion === pkg.runtimePin,
      `${path}/expect/expectedVersion`,
      `must equal the package's runtimePin (${String(pkg.runtimePin)})`,
    );
    must(
      expect.actualVersion === element.version,
      `${path}/expect/actualVersion`,
      `must equal the resolved runtime version (${element.version})`,
    );
    must(
      expect.emitted === false,
      `${path}/expect/emitted`,
      'a cross-version cell must emit nothing',
    );
    must(
      Object.values(runtime).includes(expect.expectedVersion as string) &&
        Object.values(runtime).includes(expect.actualVersion as string),
      `${path}/expect`,
      'expected/actual versions must be the versions the lock table records',
    );
  }

  // The matrix is the full cross product of its artifacts: no missing cell (a
  // silently dropped combination would weaken the claim) and no extra cell.
  const packages = Object.entries(artifacts)
    .filter(([, entry]) => entry.kind === 'component-package')
    .map(([id]) => id);
  const elements = Object.entries(artifacts)
    .filter(([, entry]) => entry.kind === 'element-runtime')
    .map(([id]) => id);
  must(
    packages.length > 1 && elements.length > 1,
    '/artifacts',
    'the matrix needs at least two component-package and two element-runtime artifacts',
  );
  must(
    seenPairs.size === packages.length * elements.length,
    '/cells',
    `must cover every package×runtime combination (${String(packages.length * elements.length)}), ` +
      `found ${String(seenPairs.size)}`,
  );
}

/** The artifacts the runner materializes, in declaration order. */
export function artifactEntries(lock: MatrixLock): ReadonlyArray<readonly [string, ArtifactEntry]> {
  return Object.entries(lock.artifacts);
}

/** The element-runtime version a cell resolves (`@openelement/element` tarball). */
export function cellRuntimeVersion(lock: MatrixLock, cell: MatrixCell): string {
  return lock.artifacts[cell.runtime]!.version;
}

/** The exact runtime version a cell's component package was compiled against. */
export function cellPackagePin(lock: MatrixLock, cell: MatrixCell): string {
  return lock.artifacts[cell.package]!.runtimePin!;
}

/** The expectation with green-cell versions filled in, so callers compare one shape. */
export function deriveExpectation(
  lock: MatrixLock,
  cell: MatrixCell,
): {
  outcome: 'green' | 'mismatch';
  code?: string;
  expectedVersion: string;
  actualVersion: string;
  emitted: boolean;
} {
  const pin = cellPackagePin(lock, cell);
  const resolved = cellRuntimeVersion(lock, cell);
  if (cell.expect.outcome === 'green') {
    return { outcome: 'green', expectedVersion: pin, actualVersion: resolved, emitted: true };
  }
  return {
    outcome: 'mismatch',
    code: cell.expect.code,
    expectedVersion: pin,
    actualVersion: resolved,
    emitted: false,
  };
}

/** What one cell actually observed (the runner's shape, asserted against the lock). */
export interface CellObservation {
  readonly outcome: 'green' | 'mismatch';
  readonly code?: string;
  readonly expectedVersion?: string;
  readonly actualVersion?: string;
  readonly emitted: boolean;
}

/**
 * Compare one observed cell with the lock's expectation. Returns human-readable
 * problems (empty = pass): outcome, coded diagnostic, both named versions and
 * emission must all match — a cell that fails differently than declared is a
 * matrix failure, not a tolerated variation.
 */
export function compareCell(
  lock: MatrixLock,
  cell: MatrixCell,
  observed: CellObservation,
): string[] {
  const expected = deriveExpectation(lock, cell);
  const problems: string[] = [];
  if (observed.outcome !== expected.outcome) {
    problems.push(`outcome ${observed.outcome} != expected ${expected.outcome}`);
  }
  if (observed.expectedVersion !== expected.expectedVersion) {
    problems.push(
      `expectedVersion ${String(observed.expectedVersion)} != declared ${expected.expectedVersion}`,
    );
  }
  if (observed.actualVersion !== expected.actualVersion) {
    problems.push(
      `actualVersion ${String(observed.actualVersion)} != declared ${expected.actualVersion}`,
    );
  }
  if (observed.emitted !== expected.emitted) {
    problems.push(`emitted ${String(observed.emitted)} != declared ${String(expected.emitted)}`);
  }
  if (expected.outcome === 'mismatch') {
    if (observed.code !== expected.code) {
      problems.push(`diagnostic ${String(observed.code)} != declared ${String(expected.code)}`);
    }
  } else if (observed.code !== undefined) {
    problems.push(`green cell produced diagnostic ${String(observed.code)}`);
  }
  return problems;
}
