/**
 * Private instance ledger — retention and release.
 *
 * reuse-or-create, retained-undefined values, setup failure, explicit release, dispose modes, owner/site isolation, pass commit/abort, staged rebinding and the structural release surface.
 *
 * Split from `instance-ledger.test.ts` (1196 lines) by the Alpha18 size pass;
 * the test bodies are verbatim. The probes exercise the runtime primitive
 * directly against REAL `LifetimeScope` owners and REAL registered cleanups —
 * no mocks, no skips, no generated code. See `instance-ledger-testlib.ts` for
 * the shared fixtures.
 */
import { expect, test } from 'vitest';
import { KernelErrorCode } from '@openelement/protocol/errors';
import { LifetimeScope, parentScopeOf } from '../../src/internal/compiled/lifetime-scope.ts';
import {
  abortInstancePass,
  beginInstancePass,
  endInstancePass,
} from '../../src/internal/compiled/runtime/instance-ledger-passes.ts';
import {
  INSTANCE_LEDGER_DUPLICATE,
  INSTANCE_LEDGER_STATE,
} from '../../src/internal/compiled/runtime/instance-ledger-core.ts';
import {
  releaseChildInstance,
  releaseUnderStructuralScope,
  retainChildInstance,
} from '../../src/internal/compiled/runtime/instance-ledger-retention.ts';
import { thrownBy, codedFailure } from './instance-ledger-testlib.ts';

test('retain is reuse-or-create: setup runs once and the scope is the owner child', () => {
  const owner = new LifetimeScope();
  const structural = owner.child();
  const cleanups: string[] = [];
  let setups = 0;
  const seen: LifetimeScope[] = [];

  const first = retainChildInstance(owner, 'fixtures/Child.tsx:10:42', structural, (scope) => {
    setups += 1;
    seen.push(scope);
    scope.add(() => cleanups.push('resource'));
    return { label: 'first' };
  });
  const second = retainChildInstance(owner, 'fixtures/Child.tsx:10:42', structural, () => {
    setups += 1;
    return { label: 'second' };
  });

  expect(setups).toBe(1);
  expect(second).toBe(first);
  expect(second.scope).toBe(first.scope);
  expect(second.record).toBe(first.record);
  expect(first.record.label).toBe('first');
  expect(seen).toEqual([first.scope]);
  expect(parentScopeOf(first.scope)).toBe(owner);

  owner.dispose();
  expect(first.scope.disposed).toBe(true);
  expect(cleanups).toEqual(['resource']);
});

test('a retained undefined record is a value: the entry is reused, not re-evaluated', () => {
  const owner = new LifetimeScope();
  let setups = 0;
  const first = retainChildInstance<undefined>(owner, 'site', null, () => {
    setups += 1;
    return undefined;
  });
  const second = retainChildInstance<undefined>(owner, 'site', null, () => {
    setups += 1;
    return undefined;
  });

  expect(second).toBe(first);
  expect(second.record).toBeUndefined();
  expect(setups).toBe(1);
  owner.dispose();
});

test('setup failure disposes its scope, attempts every cleanup, and rethrows the original error', () => {
  const owner = new LifetimeScope();
  const ran: string[] = [];
  const setupBoom = new Error('setup boom');
  const cleanupBoom = new Error('cleanup boom');

  const thrown = thrownBy(() =>
    retainChildInstance(owner, 'site', null, (scope) => {
      scope.add(() => ran.push('first'));
      scope.add(() => {
        ran.push('second');
        throw cleanupBoom;
      });
      throw setupBoom;
    }),
  );

  expect(thrown).toBe(setupBoom);
  // LIFO disposal attempted every cleanup even though one threw.
  expect(ran).toEqual(['second', 'first']);

  let retried = 0;
  const entry = retainChildInstance(owner, 'site', null, (scope) => {
    scope.add(() => retried++);
    return { ok: true };
  });
  expect(retried).toBe(0);
  expect(entry.record.ok).toBe(true);
  owner.dispose();
  expect(retried).toBe(1);
});

test('explicit release is idempotent, disposes plain, and never runs a range cleanup', () => {
  const owner = new LifetimeScope();
  let resources = 0;
  let ranges = 0;
  const entry = retainChildInstance(owner, 'site', null, (scope) => {
    scope.add(() => resources++);
    scope.addRangeCleanup(() => ranges++);
    return {};
  });

  releaseChildInstance(owner, 'site');
  expect(entry.scope.disposed).toBe(true);
  expect(resources).toBe(1);
  // Plain disposal: eviction never asks for the region-removal mode.
  expect(ranges).toBe(0);

  releaseChildInstance(owner, 'site');
  releaseChildInstance(owner, 'unknown-site');
  expect(resources).toBe(1);
  expect(ranges).toBe(0);
  owner.dispose();
});

test('release propagates the first cleanup error after attempting all and stays evicted', () => {
  const owner = new LifetimeScope();
  const ran: string[] = [];
  const cleanupBoom = new Error('cleanup boom');
  const entry = retainChildInstance(owner, 'site', null, (scope) => {
    scope.add(() => ran.push('first'));
    scope.add(() => {
      ran.push('second');
      throw cleanupBoom;
    });
    return {};
  });

  expect(thrownBy(() => releaseChildInstance(owner, 'site'))).toBe(cleanupBoom);
  expect(ran).toEqual(['second', 'first']);
  expect(entry.scope.disposed).toBe(true);

  // Bookkeeping was deleted before disposal: a second release is a no-op.
  releaseChildInstance(owner, 'site');
  expect(ran).toEqual(['second', 'first']);
  owner.dispose();
});

test('dispose mode is not a retention signal: structural disposal never evicts', () => {
  const owner = new LifetimeScope();
  const structural = owner.child();
  let setups = 0;
  let resources = 0;
  const entry = retainChildInstance(owner, 'site', structural, (scope) => {
    setups += 1;
    scope.add(() => resources++);
    return { n: 1 };
  });

  // Detach-mode disposal of the structural region is NOT a logical release.
  structural.dispose(true);
  expect(entry.scope.disposed).toBe(false);
  expect(resources).toBe(0);
  expect(retainChildInstance(owner, 'site', structural, () => ({ n: 2 }))).toBe(entry);
  expect(setups).toBe(1);

  // Plain-mode disposal is likewise not a release; explicit release still works
  // after the structural scope is gone.
  const plainStructural = owner.child();
  const second = retainChildInstance(owner, 'second', plainStructural, () => ({ n: 3 }));
  plainStructural.dispose(false);
  expect(second.scope.disposed).toBe(false);
  releaseUnderStructuralScope(plainStructural);
  expect(second.scope.disposed).toBe(true);
  releaseUnderStructuralScope(plainStructural);
  expect(second.scope.disposed).toBe(true);

  owner.dispose();
  expect(entry.scope.disposed).toBe(true);
});

test('owner and site keyspaces are isolated', () => {
  const ownerA = new LifetimeScope();
  const ownerB = new LifetimeScope();
  const structural = new LifetimeScope();

  const a = retainChildInstance(ownerA, 'same-site', structural, () => ({ owner: 'a' }));
  const b = retainChildInstance(ownerB, 'same-site', structural, () => ({ owner: 'b' }));
  expect(a).not.toBe(b);
  expect(a.scope).not.toBe(b.scope);
  expect(a.record.owner).toBe('a');
  expect(b.record.owner).toBe('b');

  releaseChildInstance(ownerA, 'same-site');
  expect(a.scope.disposed).toBe(true);
  expect(b.scope.disposed).toBe(false);

  const otherSite = retainChildInstance(ownerB, 'other-site', structural, () => ({ owner: 'b2' }));
  expect(otherSite).not.toBe(b);
  releaseChildInstance(ownerB, 'same-site');
  expect(otherSite.scope.disposed).toBe(false);

  ownerA.dispose();
  ownerB.dispose();
  expect(otherSite.scope.disposed).toBe(true);
});

test('passes are per owner: aborting one owner leaves the other owner untouched', () => {
  const ownerA = new LifetimeScope();
  const ownerB = new LifetimeScope();
  beginInstancePass(ownerA);
  beginInstancePass(ownerB);
  const a = retainChildInstance(ownerA, 'site', null, () => ({}));
  const b = retainChildInstance(ownerB, 'site', null, () => ({}));

  abortInstancePass(ownerA);
  expect(a.scope.disposed).toBe(true);
  expect(b.scope.disposed).toBe(false);

  endInstancePass(ownerB);
  expect(b.scope.disposed).toBe(false);
  ownerB.dispose();
});

test('pass commit keeps marked sites and sweeps the structurally absent ones', () => {
  const owner = new LifetimeScope();
  const structural = owner.child();
  let retainedCleanups = 0;
  let absentCleanups = 0;

  beginInstancePass(owner);
  const absent = retainChildInstance(owner, 'absent', structural, (scope) => {
    scope.add(() => absentCleanups++);
    return {};
  });
  const retained = retainChildInstance(owner, 'retained', structural, (scope) => {
    scope.add(() => retainedCleanups++);
    return {};
  });
  endInstancePass(owner);
  expect(absent.scope.disposed).toBe(false);
  expect(retained.scope.disposed).toBe(false);

  beginInstancePass(owner);
  const same = retainChildInstance(owner, 'retained', structural, () => {
    throw new Error('the committed entry must not be re-evaluated');
  });
  endInstancePass(owner);

  expect(same).toBe(retained);
  expect(retained.scope.disposed).toBe(false);
  expect(retainedCleanups).toBe(0);
  expect(absent.scope.disposed).toBe(true);
  expect(absentCleanups).toBe(1);

  owner.dispose();
  expect(retainedCleanups).toBe(1);
});

test('abort keeps pre-existing entries and evicts only the ones created in the failed pass', () => {
  const owner = new LifetimeScope();
  const structural = owner.child();
  let committedCleanups = 0;
  let setupCount = 0;
  let uncommittedCleanups = 0;

  beginInstancePass(owner);
  const committed = retainChildInstance(owner, 'committed', structural, (scope) => {
    setupCount += 1;
    scope.add(() => committedCleanups++);
    return { value: 1 };
  });
  endInstancePass(owner);

  beginInstancePass(owner);
  const uncommitted = retainChildInstance(owner, 'uncommitted', structural, (scope) => {
    setupCount += 1;
    scope.add(() => uncommittedCleanups++);
    return { value: 2 };
  });
  const reused = retainChildInstance(owner, 'committed', structural, () => {
    throw new Error('a pre-existing entry is never re-evaluated');
  });
  abortInstancePass(owner);

  expect(reused).toBe(committed);
  expect(committed.scope.disposed).toBe(false);
  expect(committedCleanups).toBe(0);
  expect(uncommitted.scope.disposed).toBe(true);
  expect(uncommittedCleanups).toBe(1);
  expect(setupCount).toBe(2);

  // The retry commits exactly once: the pre-existing entry is reused and the
  // rolled-back site runs setup for the first time on the committed attempt.
  beginInstancePass(owner);
  const retried = retainChildInstance(owner, 'uncommitted', structural, () => {
    setupCount += 1;
    return { value: 3 };
  });
  expect(retainChildInstance(owner, 'committed', structural, () => ({}))).toBe(committed);
  endInstancePass(owner);

  expect(setupCount).toBe(3);
  expect(retried).not.toBe(uncommitted);
  expect(retried.record.value).toBe(3);
  expect(retried.scope.disposed).toBe(false);

  owner.dispose();
  expect(committedCleanups).toBe(1);
  expect(uncommittedCleanups).toBe(1);
});

test('abort drops rollback cleanup errors and is a no-op with no open pass', () => {
  const owner = new LifetimeScope();
  const cleanupBoom = new Error('rollback cleanup boom');
  abortInstancePass(owner);

  beginInstancePass(owner);
  retainChildInstance(owner, 'site', null, (scope) => {
    scope.add(() => {
      throw cleanupBoom;
    });
    return {};
  });
  // The caller is rethrowing the pass failure; abort must not replace it.
  abortInstancePass(owner);
  abortInstancePass(owner);
  owner.dispose();
});

test('pass bracket violations are coded and leave the ledger usable', () => {
  const owner = new LifetimeScope();

  beginInstancePass(owner);
  const doubleBegin = codedFailure(() => beginInstancePass(owner));
  expect(doubleBegin.code).toBe(INSTANCE_LEDGER_STATE);

  // The first pass is still open and usable after the refused second begin.
  const entry = retainChildInstance(owner, 'site', null, () => ({}));
  endInstancePass(owner);
  expect(entry.scope.disposed).toBe(false);

  const endWithoutPass = codedFailure(() => endInstancePass(owner));
  expect(endWithoutPass.code).toBe(INSTANCE_LEDGER_STATE);

  beginInstancePass(owner);
  endInstancePass(owner);
  owner.dispose();
});

test('the same site retained twice in one pass is a coded failure and aborts with the pass', () => {
  const owner = new LifetimeScope();
  let cleanups = 0;
  beginInstancePass(owner);
  const entry = retainChildInstance(owner, 'fixtures/Child.tsx:7:9', null, (scope) => {
    scope.add(() => cleanups++);
    return {};
  });

  const duplicate = codedFailure(() =>
    retainChildInstance(owner, 'fixtures/Child.tsx:7:9', null, () => {
      throw new Error('must not be evaluated');
    }),
  );
  expect(duplicate.code).toBe(INSTANCE_LEDGER_DUPLICATE);
  expect(duplicate.message).toContain('fixtures/Child.tsx:7:9');

  abortInstancePass(owner);
  expect(entry.scope.disposed).toBe(true);
  expect(cleanups).toBe(1);
  owner.dispose();
});

test('staged structural rebinding commits: release bookkeeping follows the latest pass', () => {
  const owner = new LifetimeScope();
  const mountStructural = owner.child();
  const entry = retainChildInstance(owner, 'site', mountStructural, () => ({ n: 1 }));

  const claimStructural = owner.child();
  beginInstancePass(owner);
  expect(retainChildInstance(owner, 'site', claimStructural, () => ({ n: 2 }))).toBe(entry);
  endInstancePass(owner);

  // The previous mount index is retracted by the commit; the claim index owns it.
  releaseUnderStructuralScope(mountStructural);
  expect(entry.scope.disposed).toBe(false);
  releaseUnderStructuralScope(claimStructural);
  expect(entry.scope.disposed).toBe(true);
  owner.dispose();
});

test('staged structural rebinding is discarded by abort: the previous index survives', () => {
  const owner = new LifetimeScope();
  const mountStructural = owner.child();
  const entry = retainChildInstance(owner, 'site', mountStructural, () => ({ n: 1 }));

  const claimStructural = owner.child();
  beginInstancePass(owner);
  retainChildInstance(owner, 'site', claimStructural, () => ({ n: 2 }));
  abortInstancePass(owner);

  // Abort never re-points release bookkeeping at the rolled-back connection.
  releaseUnderStructuralScope(claimStructural);
  expect(entry.scope.disposed).toBe(false);
  releaseUnderStructuralScope(mountStructural);
  expect(entry.scope.disposed).toBe(true);
  owner.dispose();
});

test('abort keeps the last committed index instead of reverting to an older one', () => {
  const owner = new LifetimeScope();
  const firstStructural = owner.child();
  const entry = retainChildInstance(owner, 'site', firstStructural, () => ({}));

  const committedStructural = owner.child();
  beginInstancePass(owner);
  retainChildInstance(owner, 'site', committedStructural, () => ({}));
  endInstancePass(owner);

  const abortedStructural = owner.child();
  beginInstancePass(owner);
  retainChildInstance(owner, 'site', abortedStructural, () => ({}));
  abortInstancePass(owner);

  releaseUnderStructuralScope(firstStructural);
  releaseUnderStructuralScope(abortedStructural);
  expect(entry.scope.disposed).toBe(false);
  releaseUnderStructuralScope(committedStructural);
  expect(entry.scope.disposed).toBe(true);
  owner.dispose();
});

test('rebinding outside a pass applies immediately', () => {
  const owner = new LifetimeScope();
  const first = owner.child();
  const second = owner.child();
  const entry = retainChildInstance(owner, 'site', first, () => ({}));
  retainChildInstance(owner, 'site', second, () => ({}));

  releaseUnderStructuralScope(first);
  expect(entry.scope.disposed).toBe(false);
  releaseUnderStructuralScope(second);
  expect(entry.scope.disposed).toBe(true);
  owner.dispose();
});

test('retain refuses a disposed owner, and release still cleans its bookkeeping', () => {
  const owner = new LifetimeScope();
  const structural = owner.child();
  let cleanups = 0;
  const entry = retainChildInstance(owner, 'site', structural, (scope) => {
    scope.add(() => cleanups++);
    return {};
  });

  owner.dispose();
  expect(entry.scope.disposed).toBe(true);
  expect(cleanups).toBe(1);

  const refused = codedFailure(() =>
    retainChildInstance(owner, 'site', structural, () => {
      throw new Error('must not be evaluated');
    }),
  );
  expect(refused.code).toBe(KernelErrorCode.DISPOSED);
  expect(cleanups).toBe(1);

  releaseChildInstance(owner, 'site');
  releaseChildInstance(owner, 'site');
  releaseUnderStructuralScope(structural);
  expect(cleanups).toBe(1);
});

test('an independently disposed retained scope is never reused, and a stale index cannot evict a newer entry', () => {
  const owner = new LifetimeScope();
  const structuralA = owner.child();
  const structuralB = owner.child();
  let setups = 0;

  const stale = retainChildInstance(owner, 'site', structuralA, () => {
    setups += 1;
    return { n: 1 };
  });
  stale.scope.dispose(true);
  expect(stale.scope.disposed).toBe(true);

  const refused = codedFailure(() =>
    retainChildInstance(owner, 'site', structuralB, () => {
      setups += 1;
      return { n: 2 };
    }),
  );
  expect(refused.code).toBe(KernelErrorCode.DISPOSED);
  expect(setups).toBe(1);

  // Explicit release is the recovery channel: it removes the stale entry's
  // bookkeeping (including its index membership) before the site is retained again.
  releaseChildInstance(owner, 'site');
  const fresh = retainChildInstance(owner, 'site', structuralB, () => {
    setups += 1;
    return { n: 3 };
  });
  expect(fresh).not.toBe(stale);
  expect(setups).toBe(2);

  // A stale index entry would delete/dispose this fresh entry by site key.
  releaseUnderStructuralScope(structuralA);
  expect(fresh.scope.disposed).toBe(false);
  releaseUnderStructuralScope(structuralB);
  expect(fresh.scope.disposed).toBe(true);
  owner.dispose();
});

test('releaseUnderStructuralScope releases the whole exact scope, all cleanups, first error', () => {
  const owner = new LifetimeScope();
  const structural = owner.child();
  const other = owner.child();
  const cleanupBoom = new Error('cleanup boom');
  let aRan = 0;
  let bRan = 0;

  const a = retainChildInstance(owner, 'a', structural, (scope) => {
    scope.add(() => {
      aRan += 1;
      throw cleanupBoom;
    });
    return {};
  });
  const b = retainChildInstance(owner, 'b', structural, (scope) => {
    scope.add(() => bRan++);
    return {};
  });
  const c = retainChildInstance(owner, 'c', other, () => ({}));
  const d = retainChildInstance(owner, 'd', null, () => ({}));

  expect(thrownBy(() => releaseUnderStructuralScope(structural))).toBe(cleanupBoom);
  expect(aRan).toBe(1);
  expect(bRan).toBe(1);
  expect(a.scope.disposed).toBe(true);
  expect(b.scope.disposed).toBe(true);
  expect(c.scope.disposed).toBe(false);
  expect(d.scope.disposed).toBe(false);

  // Idempotent: the set was removed before disposal, so no cleanup runs twice.
  releaseUnderStructuralScope(structural);
  expect(aRan).toBe(1);
  expect(bRan).toBe(1);

  releaseUnderStructuralScope(other);
  expect(c.scope.disposed).toBe(true);
  expect(d.scope.disposed).toBe(false);

  owner.dispose();
  expect(d.scope.disposed).toBe(true);
});
