/**
 * Private instance ledger — teardown guards and pass brackets.
 *
 * nested ledgers and teardown cascades, end-sweep errors, same-site setup re-entry, abort-cleanup refusals, release-during-pass and releaseRetainedChildren.
 *
 * Split from `instance-ledger.test.ts` (1196 lines) by the Alpha18 size pass;
 * the test bodies are verbatim. The probes exercise the runtime primitive
 * directly against REAL `LifetimeScope` owners and REAL registered cleanups —
 * no mocks, no skips, no generated code. See `instance-ledger-testlib.ts` for
 * the shared fixtures.
 */
import { expect, test } from 'vitest';
import { KernelErrorCode, OpenElementError } from '@openelement/protocol/errors';
import { LifetimeScope } from '../../src/internal/compiled/lifetime-scope.ts';
import {
  abortInstancePass,
  beginInstancePass,
  endInstancePass,
} from '../../src/internal/compiled/runtime/instance-ledger-passes.ts';
import {
  INSTANCE_LEDGER_REENTRANT,
  INSTANCE_LEDGER_ROLLBACK,
  INSTANCE_LEDGER_STATE,
} from '../../src/internal/compiled/runtime/instance-ledger-core.ts';
import {
  releaseChildInstance,
  releaseRetainedChildren,
  releaseUnderStructuralScope,
  retainChildInstance,
} from '../../src/internal/compiled/runtime/instance-ledger-retention.ts';
import { thrownBy, codedFailure } from './instance-ledger-testlib.ts';

test('nested ledgers: a retained child owns its ledger and teardown cascades resources', () => {
  const owner = new LifetimeScope();
  let childCleanups = 0;
  let grandchildCleanups = 0;

  beginInstancePass(owner);
  const child = retainChildInstance(owner, 'child', null, (scope) => {
    scope.add(() => childCleanups++);
    return { depth: 1 };
  });

  // The child body brackets its OWN pass on its own retained scope.
  beginInstancePass(child.scope);
  const grandchild = retainChildInstance(child.scope, 'grandchild', null, (scope) => {
    scope.add(() => grandchildCleanups++);
    return { depth: 2 };
  });
  endInstancePass(child.scope);
  expect(grandchild.scope.disposed).toBe(false);

  // The parent abort evicts the child entry and, through the recursive
  // release, the child's own ledger — so the grandchild's cleanups run exactly
  // once instead of waiting for a GC/cascade accident.
  abortInstancePass(owner);
  expect(child.scope.disposed).toBe(true);
  expect(childCleanups).toBe(1);
  expect(grandchild.scope.disposed).toBe(true);
  expect(grandchildCleanups).toBe(1);

  // The retained scope of a torn-down owner is never reused as an owner.
  const refused = codedFailure(() =>
    retainChildInstance(child.scope, 'grandchild', null, () => {
      throw new Error('must not be evaluated');
    }),
  );
  expect(refused.code).toBe(KernelErrorCode.DISPOSED);
  owner.dispose();
});

test('end sweep surfaces the first cleanup error after every swept scope was disposed', () => {
  const owner = new LifetimeScope();
  const cleanupBoom = new Error('sweep cleanup boom');
  let secondSwept = false;

  beginInstancePass(owner);
  const first = retainChildInstance(owner, 'first', null, (scope) => {
    scope.add(() => {
      throw cleanupBoom;
    });
    return {};
  });
  const second = retainChildInstance(owner, 'second', null, (scope) => {
    scope.add(() => {
      secondSwept = true;
    });
    return {};
  });
  endInstancePass(owner);

  beginInstancePass(owner);
  expect(thrownBy(() => endInstancePass(owner))).toBe(cleanupBoom);
  expect(first.scope.disposed).toBe(true);
  expect(second.scope.disposed).toBe(true);
  expect(secondSwept).toBe(true);

  // The pass state was closed before the sweep, so the ledger stays usable.
  beginInstancePass(owner);
  endInstancePass(owner);
  owner.dispose();
});

test('same-site setup re-entry is refused and leaves no orphan entry', () => {
  const owner = new LifetimeScope();
  let setups = 0;
  let innerSetups = 0;
  let innerFailure: unknown;

  const outer = retainChildInstance(owner, 'site', null, () => {
    setups += 1;
    innerFailure = codedFailure(() =>
      retainChildInstance(owner, 'site', null, () => {
        innerSetups += 1;
        return {};
      }),
    );
    return { which: 'outer' };
  });

  expect(setups).toBe(1);
  expect(innerSetups).toBe(0);
  expect(innerFailure).toBeInstanceOf(OpenElementError);
  expect((innerFailure as OpenElementError).code).toBe(INSTANCE_LEDGER_REENTRANT);
  expect(outer.record.which).toBe('outer');

  // Exactly one entry exists: one release disposes it, and a later retain is fresh.
  releaseChildInstance(owner, 'site');
  expect(outer.scope.disposed).toBe(true);
  const fresh = retainChildInstance(owner, 'site', null, () => {
    setups += 1;
    return { which: 'fresh' };
  });
  expect(fresh).not.toBe(outer);
  expect(setups).toBe(2);
  owner.dispose();
});

test('a setup that disposes its retained scope is refused and stores no entry', () => {
  const owner = new LifetimeScope();
  let setups = 0;
  let cleanups = 0;

  const refused = codedFailure(() =>
    retainChildInstance(owner, 'site', null, (scope) => {
      setups += 1;
      scope.add(() => cleanups++);
      scope.dispose(true);
      return { n: 1 };
    }),
  );
  expect(refused.code).toBe(KernelErrorCode.DISPOSED);
  expect(setups).toBe(1);
  expect(cleanups).toBe(1);

  // No entry was stored: the retry runs setup on a fresh, live scope.
  const fresh = retainChildInstance(owner, 'site', null, () => {
    setups += 1;
    return { n: 2 };
  });
  expect(setups).toBe(2);
  expect(fresh.record.n).toBe(2);
  expect(fresh.scope.disposed).toBe(false);
  owner.dispose();
});

test('a setup that disposes its owner is refused and runs each cleanup exactly once', () => {
  const owner = new LifetimeScope();
  let cleanups = 0;
  let setups = 0;

  const refused = codedFailure(() =>
    retainChildInstance(owner, 'site', null, (scope) => {
      setups += 1;
      scope.add(() => cleanups++);
      owner.dispose();
      return {};
    }),
  );
  expect(refused.code).toBe(KernelErrorCode.DISPOSED);
  expect(owner.disposed).toBe(true);
  expect(setups).toBe(1);
  // The cascade ran the cleanup; the refusal's own rollback must not run it again.
  expect(cleanups).toBe(1);
  owner.dispose();
});

test('a retain from an abort cleanup is refused, leaves no survivor, and never masks the pass error', () => {
  const owner = new LifetimeScope();
  const passError = new Error('pass failed');
  let rollbackCode: string | undefined;
  let reopenCode: string | undefined;
  let orphanSetups = 0;

  beginInstancePass(owner);
  const victim = retainChildInstance(owner, 'victim', null, (scope) => {
    scope.add(() => {
      rollbackCode = codedFailure(() =>
        retainChildInstance(owner, 'orphan', null, () => {
          orphanSetups += 1;
          return {};
        }),
      ).code;
      // A cleanup also must not smuggle a fresh pass bracket through the abort.
      reopenCode = codedFailure(() => beginInstancePass(owner)).code;
    });
    return {};
  });

  let caught: unknown;
  try {
    throw passError;
  } catch (error) {
    caught = error;
    abortInstancePass(owner);
  }

  expect(caught).toBe(passError);
  expect(rollbackCode).toBe(INSTANCE_LEDGER_ROLLBACK);
  expect(reopenCode).toBe(INSTANCE_LEDGER_STATE);
  expect(orphanSetups).toBe(0);
  expect(victim.scope.disposed).toBe(true);

  // No leaked survivor: the site runs setup for the first time after the abort.
  const survivor = retainChildInstance(owner, 'orphan', null, () => {
    orphanSetups += 1;
    return {};
  });
  expect(orphanSetups).toBe(1);
  expect(survivor.scope.disposed).toBe(false);
  owner.dispose();
});

test('release during an open pass evicts immediately and the commit cannot resurrect it', () => {
  const owner = new LifetimeScope();
  let setups = 0;
  let cleanups = 0;

  beginInstancePass(owner);
  const entry = retainChildInstance(owner, 'site', null, (scope) => {
    setups += 1;
    scope.add(() => cleanups++);
    return {};
  });
  releaseChildInstance(owner, 'site');
  expect(entry.scope.disposed).toBe(true);
  expect(cleanups).toBe(1);

  // A released site is absent, not stale: the same pass may retain it fresh.
  const fresh = retainChildInstance(owner, 'site', null, () => {
    setups += 1;
    return {};
  });
  expect(fresh).not.toBe(entry);
  endInstancePass(owner);
  expect(fresh.scope.disposed).toBe(false);
  expect(cleanups).toBe(1);
  owner.dispose();
});

test('a site released during an open pass stays gone when that pass aborts', () => {
  const owner = new LifetimeScope();
  let releasedCleanups = 0;
  let createdCleanups = 0;

  beginInstancePass(owner);
  const released = retainChildInstance(owner, 'released', null, (scope) => {
    scope.add(() => releasedCleanups++);
    return {};
  });
  releaseChildInstance(owner, 'released');
  const created = retainChildInstance(owner, 'created', null, (scope) => {
    scope.add(() => createdCleanups++);
    return {};
  });

  abortInstancePass(owner);
  expect(released.scope.disposed).toBe(true);
  expect(releasedCleanups).toBe(1);
  expect(created.scope.disposed).toBe(true);
  expect(createdCleanups).toBe(1);

  // Nothing survived: both sites run setup fresh afterwards.
  let setups = 0;
  retainChildInstance(owner, 'released', null, () => {
    setups += 1;
    return {};
  });
  retainChildInstance(owner, 'created', null, () => {
    setups += 1;
    return {};
  });
  expect(setups).toBe(2);
  owner.dispose();
});

test('release during an open pass drops the staged rebinding before commit', () => {
  const owner = new LifetimeScope();
  const mountStructural = owner.child();
  const claimStructural = owner.child();
  const entry = retainChildInstance(owner, 'site', mountStructural, () => ({}));

  beginInstancePass(owner);
  retainChildInstance(owner, 'site', claimStructural, () => {
    throw new Error('a pre-existing entry is never re-evaluated');
  });
  releaseChildInstance(owner, 'site');
  endInstancePass(owner);

  expect(entry.scope.disposed).toBe(true);
  // Neither the old nor the staged index may evict a later entry by site key.
  const fresh = retainChildInstance(owner, 'site', claimStructural, () => ({}));
  releaseUnderStructuralScope(mountStructural);
  expect(fresh.scope.disposed).toBe(false);
  releaseUnderStructuralScope(claimStructural);
  expect(fresh.scope.disposed).toBe(true);
  owner.dispose();
});

test('releaseUnderStructuralScope during an open pass evicts its current-pass entries', () => {
  const owner = new LifetimeScope();
  const structural = owner.child();
  let aRan = 0;
  let bRan = 0;

  beginInstancePass(owner);
  const a = retainChildInstance(owner, 'a', structural, (scope) => {
    scope.add(() => aRan++);
    return {};
  });
  const b = retainChildInstance(owner, 'b', structural, (scope) => {
    scope.add(() => bRan++);
    return {};
  });

  releaseUnderStructuralScope(structural);
  expect(a.scope.disposed).toBe(true);
  expect(b.scope.disposed).toBe(true);
  expect(aRan).toBe(1);
  expect(bRan).toBe(1);

  // Commit sees no entries; the stale marks cannot resurrect anything.
  endInstancePass(owner);
  owner.dispose();
});

// ─── T6: owner-teardown release (`releaseRetainedChildren`) ────────────────

test('releaseRetainedChildren releases every retained entry, deindexes and is idempotent', () => {
  const owner = new LifetimeScope();
  const structuralA = owner.child();
  const structuralB = owner.child();
  const cleanups: string[] = [];

  const a = retainChildInstance(owner, 'a', structuralA, (scope) => {
    scope.add(() => cleanups.push('a'));
    return {};
  });
  const b = retainChildInstance(owner, 'b', structuralA, (scope) => {
    scope.add(() => cleanups.push('b'));
    return {};
  });
  const c = retainChildInstance(owner, 'c', structuralB, (scope) => {
    scope.add(() => cleanups.push('c'));
    return {};
  });
  // An entry whose setup record legitimately is `undefined` must be released too.
  const d = retainChildInstance<undefined>(owner, 'd', null, () => undefined);

  releaseRetainedChildren(owner);
  expect([a.scope.disposed, b.scope.disposed, c.scope.disposed, d.scope.disposed]).toEqual([
    true,
    true,
    true,
    true,
  ]);
  expect(cleanups.sort()).toEqual(['a', 'b', 'c']);

  // Idempotent: a second call releases nothing and runs no cleanup again.
  releaseRetainedChildren(owner);
  expect(cleanups.length).toBe(3);

  // Every later release path is a no-op (bookkeeping is gone, no re-dispose).
  releaseChildInstance(owner, 'a');
  releaseChildInstance(owner, 'b');
  releaseUnderStructuralScope(structuralA);
  releaseUnderStructuralScope(structuralB);
  expect(cleanups.length).toBe(3);

  // The owner itself still disposes cleanly; the already-released children do
  // not re-run their cleanups through the cascade.
  owner.dispose();
  expect(cleanups.length).toBe(3);
  expect(structuralA.disposed).toBe(true);
  expect(structuralB.disposed).toBe(true);
});

test('releaseRetainedChildren discards an open pass: abort is a no-op afterwards', () => {
  const owner = new LifetimeScope();

  beginInstancePass(owner);
  const created = retainChildInstance(owner, 'in-pass', null, () => ({}));
  releaseRetainedChildren(owner);
  expect(created.scope.disposed).toBe(true);

  // The pass state went with the ledger: abort has nothing to abort.
  abortInstancePass(owner);

  // A later, fresh pass is a new ledger epoch on the still-live owner: it
  // cannot resurrect the released entry (setup runs again, new scope).
  let setups = 0;
  beginInstancePass(owner);
  const fresh = retainChildInstance(owner, 'in-pass', null, () => {
    setups += 1;
    return {};
  });
  endInstancePass(owner);
  expect(setups).toBe(1);
  expect(fresh).not.toBe(created);
  expect(fresh.scope.disposed).toBe(false);
  owner.dispose();
});

test('releaseRetainedChildren attempts every cleanup and surfaces the first failure once', () => {
  const owner = new LifetimeScope();
  const attempted: string[] = [];
  const first = new Error('first retained cleanup failed');

  const a = retainChildInstance(owner, 'a', null, (scope) => {
    scope.add(() => {
      attempted.push('a');
      throw first;
    });
    return {};
  });
  const b = retainChildInstance(owner, 'b', null, (scope) => {
    scope.add(() => attempted.push('b'));
    return {};
  });

  expect(thrownBy(() => releaseRetainedChildren(owner))).toBe(first);
  // Both cleanups ran despite the first throw, both scopes are disposed, and
  // the ledger was already dropped before the disposals (second call is silent).
  expect(attempted).toEqual(['a', 'b']);
  expect(a.scope.disposed).toBe(true);
  expect(b.scope.disposed).toBe(true);
  expect(() => releaseRetainedChildren(owner)).not.toThrow();
  owner.dispose();
});

test('releaseRetainedChildren clears a stale structural index before disposal', () => {
  const owner = new LifetimeScope();
  const structural = owner.child();
  const entry = retainChildInstance(owner, 'site', structural, (scope) => {
    scope.add(() => {
      // A cleanup re-entering the structural release while the owner release is
      // running must observe no entry and must not double-dispose anything.
      releaseUnderStructuralScope(structural);
    });
    return {};
  });

  releaseRetainedChildren(owner);
  expect(entry.scope.disposed).toBe(true);
  // A second structural release sees an empty index (the entry was deindexed
  // before its scope was disposed).
  releaseUnderStructuralScope(structural);
  owner.dispose();
});

test('releaseRetainedChildren then a disposed owner keeps retention failing closed', () => {
  const owner = new LifetimeScope();
  retainChildInstance(owner, 'site', null, () => ({}));
  releaseRetainedChildren(owner);
  owner.dispose();

  const refused = codedFailure(() =>
    retainChildInstance(owner, 'site', null, () => {
      throw new Error('setup must never run on a disposed owner');
    }),
  );
  expect(refused.code).toBe(KernelErrorCode.DISPOSED);
});
