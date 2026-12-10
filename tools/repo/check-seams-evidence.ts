/**
 * Seam registry vocabulary and evidence primitives: the registry path/header/vaccine/owner-marker/baseline constants, the violation/report types, the Git tracked/ignored path probes and the table-cell/backticked-path parsers.
 */
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';

export const SEAMS_PATH = 'docs/architecture/seams.md';

/** The registry's one supported table shape. */
export const EXPECTED_HEADER = ['Seam', 'Owner', 'Direction', 'Crossing artifacts', 'Guard test'];

/**
 * KR-5 vaccine clause: a row must answer "what does the reader do when the
 * artifact is missing or unreadable" in this exact spelling, in English. The
 * literal is the contract the registry's rows are written against; a row that
 * merely contains the words somewhere does not answer the question.
 */
export const VACCINE_CLAUSE = 'Missing/unreadable behavior:';

/**
 * R1 increment enforcement (P8: exactly one named owner).
 *
 * A row that opts in carries this marker exactly once in its Owner cell and
 * names exactly ONE repo path there. Rows without it are the frozen legacy set in
 * `tools/repo/seams-owner-baseline.json`; that set may only shrink, and a new
 * unmarked row (or a new baseline entry) fails closed.
 *
 * The marker is opt-in on purpose: most Owner cells legitimately name several
 * supporting modules, so "count the paths in the Owner cell" is not a valid
 * global rule and would red the whole table.
 */
export const OWNER_MARKER = 'ONE owner:';

/** The frozen legacy set: seam rows that predate the marker. */
export const OWNER_BASELINE_PATH = 'tools/repo/seams-owner-baseline.json';

/** A path spelled as a test file: renamed/deleted ones must fail the check. */
export const TEST_FILE_SPELLING = /\.(?:test|spec)\.(?:ts|tsx|mts|js|mjs|cjs)$/;

/**
 * The registry's guard column also names the repo's own guard SCRIPTS, which
 * are consumer-form gates even though they are not `*.test.ts` files:
 * `check-<name>.ts` (e.g. the theme-token checker `check:theme-tokens` runs in
 * gate:release) and the packed-consumer proof scripts. Both conventions are
 * accepted as a guard artifact; a test/spec spelling is still resolved and
 * required to exist on its own (renamed tests cannot stay registered).
 */
export const GUARD_SCRIPT_SPELLING = /(?:^|\/)(?:check-|consumer-packaged-)[a-z0-9-]+\.ts$/;

export type SeamViolationKind =
  | 'registry-missing'
  | 'table-missing'
  | 'malformed-row'
  | 'empty-cell'
  | 'missing-vaccine'
  | 'missing-guard'
  | 'guard-test-unresolved'
  | 'guard-not-a-test'
  | 'guard-not-tracked'
  | 'guard-evidence-ignored'
  | 'tracking-unavailable'
  | 'owner-ambiguous'
  | 'owner-path-missing'
  | 'owner-baseline-missing'
  | 'owner-baseline-stale'
  | 'owner-baseline-marked'
  | 'owner-baseline-unverifiable'
  | 'owner-marked-regression'
  | 'owner-marked-removal'
  | 'invalid-retirement'
  | 'duplicate-seam'
  | 'vacuous';

export interface SeamViolation {
  kind: SeamViolationKind;
  /** 1-based line in seams.md; 0 for whole-registry violations. */
  line: number;
  detail: string;
}

export interface SeamRow {
  /** 1-based line in seams.md. */
  line: number;
  cells: [string, string, string, string, string];
}

export interface SeamReport {
  rowCount: number;
  /** Rows whose guard cell resolved at least one existing test file. */
  guardedRows: number;
  /** Rows carrying the literal `Missing/unreadable behavior:` clause. */
  explicitRows: number;
  /** Rows carrying an explicit `ONE owner:` marker. */
  markedRows: number;
  /**
   * Whether the merge-base Owner state was read and the monotonicity layer
   * ran. `unverified` (shallow checkout: no merge base) is reported, not
   * hidden — the row-level ratchet still ran, and the summary says so.
   */
  historyLayer: 'verified' | 'unverified';
  violations: SeamViolation[];
}

/**
 * Every path Git tracks under `root`, or undefined when Git cannot be read
 * (no repository, no `git` binary). Undefined fails the check closed: the
 * registry's evidence may not be assumed reproducible.
 */
export function gitTrackedPaths(root: string): Set<string> | undefined {
  try {
    const output = execFileSync('git', ['ls-files', '-z'], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 64 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    return new Set(output.split('\0').filter((entry) => entry !== ''));
  } catch {
    return undefined;
  }
}

/**
 * Whether a guard-cell token may be handed to `git check-ignore`: a
 * repo-relative spelling (no absolute, route or virtual-id forms), which is
 * what a citation of evidence looks like.
 */
export function isIgnoreCandidate(token: string): boolean {
  if (!/^[A-Za-z0-9_.][A-Za-z0-9_@./-]*$/.test(token)) return false;
  return token.includes('/') || /\.(?:ts|tsx|mts|js|mjs|cjs|css|json|md|mdx|html|txt)$/.test(token);
}

/**
 * Which of `tokens` are covered by `.gitignore` under `root`, or undefined when
 * Git cannot answer. An ignored spelling is never reproducible evidence, even
 * when the file happens not to exist in this working tree — which is exactly
 * how a lane can pass while the integrated tree reds.
 */
export function gitIgnoredPaths(tokens: readonly string[], root: string): Set<string> | undefined {
  const candidates = tokens.filter(isIgnoreCandidate);
  if (candidates.length === 0) return new Set();
  try {
    const output = execFileSync('git', ['check-ignore', '-z', '--stdin'], {
      cwd: root,
      input: `${candidates.join('\0')}\0`,
      encoding: 'utf8',
      maxBuffer: 16 * 1024 * 1024,
      stdio: ['pipe', 'pipe', 'ignore'],
    });
    return new Set(output.split('\0').filter((entry) => entry !== ''));
  } catch (error) {
    // `git check-ignore` exits 1 when nothing matches — the normal case.
    if ((error as { status?: number }).status === 1) return new Set();
    return undefined;
  }
}

/** Whether a repo-relative file or directory is covered by `git ls-files`. */
export function isTrackedPath(
  tracked: ReadonlySet<string>,
  repoRelative: string,
  kind: 'file' | 'dir',
): boolean {
  if (kind === 'file') return tracked.has(repoRelative);
  const prefix = repoRelative.endsWith('/') ? repoRelative : `${repoRelative}/`;
  for (const path of tracked) {
    if (path.startsWith(prefix)) return true;
  }
  return false;
}

/** Split one markdown table line into cells, honoring GFM `\|` escapes. */
export function splitTableCells(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  for (let index = 0; index < line.length; index++) {
    const char = line[index];
    const next = line[index + 1];
    if (char === '\\') {
      if (next === '|') {
        current += '|';
        index++;
        continue;
      }
      if (next === '\\') {
        current += '\\';
        index++;
        continue;
      }
      current += char;
      continue;
    }
    if (char === '|') {
      cells.push(current);
      current = '';
      continue;
    }
    current += char;
  }
  cells.push(current);
  // A row that starts/ends with a pipe carries one empty edge cell each.
  if (cells.length > 0 && cells[0].trim() === '') cells.shift();
  if (cells.length > 0 && cells[cells.length - 1].trim() === '') cells.pop();
  return cells.map((cell) => cell.trim());
}

/** Every backticked span in a cell, in order. */
export function backtickedTokens(cell: string): string[] {
  const tokens: string[] = [];
  for (const match of cell.matchAll(/`([^`\n]+)`/g)) {
    const token = match[1]!.trim();
    if (token !== '') tokens.push(token);
  }
  return tokens;
}

/**
 * Whether a backticked token is a repository path worth resolving. Package
 * task specifiers (`@openelement/www#check:theme-tokens`), URLs and prose
 * fragments are not paths.
 */
export function looksLikeRepoPath(token: string): boolean {
  if (token.startsWith('#') || token.startsWith('@')) return false;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\//.test(token)) return false;
  if (/^[a-z][a-z0-9-]*#[a-z]/i.test(token)) return false;
  if (token.includes('/')) return true;
  return /\.(?:ts|tsx|mts|js|mjs|cjs|css|json|md|mdx|html)$/.test(token);
}

/**
 * Resolve one path token against the repo root and, when the token is
 * fixture-relative, against the directory of the last resolved path in the
 * same cell. Returns the repo-relative path of the first existing candidate.
 */
export function resolveSeamPath(
  token: string,
  rowDir: string,
  exists: (repoRelative: string) => boolean,
  kindOf: (repoRelative: string) => 'file' | 'dir',
): { path: string; kind: 'file' | 'dir' } | undefined {
  const cleaned = token.replace(/^\.\//, '');
  const candidates = [cleaned];
  if (rowDir !== '' && !cleaned.startsWith(rowDir)) {
    candidates.push(join(rowDir, cleaned));
  }
  for (const candidate of candidates) {
    if (exists(candidate)) {
      return { path: candidate, kind: kindOf(candidate) };
    }
  }
  return undefined;
}
