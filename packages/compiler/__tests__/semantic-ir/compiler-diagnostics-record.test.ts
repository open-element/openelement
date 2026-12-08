/**
 * RK-10: the compiler's exit-side boundary record (#1612) is bounded and
 * deduped.
 *
 * Rolldown flattens the structured record off a thrown build error, so the hosts
 * of the `this.error()` projection record envelopes here for the build exit.
 * A dev server never drains the record (its failure surface is the overlay and
 * the log) and lives for the whole process, so the record must not grow without
 * bound or replay the same refusal on every re-transform. The router's serve
 * session clears this record when it begins and ends; those two entry points are
 * pinned in `packages/router/__tests__/build-diagnostics.test.ts`.
 */
import { beforeEach, describe, expect, test } from 'vitest';
import {
  EXIT_RECORD_CAPACITY,
  clearCompilerDiagnostics,
  recordCompilerDiagnostics,
  takeCompilerDiagnostics,
} from '../../src/internal/compiler/semantic-core/diagnostics/index.ts';

function probe(index: number) {
  return {
    code: `OEC${9000 + index}`,
    message: `probe diagnostic ${index}`,
    file: '/probe/app/view.tsx',
    line: index + 1,
    character: 1,
  };
}

beforeEach(() => {
  clearCompilerDiagnostics();
});

describe('compiler exit-side record (RK-10)', () => {
  test('the same refusal recorded twice is drained once', () => {
    recordCompilerDiagnostics([probe(0)]);
    recordCompilerDiagnostics([probe(0)]);
    expect(takeCompilerDiagnostics()).toEqual([
      {
        code: 'OEC9000',
        severity: 'error',
        phase: 'build',
        message: 'probe diagnostic 0',
        file: '/probe/app/view.tsx',
        line: 1,
        column: 1,
      },
    ]);
    // Drained exactly once.
    expect(takeCompilerDiagnostics()).toEqual([]);
  });

  test('a distinct diagnostic at the same code but a different location is kept', () => {
    recordCompilerDiagnostics([probe(0)]);
    recordCompilerDiagnostics([{ ...probe(0), line: 2 }]);
    expect(takeCompilerDiagnostics().map((envelope) => envelope.line)).toEqual([1, 2]);
  });

  test('the record is bounded and reports its overflow as one envelope', () => {
    for (let index = 0; index < EXIT_RECORD_CAPACITY + 2; index++) {
      recordCompilerDiagnostics([probe(index)]);
    }
    const drained = takeCompilerDiagnostics();
    expect(drained).toHaveLength(EXIT_RECORD_CAPACITY + 1);
    expect(drained.at(-1)).toMatchObject({
      code: 'OE_COMPILER_DIAGNOSTICS_TRUNCATED',
      severity: 'warning',
      phase: 'build',
      message: expect.stringContaining('2 further distinct compiler diagnostic(s)'),
    });
    // The truncation marker is part of the ONE drain, never a growing header.
    expect(takeCompilerDiagnostics()).toEqual([]);
  });

  test('a repeat beyond the bound counts ONE dropped distinct diagnostic, not every occurrence', () => {
    for (let index = 0; index < EXIT_RECORD_CAPACITY; index++) {
      recordCompilerDiagnostics([probe(index)]);
    }
    const overflow = probe(EXIT_RECORD_CAPACITY);
    // The bound already dropped this identity the first time; the next two
    // occurrences are repeats of the SAME dropped diagnostic (a dev
    // re-transform would replay it), so the truncation count must stay 1.
    recordCompilerDiagnostics([overflow]);
    recordCompilerDiagnostics([overflow]);
    recordCompilerDiagnostics([overflow]);
    const drained = takeCompilerDiagnostics();
    expect(drained).toHaveLength(EXIT_RECORD_CAPACITY + 1);
    expect(drained.at(-1)).toMatchObject({
      code: 'OE_COMPILER_DIAGNOSTICS_TRUNCATED',
      severity: 'warning',
      phase: 'build',
      message: expect.stringContaining('1 further distinct compiler diagnostic(s)'),
    });
  });

  test('clear without reading drops the record and its dedupe state', () => {
    recordCompilerDiagnostics([probe(0)]);
    clearCompilerDiagnostics();
    expect(takeCompilerDiagnostics()).toEqual([]);
    recordCompilerDiagnostics([probe(0)]);
    expect(takeCompilerDiagnostics()).toHaveLength(1);
  });
});
