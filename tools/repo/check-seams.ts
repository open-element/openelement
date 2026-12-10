/**
 * check-seams.ts — the mechanical reader for the seams registry (P8).
 *
 * `docs/architecture/seams.md` is the live registry ADR-0163 / design
 * principle P8 requires: every seam (a boundary where one system writes what
 * another reads) names one owner, the crossing artifacts, the guard test that
 * fails at the crossing, and — the KR-5 vaccine clause — what the reader does
 * when the artifact is missing or unreadable. The registry is hand-maintained,
 * so without a reader it rots: a renamed or deleted guard test, a row that
 * loses a cell to an unescaped `|`, or a row that never states its failure
 * mode all stay invisible to every other gate.
 *
 * This check makes the registry fail closed:
 *
 *   - The table must exist with the exact five-column header (`Seam`, `Owner`,
 *     `Direction`, `Crossing artifacts`, `Guard test`) and a markdown
 *     separator row. Every data row must have exactly five cells when split
 *     on pipes that are NOT backslash-escaped (`\|` is content, per GitHub
 *     Flavored Markdown). Empty cells are violations.
 *   - Every row must name at least one guard-test path that exists on disk.
 *     Paths are read from backticked spans; absolute-from-repo-root and
 *     fixture-relative forms are both supported (`tests/fixtures/…` followed
 *     by `e2e/foo.spec.ts` resolves against the fixture directory named
 *     earlier in the same cell). A token that is spelled like a test file
 *     (`*.test.ts`, `*.spec.tsx`, …) but does not resolve is a violation, so
 *     a renamed/deleted guard cannot stay registered. The row needs at least
 *     one guard that IS a test/spec file, not just any existing path.
 *   - Every row must carry the vaccine statement LITERALLY, one English
 *     clause per row: `Missing/unreadable behavior: …`. The earlier liberal
 *     match (`missing`/`unreadable`/`fail`/`default`/`nothing` anywhere in the
 *     row) passed all 43 rows while only 14 stated the behavior explicitly —
 *     an unrelated "fails closed" elsewhere in the row satisfied it. The
 *     clause is now the row's own sentence, so the registry cannot answer the
 *     KR-5 question by accident.
 *   - Every path the guard cell resolves must be TRACKED by Git
 *     (`git ls-files`). A guard path that exists only in a working tree —
 *     a local scratch file, a generated artifact, a path typed from memory —
 *     is not evidence a clone or CI run can reproduce, so it is a violation.
 *     The check fails closed when Git itself cannot be read.
 *   - No guard-cell path spelling may be covered by `.gitignore`
 *     (`git check-ignore`), whether or not the file exists in this working
 *     tree. A lane worktree does not carry another tree's untracked files, so
 *     "it does not exist here" is not a defence: the integrated tree reds
 *     later. Negative proofs belong in the cell as a reproducible METHOD
 *     (what to revert, what reds) or as a tracked artifact.
 *   - The registry must parse to at least one data row and at least one guard
 *     test overall: a scan that read nothing fails closed instead of
 *     reporting a vacuous pass.
 *
 * R1 ratchet, two layers. The row-level layer needs no history: an unmarked
 * row must be in `tools/repo/seams-owner-baseline.json`, and a baseline entry
 * must still name an UNMARKED row (the set may only shrink). The history layer
 * reads the registry at the merge base and compares OWNER STATE, not names: a
 * baseline entry is legal only for a row that existed there unmarked (a
 * missing row is new-row smuggling; an already-marked row is a demotion
 * laundered into the frozen set), and a row marked there may never lose the
 * marker. A shallow checkout cannot read the merge base, so the summary says
 * the history layer was NOT verified. The marker is a SYNTAX claim: it does
 * not prove the named owner is the only runtime writer — the row's guard test
 * is the runtime evidence.
 *
 * The CLI reports `N rows / M explicit` so a shrinking explicit set is visible
 * in the gate log instead of hiding behind "0 violations". It also names
 * whether the merge-base Owner state was verified, so a name-only run cannot
 * be read as the monotonicity proof.
 *
 * CLI:
 *   node tools/repo/check-seams.ts [--root=<dir>]
 * Exit 0 = the registry is parseable and every row carries owner, direction,
 * artifacts, an existing guard test, and the vaccine statement; 1 = at least
 * one violation (printed with file:line).
 */

import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import process from 'node:process';
import { emitSummary } from './checker-io.ts';
import { fileURLToPath } from 'node:url';
import type { SeamCheckOptions } from './check-seams-rows.ts';
import type { SeamReport, SeamViolation } from './check-seams-evidence.ts';
import {
  EXPECTED_HEADER,
  OWNER_BASELINE_PATH,
  OWNER_MARKER,
  SEAMS_PATH,
  splitTableCells,
} from './check-seams-evidence.ts';
import { checkSeamsMarkdown } from './check-seams-rows.ts';

/** The frozen legacy set, or undefined when the file is missing/unreadable. */
export function readOwnerBaseline(root: string): Set<string> | undefined {
  try {
    const parsed = JSON.parse(readFileSync(join(root, OWNER_BASELINE_PATH), 'utf8')) as {
      unmarked?: unknown;
    };
    if (!Array.isArray(parsed.unmarked)) return undefined;
    return new Set(parsed.unmarked.filter((name): name is string => typeof name === 'string'));
  } catch {
    return undefined;
  }
}

/**
 * Read the registry's Owner state at the merge base with `origin/main`:
 * seam name → whether its Owner cell carried `OWNER_MARKER` there. Null when
 * that revision cannot be read (shallow checkout, no remote history); null is
 * reported as `historyLayer: 'unverified'`, never treated as a clean base.
 */
export function readBaseOwnerState(root: string): ReadonlyMap<string, boolean> | null {
  try {
    const mergeBase = execFileSync('git', ['-C', root, 'merge-base', 'HEAD', 'origin/main'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    if (mergeBase === '') return null;
    const baseMarkdown = execFileSync('git', ['-C', root, 'show', `${mergeBase}:${SEAMS_PATH}`], {
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
    });
    // The same table reader as the live document: header and separator first,
    // then five-cell rows split with the GFM escape-aware `splitTableCells`.
    const base = new Map<string, boolean>();
    const tableRows = baseMarkdown.split(/\r?\n/).filter((line) => line.startsWith('|'));
    for (const line of tableRows.slice(2)) {
      const cells = splitTableCells(line);
      if (cells.length === EXPECTED_HEADER.length && cells[0] !== '') {
        base.set(cells[0]!, cells[1]!.includes(OWNER_MARKER));
      }
    }
    return base;
  } catch {
    return null;
  }
}

/** Read and check the registry at `<root>/docs/architecture/seams.md`. */
export function checkSeams(root: string, options: SeamCheckOptions = {}): SeamReport {
  const file = join(root, SEAMS_PATH);
  if (!existsSync(file)) {
    return {
      rowCount: 0,
      guardedRows: 0,
      explicitRows: 0,
      markedRows: 0,
      historyLayer: 'unverified',
      violations: [{ kind: 'registry-missing', line: 0, detail: `${SEAMS_PATH} does not exist` }],
    };
  }
  let ownerRatchet = options.ownerRatchet;
  if (!ownerRatchet) {
    const unmarked = readOwnerBaseline(root);
    if (unmarked === undefined) {
      return {
        rowCount: 0,
        guardedRows: 0,
        explicitRows: 0,
        markedRows: 0,
        historyLayer: 'unverified',
        violations: [
          {
            kind: 'owner-baseline-unverifiable',
            line: 0,
            detail:
              `${OWNER_BASELINE_PATH} is missing or unreadable, so the frozen legacy set cannot ` +
              `be verified; rows without '${OWNER_MARKER}' would silently pass`,
          },
        ],
      };
    }
    // Read the merge-base Owner state unconditionally: the monotonicity layer
    // covers marked rows, not just baseline entries, and unreadable history
    // must be reported as unverified instead of assumed clean.
    ownerRatchet = { unmarked, baseOwnerState: readBaseOwnerState(root) };
  }
  return checkSeamsMarkdown(readFileSync(file, 'utf8'), root, { ...options, ownerRatchet });
}

function formatViolation(violation: SeamViolation): string {
  const where = violation.line > 0 ? `${SEAMS_PATH}:${violation.line}` : SEAMS_PATH;
  return `${where}: ${violation.kind}: ${violation.detail}`;
}

/**
 * The one-line passing summary. Exported so the history-layer claim is
 * testable: an unverified run must not reuse the verified wording.
 */
export function formatSeamsSummary(report: SeamReport): string {
  const history =
    report.historyLayer === 'verified'
      ? 'the merge-base Owner state is monotone (no marked row was demoted or silently removed, no baseline entry ' +
        'was an already-marked row at the base): R1 ratchet enforced'
      : 'history layer NOT verified — the merge-base Owner state is unreadable in this clone ' +
        '(shallow checkout?); the row-level ratchet ran, monotonicity did not';
  return (
    `seams:check: ${report.rowCount} rows / ${report.explicitRows} explicit / ` +
    `${report.markedRows} with '${OWNER_MARKER}' — ` +
    `${report.guardedRows} row(s) carry an existing consumer-form guard test, every guard path ` +
    'is Git-tracked, no guard spelling is .gitignore-only, every row states its ' +
    `Missing/unreadable behavior, and the unmarked rows are the frozen ${OWNER_BASELINE_PATH} ` +
    `set; ${history}.`
  );
}

function main(): void {
  const arg = process.argv.slice(2).find((token) => token.startsWith('--root='));
  const root = resolve(
    arg !== undefined
      ? arg.slice('--root='.length)
      : fileURLToPath(new URL('../..', import.meta.url)),
  );
  const report = checkSeams(root);
  if (report.violations.length > 0) {
    console.error(`seams:check: ${report.violations.length} violation(s) in ${SEAMS_PATH}:`);
    for (const violation of report.violations) console.error(formatViolation(violation));
    process.exit(1);
  }
  if (report.rowCount === 0 || report.guardedRows === 0 || report.explicitRows === 0) {
    console.error('seams:check: no seam rows with guard tests found — refusing a vacuous pass.');
    process.exit(1);
  }
  emitSummary(formatSeamsSummary(report));
}

if (import.meta.main) main();
