/**
 * Private instance ledger — cross-ledger transactions.
 *
 * the depth >= 2 joined-pass transaction: root commit, parent abort, child sweep, closed-token refusal and owner teardown.
 *
 * Split from `instance-ledger.test.ts` (1196 lines) by the Alpha18 size pass;
 * the test bodies are verbatim. The probes exercise the runtime primitive
 * directly against REAL `LifetimeScope` owners and REAL registered cleanups —
 * no mocks, no skips, no generated code. See `instance-ledger-testlib.ts` for
 * the shared fixtures.
 */
import { expect, test } from 'vitest';
import { KernelErrorCode } from '@openelement/protocol/errors';
import { LifetimeScope } from '../../src/internal/compiled/lifetime-scope.ts';
import {
  abortInstancePass,
  beginInstancePass,
  endInstancePass,
  joinInstancePass,
} from '../../src/internal/compiled/runtime/instance-ledger-passes.ts';
import { INSTANCE_LEDGER_STATE } from '../../src/internal/compiled/runtime/instance-ledger-core.ts';
import {
  releaseRetainedChildren,
  retainChildInstance,
} from '../../src/internal/compiled/runtime/instance-ledger-retention.ts';
import { thrownBy, codedFailure } from './instance-ledger-testlib.ts';

// ---- cross-ledger transaction (depth >= 2, 2026-11-21) --------------------

/** Root pass + joined child pass + one grandchild retained on the child. */
function committedChain(owner: LifetimeScope) {
  let childSetups = 0;
  let grandSetups = 0;
  let grandCleanups = 0;
  const token = beginInstancePass(owner);
  const child = retainChildInstance(owner, 'child', null, () => {
    childSetups += 1;
    return { depth: 1 };
  });
  joinInstancePass(child.scope, token);
  const grand = retainChildInstance(child.scope, 'grand', null, (scope) => {
    grandSetups += 1;
    scope.add(() => grandCleanups++);
    return { depth: 2 };
  });
  return {
    token,
    child,
    grand,
    counts: () => ({ childSetups, grandSetups, grandCleanups }),
  };
}

test('transaction: a joined child pass commits with the root and reuses its entries', () => {
  const owner = new LifetimeScope();
  const first = committedChain(owner);
  endInstancePass(owner);
  expect(first.counts()).toEqual({ childSetups: 1, grandSetups: 1, grandCleanups: 0 });
  expect(first.child.scope.disposed).toBe(false);
  expect(first.grand.scope.disposed).toBe(false);

  // A reconnect attempt joins again and reuses BOTH entries: setup stays once.
  const second = committedChain(owner);
  expect(second.child.scope).toBe(first.child.scope);
  expect(second.grand.scope).toBe(first.grand.scope);
  endInstancePass(owner);
  // The reconnect attempt re-ran NO setup: both records were reused.
  expect(second.counts()).toEqual({ childSetups: 0, grandSetups: 0, grandCleanups: 0 });
  expect(first.counts()).toEqual({ childSetups: 1, grandSetups: 1, grandCleanups: 0 });
  owner.dispose();
});

test('transaction: parent abort keeps pre-existing child/grandchild and evicts only created entries', () => {
  const owner = new LifetimeScope();
  const first = committedChain(owner);
  endInstancePass(owner);

  const token = beginInstancePass(owner);
  const child = retainChildInstance(owner, 'child', null, () => ({}));
  joinInstancePass(child.scope, token);
  const grand = retainChildInstance(child.scope, 'grand', null, () => ({}));
  const created = retainChildInstance(child.scope, 'grand-created', null, () => ({}));
  abortInstancePass(owner);

  // Pre-existing entries survive with their setup records; the entry created by
  // the aborted attempt is evicted, and the child pass is closed (no sweep).
  expect(child.scope).toBe(first.child.scope);
  expect(grand.scope).toBe(first.grand.scope);
  expect(child.scope.disposed).toBe(false);
  expect(grand.scope.disposed).toBe(false);
  expect(created.scope.disposed).toBe(true);
  expect(thrownBy(() => endInstancePass(owner))).toBeDefined();
  owner.dispose();
});

test('transaction: the joined child pass sweeps its own unreached grandchild on root commit', () => {
  const owner = new LifetimeScope();
  const first = committedChain(owner);
  endInstancePass(owner);

  const token = beginInstancePass(owner);
  const child = retainChildInstance(owner, 'child', null, () => ({}));
  joinInstancePass(child.scope, token);
  // The grandchild is structurally absent this attempt: not retained.
  endInstancePass(owner);

  // The child survives, its own pass swept the grandchild (commit, not abort).
  expect(child.scope.disposed).toBe(false);
  expect(first.grand.scope.disposed).toBe(true);
  expect(first.counts().grandCleanups).toBe(1);
  owner.dispose();
});

test('transaction: a joined pass cannot be ended/aborted by the child, and a closed token is refused', () => {
  const owner = new LifetimeScope();
  const token = beginInstancePass(owner);
  const child = retainChildInstance(owner, 'child', null, () => ({}));
  joinInstancePass(child.scope, token);

  expect(codedFailure(() => endInstancePass(child.scope)).code).toBe(INSTANCE_LEDGER_STATE);
  expect(codedFailure(() => abortInstancePass(child.scope)).code).toBe(INSTANCE_LEDGER_STATE);
  expect(codedFailure(() => beginInstancePass(child.scope)).code).toBe(INSTANCE_LEDGER_STATE);
  endInstancePass(owner);

  // The transaction is closed: a delayed child body must not open a pass.
  expect(codedFailure(() => joinInstancePass(child.scope, token)).code).toBe(INSTANCE_LEDGER_STATE);
  owner.dispose();
});

test('transaction: owner teardown closes the open joined pass and releases the whole subtree', () => {
  const owner = new LifetimeScope();
  const chain = committedChain(owner); // not committed: the transaction is open
  releaseRetainedChildren(owner);

  expect(chain.child.scope.disposed).toBe(true);
  expect(chain.grand.scope.disposed).toBe(true);
  expect(chain.counts().grandCleanups).toBe(1);
  // Idempotent, and the child ledger is gone with the subtree.
  releaseRetainedChildren(owner);
  expect(chain.counts().grandCleanups).toBe(1);
  expect(
    codedFailure(() => retainChildInstance(chain.child.scope, 'late', null, () => ({}))).code,
  ).toBe(KernelErrorCode.DISPOSED);
  owner.dispose();
});
