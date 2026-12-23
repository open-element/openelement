/**
 * Deterministic self-checks for the generated-lane micro baseline (2026-11-21).
 *
 * These assert DOM-operation counts and rendered structure — never durations —
 * so the baseline is a stable subject for `benchmarks/micro/oe-table.tsx`'s
 * retirement. The measurement itself lives in `generated-table.ts`.
 */
import { expect, test } from 'vitest';
import {
  buildGeneratedRows,
  compileGeneratedTable,
  GENERATED_TABLE_SOURCE,
  runGeneratedTableBenchmark,
} from './generated-table.ts';

test('the generated-lane baseline compiles its fixture through the real lane', () => {
  const compiled = compileGeneratedTable();
  expect(compiled.compiledBytes).toBeGreaterThan(1000);
  expect(GENERATED_TABLE_SOURCE).toContain('key={row.id}');
  expect(buildGeneratedRows(3).map((row) => row.id)).toEqual([0, 1, 2]);
});

test('the generated-lane keyed table: mount, 10th-label update, swap and remove are surgical', () => {
  const facts = runGeneratedTableBenchmark();
  // 1k keyed rows mount: one <tr> per row.
  expect(facts.mountedRowCount).toEqual(1000);
  // The keyed list reuses every entry and writes only the changed labels.
  expect(facts.updateInsertions).toEqual(0);
  expect(facts.update10thTextWrites).toEqual(100);
  // Three keyed data-id bindings per row still read their model values.
  // The live values already match through the label-only update.
  expect(facts.update10thAttributeWrites).toEqual(0);
  expect(facts.attributeUpdates).toEqual({
    initial: '0',
    changed: { writes: 1, value: 'changed' },
    repaired: { writes: 1, value: 'changed' },
    removed: { writes: 1, value: null },
    absentWrites: 0,
    reads: 2,
    coercions: 2,
  });
  // Keyed movement: row 1 now shows id 998 and row 998 shows id 1.
  expect(facts.swappedIds[0]).toEqual('998');
  expect(facts.swappedIds[1]).toEqual('1');
  // Claimable tbody entries move one identity comment alongside each row.
  // Keep both the exact row budget and the total DOM cost visible.
  expect(facts.movedRows).toEqual(['1', '998']);
  expect(facts.movedKeys).toEqual(['oe:k:n:1', 'oe:k:n:998']);
  expect(facts.swapInsertions).toEqual(4);
  // The whole order follows the KEYS, not just the two named rows.
  expect(facts.swappedOrderIds).toEqual(facts.expectedSwappedOrderIds);
  expect(facts.removedRows).toEqual(['5']);
  expect(facts.removedKeys).toEqual(['oe:k:n:5']);
  expect(facts.removeRemovals).toEqual(2);
  expect(facts.removeLeftRowCount).toEqual(999);
});
