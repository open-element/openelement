/**
 * The instance ledger's mount/claim pass bracket: begin/join one cross-ledger
 * transaction, then commit or abort the root and every joined member pass.
 *
 * Split out of `instance-ledger.ts` (Alpha18 wave-5 size pass); every
 * declaration below is the original file's text, moved verbatim. It reads the
 * bookkeeping core and the entry eviction from the retention module, so the
 * entry façade can re-export both without a cycle.
 */
import type { LifetimeScope } from '../lifetime-scope.ts';
import {
  type CleanupFailure,
  type InstanceTransaction,
  type Ledger,
  deindexEntry,
  dropEntry,
  failDisposed,
  failState,
  firstFailure,
  indexEntry,
  ledgerFor,
  ledgers,
} from './instance-ledger-core.ts';
import { abortJoinedPasses, abortPass, disposeEntry } from './instance-ledger-retention.ts';

/**
 * Open the ONE cross-ledger transaction of a mount/claim attempt on `owner`'s
 * ledger (the ROOT retaining body) and return its token.
 *
 * The token is compiler-private generated data: a retained body that itself
 * retains children hands it to `joinInstancePass`; no other reader exists. A
 * pass never nests on one owner, and an owner that already holds an open
 * transaction refuses a second begin.
 */
export function beginInstancePass(owner: LifetimeScope): InstanceTransaction {
  const ledger = ledgerFor(owner);
  if (ledger.joined !== null) {
    failState(
      'cannot begin an instance pass on a JOINED child ledger: its root transaction owns the pass',
    );
  }
  if (ledger.rollingBack) {
    failState(
      'cannot begin an instance pass from a cleanup running inside an aborted instance pass',
    );
  }
  if (ledger.marks !== null) {
    failState(
      `cannot begin an instance pass: pass ${ledger.pass} is already open for this logical instance`,
    );
  }
  ledger.pass += 1;
  ledger.marks = new Set();
  ledger.pending = new Map();
  const transaction: InstanceTransaction = { rootOwner: owner, members: [] };
  ledger.transaction = transaction;
  return transaction;
}

/**
 * Join the root's open transaction from a retained body that retains its own
 * children: open a NORMAL pass on `owner`'s ledger and register it as a member.
 *
 * The child body never commits or aborts. `endInstancePass`/`abortInstancePass`
 * on the root close every member, so an attempt that never happened cannot
 * leave a committed child sweep or a half-open child pass behind. A token whose
 * root transaction is closed (a delayed body call) is refused: joining it would
 * open a pass nobody owns. Joining twice from one owner in one transaction is a
 * no-op (the body runs once per owner per attempt; this keeps a defensive
 * re-entry from opening a second pass).
 */
export function joinInstancePass(owner: LifetimeScope, transaction: InstanceTransaction): void {
  if (owner.disposed) {
    failDisposed(
      'cannot join an instance transaction after the child logical instance was disposed',
    );
  }
  const rootLedger = ledgers.get(transaction.rootOwner);
  if (rootLedger === undefined || rootLedger.transaction !== transaction) {
    failState('cannot join an instance transaction that is no longer open on its root instance');
  }
  if (transaction.members.some((member) => member.owner === owner)) return;
  const ledger = ledgerFor(owner);
  if (ledger.joined !== null) {
    failState('cannot join two instance transactions from one logical instance');
  }
  if (ledger.rollingBack) {
    failState(
      'cannot join an instance transaction from a cleanup running inside an aborted instance pass',
    );
  }
  if (ledger.marks !== null) {
    failState(
      `cannot join an instance transaction: pass ${ledger.pass} is already open for this logical instance`,
    );
  }
  ledger.pass += 1;
  ledger.marks = new Set();
  ledger.pending = new Map();
  ledger.joined = transaction;
  transaction.members.push({ owner, pass: ledger.pass });
}

/**
 * Commit one open pass: apply its staged structural-owner rebinding and sweep
 * every entry the pass did not reach.
 *
 * The pass state is closed BEFORE the sweep, so a throwing cleanup cannot leave
 * a half-open pass; every swept scope is still disposed (plain) and the first
 * cleanup error is returned after all of them were attempted.
 */
function commitPass(ledger: Ledger): CleanupFailure {
  if (ledger.marks === null || ledger.pending === null) {
    failState('cannot end an instance pass: no pass is open for this logical instance');
  }
  const marks = ledger.marks;
  const pending = ledger.pending;
  ledger.marks = null;
  ledger.pending = null;

  for (const [siteKey, structuralOwner] of pending) {
    const entry = ledger.entries.get(siteKey);
    if (entry === undefined || entry.structuralOwner === structuralOwner) continue;
    deindexEntry(entry);
    entry.structuralOwner = structuralOwner;
    indexEntry(entry);
  }

  let failure: CleanupFailure = null;
  for (const [siteKey, entry] of [...ledger.entries]) {
    if (marks.has(siteKey)) continue;
    if (ledger.entries.get(siteKey) !== entry) continue;
    dropEntry(ledger, entry);
    failure = firstFailure(failure, disposeEntry(entry));
  }
  return failure;
}

/**
 * Commit the root pass and every joined member pass (shallow-first).
 *
 * The root pass commits first: its sweep may evict a removed retained child,
 * and evicting that child recursively releases the child's own ledger (members
 * included). A member whose ledger was released, or whose recorded pass no
 * longer matches, is skipped — the idempotent form of "its subtree is already
 * gone". Every commit still attempts all of its cleanups; the first failure
 * surfaces after the whole transaction is closed.
 */
export function endInstancePass(owner: LifetimeScope): void {
  const ledger = ledgers.get(owner);
  if (ledger !== undefined && ledger.joined !== null) {
    failState('a joined child pass is committed by its root transaction, never by the child body');
  }
  if (ledger === undefined || ledger.marks === null || ledger.pending === null) {
    failState('cannot end an instance pass: no pass is open for this logical instance');
  }
  const transaction = ledger.transaction;
  ledger.transaction = null;
  let failure = commitPass(ledger);
  if (transaction !== null) {
    for (const member of transaction.members) {
      const memberLedger = ledgers.get(member.owner);
      if (memberLedger === undefined || memberLedger.marks === null) continue;
      if (memberLedger.pass !== member.pass) continue;
      memberLedger.joined = null;
      memberLedger.transaction = null;
      failure = firstFailure(failure, commitPass(memberLedger));
    }
  }
  if (failure !== null) throw failure.error;
}

/**
 * Abort one mount/claim attempt: the joined member passes deepest-first, then
 * the root pass.
 *
 * Deepest-first matters: a member's abort evicts only entries created in its
 * pass and keeps its pre-existing entries, so aborting the outermost pass first
 * would dispose the scopes those inner ledgers are keyed by. With no open pass
 * this is a no-op (rollback never masks the error that triggered it).
 */
export function abortInstancePass(owner: LifetimeScope): void {
  const ledger = ledgers.get(owner);
  if (ledger !== undefined && ledger.joined !== null) {
    failState('a joined child pass is aborted by its root transaction, never by the child body');
  }
  if (ledger === undefined || ledger.marks === null) return;
  const transaction = ledger.transaction;
  ledger.transaction = null;
  abortJoinedPasses(transaction);
  abortPass(ledger);
}
