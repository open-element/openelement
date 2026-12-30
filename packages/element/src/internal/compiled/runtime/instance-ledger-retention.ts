/**
 * The instance ledger's retention API: retain a hostless child's logical
 * instance and setup record across mount/claim, and release retained children
 * explicitly, per structural region, or for a whole owner. Also owns the
 * entry eviction used by both retention and the pass bracket.
 */
import { CLAIM_REHEARSAL_PROPERTY } from '@openelement/protocol/part-program';
import { LifetimeScope } from '../lifetime-scope.ts';
import {
  type CleanupFailure,
  type InstanceTransaction,
  type Ledger,
  type LedgerEntry,
  type RetainedChildInstance,
  NO_PASS,
  deindexEntry,
  dropEntry,
  failDisposed,
  failDuplicate,
  failReentrant,
  failRollingBack,
  firstFailure,
  indexEntry,
  isClaimRehearsalOwner,
  ledgerFor,
  ledgers,
  structuralIndex,
} from './instance-ledger-core.ts';

/**
 * A claim-rehearsal child setup scope. Its lifecycle callbacks are validation
 * side effects, not live work: an `onDispose` callback registered while the
 * rehearsal's temporary setup runs must never execute when the staging scope
 * is torn down, so the scope accepts no cleanups at all.
 */
class RehearsalSetupScope extends LifetimeScope {
  override add(cleanup: () => void): void {
    void cleanup;
  }
}

/**
 * Evict one entry's scope in plain mode. The bookkeeping must already be gone:
 * eviction never removes DOM, and a retained scope owns no range cleanup.
 */
export function disposeEntry(entry: LedgerEntry): CleanupFailure {
  // A retained scope is an OWNER in its own right (depth >= 2): release its
  // ledger BEFORE disposing the scope, so grandchild bookkeeping never outlives
  // its owner and a disposed subtree cannot be resurrected by a later retain.
  // The recursive release is idempotent and plain-disposes its own entries; the
  // scope disposal below then only cascades scopes still attached.
  let failure: CleanupFailure = null;
  try {
    releaseRetainedChildren(entry.scope);
  } catch (error) {
    failure = { error };
  }
  try {
    entry.scope.dispose(false);
    return failure;
  } catch (error) {
    return failure ?? { error };
  }
}

/**
 * Retain one nested logical instance: reuse the entry for `(owner, siteKey)`,
 * or create `owner.child()`, run `setup` on it once, and store the result.
 *
 * Setup runs exactly once per entry. A throwing setup rolls the new scope back
 * with every cleanup attempted and rethrows the ORIGINAL setup error, leaving
 * no entry (the next call retries on a fresh scope). Three guards keep the
 * one-shot contract honest: a same-site retain from inside that site's own
 * setup is refused (`inFlight`, so an inner creation can never be orphaned by
 * the outer entry), a setup that returns after disposing its retained scope or
 * the owner is refused with the entry rolled back and never stored, and a
 * retry from a cleanup running inside `abortInstancePass` is refused so a
 * rolled-back pass cannot leak a new logical instance.
 */
export function retainChildInstance<T>(
  owner: LifetimeScope,
  siteKey: string,
  structuralOwner: LifetimeScope | null,
  setup: (instanceScope: LifetimeScope) => T,
): RetainedChildInstance<T> {
  if (isClaimRehearsalOwner(owner)) {
    if (owner.disposed) {
      failDisposed(
        `cannot retain a child instance after its logical instance owner was disposed (${siteKey})`,
      );
    }
    // Pure rehearsal: build the child's setup record on an isolated scope
    // parented to the staging structural owner (disposed with the rehearsal)
    // and never touch the live instance ledger.
    const scope =
      structuralOwner !== null
        ? new RehearsalSetupScope(structuralOwner)
        : new RehearsalSetupScope();
    if ((scope as unknown as Record<string, unknown>)[CLAIM_REHEARSAL_PROPERTY] !== true) {
      Object.defineProperty(scope, CLAIM_REHEARSAL_PROPERTY, {
        configurable: true,
        enumerable: false,
        value: true,
      });
    }
    let record: T;
    try {
      record = setup(scope);
    } catch (error) {
      try {
        scope.dispose(false);
      } catch {
        // Keep the original setup error; every cleanup was still attempted.
      }
      throw error;
    }
    if (scope.disposed) {
      try {
        scope.dispose(false);
      } catch {
        // The disposal refusal is what surfaces.
      }
      failDisposed(
        `the setup for the projection site ${siteKey} disposed its retained scope; ` +
          'a disposed instance is never reused',
      );
    }
    return { scope, record } as RetainedChildInstance<T>;
  }
  if (owner.disposed) {
    failDisposed(
      `cannot retain a child instance after its logical instance owner was disposed (${siteKey})`,
    );
  }
  const ledger = ledgerFor(owner);
  if (ledger.rollingBack) failRollingBack(siteKey);
  if (ledger.inFlight.has(siteKey)) failReentrant(siteKey);

  const existing = ledger.entries.get(siteKey);
  if (existing !== undefined) {
    if (existing.scope.disposed) {
      failDisposed(
        `the retained scope for ${siteKey} was disposed independently; release the entry before ` +
          `retaining the site again (a disposed record is never reused)`,
      );
    }
    if (ledger.marks === null) {
      // Outside a pass there is no transaction to stage: re-bind immediately so
      // the release bookkeeping names the current structural region.
      if (existing.structuralOwner !== structuralOwner) {
        deindexEntry(existing);
        existing.structuralOwner = structuralOwner;
        indexEntry(existing);
      }
    } else {
      if (ledger.marks.has(siteKey)) failDuplicate(siteKey);
      ledger.marks.add(siteKey);
      // Staged: the pass commit applies the new structural owner; abort keeps
      // the pre-existing index untouched.
      if (existing.structuralOwner !== structuralOwner) {
        ledger.pending?.set(siteKey, structuralOwner);
      }
    }
    return existing as RetainedChildInstance<T>;
  }

  // The enclosing pass is captured BEFORE setup: the entry belongs to the pass
  // that requested it, and setup must not alter the pass bracket.
  const marks = ledger.marks;
  const createdPass = marks === null ? NO_PASS : ledger.pass;
  // A disposed owner throws here as well (LifetimeScope's own attach guard);
  // the explicit check above keeps the failure independent of that message.
  const scope = owner.child();
  let record: unknown;
  ledger.inFlight.add(siteKey);
  try {
    record = setup(scope);
  } catch (error) {
    try {
      scope.dispose(false);
    } catch {
      // Keep the original setup error; every setup cleanup was still attempted.
    }
    throw error;
  } finally {
    ledger.inFlight.delete(siteKey);
  }
  if (scope.disposed || owner.disposed) {
    try {
      scope.dispose(false);
    } catch {
      // The disposal refusal is what surfaces; cleanups were still attempted.
    }
    failDisposed(
      `the setup for the projection site ${siteKey} disposed its retained scope or its logical ` +
        `instance owner; a disposed instance is never stored`,
    );
  }
  const entry: LedgerEntry = {
    owner,
    siteKey,
    scope,
    record,
    structuralOwner,
    createdPass,
  };
  ledger.entries.set(siteKey, entry);
  indexEntry(entry);
  marks?.add(siteKey);
  return entry as RetainedChildInstance<T>;
}

/**
 * Release one retained instance explicitly and immediately.
 *
 * Bookkeeping is deleted first, so the call is idempotent even when the
 * scope's cleanup throws; the first cleanup error then surfaces (the same
 * discipline as `LifetimeScope.dispose`). Release never depends on how the
 * structural scope was disposed, and after owner teardown it still removes the
 * stale bookkeeping instead of leaving a re-reusable entry behind.
 */
export function releaseChildInstance(owner: LifetimeScope, siteKey: string): void {
  if (isClaimRehearsalOwner(owner)) return;
  const ledger = ledgers.get(owner);
  if (ledger === undefined) return;
  const entry = ledger.entries.get(siteKey);
  if (entry === undefined) return;
  dropEntry(ledger, entry);
  const failure = disposeEntry(entry);
  if (failure !== null) throw failure.error;
}

/**
 * Release every retained instance whose structural owner is exactly
 * `structuralScope`.
 *
 * This is the explicit, mode-independent release for a removed structural
 * region (condition branch, list item, discarded construction). Identity is
 * exact object identity: the compiler passes the scope that owns the region it
 * is removing, so no ancestor walk or lifetime-class inference is needed. The
 * scope may already be disposed — release is bookkeeping plus plain disposal,
 * never a `dispose(true)` region removal.
 */
export function releaseUnderStructuralScope(structuralScope: LifetimeScope): void {
  const indexed = structuralIndex.get(structuralScope);
  if (indexed === undefined) return;
  // Remove the whole set first: a re-entrant call for the same scope is a
  // no-op, and every entry below is about to lose its bookkeeping anyway.
  structuralIndex.delete(structuralScope);
  let failure: CleanupFailure = null;
  for (const entry of [...indexed]) {
    const ledger = ledgers.get(entry.owner);
    if (ledger !== undefined) dropEntry(ledger, entry);
    failure = firstFailure(failure, disposeEntry(entry));
  }
  if (failure !== null) throw failure.error;
}

/**
 * Release EVERY retained instance of one logical-instance owner and discard
 * its ledger (R-1: the explicit owner-teardown release the shell consumes).
 *
 * Release is the only channel that ends a retained region, and the structural
 * index is a strong hold while its structural scope lives, so an owner that
 * stops being used must be released explicitly instead of relying on WeakMap
 * collection. The generated-element shell calls this at explicit teardown
 * (`dispose(false)` / `dispose(true)`) and at the failed-first-connect
 * rollback, after the pre-existing projection/connection/range steps and
 * before `instance.dispose`, so the retained scopes are released while the
 * owner is still live (a cleanup observing `owner.disposed` sees `false`) and
 * a later `instance.dispose` cascade only sees already-disposed scopes.
 *
 * Bookkeeping is dropped FIRST: the ledger leaves the owner map and every
 * entry is deindexed before any scope is disposed, so a re-entrant call from a
 * cleanup, a later `releaseChildInstance`/`releaseUnderStructuralScope`, and a
 * second `releaseRetainedChildren` are all no-ops. Every retained scope is
 * then plain-disposed (all cleanups attempted, first failure kept) and the
 * first failure surfaces after the sweep. Open pass state is discarded with
 * the ledger, so no pass can be ended or aborted afterwards.
 *
 * Idempotent and mode-independent: it never reads a dispose flag, never
 * removes DOM, and never upgrades a plain disposal into a detach (`disposeEntry`
 * is the same plain path every other eviction uses).
 */
export function releaseRetainedChildren(owner: LifetimeScope): void {
  if (isClaimRehearsalOwner(owner)) return;
  const ledger = ledgers.get(owner);
  if (ledger === undefined) return;
  // A live transaction's joined passes belong to this owner's attempt. Close
  // them BEFORE the ledger disappears, so an explicit teardown can never leave
  // a member pass open on a scope that survives only as a WeakMap key. Abort
  // (not commit): teardown is destroying the subtree, and abort keeps the
  // pre-existing member entries for the recursive disposal below.
  const transaction = ledger.transaction;
  ledger.transaction = null;
  // This owner may itself be a joined member being torn down: drop the join
  // marker so a later root commit/abort skips the released ledger.
  ledger.joined = null;
  abortJoinedPasses(transaction);
  // Bookkeeping first: remove the ledger before disposing anything, so a
  // cleanup that re-enters this module cannot observe or resurrect half of it.
  ledgers.delete(owner);
  ledger.marks = null;
  ledger.pending = null;
  ledger.rollingBack = false;
  ledger.inFlight.clear();
  const entries = [...ledger.entries.values()];
  let failure: CleanupFailure = null;
  for (const entry of entries) {
    dropEntry(ledger, entry);
    failure = firstFailure(failure, disposeEntry(entry));
  }
  if (failure !== null) throw failure.error;
}

/**
 * Abort one open pass: evict ONLY the entries created during it and keep every
 * pre-existing entry (with its previous structural-owner index) for a retry.
 *
 * Staged rebinding is discarded, not applied. Cleanup errors are dropped
 * because this path runs while the caller rethrows the pass's original
 * failure.
 */
export function abortPass(ledger: Ledger): void {
  const abortedPass = ledger.pass;
  ledger.marks = null;
  ledger.pending = null;
  // A cleanup may re-enter `retainChildInstance`; an entry created there would
  // survive this abort as a leaked logical instance, so retention is refused
  // for the whole eviction window (the refusal is dropped with the cleanup
  // errors, never replacing the caller's original pass failure).
  ledger.rollingBack = true;
  try {
    for (const [siteKey, entry] of [...ledger.entries]) {
      if (entry.createdPass !== abortedPass) continue;
      if (ledger.entries.get(siteKey) !== entry) continue;
      dropEntry(ledger, entry);
      // The original pass failure is what surfaces: cleanup errors are dropped.
      disposeEntry(entry);
    }
  } finally {
    ledger.rollingBack = false;
  }
}

export function abortJoinedPasses(transaction: InstanceTransaction | null): void {
  if (transaction === null) return;
  // Snapshot the members in deepest-first order before cleanup can re-enter.
  for (const member of transaction.members.toReversed()) {
    const memberLedger = ledgers.get(member.owner);
    if (memberLedger === undefined || memberLedger.marks === null) continue;
    if (memberLedger.pass !== member.pass) continue;
    memberLedger.joined = null;
    memberLedger.transaction = null;
    abortPass(memberLedger);
  }
}
