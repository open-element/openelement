/**
 * @openelement/element — public error-code pins (Alpha19 close-out).
 *
 * Owner ruling 2026-12-05: the public error codes `TAG_MISMATCH`,
 * `STRUCTURE_MISMATCH`, `OE_ISLAND_STYLE_SHADOW_UNWIRED` and
 * `INVALID_SOURCE_SEGMENT` are retained and must not be deleted without a
 * separate owner decision. `ClaimErrorCode.STRUCTURE_MISMATCH` is already
 * pinned by `error-dialect.test.ts`; this file pins the two that had no test of
 * their own.
 *
 * Each pin asserts the literal string rather than restating the constant, so a
 * renamed or re-valued code fails here and not in a consumer. The facts quoted
 * below were measured at commit d5628a25d with a search over the `src`
 * directory of every package.
 */
import { expect, test } from 'vitest';
import { KernelErrorCode, ProgramErrorCode } from '@openelement/protocol/errors';

// Owner ruling 2026-12-05 keeps TAG_MISMATCH; packages/*/src declares it but never throws it.
test('KernelErrorCode.TAG_MISMATCH is exactly OE_KERNEL_TAG_MISMATCH', () => {
  expect(typeof KernelErrorCode.TAG_MISMATCH).toEqual('string');
  expect(KernelErrorCode.TAG_MISMATCH).toEqual('OE_KERNEL_TAG_MISMATCH');
  // Declared exactly once, so matching on the value names one code.
  const matches = Object.values(KernelErrorCode).filter(
    (value) => value === 'OE_KERNEL_TAG_MISMATCH',
  );
  expect(matches).toHaveLength(1);
});

// Owner ruling 2026-12-05 keeps INVALID_SOURCE_SEGMENT: consumers match the thrown value.
test('ProgramErrorCode.INVALID_SOURCE_SEGMENT is exactly OE_PROGRAM_INVALID_SOURCE_SEGMENT', () => {
  expect(ProgramErrorCode.INVALID_SOURCE_SEGMENT).toEqual('OE_PROGRAM_INVALID_SOURCE_SEGMENT');
});
