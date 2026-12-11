/**
 * check-file-size.test.ts — the consumer-form tests for the file-size ceiling.
 *
 * The checker's green state on today's tree is not enough: each rule must fail
 * on the exact regression it exists for (a new over-ceiling file, a recorded
 * file growing, a ledger entry whose file is gone, a missing/malformed
 * baseline) and must pass on the shapes it deliberately permits (a file at
 * exactly its ceiling, a recorded file at exactly its recorded size, a
 * declared generated artifact). The real tree is also evaluated through the
 * same pure evaluator, so the committed ledger cannot drift from the scan.
 */
import { readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { describe, expect, test } from 'vitest';
import {
  discoverScannedFiles,
  evaluateFileSizes,
  renderReport,
  type ScannedFile,
} from './check-file-size.ts';
import {
  BASELINE_PATH,
  POLICY_PATH,
  THRESHOLDS,
  classifyPath,
  countLines,
  ledgerEntries,
  parseBaseline,
  readBaseline,
  selectScannedPaths,
  type FileSizeBaseline,
  type GeneratedExemption,
} from './file-size-policy.ts';

const GENERATED: GeneratedExemption[] = [
  { prefix: 'www/app/data/_generated-', reason: 'generated in tests' },
];

function baseline(overrides: Partial<FileSizeBaseline> = {}): FileSizeBaseline {
  return {
    version: 1,
    policy: POLICY_PATH,
    adoptionCommit: 'a'.repeat(40),
    inventoryLine: 800,
    scannedFiles: 1427,
    reason: 'test ledger',
    generated: GENERATED,
    inventory: { reason: 'test inventory', files: [] },
    adoptionBand: { reason: 'test band', files: [] },
    historicalRecords: [],
    ...overrides,
  };
}

/** The fixture ledger with one recorded file at a 700-line ceiling. */
function recorded(): FileSizeBaseline {
  return baseline({
    inventory: {
      reason: 'test inventory',
      // An inventory entry is a >=inventoryLine code-census record; the
      // fixture stays consistent with the provenance the checker enforces.
      files: [{ path: 'packages/compiler/src/big.ts', lines: 900 }],
    },
  });
}

function scanned(path: string, lines: number, category: ScannedFile['category']): ScannedFile {
  return { path, lines, category };
}

test('countLines counts physical lines and does not add one for the trailing newline', () => {
  expect(countLines('')).toBe(0);
  expect(countLines('a')).toBe(1);
  expect(countLines('a\nb')).toBe(2);
  expect(countLines('a\nb\n')).toBe(2);
  expect(countLines('\n')).toBe(1);
  // A CRLF file counts the same number of lines as its LF twin.
  expect(countLines('a\r\nb\r\nc\r\n')).toBe(3);
});

describe('path classification', () => {
  test('the three categories are recognized by their policy roots', () => {
    expect(classifyPath('packages/compiler/src/internal/a.ts')).toBe('source');
    expect(classifyPath('apps/saas/app/a.ts')).toBe('source');
    expect(classifyPath('tools/repo/check-a.ts')).toBe('source');
    expect(classifyPath('www/tools/generate-a.ts')).toBe('source');
    expect(classifyPath('tools/repo/check-a.test.ts')).toBe('test');
    expect(classifyPath('packages/router/__tests__/a.test.ts')).toBe('test');
    expect(classifyPath('tests/fixtures/abi-package/run-stock-consumer.ts')).toBe('test');
    expect(classifyPath('docs/architecture/a.md')).toBe('docs');
  });

  test('files outside the policy roots are not scanned', () => {
    expect(classifyPath('www/app/routes/reference.tsx')).toBeUndefined();
    expect(classifyPath('www/e2e/a.spec.ts')).toBe('test');
    expect(classifyPath('benchmarks/micro/a.ts')).toBeUndefined();
    expect(classifyPath('tools/repo/file-size-baseline.json')).toBeUndefined();
    expect(classifyPath('README.md')).toBeUndefined();
    expect(classifyPath('docs/architecture/a.zh.md')).toBe('docs');
  });
});

test('selectScannedPaths applies the categories and the declared generated exemptions', () => {
  const selected = selectScannedPaths(
    [
      'packages/element/__wtr__/generated/module.js',
      'packages/element/src/a.ts',
      'docs/architecture/a.md',
      'www/app/data/_generated-api.ts',
      'www/app/routes/reference.tsx',
      'tools/repo/check-a.test.ts',
    ],
    GENERATED,
  );
  expect(selected).toEqual([
    'docs/architecture/a.md',
    'packages/element/src/a.ts',
    'tools/repo/check-a.test.ts',
  ]);
});

describe('the exact-boundary rule', () => {
  test('a file at exactly its ceiling passes; one line more fails', () => {
    const atCeiling = evaluateFileSizes(
      [scanned('packages/element/src/a.ts', THRESHOLDS.source, 'source')],
      baseline(),
    );
    expect(atCeiling.violations).toEqual([]);
    expect(atCeiling.overThreshold.length).toBe(0);

    const overCeiling = evaluateFileSizes(
      [scanned('packages/element/src/a.ts', THRESHOLDS.source + 1, 'source')],
      baseline(),
    );
    expect(overCeiling.violations.map((violation) => violation.kind)).toEqual([
      'new-file-over-threshold',
    ]);
    expect(overCeiling.violations[0]!.detail).toContain(`source ceiling (${THRESHOLDS.source})`);
  });

  test('each category uses its own ceiling', () => {
    const testFile = evaluateFileSizes(
      [scanned('packages/router/__tests__/a.test.ts', THRESHOLDS.test, 'test')],
      baseline(),
    );
    expect(testFile.violations).toEqual([]);
    const docsPage = evaluateFileSizes(
      [scanned('docs/architecture/a.md', THRESHOLDS.docs, 'docs')],
      baseline(),
    );
    expect(docsPage.violations).toEqual([]);
    const bigDocsPage = evaluateFileSizes(
      [scanned('docs/architecture/a.md', THRESHOLDS.docs + 1, 'docs')],
      baseline(),
    );
    expect(bigDocsPage.violations.map((violation) => violation.kind)).toEqual([
      'new-file-over-threshold',
    ]);
  });
});

describe('the grandfathering ratchet', () => {
  test('a recorded file at exactly its recorded ceiling passes', () => {
    const evaluation = evaluateFileSizes(
      [scanned('packages/compiler/src/big.ts', 900, 'source')],
      recorded(),
    );
    expect(evaluation.violations).toEqual([]);
    expect(evaluation.grandfathered.map((file) => file.path)).toEqual([
      'packages/compiler/src/big.ts',
    ]);
  });

  test('a recorded file growing past its recorded ceiling fails', () => {
    const evaluation = evaluateFileSizes(
      [scanned('packages/compiler/src/big.ts', 901, 'source')],
      recorded(),
    );
    expect(evaluation.violations.map((violation) => violation.kind)).toEqual([
      'grandfathered-growth',
    ]);
    expect(evaluation.violations[0]!.detail).toContain('recorded ceiling of 900');
    expect(evaluation.violations[0]!.detail).toContain('inventory entry');
  });

  test('a file with no ledger entry is a new-file violation, never a quiet pass', () => {
    const evaluation = evaluateFileSizes(
      [scanned('packages/element/src/unrecorded.ts', 900, 'source')],
      baseline(),
    );
    expect(evaluation.violations).toEqual([
      {
        kind: 'new-file-over-threshold',
        path: 'packages/element/src/unrecorded.ts',
        detail: expect.stringContaining('no baseline entry'),
      },
    ]);
  });

  test('a recorded file shrunk under its ceiling is reclaimable, not a violation', () => {
    const evaluation = evaluateFileSizes(
      [scanned('packages/compiler/src/big.ts', 500, 'source')],
      recorded(),
    );
    expect(evaluation.violations).toEqual([]);
    expect(evaluation.reclaimable).toEqual([{ path: 'packages/compiler/src/big.ts', lines: 900 }]);
  });

  test('a ledger entry whose file is gone fails closed', () => {
    const evaluation = evaluateFileSizes(
      [scanned('packages/element/src/a.ts', 10, 'source')],
      recorded(),
    );
    expect(evaluation.violations.map((violation) => violation.kind)).toEqual([
      'baseline-file-missing',
    ]);
  });

  test('an empty scan refuses to pass', () => {
    const evaluation = evaluateFileSizes([], baseline());
    expect(evaluation.violations.map((violation) => violation.kind)).toEqual(['vacuous']);
  });
});

describe('the baseline is validated before it is trusted', () => {
  test('a missing baseline file refuses the scan', async () => {
    const missing = join(tmpdir(), `file-size-baseline-${randomUUID()}.json`);
    await expect(readBaseline(missing)).rejects.toThrow(/baseline .* is missing/);
  });

  test('unparseable or malformed configuration fails closed with the field named', () => {
    expect(() => parseBaseline('not json')).toThrow(/not valid JSON/);
    expect(() => parseBaseline(JSON.stringify({ ...recorded(), version: 2 }))).toThrow(
      /version must be 1/,
    );
    expect(() => parseBaseline(JSON.stringify({ ...recorded(), policy: 'docs/x.md' }))).toThrow(
      /policy must name the governing document/,
    );
    expect(() => parseBaseline(JSON.stringify({ ...recorded(), adoptionCommit: 'abc' }))).toThrow(
      /40-character commit hash/,
    );
    expect(() =>
      parseBaseline(JSON.stringify({ ...recorded(), generated: [{ prefix: 'x/' }] })),
    ).toThrow(/generated\[0\]\.reason/);
    const noScanCount = JSON.parse(JSON.stringify(recorded())) as Record<string, unknown>;
    delete noScanCount.scannedFiles;
    expect(() => parseBaseline(JSON.stringify(noScanCount))).toThrow(/scannedFiles/);
    const duplicate = {
      ...recorded(),
      adoptionBand: {
        reason: 'test band',
        files: [{ path: 'packages/compiler/src/big.ts', lines: 900 }],
      },
    };
    expect(() => parseBaseline(JSON.stringify(duplicate))).toThrow(/lists .* twice/);
    const outside = {
      ...recorded(),
      inventory: {
        reason: 'test inventory',
        files: [{ path: 'www/app/routes/reference.tsx', lines: 900 }],
      },
    };
    expect(() => parseBaseline(JSON.stringify(outside))).toThrow(/outside the scanned policy/);
    const zeroLines = {
      ...recorded(),
      inventory: { reason: 'test inventory', files: [{ path: 'packages/x/src/a.ts', lines: 0 }] },
    };
    expect(() => parseBaseline(JSON.stringify(zeroLines))).toThrow(/positive integer/);
  });

  test('the parsed baseline flattens both provenance groups into one ledger', () => {
    const parsed = parseBaseline(
      JSON.stringify({
        ...recorded(),
        adoptionBand: {
          reason: 'test band',
          files: [{ path: 'docs/architecture/long.md', lines: 900 }],
        },
      }),
    );
    const ledger = ledgerEntries(parsed);
    expect(ledger.get('packages/compiler/src/big.ts')?.group).toBe('inventory');
    expect(ledger.get('docs/architecture/long.md')?.group).toBe('adoptionBand');
  });
});

describe('the provenance groups are structurally checked', () => {
  test('an inventory entry below the inventory line is rejected', () => {
    const parsed = {
      ...recorded(),
      inventory: {
        reason: 'test inventory',
        files: [{ path: 'packages/compiler/src/big.ts', lines: 700 }],
      },
      adoptionBand: {
        reason: 'test band',
        files: [{ path: 'packages/element/src/band.ts', lines: 700 }],
      },
    };
    expect(() => parseBaseline(JSON.stringify(parsed))).toThrow(
      /below the 800-line inventory inspection line/,
    );
  });

  test('a documentation page is a code-census violation, never inventory', () => {
    const parsed = {
      ...recorded(),
      inventory: {
        reason: 'test inventory',
        files: [{ path: 'docs/architecture/big.md', lines: 900 }],
      },
      adoptionBand: {
        reason: 'test band',
        files: [{ path: 'packages/element/src/band.ts', lines: 700 }],
      },
    };
    expect(() => parseBaseline(JSON.stringify(parsed))).toThrow(/code-only census/);
    // The same page is a legitimate adoption-band entry: it was above the docs
    // ceiling at adoption and outside the code census.
    const banded = parseBaseline(
      JSON.stringify({
        ...recorded(),
        adoptionBand: {
          reason: 'test band',
          files: [{ path: 'docs/architecture/big.md', lines: 900 }],
        },
      }),
    );
    expect(banded.adoptionBand.files).toEqual([{ path: 'docs/architecture/big.md', lines: 900 }]);
  });

  test('an adoption-band entry at or below its category ceiling is rejected', () => {
    for (const [path, lines] of [
      ['packages/element/src/still-big.ts', THRESHOLDS.source],
      ['docs/architecture/page.md', THRESHOLDS.docs],
      ['packages/router/__tests__/big.test.ts', THRESHOLDS.test],
    ] as const) {
      const parsed = {
        ...recorded(),
        adoptionBand: { reason: 'test band', files: [{ path, lines }] },
      };
      expect(() => parseBaseline(JSON.stringify(parsed))).toThrow(/already ABOVE their category/);
    }
  });
});

describe('report mode', () => {
  test('renders the largest files, the ceiling and the recorded entry', () => {
    const report = renderReport(
      evaluateFileSizes(
        [
          scanned('packages/compiler/src/big.ts', 900, 'source'),
          scanned('packages/element/src/small.ts', 10, 'source'),
        ],
        recorded(),
      ),
      recorded(),
    );
    expect(report).toContain('# File-size report');
    expect(report).toContain('Ceilings: source 600, test 1000, docs 500.');
    expect(report).toContain('| 900 | 600 | 900 | `packages/compiler/src/big.ts` |');
    expect(report).toContain('Generated exemptions');
    expect(report).toContain('`www/app/data/_generated-` — generated in tests');
  });
});

describe('consumer form: the real tree', () => {
  const repoRoot = fileURLToPath(new URL('../..', import.meta.url));

  test('the committed ledger matches the tree: no new over-ceiling file, no growth', async () => {
    const ledger = await readBaseline(join(repoRoot, BASELINE_PATH));
    const files = await discoverScannedFiles(repoRoot, ledger);
    const evaluation = evaluateFileSizes(files, ledger);
    expect(evaluation.violations).toEqual([]);
    expect(files.length).toBeGreaterThan(0);
    // The real-tree gate: every file above a ceiling must be covered by the
    // ledger. A fully repaid ledger (the Alpha18 wave-5 goal state) is valid —
    // then there is nothing above a ceiling and the enforcement is exercised by
    // the fixture tests above instead of the real tree.
    const recorded = new Set(ledgerEntries(ledger).keys());
    expect(evaluation.overThreshold.filter((file) => !recorded.has(file.path))).toEqual([]);
    if (recorded.size === 0) {
      expect(evaluation.overThreshold).toEqual([]);
      expect(evaluation.grandfathered).toEqual([]);
    }
  });

  test('the ledger was seeded from the 95-file inventory and may only shrink', async () => {
    const ledger = await readBaseline(join(repoRoot, BASELINE_PATH));
    // The adoption snapshot: 95 inventory files (the lane baseline) plus the
    // adoption band that records files above the category ceilings. A later
    // split removes entries; nothing may add one back.
    expect(ledger.inventory.files.length).toBeLessThanOrEqual(95);
    expect(ledger.adoptionBand.files.length).toBeLessThanOrEqual(34);
    expect(ledger.adoptionCommit).toBe('fb9f4a7b60e2c29249dc9fe15176c2c0d237cf37');
    expect(ledger.inventoryLine).toBe(800);
    // The classified-file census of a clean checkout at the adoption commit; it
    // is provenance, not a live invariant (the tree grows as files are added).
    expect(ledger.scannedFiles).toBe(1430);
  });

  test('the baseline file is valid JSON shipped from the working tree', async () => {
    const text = await readFile(join(repoRoot, BASELINE_PATH), 'utf8');
    expect(parseBaseline(text).policy).toBe(POLICY_PATH);
  });
});
