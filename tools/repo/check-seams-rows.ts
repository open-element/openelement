/**
 * Seam-row rule engine: one row's guard-cell analysis and the whole-registry markdown check (shape, evidence matrix, owner marker and history layer).
 */
import { existsSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import type { SeamReport, SeamRow, SeamViolation } from './check-seams-evidence.ts';
import {
  EXPECTED_HEADER,
  GUARD_SCRIPT_SPELLING,
  OWNER_BASELINE_PATH,
  OWNER_MARKER,
  TEST_FILE_SPELLING,
  VACCINE_CLAUSE,
  backtickedTokens,
  gitIgnoredPaths,
  gitTrackedPaths,
  isTrackedPath,
  looksLikeRepoPath,
  resolveSeamPath,
  splitTableCells,
} from './check-seams-evidence.ts';

/** One row's guard-cell analysis. */
interface GuardAnalysis {
  resolved: Array<{ path: string; kind: 'file' | 'dir'; test: boolean }>;
  unresolvedTestSpellings: string[];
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
    const name = match?.[1];
    const replacement = match?.[2];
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

export interface SeamCheckOptions {
  /**
   * The Git-tracked path set to validate guard evidence against. Omitted
   * means "read `git ls-files` under the root"; an unreadable Git fails the
   * check closed instead of assuming the evidence is reproducible.
   */
  tracked?: ReadonlySet<string>;
  /**
   * R1 increment enforcement. Omitted keeps the structural check only (the
   * unit tests use synthetic tables); the CLI always supplies it for the
   * real registry.
   *
   * `unmarked` is the frozen legacy set. `baseOwnerState` is the merge-base
   * Owner state (seam name → marker present): the marker is monotone, so a
   * baseline entry may only freeze a row that was UNMARKED there. `null` means
   * the merge base is unreadable in this clone (shallow checkout): the
   * row-level layer still runs and `historyLayer` reports `unverified`.
   */
  ownerRatchet?: {
    unmarked: ReadonlySet<string>;
    baseOwnerState: ReadonlyMap<string, boolean> | null;
  };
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
  const ratchet = options.ownerRatchet;
  const baseOwnerState = ratchet?.baseOwnerState ?? null;
  const historyLayer: SeamReport['historyLayer'] =
    baseOwnerState === null ? 'unverified' : 'verified';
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
  const unmarkedSeams: Array<{ name: string; line: number }> = [];
  const markedSeams = new Set<string>();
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
    const seam = row[0];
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
    // R1: a row opts in exactly ONCE and names exactly one repo path as the
    // owner; the path must exist. Rows without the marker join the frozen
    // legacy set.
    if (row[1]!.includes(OWNER_MARKER)) {
      markedRows++;
      markedSeams.add(seam);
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
      unmarkedSeams.push({ name: seam, line });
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
  if (ratchet) {
    // Row-level layer (no history needed): an unmarked row must be a frozen
    // baseline entry, and every baseline entry must still name an UNMARKED row
    // — the frozen set may only shrink as rows gain the marker.
    for (const { name, line } of unmarkedSeams) {
      if (!ratchet.unmarked.has(name)) {
        violations.push({
          kind: 'owner-baseline-missing',
          line,
          detail:
            `row ${JSON.stringify(name)}: no '${OWNER_MARKER}' marker and not in ` +
            `${OWNER_BASELINE_PATH} — new seam rows must name one owner`,
        });
      }
    }
    for (const name of ratchet.unmarked) {
      if (!seamNames.has(name)) {
        violations.push({
          kind: 'owner-baseline-stale',
          line: 0,
          detail:
            `${OWNER_BASELINE_PATH} lists ${JSON.stringify(name)}, which is not a row in the ` +
            'registry — delete the stale entry (the set may only shrink)',
        });
      } else if (markedSeams.has(name)) {
        violations.push({
          kind: 'owner-baseline-marked',
          line: 0,
          detail:
            `${OWNER_BASELINE_PATH} lists ${JSON.stringify(name)}, whose row is marked now — ` +
            'delete the entry in the same change (the frozen set may only shrink)',
        });
      } else if (baseOwnerState === null) {
        continue;
      } else if (baseOwnerState.get(name) === undefined) {
        violations.push({
          kind: 'owner-baseline-unverifiable',
          line: 0,
          detail:
            `${OWNER_BASELINE_PATH} lists ${JSON.stringify(name)}, which did not exist at the ` +
            'merge base — a baseline may only freeze pre-existing rows, never absorb a new one',
        });
      } else if (baseOwnerState.get(name) === true) {
        violations.push({
          kind: 'owner-baseline-marked',
          line: 0,
          detail:
            `${OWNER_BASELINE_PATH} lists ${JSON.stringify(name)}, which already carried the ` +
            `'${OWNER_MARKER}' marker at the merge base — a baseline may only freeze rows that ` +
            'were unmarked there (a demoted row cannot be laundered into it)',
        });
      }
    }
    // History layer: the marker is monotone — a row marked at the merge base
    // may never be demoted, with or without a forged baseline entry.
    if (baseOwnerState !== null) {
      for (const [name, marked] of baseOwnerState) {
        if (!marked || seamNames.has(name) || retired.has(name)) continue;
        violations.push({
          kind: 'owner-marked-removal',
          line: 0,
          detail: `row ${JSON.stringify(name)} was marked at the merge base — keep the active row or document its retirement under "Retired seams"`,
        });
      }
      for (const { name, line } of unmarkedSeams) {
        if (baseOwnerState.get(name) !== true) continue;
        violations.push({
          kind: 'owner-marked-regression',
          line,
          detail:
            `row ${JSON.stringify(name)}: carried the '${OWNER_MARKER}' marker at the merge base ` +
            'but is unmarked now — the marker is monotone (update the named path, never remove it)',
        });
      }
    }
  }
  return { rowCount, guardedRows, explicitRows, markedRows, historyLayer, violations };
}
