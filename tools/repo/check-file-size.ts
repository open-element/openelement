/**
 * check-file-size.ts — the file-size ceiling and its grandfathering ratchet.
 *
 * Form: structural derived guard (permanent — the ceiling is a standing
 * architectural constraint, not a migration with a retirement condition).
 *
 * The policy (`docs/architecture/file-size-policy.md`) is deliberately small:
 *
 *   - handwritten source, `packages/<pkg>/src`, `apps/`, `tools/`,
 *     `www/tools/`: at most 600 lines per file;
 *   - tests, any `*.test.*` / `*.spec.*` file or a file under a `__tests__`
 *     directory or the `tests/` root: at most 1000 lines per file;
 *   - documentation pages, `docs/` `*.md`: at most 500 lines per page.
 *
 * New code starts under the ceiling. Files that were already above it at
 * adoption are recorded in `tools/repo/file-size-baseline.json`, one entry per
 * file with the recorded ceiling it may not grow past. A recorded entry is a
 * ceiling, never a licence: a recorded file that grows above its own entry
 * fails. The ledger may only shrink — when a split or deletion brings a file
 * under its category ceiling, its entry is removed in the same commit (the
 * checker reports the reclaimable entries; it does not silently keep them).
 *
 * The baseline carries two provenance groups, and they are not interchangeable:
 * `inventory` is the Alpha18 lead's 95-file handwritten inventory measured at
 * the uniform 800-line inspection line, and `adoptionBand` records the files
 * that were already above their category ceiling at adoption but below that
 * line. A 600/1000/500 policy cannot start from an 800-line snapshot without
 * the second group, so adoption records both and the checker treats them as
 * one ledger (each entry keeps its group for reporting and review).
 *
 * Discovery is canonical, not a second file list: the scan enumerates the tree
 * through `git ls-files --cached --others --exclude-standard`, so tracked
 * files plus untracked non-ignored files are scanned while build output and
 * git-ignored generated artifacts never enter by construction. Generated
 * artifacts that could legitimately be force-tracked are exempt only through a
 * `generated[]` entry in the baseline, which must carry the reason it is
 * generated — there is no name-pattern exemption.
 *
 * Fail closed: an unreadable or malformed baseline, an unreadable tree
 * listing, a ledger entry whose file is gone, and an empty scan are all red.
 * Every failure names the path, its line count, the ceiling that governs it,
 * and the baseline group (or "no entry") that decided the verdict.
 *
 * Report mode: `--report <path>` writes the largest files, the ledger's
 * headroom and the reclaimable entries to a file artifact. stdout stays the
 * one summary line (Output discipline in the design constitution).
 *
 * Usage: node tools/repo/check-file-size.ts [--report <path>]
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { emitSummary, reportPathArg } from './checker-io.ts';
import { spawnCommand } from './node-command.ts';

/** The committed grandfather ledger (a config artifact, not handwritten source). */
export const BASELINE_PATH = 'tools/repo/file-size-baseline.json';

/** The governing prose; the baseline names it so a second policy cannot appear. */
export const POLICY_PATH = 'docs/architecture/file-size-policy.md';

/**
 * The ceilings, one per scanned category. These are policy constants: changing
 * one is a reviewed change to the policy document, the baseline's adoption
 * notes and this table together.
 */
export const THRESHOLDS: Readonly<Record<FileCategory, number>> = {
  source: 600,
  test: 1000,
  docs: 500,
};

export type FileCategory = 'source' | 'test' | 'docs';

/** Code extensions the source/test ceilings apply to. */
const CODE_EXTENSION = /\.(?:ts|tsx|mts|cts|js|jsx|mjs|cjs)$/;

/** The two shared test-naming spellings: vitest files and the browser suite. */
const TEST_FILE = /\.(?:test|spec)\.[cm]?[jt]sx?$/;

export interface BaselineEntry {
  path: string;
  /** The recorded ceiling: the file may not grow past this many lines. */
  lines: number;
}

export interface BaselineGroup {
  /** Why this group exists, in prose a reviewer can check. */
  reason: string;
  files: BaselineEntry[];
}

export interface GeneratedExemption {
  /** Repository path prefix, matched literally. */
  prefix: string;
  /** Why the files under this prefix are generated artifacts, not handwritten. */
  reason: string;
}

export interface FileSizeBaseline {
  version: number;
  policy: string;
  /** The integration commit the snapshot was taken from (provenance only). */
  adoptionCommit: string;
  /** The lead inventory's uniform inspection line (provenance only). */
  inventoryLine: number;
  /** Why the ledger exists and how it may change. */
  reason: string;
  generated: GeneratedExemption[];
  inventory: BaselineGroup;
  adoptionBand: BaselineGroup;
}

export interface ScannedFile {
  path: string;
  lines: number;
  category: FileCategory;
}

export interface LedgerEntry extends BaselineEntry {
  group: 'inventory' | 'adoptionBand';
}

export type FileSizeViolationKind =
  | 'baseline-missing'
  | 'baseline-invalid'
  | 'new-file-over-threshold'
  | 'grandfathered-growth'
  | 'baseline-file-missing'
  | 'vacuous';

export interface FileSizeViolation {
  kind: FileSizeViolationKind;
  path: string;
  detail: string;
}

export interface FileSizeEvaluation {
  violations: FileSizeViolation[];
  /** Scanned files, largest first (the report's "largest files" view). */
  largest: ScannedFile[];
  /** Scanned files above their category ceiling. */
  overThreshold: ScannedFile[];
  /** Over-ceiling files whose recorded ceiling still covers them. */
  grandfathered: ScannedFile[];
  /** Ledger entries whose file is now at or below its category ceiling. */
  reclaimable: BaselineEntry[];
}

/** Physical line count: a trailing newline ends the last line, it does not add one. */
export function countLines(text: string): number {
  if (text.length === 0) return 0;
  let newlines = 0;
  for (let index = 0; index < text.length; index++) {
    if (text.charCodeAt(index) === 10) newlines++;
  }
  return text.endsWith('\n') ? newlines : newlines + 1;
}

function isTestPath(path: string): boolean {
  if (TEST_FILE.test(path)) return true;
  const segments = path.split('/');
  return segments[0] === 'tests' || segments.includes('__tests__');
}

function isSourcePath(path: string): boolean {
  if (/^packages\/[^/]+\/src\//.test(path)) return true;
  return path.startsWith('apps/') || path.startsWith('tools/') || path.startsWith('www/tools/');
}

/**
 * The category a repository path falls under, or undefined when the policy
 * does not cover it. Category order is deliberate: docs first (a docs page is
 * never code), then the test spellings (a test under `tools/` gets the test
 * ceiling, not the source one), then the source roots.
 */
export function classifyPath(path: string): FileCategory | undefined {
  if (path.startsWith('docs/') && path.endsWith('.md')) return 'docs';
  if (!CODE_EXTENSION.test(path)) return undefined;
  if (isTestPath(path)) return 'test';
  if (isSourcePath(path)) return 'source';
  return undefined;
}

/** True when the path is an artifact the baseline declares generated. */
export function isGeneratedPath(path: string, generated: readonly GeneratedExemption[]): boolean {
  return generated.some((exemption) => path.startsWith(exemption.prefix));
}

/**
 * The scanned subset of a repository listing: files the policy covers, minus
 * the declared generated artifacts. Kept pure so the tests can pin the scan
 * surface without a checkout.
 */
export function selectScannedPaths(
  paths: readonly string[],
  generated: readonly GeneratedExemption[],
): string[] {
  const selected: string[] = [];
  for (const path of paths) {
    if (classifyPath(path) === undefined) continue;
    if (isGeneratedPath(path, generated)) continue;
    selected.push(path);
  }
  return selected.sort();
}

// ─── Baseline parsing ────────────────────────────────────────────────

function record(value: unknown, what: string): Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`file-size: baseline ${what} must be an object`);
  }
  return value as Record<string, unknown>;
}

function stringField(source: Record<string, unknown>, key: string, what: string): string {
  const value = source[key];
  if (typeof value !== 'string' || value.trim() === '') {
    throw new Error(`file-size: baseline ${what}.${key} must be a non-empty string`);
  }
  return value;
}

function positiveIntField(source: Record<string, unknown>, key: string, what: string): number {
  const value = source[key];
  if (typeof value !== 'number' || !Number.isInteger(value) || value <= 0) {
    throw new Error(`file-size: baseline ${what}.${key} must be a positive integer`);
  }
  return value;
}

function parseEntries(value: unknown, what: string, seen: Map<string, string>): BaselineEntry[] {
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`file-size: baseline ${what}.files must be a non-empty array`);
  }
  const entries: BaselineEntry[] = [];
  for (const [index, raw] of value.entries()) {
    const entry = record(raw, `${what}.files[${index}]`);
    const path = stringField(entry, 'path', `${what}.files[${index}]`);
    if (path.startsWith('/') || path.split('/').includes('..')) {
      throw new Error(
        `file-size: baseline ${what}.files[${index}].path must be repository-relative`,
      );
    }
    const previous = seen.get(path);
    if (previous !== undefined) {
      throw new Error(`file-size: baseline lists ${path} twice (${previous} and ${what})`);
    }
    seen.set(path, what);
    if (classifyPath(path) === undefined) {
      throw new Error(
        `file-size: baseline ${what} entry ${path} is outside the scanned policy categories`,
      );
    }
    entries.push({ path, lines: positiveIntField(entry, 'lines', `${what}.files[${index}]`) });
  }
  return entries;
}

function parseGroup(value: unknown, what: string, seen: Map<string, string>): BaselineGroup {
  const group = record(value, what);
  const reason = stringField(group, 'reason', what);
  return { reason, files: parseEntries(group['files'], what, seen) };
}

/**
 * Parse and validate the committed baseline. Every malformed shape fails
 * closed with the field named; a valid baseline is the only way the scan runs.
 */
export function parseBaseline(text: string): FileSizeBaseline {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new Error('file-size: baseline is not valid JSON');
  }
  const baseline = record(raw, 'root');
  if (baseline['version'] !== 1) {
    throw new Error("file-size: baseline version must be 1 (the writer's current schema)");
  }
  const policy = stringField(baseline, 'policy', 'root');
  if (policy !== POLICY_PATH) {
    throw new Error(
      `file-size: baseline policy must name the governing document (${POLICY_PATH}), got ${JSON.stringify(policy)}`,
    );
  }
  const adoptionCommit = stringField(baseline, 'adoptionCommit', 'root');
  if (!/^[0-9a-f]{40}$/.test(adoptionCommit)) {
    throw new Error('file-size: baseline adoptionCommit must be a 40-character commit hash');
  }
  const generatedRaw = baseline['generated'];
  if (!Array.isArray(generatedRaw)) {
    throw new Error('file-size: baseline generated must be an array');
  }
  const generated: GeneratedExemption[] = generatedRaw.map((entry, index) => {
    const exemption = record(entry, `generated[${index}]`);
    return {
      prefix: stringField(exemption, 'prefix', `generated[${index}]`),
      reason: stringField(exemption, 'reason', `generated[${index}]`),
    };
  });
  for (const exemption of generated) {
    if (generated.filter((other) => other.prefix === exemption.prefix).length > 1) {
      throw new Error(
        `file-size: baseline declares the generated prefix ${exemption.prefix} twice`,
      );
    }
  }
  const seen = new Map<string, string>();
  return {
    version: 1,
    policy,
    adoptionCommit,
    inventoryLine: positiveIntField(baseline, 'inventoryLine', 'root'),
    reason: stringField(baseline, 'reason', 'root'),
    generated,
    inventory: parseGroup(baseline['inventory'], 'inventory', seen),
    adoptionBand: parseGroup(baseline['adoptionBand'], 'adoptionBand', seen),
  };
}

/** Read and parse the committed baseline; a missing file refuses the scan. */
export async function readBaseline(baselinePath: string): Promise<FileSizeBaseline> {
  let text: string;
  try {
    text = await readFile(baselinePath, 'utf8');
  } catch (error) {
    throw new Error(
      `file-size: the committed baseline ${baselinePath} is missing (${(error as Error).message}) — ` +
        'the ledger is the grandfather register; refusing to scan without it',
    );
  }
  return parseBaseline(text);
}

// ─── Evaluation ──────────────────────────────────────────────────────

/** Flatten both provenance groups into the one ledger the evaluation uses. */
export function ledgerEntries(baseline: FileSizeBaseline): Map<string, LedgerEntry> {
  const ledger = new Map<string, LedgerEntry>();
  for (const [group, entries] of [
    ['inventory', baseline.inventory.files],
    ['adoptionBand', baseline.adoptionBand.files],
  ] as const) {
    for (const entry of entries) ledger.set(entry.path, { ...entry, group });
  }
  return ledger;
}

/**
 * The enforcement core: every over-ceiling scanned file must be recorded and
 * may not grow past its entry; every recorded file must still be scanned. A
 * recorded file now at or below its ceiling is reported as reclaimable, never
 * as a violation (splitting a file is the point, the ledger simply shrinks).
 */
export function evaluateFileSizes(
  files: readonly ScannedFile[],
  baseline: FileSizeBaseline,
): FileSizeEvaluation {
  const ledger = ledgerEntries(baseline);
  const violations: FileSizeViolation[] = [];
  const seen = new Set<string>();
  const overThreshold: ScannedFile[] = [];
  const grandfathered: ScannedFile[] = [];
  if (files.length === 0) {
    violations.push({
      kind: 'vacuous',
      path: '',
      detail: 'the scan selected no file — an empty corpus is not a passing policy',
    });
  }
  for (const file of files) {
    seen.add(file.path);
    const ceiling = THRESHOLDS[file.category];
    const recorded = ledger.get(file.path);
    if (file.lines > ceiling) {
      overThreshold.push(file);
      if (recorded === undefined) {
        violations.push({
          kind: 'new-file-over-threshold',
          path: file.path,
          detail:
            `${file.lines} lines exceeds the ${file.category} ceiling (${ceiling}) and the file has no ` +
            'baseline entry — split it; new files start under the ceiling',
        });
      } else if (file.lines > recorded.lines) {
        violations.push({
          kind: 'grandfathered-growth',
          path: file.path,
          detail:
            `${file.lines} lines grew past its recorded ceiling of ${recorded.lines} ` +
            `(${recorded.group} entry) — the ledger may only shrink`,
        });
      } else {
        grandfathered.push(file);
      }
    }
  }
  const reclaimable: BaselineEntry[] = [];
  for (const entry of ledger.values()) {
    if (!seen.has(entry.path)) {
      violations.push({
        kind: 'baseline-file-missing',
        path: entry.path,
        detail: `the ${entry.group} entry records a file the scan did not find — delete or update the entry`,
      });
      continue;
    }
    const file = files.find((candidate) => candidate.path === entry.path);
    if (file !== undefined && file.lines <= THRESHOLDS[file.category]) {
      reclaimable.push({ path: entry.path, lines: entry.lines });
    }
  }
  return {
    violations,
    largest: [...files].sort((left, right) => right.lines - left.lines),
    overThreshold: overThreshold.sort((left, right) => right.lines - left.lines),
    grandfathered: grandfathered.sort((left, right) => right.lines - left.lines),
    reclaimable,
  };
}

// ─── Discovery and report ────────────────────────────────────────────

/**
 * Enumerate the tree canonically: `git ls-files --cached --others
 * --exclude-standard -z` is the repository's own answer to "which files are
 * here" (tracked plus untracked non-ignored), so ignored build output and the
 * `_generated-*` site data stay out without a hand-maintained ignore list.
 */
export async function discoverSourcePaths(repoRoot: string): Promise<string[]> {
  const result = await spawnCommand('git', {
    args: ['ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    cwd: repoRoot,
    stdout: 'piped',
    stderr: 'piped',
  });
  if (!result.success) {
    throw new Error(
      `file-size: git ls-files failed (${new TextDecoder().decode(result.stderr).trim() || result.code}) — ` +
        'the tree cannot be enumerated; failing closed',
    );
  }
  return new TextDecoder()
    .decode(result.stdout)
    .split('\0')
    .filter((path) => path !== '');
}

/** Read, classify and count every scanned file of the worktree. */
export async function discoverScannedFiles(
  repoRoot: string,
  baseline: FileSizeBaseline,
): Promise<ScannedFile[]> {
  const paths = selectScannedPaths(await discoverSourcePaths(repoRoot), baseline.generated);
  const files: ScannedFile[] = [];
  for (const path of paths) {
    const category = classifyPath(path);
    if (category === undefined) continue;
    files.push({
      path,
      lines: countLines(await readFile(join(repoRoot, path), 'utf8')),
      category,
    });
  }
  return files;
}

/** Render the `--report <path>` artifact: largest files, headroom, reclaimable entries. */
export function renderReport(evaluation: FileSizeEvaluation, baseline: FileSizeBaseline): string {
  const lines: string[] = [
    '# File-size report',
    '',
    `Policy: \`${baseline.policy}\` (adopted at \`${baseline.adoptionCommit}\`).`,
    `Ceilings: source ${THRESHOLDS.source}, test ${THRESHOLDS.test}, docs ${THRESHOLDS.docs}.`,
    '',
    `Scanned ${evaluation.largest.length} file(s); ${evaluation.overThreshold.length} above their ceiling; ` +
      `${evaluation.grandfathered.length} grandfathered; ${evaluation.violations.length} violation(s).`,
    '',
    '## Largest files',
    '',
    '| lines | ceiling | recorded | path |',
    '| --- | --- | --- | --- |',
  ];
  const recorded = ledgerEntries(baseline);
  for (const file of evaluation.largest.slice(0, 40)) {
    const entry = recorded.get(file.path);
    lines.push(
      `| ${file.lines} | ${THRESHOLDS[file.category]} | ${entry === undefined ? '—' : entry.lines} | \`${file.path}\` |`,
    );
  }
  lines.push('', '## Ledger headroom (recorded ceiling minus current size)', '');
  const currentSizes = new Map(evaluation.largest.map((file) => [file.path, file.lines]));
  const headroom = [...recorded.values()]
    .filter((entry) => currentSizes.get(entry.path) !== undefined)
    .map((entry) => ({ ...entry, current: currentSizes.get(entry.path)! }))
    .filter((entry) => entry.current < entry.lines)
    .sort((left, right) => right.lines - right.current - (left.lines - left.current));
  if (headroom.length === 0) lines.push('Every recorded ceiling matches its file.');
  for (const entry of headroom.slice(0, 40)) {
    lines.push(
      `- \`${entry.path}\`: ${entry.current} lines now, ceiling ${entry.lines} (${entry.lines - entry.current} headroom)`,
    );
  }
  const missing = [...recorded.values()].filter((entry) => !currentSizes.has(entry.path));
  if (missing.length > 0) {
    lines.push('', 'Missing from the scan (a violation):');
    for (const entry of missing) lines.push(`- \`${entry.path}\` (recorded ${entry.lines})`);
  }
  lines.push('', '## Reclaimable ledger entries (file at or below its ceiling)', '');
  if (evaluation.reclaimable.length === 0) lines.push('None.');
  for (const entry of evaluation.reclaimable) {
    lines.push(`- \`${entry.path}\` (recorded ${entry.lines})`);
  }
  lines.push('', '## Generated exemptions', '');
  for (const exemption of baseline.generated) {
    lines.push(`- \`${exemption.prefix}\` — ${exemption.reason}`);
  }
  return `${lines.join('\n')}\n`;
}

function printFailures(violations: readonly FileSizeViolation[]): void {
  for (const violation of violations) {
    const where = violation.path === '' ? '' : `${violation.path}: `;
    console.error(`FAIL file-size/${violation.kind}: ${where}${violation.detail}`);
  }
  console.error(
    `file-size: ${violations.length} violation(s) — the ceiling and its ledger are red`,
  );
}

async function main(): Promise<void> {
  const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
  let reportPath: string | undefined;
  try {
    reportPath = reportPathArg(process.argv.slice(2));
  } catch (error) {
    console.error(`file-size: ${(error as Error).message}`);
    process.exit(2);
  }
  let baseline: FileSizeBaseline;
  try {
    baseline = await readBaseline(join(repoRoot, BASELINE_PATH));
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
  let files: ScannedFile[];
  try {
    files = await discoverScannedFiles(repoRoot, baseline);
  } catch (error) {
    console.error((error as Error).message);
    process.exit(1);
  }
  const evaluation = evaluateFileSizes(files, baseline);
  if (reportPath !== undefined) {
    try {
      await mkdir(dirname(reportPath), { recursive: true });
      await writeFile(reportPath, renderReport(evaluation, baseline), 'utf8');
    } catch (error) {
      console.error(
        `file-size: could not write the report to ${reportPath}: ${(error as Error).message}`,
      );
      process.exit(1);
    }
  }
  if (evaluation.violations.length > 0) {
    printFailures(evaluation.violations);
    process.exit(1);
  }
  const total = ledgerEntries(baseline).size;
  emitSummary(
    `file-size: ${files.length} file(s) scanned; ${evaluation.overThreshold.length} above the ` +
      `source/test/docs ceilings, ${evaluation.grandfathered.length} grandfathered, ${total} ledger ` +
      'entries; no file grew past its recorded ceiling.',
  );
}

if (import.meta.main) await main();
