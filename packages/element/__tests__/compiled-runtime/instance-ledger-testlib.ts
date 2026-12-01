/**
 * Shared fixtures for the private instance-ledger probe suites.
 *
 * Extracted from `instance-ledger.test.ts` (1196 lines) by the Alpha18 size
 * pass. The probes exercise the runtime primitive directly against REAL
 * `LifetimeScope` owners and REAL registered cleanups — no mocks, no skips,
 * no generated code. See the sibling `instance-ledger.*.test.ts` suites for
 * the pinned row groups.
 */
import { OpenElementError } from '@openelement/protocol/errors';

/** Run `run` and return what it threw (fails the test when it does not throw). */

export function thrownBy(run: () => unknown): unknown {
  try {
    run();
  } catch (error) {
    return error;
  }
  throw new Error('expected the call to throw');
}

/** Run `run`, expect the coded framework error, and return it. */
export function codedFailure(run: () => unknown): OpenElementError {
  const thrown = thrownBy(run);
  if (thrown instanceof OpenElementError) return thrown;
  throw thrown;
}
