/**
 * check-file-size.ts — the file-size ceiling and its grandfathering ratchet
 * (the enforcing CLI).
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
 * The policy vocabulary, the ledger schema and its provenance validation live
 * in `file-size-policy.ts`; this module owns discovery, evaluation, the report
 * artifact and the CLI. Discovery is canonical, not a second file list: the
 * scan enumerates the tree through `git ls-files --cached --others
 * --exclude-standard`, so tracked files plus untracked non-ignored files are
 * scanned while build output and git-ignored generated artifacts never enter by
 * construction.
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
import {
  BASELINE_PATH,
  THRESHOLDS,
  classifyPath,
  countLines,
  ledgerEntries,
  readBaseline,
  selectScannedPaths,
  type BaselineEntry,
  type FileCategory,
  type FileSizeBaseline,
  historicalRecordEntries,
} from './file-size-policy.ts';
import { spawnCommand } from './node-command.ts';

export interface ScannedFile {
  path: string;
  lines: number;
  category: FileCategory;
}

export type FileSizeViolationKind =
  | 'baseline-missing'
  | 'baseline-invalid'
  | 'new-file-over-threshold'
  | 'grandfathered-growth'
  | 'historical-record-growth'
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
  /** Append-only historical records ratcheted against their recorded size. */
  historicalRecords: BaselineEntry[];
}

/** Physical line count: a trailing newline ends the last line, it does not add one. */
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
  const historical = historicalRecordEntries(baseline);
  const violations: FileSizeViolation[] = [];
  const seen = new Set<string>();
  const ratcheted: BaselineEntry[] = [];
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
    const record = historical.get(file.path);
    if (record !== undefined) {
      ratcheted.push({ path: file.path, lines: record.lines });
      if (file.lines > record.lines) {
        violations.push({
          kind: 'historical-record-growth',
          path: file.path,
          detail:
            `${file.lines} lines grows the append-only record past its recorded ${record.lines} — ` +
            'amend it in place or archive the amendment, never extend the record',
        });
      }
      continue;
    }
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
    historicalRecords: ratcheted,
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
    `Policy: \`${baseline.policy}\` (adopted at \`${baseline.adoptionCommit}\`; ` +
      `clean-checkout scan ${baseline.scannedFiles} file(s)).`,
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
  if (evaluation.historicalRecords.length > 0) {
    lines.push('', '## Append-only historical records (ratcheted, not ceiling-split)', '');
    for (const record of evaluation.historicalRecords) {
      lines.push(`- \`${record.path}\` (recorded ${record.lines})`);
    }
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
      `entries, ${evaluation.historicalRecords.length} append-only record(s) ratcheted; no file grew ` +
      'past its recorded ceiling.',
  );
}

if (import.meta.main) await main();
