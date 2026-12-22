/**
 * check-seams.test.ts — negative proof for the seams-registry reader (P8).
 *
 * The check exists because `docs/architecture/seams.md` had no mechanical
 * reader (`grep -rn "seams" tools tests .githooks` found only runtime seam
 * files), so the AGENTS.md/P8 claim "a seam missing either does not pass the
 * gate" was not true: rows could lose cells, guards could be renamed, and the
 * KR-5 vaccine clause could be omitted without anything going red. A check
 * that only ever reports "0 violations on today's tree" proves nothing about
 * that, so this file pins the failure direction:
 *
 *   - the parser matrix: escaped pipes stay inside a cell, an unescaped pipe
 *     splits a row into six cells and is reported, empty cells are reported,
 *     a missing header/table and rows hidden by a prose interruption are reported;
 *   - the guard matrix: a nonexistent `*.test.ts` path is a violation, a repo
 *     guard script (`check-*.ts`) is accepted, and a fixture-relative token
 *     (`e2e/probe.spec.ts` after the fixture directory) resolves;
 *   - the vaccine matrix: the literal missing/unreadable-behavior clause is
 *     required (the earlier liberal vocabulary match — "fails closed" anywhere
 *     in the row — no longer satisfies it), and a row carrying only that
 *     vocabulary is reported;
 *   - the evidence matrix: guard paths must be Git-tracked (a path that exists
 *     only in this working tree is reported), a guard spelling covered by
 *     `.gitignore` is reported even when the file does not exist in this tree
 *     (the lane-versus-integration gap), and an unreadable Git fails the check
 *     closed instead of assuming reproducibility;
 *   - mandatory ownership, explicit retirement and shallow history reporting;
 *   - the live tree: the registry as committed is clean, and every row carries
 *     the explicit clause.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, vi } from 'vitest';
import { checkSeams, formatSeamsSummary, readBaseSeams } from './check-seams.ts';
import { splitTableCells, type SeamViolation } from './check-seams-evidence.ts';
import { checkSeamsMarkdown, checkShimInventory } from './check-seams.ts';
import { spawnCommandSync } from '../lib/node-command.ts';

const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

const HEADER = '| Seam | Owner | Direction | Crossing artifacts | Guard test |';
const SEPARATOR = '| --- | --- | --- | --- | --- |';

/** One registry document from raw row lines (each row is five cells). */
function registry(rows: string[], header = HEADER, separator = SEPARATOR): string {
  return [`# Seams`, '', header, separator, ...rows, ''].join('\n');
}

/** A cell sentence that carries the KR-5 vaccine behavior. */
const VACCINE = 'Missing/unreadable behavior: the reader fails closed.';

function kinds(violations: SeamViolation[]): string[] {
  return violations.map((violation) => violation.kind);
}

const OWNER = 'ONE owner: `tools/repo/checker-io.ts`';

test('splitTableCells keeps an escaped pipe inside one cell and drops edge empties', () => {
  expect(splitTableCells('| a | b \\| c | d |')).toEqual(['a', 'b | c', 'd']);
  expect(splitTableCells('| a |  | c |')).toEqual(['a', '', 'c']);
  expect(splitTableCells('| a | b | c | d | e |')).toEqual(['a', 'b', 'c', 'd', 'e']);
});

test('a well-formed row with an existing test guard and the vaccine clause passes', () => {
  const report = checkSeamsMarkdown(
    registry([
      `| Sample seam | ${OWNER} | writer → reader | \`artifact\` | ${VACCINE} \`tools/repo/check-workspace-links.test.ts\` |`,
      `| Sample seam 2 | ${OWNER} | writer → reader | \`artifact\` | ${VACCINE} \`tools/repo/check-workspace-links.test.ts\` |`,
    ]),
    repoRoot,
  );
  expect(report.violations).toEqual([]);
  expect(report.rowCount).toBe(2);
  expect(report.guardedRows).toBe(2);
});

test('a prose interruption cannot hide later registry rows', () => {
  const guard = '`tools/repo/check-workspace-links.test.ts`';
  const report = checkSeamsMarkdown(
    registry([
      `| First seam | ${OWNER} | writer → reader | ${VACCINE} | ${guard} |`,
      '',
      '> Historical note about the preceding seam.',
      '| Hidden seam | owner | writer → reader | no fallback recorded | missing.test.ts |',
    ]),
    repoRoot,
  );
  expect(report.violations).toContainEqual(
    expect.objectContaining({
      kind: 'malformed-row',
      line: 8,
      detail: expect.stringContaining('after the registry table'),
    }),
  );
});

test('an unescaped pipe splits a row into six cells and is reported as malformed', () => {
  const report = checkSeamsMarkdown(
    registry([
      `| Sample | ${OWNER} | writer → reader | \`a | b\` | ${VACCINE} \`tools/repo/check-workspace-links.test.ts\` |`,
    ]),
    repoRoot,
  );
  expect(kinds(report.violations)).toContain('malformed-row');
  expect(report.violations[0]!.detail).toContain('expected 5 cells, found 6');
});

test('a row with fewer than five cells is reported as malformed', () => {
  const report = checkSeamsMarkdown(
    registry([`| Sample | ${OWNER} | writer → reader | ${VACCINE} |`]),
    repoRoot,
  );
  expect(kinds(report.violations)).toContain('malformed-row');
  expect(report.violations[0]!.detail).toContain('expected 5 cells, found 4');
});

test('an unmarked row is reported even without history', () => {
  const report = checkSeamsMarkdown(
    registry([
      `| New seam | \`owner.ts\` | writer → reader | \`artifact\` | ${VACCINE} \`tools/repo/check-workspace-links.test.ts\` |`,
    ]),
    repoRoot,
  );
  expect(kinds(report.violations)).toContain('owner-marker-missing');
});

test('a marked row naming one existing repo path passes', () => {
  const report = checkSeamsMarkdown(
    registry([
      `| New seam | ONE owner: \`tools/repo/checker-io.ts\` — the one writer | writer → reader | \`artifact\` | ${VACCINE} \`tools/repo/check-workspace-links.test.ts\` |`,
    ]),
    repoRoot,
  );
  expect(kinds(report.violations)).not.toContain('owner-ambiguous');
  expect(kinds(report.violations)).not.toContain('owner-marker-missing');
  expect(report.markedRows).toBe(1);
});

test('a marked row naming two repo paths is reported as ambiguous', () => {
  const report = checkSeamsMarkdown(
    registry([
      `| New seam | ONE owner: \`tools/repo/checker-io.ts\` and \`tools/repo/check-seams.ts\` | writer → reader | \`artifact\` | ${VACCINE} \`tools/repo/check-workspace-links.test.ts\` |`,
    ]),
    repoRoot,
  );
  expect(kinds(report.violations)).toContain('owner-ambiguous');
});

test('an Owner cell carrying the marker twice is reported even with one path', () => {
  const report = checkSeamsMarkdown(
    registry([
      `| New seam | ONE owner: \`tools/repo/checker-io.ts\` (ONE owner: the one writer) | writer → reader | \`artifact\` | ${VACCINE} \`tools/repo/check-workspace-links.test.ts\` |`,
    ]),
    repoRoot,
  );
  expect(kinds(report.violations)).toContain('owner-ambiguous');
  expect(kinds(report.violations)).not.toContain('owner-path-missing');
  expect(report.markedRows).toBe(1);
});

test('a marked row naming a missing path is reported', () => {
  const report = checkSeamsMarkdown(
    registry([
      `| New seam | ONE owner: \`tools/repo/does-not-exist.ts\` | writer → reader | \`artifact\` | ${VACCINE} \`tools/repo/check-workspace-links.test.ts\` |`,
    ]),
    repoRoot,
  );
  expect(kinds(report.violations)).toContain('owner-path-missing');
});

test('any merge-base seam can leave the active table only with an explicit retirement', () => {
  const active = registry([
    `| Current seam | ONE owner: \`tools/repo/checker-io.ts\` | writer → reader | \`artifact\` | ${VACCINE} \`tools/repo/check-workspace-links.test.ts\` |`,
  ]);
  const options = { baseSeams: new Set(['Previous seam']) };
  function findings(suffix = '') {
    return kinds(checkSeamsMarkdown(active + suffix, repoRoot, options).violations);
  }
  const replacement =
    '- **Previous seam** — Replaced by **Current seam**. The same reader consumes the replacement artifact.';
  expect(findings()).toContain('owner-removal');
  expect(findings(`\n\n## Retired seams\n\n${replacement}\n`)).toEqual([]);
  expect(
    findings(
      '\n\n## Retired seams\n\n- **Previous seam** — Retired. The last consumer was removed.\n',
    ),
  ).toEqual([]);
  expect(
    findings(`\n\n## Retired seams\n\n${replacement.replace('Current seam', 'Missing seam')}\n`),
  ).toContain('invalid-retirement');
  expect(findings(`\n\n## Retired seams\n\n${replacement}\n${replacement}\n`)).toContain(
    'invalid-retirement',
  );
  expect(
    findings('\n\n## Retired seams\n\n- **Current seam** — Retired. It is still active.\n'),
  ).toContain('invalid-retirement');
  expect(findings(`\n\n## Changelog\n\n${replacement}\n`)).toContain('owner-removal');
});

test('a clone without the merge-base history runs the row checks and reports the history layer unverified', () => {
  const report = checkSeamsMarkdown(
    registry([
      `| Sample seam | ${OWNER} | writer → reader | \`artifact\` | ${VACCINE} \`tools/repo/check-workspace-links.test.ts\` |`,
    ]),
    repoRoot,
    { baseSeams: null },
  );
  expect(report.violations).toEqual([]);
  expect(report.historyLayer).toBe('unverified');
  const summary = formatSeamsSummary(report);
  expect(summary).toContain('NOT verified');
  expect(summary).not.toContain('all merge-base seams');
});

test('the passing summary states the verified history layer only when the seam list was read', () => {
  const report = checkSeamsMarkdown(
    registry([
      `| Sample seam | ${OWNER} | writer → reader | \`artifact\` | ${VACCINE} \`tools/repo/check-workspace-links.test.ts\` |`,
    ]),
    repoRoot,
    { baseSeams: new Set(['Sample seam']) },
  );
  expect(report.violations).toEqual([]);
  expect(report.historyLayer).toBe('verified');
  const summary = formatSeamsSummary(report);
  expect(summary).toContain('all merge-base seams');
  expect(summary).not.toContain('NOT verified');
  expect(summary.includes('\n')).toBe(false);
});

test('the merge-base seam list is read from the registry revision, marked rows included', () => {
  const root = mkdtempSync(join(tmpdir(), 'oe-seams-base-'));
  try {
    // A scratch repository must use its own index and object store.
    for (const key of Object.keys(process.env))
      if (key.startsWith('GIT_')) vi.stubEnv(key, undefined);
    // node-command merges these overrides onto the current environment; pass
    // only the two git config values instead of threading process.env by hand.
    const env = { GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null' };
    const decoder = new TextDecoder();
    const git = (args: string[]) =>
      spawnCommandSync('git', { args, cwd: root, env, stdin: 'null' });
    expect(git(['init', '-q']).success).toBe(true);
    mkdirSync(join(root, 'docs', 'architecture'), { recursive: true });
    writeFileSync(
      join(root, 'docs/architecture/seams.md'),
      registry([
        `| Marked seam \\| alias | ONE owner: \`tools/repo/checker-io.ts\` | writer → reader | \`artifact\` | ${VACCINE} \`tools/repo/check-workspace-links.test.ts\` |`,
        `| Unmarked seam | plain owner text | writer → reader | \`artifact\` | ${VACCINE} \`tools/repo/check-workspace-links.test.ts\` |`,
      ]),
      'utf8',
    );
    expect(git(['add', 'docs/architecture/seams.md']).success).toBe(true);
    const commit = git([
      '-c',
      'user.name=seams-base-probe',
      '-c',
      'user.email=seams-base-probe@localhost',
      '-c',
      'commit.gpgsign=false',
      'commit',
      '-q',
      '-m',
      'base registry',
    ]);
    expect(commit.success, decoder.decode(commit.stderr)).toBe(true);
    const ref = git(['update-ref', 'refs/remotes/origin/main', 'HEAD']);
    expect(ref.success, decoder.decode(ref.stderr)).toBe(true);
    const state = readBaseSeams(root);
    expect(state).not.toBeNull();
    expect([...state!.keys()].sort()).toEqual(['Marked seam | alias', 'Unmarked seam']);
    expect(readBaseSeams('/nonexistent-root-for-tracking-proof')).toBeNull();
  } finally {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  }
});

test('an empty owner cell is reported', () => {
  const report = checkSeamsMarkdown(
    registry([
      `| Sample |  | writer → reader | \`artifact\` | ${VACCINE} \`tools/repo/check-workspace-links.test.ts\` |`,
    ]),
    repoRoot,
  );
  expect(kinds(report.violations)).toContain('empty-cell');
});

test('a row without the missing/unreadable-behavior statement is reported', () => {
  const report = checkSeamsMarkdown(
    registry([
      `| Sample | ${OWNER} | writer → reader | \`artifact\` | \`tools/repo/check-workspace-links.test.ts\` |`,
    ]),
    repoRoot,
  );
  expect(kinds(report.violations)).toContain('missing-vaccine');
});

test('the liberal vaccine vocabulary without the literal clause is reported', () => {
  const report = checkSeamsMarkdown(
    registry([
      `| Sample | ${OWNER} | writer → reader | \`artifact\` absent → the reader fails closed with a default; nothing else. | \`tools/repo/check-workspace-links.test.ts\` |`,
    ]),
    repoRoot,
  );
  expect(kinds(report.violations)).toContain('missing-vaccine');
  expect(report.explicitRows).toBe(0);
});

test('guard evidence that exists but is not Git-tracked is reported', () => {
  const report = checkSeamsMarkdown(
    registry([
      `| Sample | ${OWNER} | writer → reader | \`artifact\` | ${VACCINE} \`tools/repo/check-workspace-links.test.ts\` |`,
    ]),
    repoRoot,
    { tracked: new Set(['docs/architecture/seams.md']) },
  );
  expect(kinds(report.violations)).toContain('guard-not-tracked');
});

test('guard evidence in the tracked set passes the evidence rule', () => {
  const report = checkSeamsMarkdown(
    registry([
      `| Sample | ${OWNER} | writer → reader | \`artifact\` | ${VACCINE} \`tools/repo/check-workspace-links.test.ts\` |`,
    ]),
    repoRoot,
    { tracked: new Set(['tools/repo/check-workspace-links.test.ts']) },
  );
  expect(report.violations).toEqual([]);
});

test('an unreadable Git fails closed instead of assuming guard evidence is reproducible', () => {
  const report = checkSeamsMarkdown(
    registry([
      `| Sample | ${OWNER} | writer → reader | \`artifact\` | ${VACCINE} \`tools/repo/check-workspace-links.test.ts\` |`,
    ]),
    '/nonexistent-root-for-tracking-proof',
  );
  expect(kinds(report.violations)).toContain('tracking-unavailable');
});

test('a guard spelling covered by .gitignore is reported even when the file does not exist', () => {
  const report = checkSeamsMarkdown(
    registry([
      `| Sample | ${OWNER} | writer → reader | \`artifact\` | ${VACCINE} \`tools/repo/check-workspace-links.test.ts\`; negative proof in \`.zcode/scratch/proof-red.txt\` |`,
    ]),
    repoRoot,
    {
      tracked: new Set(['tools/repo/check-workspace-links.test.ts']),
      ignored: new Set(['.zcode/scratch/proof-red.txt']),
    },
  );
  expect(kinds(report.violations)).toContain('guard-evidence-ignored');
  expect(kinds(report.violations)).not.toContain('guard-not-tracked');
});

test('the live registry itself carries no .gitignore-only guard spelling', () => {
  const report = checkSeams(repoRoot);
  expect(kinds(report.violations)).not.toContain('guard-evidence-ignored');
});

test('a guard-cell test path that does not exist is reported', () => {
  const report = checkSeamsMarkdown(
    registry([
      `| Sample | ${OWNER} | writer → reader | \`artifact\` | ${VACCINE} \`tools/repo/does-not-exist.test.ts\` |`,
    ]),
    repoRoot,
  );
  expect(kinds(report.violations)).toContain('guard-test-unresolved');
  expect(kinds(report.violations)).toContain('guard-not-a-test');
});

test('a repo guard script (check-*.ts) is accepted as a guard artifact', () => {
  const report = checkSeamsMarkdown(
    registry([
      `| Sample | ${OWNER} | writer → reader | \`artifact\` | ${VACCINE} \`tools/repo/check-site-theme-tokens.ts\` |`,
    ]),
    repoRoot,
  );
  expect(report.violations).toEqual([]);
});

test('a fixture-relative guard token resolves against the fixture directory named earlier', () => {
  const report = checkSeamsMarkdown(
    registry([
      `| Sample | ${OWNER} | writer → reader | \`artifact\` | ${VACCINE} \`tests/fixtures/router-static-only\`; \`e2e/base-path.spec.ts\` |`,
    ]),
    repoRoot,
  );
  expect(report.violations).toEqual([]);
});

test('a wrong header is reported instead of silently reading the wrong columns', () => {
  const report = checkSeamsMarkdown(
    registry(
      [
        `| Sample | ${OWNER} | writer → reader | \`artifact\` | ${VACCINE} \`tools/repo/check-workspace-links.test.ts\` |`,
      ],
      '| Name | Owner | Direction | Crossing artifacts | Guard test |',
    ),
    repoRoot,
  );
  expect(kinds(report.violations)).toContain('malformed-row');
});

test('a document without a table fails closed instead of passing vacuously', () => {
  const report = checkSeamsMarkdown('# Seams\n\nno table here\n', repoRoot);
  expect(kinds(report.violations)).toContain('table-missing');
  expect(report.rowCount).toBe(0);
});

test('a header-only table fails closed', () => {
  const report = checkSeamsMarkdown(registry([]), repoRoot);
  expect(kinds(report.violations)).toContain('table-missing');
});

test('the live seams registry is clean (this is the drift guard, not a smoke test)', () => {
  const report = checkSeams(repoRoot);
  expect(
    report.violations,
    report.violations.map((violation) => `${violation.line}: ${violation.detail}`).join('\n'),
  ).toEqual([]);
  expect(report.rowCount).toBeGreaterThanOrEqual(43);
  expect(report.guardedRows).toBe(report.rowCount);
  expect(report.explicitRows).toBe(report.rowCount);
  expect(report.markedRows).toBe(report.rowCount);
  // History-layer wiring: a full checkout verifies the merge-base seam list;
  // a shallow one must report it UNVERIFIED and say so in the summary instead
  // of letting the pass read as a retirement check.
  const baseState = readBaseSeams(repoRoot);
  expect(report.historyLayer).toBe(baseState === null ? 'unverified' : 'verified');
  expect(formatSeamsSummary(report).includes('NOT verified')).toBe(baseState === null);
});

test('shim rows require a tracked file or directory and retirement condition', () => {
  const root = mkdtempSync(join(tmpdir(), 'oe-shim-'));
  try {
    const dir = join(root, 'docs/architecture');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(root, 'adapter.ts'), 'export {};\n');
    const check = (location: string, condition = 'native support') => {
      writeFileSync(
        join(dir, 'shim-inventory.md'),
        [
          '| # | 职责与原因 | 位置 | 所有者 | 退役条件 | 处置 |',
          '| --- | --- | --- | --- | --- | --- |',
          '| 1 | adapter | `' + location + '` | router | ' + condition + ' | 条件到即删 |',
        ].join('\n'),
      );
      checkShimInventory(root, new Set(['adapter.ts']));
    };
    check('adapter.ts');
    expect(() => check('missing.ts')).toThrow(/invalid path/);
    expect(() => check('adapter.ts:1')).toThrow(/invalid path/);
    expect(() => check('adapter.ts', '')).toThrow(/invalid row/);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});
