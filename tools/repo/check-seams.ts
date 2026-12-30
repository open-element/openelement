import process from 'node:process';
import {
  EXPECTED_HEADER,
  OWNER_MARKER,
  SEAMS_PATH,
  splitTableCells,
  type SeamReport,
  type SeamViolation,
  GUARD_SCRIPT_SPELLING,
  TEST_FILE_SPELLING,
  VACCINE_CLAUSE,
  backtickedTokens,
  gitIgnoredPaths,
  gitTrackedPaths,
  isTrackedPath,
  looksLikeRepoPath,
  resolveSeamPath,
  type SeamRow,
} from './check-seams-evidence.ts';
import { checkerRootArg, emitSummary } from './checker-io.ts';
import { execFileSync } from 'node:child_process';
import { join, resolve, dirname } from 'node:path';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { isMainModule } from '../lib/is-main-module.ts';

/**
 * Seam-row rule engine: one row's guard-cell analysis and the whole-registry markdown check (shape, evidence matrix, owner marker and history layer).
 */

/** One row's guard-cell analysis. */
interface GuardAnalysis {
  resolved: Array<{ path: string; kind: 'file' | 'dir'; test: boolean }>;
  unresolvedTestSpellings: string[];
}

/**
 * Seam identity is the row's visible name, not the target of a markdown link
 * inside it. Archiving an ADR or moving documentation must not make an
 * unchanged seam look removed at the merge base.
 */
function normalizeSeamName(name: string): string {
  return name.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').trim();
}

/** Resolve every path token in a guard cell, threading fixture-relative dirs. */
function analyzeGuardCell(
  tokens: readonly string[],
  exists: (repoRelative: string) => boolean,
  kindOf: (repoRelative: string) => 'file' | 'dir',
): GuardAnalysis {
  const guard: GuardAnalysis = { resolved: [], unresolvedTestSpellings: [] };
  let lastDir = '';
  for (const token of tokens) {
    if (!looksLikeRepoPath(token)) continue;
    const hit = resolveSeamPath(token, lastDir, exists, kindOf);
    if (hit !== undefined) {
      lastDir = hit.kind === 'dir' ? hit.path : dirname(hit.path);
      guard.resolved.push({
        path: hit.path,
        kind: hit.kind,
        test: TEST_FILE_SPELLING.test(token) || GUARD_SCRIPT_SPELLING.test(token),
      });
      continue;
    }
    if (TEST_FILE_SPELLING.test(token)) guard.unresolvedTestSpellings.push(token);
  }
  return guard;
}

function checkRetirements(
  lines: readonly string[],
  tableEnd: number,
  active: ReadonlyMap<string, number>,
  violations: SeamViolation[],
): Set<string> {
  const retired = new Set<string>();
  let inRetirements = false;
  for (let index = tableEnd; index < lines.length; index++) {
    const text = lines[index]!.trim();
    if (text.startsWith('## ')) inRetirements = text === '## Retired seams';
    if (!inRetirements || text === '' || text === '## Retired seams') continue;
    const match = /^- \*\*(.+?)\*\* — (?:Retired\.|Replaced by \*\*(.+?)\*\*\.) (\S.*)$/u.exec(
      text,
    );
    const name = match?.[1] === undefined ? undefined : normalizeSeamName(match[1]);
    const replacement = match?.[2] === undefined ? undefined : normalizeSeamName(match[2]);
    if (
      !name ||
      active.has(name) ||
      retired.has(name) ||
      (replacement && !active.has(replacement))
    ) {
      violations.push({
        kind: 'invalid-retirement',
        line: index + 1,
        detail:
          'record each removed seam once with its exact name, a reason and any active replacement',
      });
      continue;
    }
    retired.add(name);
  }
  return retired;
}

interface SeamCheckOptions {
  /**
   * The Git-tracked path set to validate guard evidence against. Omitted
   * means "read `git ls-files` under the root"; an unreadable Git fails the
   * check closed instead of assuming the evidence is reproducible.
   */
  tracked?: ReadonlySet<string>;
  /** All active names at the merge base, or null in a shallow checkout. */
  baseSeams?: ReadonlySet<string> | null;
  /**
   * The guard-cell path tokens covered by `.gitignore`. Omitted means "ask
   * `git check-ignore`"; an unreadable Git fails the same way `tracked` does.
   */
  ignored?: ReadonlySet<string>;
}

/** Structural + semantic check of one registry document. */
export function checkSeamsMarkdown(
  markdown: string,
  root: string,
  options: SeamCheckOptions = {},
): SeamReport {
  const violations: SeamViolation[] = [];
  const baseSeams = options.baseSeams ?? null;
  const historyLayer: SeamReport['historyLayer'] = baseSeams === null ? 'unverified' : 'verified';
  const lines = markdown.split(/\r?\n/);
  const tableStart = lines.findIndex((line) => line.startsWith('|'));
  const tableLines: Array<{ line: number; text: string }> = [];
  for (let index = tableStart; index >= 0 && index < lines.length; index++) {
    if (!lines[index]!.startsWith('|')) break;
    tableLines.push({ line: index + 1, text: lines[index]! });
  }
  if (tableLines.length < 3) {
    violations.push({
      kind: 'table-missing',
      line: tableStart + 1,
      detail:
        tableStart === -1
          ? 'no markdown table found'
          : `table needs a header, a separator and at least one data row; found ${tableLines.length} line(s)`,
    });
    return {
      rowCount: 0,
      guardedRows: 0,
      explicitRows: 0,
      markedRows: 0,
      historyLayer,
      violations,
    };
  }
  const tableEnd = tableStart + tableLines.length;
  const laterRow = lines.findIndex((line, index) => index >= tableEnd && line.startsWith('|'));
  if (laterRow !== -1) {
    violations.push({
      kind: 'malformed-row',
      line: laterRow + 1,
      detail: 'found a row after the registry table; keep every registry row in one table',
    });
  }
  const exists = (repoRelative: string): boolean => existsSync(join(root, repoRelative));
  const kindOf = (repoRelative: string): 'file' | 'dir' => {
    try {
      return statSync(join(root, repoRelative)).isFile() ? 'file' : 'dir';
    } catch {
      return 'dir';
    }
  };

  const header = splitTableCells(tableLines[0]!.text);
  if (
    header.length !== EXPECTED_HEADER.length ||
    header.some((cell, i) => cell !== EXPECTED_HEADER[i])
  ) {
    violations.push({
      kind: 'malformed-row',
      line: tableLines[0]!.line,
      detail: `header must be exactly ${EXPECTED_HEADER.join(' | ')}; found ${header.join(' | ')}`,
    });
  }
  const separator = splitTableCells(tableLines[1]!.text);
  if (
    separator.length !== EXPECTED_HEADER.length ||
    !separator.every((cell) => /^:?-{3,}:?$/.test(cell))
  ) {
    violations.push({
      kind: 'malformed-row',
      line: tableLines[1]!.line,
      detail: `separator row must carry ${EXPECTED_HEADER.length} dash cells; found ${separator.length}`,
    });
  }

  const tracked = options.tracked ?? gitTrackedPaths(root);
  if (tracked === undefined) {
    violations.push({
      kind: 'tracking-unavailable',
      line: 0,
      detail:
        'git ls-files could not be read under the root — guard evidence cannot be proven ' +
        'tracked; refusing to pass on an unverifiable tree',
    });
  }
  // Every path spelling any guard cell names, whether or not it resolves in
  // THIS working tree: an ignored spelling is unreproducible evidence even
  // where the file happens not to exist, which is how a lane can pass while
  // the integrated tree fails.
  const guardTokens = new Set<string>();
  const rows = tableLines.slice(2).map(({ line, text }) => {
    const cells = splitTableCells(text);
    const tokens = cells.length === EXPECTED_HEADER.length ? backtickedTokens(cells[4]!) : [];
    return { line, cells, tokens };
  });
  for (const { tokens } of rows) {
    for (const token of tokens) {
      if (looksLikeRepoPath(token)) guardTokens.add(token);
    }
  }
  const ignored =
    options.ignored ??
    (tracked === undefined ? undefined : gitIgnoredPaths([...guardTokens], root));
  if (tracked !== undefined && ignored === undefined) {
    violations.push({
      kind: 'tracking-unavailable',
      line: 0,
      detail:
        'git check-ignore could not be read under the root — a .gitignore-only guard spelling ' +
        'cannot be ruled out; refusing to pass on an unverifiable tree',
    });
  }

  const rowCount = rows.length;
  let guardedRows = 0;
  let explicitRows = 0;
  let markedRows = 0;
  const seamNames = new Map<string, number>();
  for (const { line, cells, tokens } of rows) {
    if (cells.length !== EXPECTED_HEADER.length) {
      violations.push({
        kind: 'malformed-row',
        line,
        detail: `expected ${EXPECTED_HEADER.length} cells, found ${cells.length} (an unescaped '|' inside a cell splits it)`,
      });
      continue;
    }
    const row = cells as SeamRow['cells'];
    const seam = normalizeSeamName(row[0]);
    if (seamNames.has(seam)) {
      violations.push({
        kind: 'duplicate-seam',
        line,
        detail: `duplicate seam ${JSON.stringify(seam)}`,
      });
    }
    seamNames.set(seam, line);
    let empty = false;
    row.forEach((cell, index) => {
      if (cell === '') {
        empty = true;
        violations.push({
          kind: 'empty-cell',
          line,
          detail: `row ${JSON.stringify(seam)}: '${EXPECTED_HEADER[index]}' cell is empty`,
        });
      }
    });
    if (empty) continue;
    if (row.join(' ').includes(VACCINE_CLAUSE)) {
      explicitRows++;
    } else {
      violations.push({
        kind: 'missing-vaccine',
        line,
        detail:
          `row ${JSON.stringify(seam)}: no literal ${JSON.stringify(VACCINE_CLAUSE)} clause — the ` +
          'KR-5 vaccine clause requires the row to STATE what the reader does when the artifact ' +
          'is missing or unreadable, in that clause',
      });
    }
    const guard = analyzeGuardCell(tokens, exists, kindOf);
    for (const unresolved of guard.unresolvedTestSpellings) {
      violations.push({
        kind: 'guard-test-unresolved',
        line,
        detail: `row ${JSON.stringify(seam)}: guard test ${JSON.stringify(unresolved)} does not exist`,
      });
    }
    if (tracked !== undefined) {
      for (const entry of guard.resolved) {
        if (!isTrackedPath(tracked, entry.path, entry.kind)) {
          violations.push({
            kind: 'guard-not-tracked',
            line,
            detail:
              `row ${JSON.stringify(seam)}: guard evidence ${JSON.stringify(entry.path)} exists ` +
              'but is not tracked by Git — a clone or CI run cannot reproduce it',
          });
        }
      }
    }
    if (ignored !== undefined) {
      for (const token of tokens) {
        if (!ignored.has(token)) continue;
        violations.push({
          kind: 'guard-evidence-ignored',
          line,
          detail:
            `row ${JSON.stringify(seam)}: guard evidence ${JSON.stringify(token)} is covered by ` +
            '.gitignore — a clone or CI run cannot reproduce it (state the reproducible method ' +
            'or cite a tracked artifact instead)',
        });
      }
    }
    if (row[1]!.includes(OWNER_MARKER)) {
      markedRows++;
      const markers = row[1]!.split(OWNER_MARKER).length - 1;
      const ownerPaths = backtickedTokens(row[1]!).filter(looksLikeRepoPath);
      if (markers !== 1 || ownerPaths.length !== 1) {
        violations.push({
          kind: 'owner-ambiguous',
          line,
          detail:
            `row ${JSON.stringify(seam)}: an '${OWNER_MARKER}' row must carry that marker once ` +
            `and name exactly ONE repo path in its Owner cell; found ${markers} marker(s) and ` +
            `${ownerPaths.length} path(s)` +
            (ownerPaths.length > 0 ? ` (${ownerPaths.join(', ')})` : ''),
        });
      } else if (!exists(ownerPaths[0]!)) {
        violations.push({
          kind: 'owner-path-missing',
          line,
          detail:
            `row ${JSON.stringify(seam)}: the '${OWNER_MARKER}' path ` +
            `${JSON.stringify(ownerPaths[0]!)} does not exist`,
        });
      }
    } else {
      violations.push({
        kind: 'owner-marker-missing',
        line,
        detail: `row ${JSON.stringify(seam)}: name one repo path with '${OWNER_MARKER}'`,
      });
    }
    if (!guard.resolved.some((entry) => entry.test)) {
      violations.push({
        kind: 'guard-not-a-test',
        line,
        detail:
          `row ${JSON.stringify(seam)}: no existing test/guard path in the 'Guard test' cell ` +
          `(resolved: ${guard.resolved.map((entry) => entry.path).join(', ') || 'none'})`,
      });
    } else {
      guardedRows++;
    }
  }
  if (rowCount === 0) {
    violations.push({ kind: 'vacuous', line: tableStart + 1, detail: 'table has no data rows' });
  }
  const retired = checkRetirements(lines, tableEnd, seamNames, violations);
  for (const name of baseSeams ?? []) {
    if (seamNames.has(name) || retired.has(name)) continue;
    violations.push({
      kind: 'owner-removal',
      line: 0,
      detail: `row ${JSON.stringify(name)} existed at the merge base — keep it or document its retirement under "Retired seams"`,
    });
  }
  return { rowCount, guardedRows, explicitRows, markedRows, historyLayer, violations };
}

// Protect every active seam, including older rows written without the marker.
export function readBaseSeams(root: string): ReadonlySet<string> | null {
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
    const base = new Set<string>();
    const tableRows = baseMarkdown.split(/\r?\n/).filter((line) => line.startsWith('|'));
    for (const line of tableRows.slice(2)) {
      const cells = splitTableCells(line);
      if (cells.length === EXPECTED_HEADER.length && cells[0] !== '') {
        base.add(normalizeSeamName(cells[0]!));
      }
    }
    return base.size ? base : null;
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
  return checkSeamsMarkdown(readFileSync(file, 'utf8'), root, {
    ...options,
    baseSeams: options.baseSeams === undefined ? readBaseSeams(root) : options.baseSeams,
  });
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
      ? 'all merge-base seams are active or explicitly retired'
      : 'history layer NOT verified — merge-base seams unavailable in this clone';
  return (
    `seams:check: ${report.rowCount} rows / ${report.explicitRows} explicit / ` +
    `${report.markedRows} with '${OWNER_MARKER}' — ` +
    `${report.guardedRows} row(s) carry an existing consumer-form guard test, every guard path ` +
    'is Git-tracked, no guard spelling is .gitignore-only, every row states its ' +
    `Missing/unreadable behavior. ${history}.`
  );
}

// The shim registry uses the same Markdown cells and tracked paths as seams.
export function checkShimInventory(root: string, tracked: ReadonlySet<string> | undefined) {
  if (!tracked) throw new Error('Cannot read tracked shim paths');
  const file = 'docs/architecture/shim-inventory.md';
  const table = readFileSync(join(root, file), 'utf8')
    .split(/\r?\n/)
    .filter((line) => line.trimStart().startsWith('|'));
  const header = splitTableCells(table[0] ?? '');
  if (header.join('|') !== '#|职责与原因|位置|所有者|退役条件|处置')
    throw new Error(file + ' invalid header');
  const ids = new Set<string>();
  for (const line of table.slice(2)) {
    const cells = splitTableCells(line);
    const [id, , location, , , status] = cells;
    if (
      cells.length !== 6 ||
      cells.some((c) => !c) ||
      !id ||
      !/^\d+$/.test(id) ||
      ids.has(id) ||
      !['现在删', '条件到即删', '保留为平台边缘'].includes(status ?? '')
    )
      throw new Error(file + ' invalid row ' + line);
    ids.add(id);
    const tokens = backtickedTokens(location!);
    if (!tokens.length) throw new Error(file + ' missing location ' + id);
    for (const path of tokens) {
      if (
        (!isTrackedPath(tracked, path, 'file') && !isTrackedPath(tracked, path, 'dir')) ||
        !existsSync(join(root, path))
      )
        throw new Error(file + ' invalid path ' + path);
    }
  }
  if (!ids.size) throw new Error(file + ' missing shim rows');
}

function main(): void {
  const root = resolve(checkerRootArg(process.argv.slice(2)));
  const tracked = gitTrackedPaths(root);
  const report = checkSeams(root, { tracked });
  if (report.violations.length > 0) {
    console.error(`seams:check: ${report.violations.length} violation(s) in ${SEAMS_PATH}:`);
    for (const violation of report.violations) console.error(formatViolation(violation));
    process.exit(1);
  }
  if (report.rowCount === 0 || report.guardedRows === 0 || report.explicitRows === 0) {
    console.error('seams:check: no seam rows with guard tests found — refusing a vacuous pass.');
    process.exit(1);
  }
  checkShimInventory(root, tracked);
  emitSummary(formatSeamsSummary(report));
}

if (isMainModule(import.meta)) main();
