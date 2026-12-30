/**
 * The instance ledger's bookkeeping core: the two weak registries (owner ->
 * ledger, structural owner -> released entries), the ledger/entry record
 * shapes, the internal error identity and the ledger lookup/index helpers.
 */
import {
  KERNEL_DISPOSED_CODE,
  raiseFrameworkError,
  RUNTIME_MESSAGES_ENABLED,
} from '@openelement/protocol/errors';
import { CLAIM_REHEARSAL_PROPERTY } from '@openelement/protocol/part-program';
import type { LifetimeScope } from '../lifetime-scope.ts';

/** Internal identity: a pass-bracketing call arrived in the wrong state. */
export const INSTANCE_LEDGER_STATE = 'OEIR_INSTANCE_LEDGER_STATE';

/** Internal identity: one site key was retained twice inside the same pass. */
export const INSTANCE_LEDGER_DUPLICATE = 'OEIR_INSTANCE_LEDGER_DUPLICATE';

/** Internal identity: a site re-entered `retainChildInstance` from its own setup. */
export const INSTANCE_LEDGER_REENTRANT = 'OEIR_INSTANCE_LEDGER_REENTRANT';

/** Internal identity: a retain was attempted from an abort's cleanup. */
export const INSTANCE_LEDGER_ROLLBACK = 'OEIR_INSTANCE_LEDGER_ROLLBACK';

/** One retained logical child instance: its private scope and setup record. */
export interface RetainedChildInstance<T = Readonly<Record<string, unknown>>> {
  /** The retained child scope: a child of the enclosing logical instance. */
  readonly scope: LifetimeScope;
  /** The setup record, evaluated once and reused for the instance's lifetime. */
  readonly record: T;
}

/**
 * One mount/claim attempt's cross-ledger transaction token (depth >= 2).
 *
 * Created by the ROOT retaining body's `beginInstancePass` and threaded to
 * retained child calls as compiler-private generated data (`host.txn`). A
 * retained body that retains its own children calls `joinInstancePass`; it
 * never commits or aborts. The root's `endInstancePass`/`abortInstancePass`
 * close every joined pass, shallow-first on commit and deepest-first on abort.
 */
export interface InstanceTransaction {
  /** The root logical instance whose ledger owns this transaction. */
  readonly rootOwner: LifetimeScope;
  /** Joined child ledgers, shallow-first (their bodies run depth-first). */
  readonly members: Array<{ readonly owner: LifetimeScope; readonly pass: number }>;
}

/**
 * Ledger bookkeeping for one entry. The extra fields are runtime-internal
 * (`owner`/`siteKey` let a structural release find its ledger; `structuralOwner`
 * is the staged index key; `createdPass` is the rollback epoch).
 */
export interface LedgerEntry {
  readonly owner: LifetimeScope;
  readonly siteKey: string;
  readonly scope: LifetimeScope;
  readonly record: unknown;
  structuralOwner: LifetimeScope | null;
  readonly createdPass: number;
}

/** One owner's ledger: live entries plus the optional open pass state. */
export interface Ledger {
  readonly entries: Map<string, LedgerEntry>;
  /** Sites whose `setup` is currently running (same-site re-entry guard). */
  readonly inFlight: Set<string>;
  /** True while `abortInstancePass` evicts (retain during cleanup is refused). */
  rollingBack: boolean;
  pass: number;
  marks: Set<string> | null;
  pending: Map<string, LifetimeScope | null> | null;
  /** The open cross-ledger transaction owned by this (root) pass, if any. */
  transaction: InstanceTransaction | null;
  /**
   * The transaction this ledger's pass JOINED (a retained child that retains
   * its children), or null. A joined pass is committed/aborted by its root;
   * `endInstancePass`/`abortInstancePass` on it fail closed.
   */
  joined: InstanceTransaction | null;
}

/** `createdPass` of an entry retained outside any pass. */
export const NO_PASS = 0;

/**
 * Two weak registries: an owner is collected with its ledger, and a structural
 * scope with the entries it can release. Weak keys never keep a scope alive,
 * but a live structural scope's set strongly holds its entries — explicit
 * release is mandated by the module contract, not a memory optimization.
 */
export const ledgers: WeakMap<LifetimeScope, Ledger> = new WeakMap<LifetimeScope, Ledger>();
export const structuralIndex: WeakMap<LifetimeScope, Set<LedgerEntry>> = new WeakMap<
  LifetimeScope,
  Set<LedgerEntry>
>();

/** A cleanup error captured during eviction, or `null` for a clean disposal. */
export type CleanupFailure = { readonly error: unknown } | null;

function fail(code: string, prose: string): never {
  raiseFrameworkError(
    'csr',
    code,
    RUNTIME_MESSAGES_ENABLED ? `[compiled-runtime] ${prose}` : `[compiled-runtime] ${code}`,
  );
}

export function failState(prose: string): never {
  fail(INSTANCE_LEDGER_STATE, prose);
}

export function failDuplicate(siteKey: string): never {
  fail(
    INSTANCE_LEDGER_DUPLICATE,
    `the projection site ${siteKey} was retained twice inside one instance pass; one pass walks ` +
      `one site once (duplicate retention would share or split a logical instance)`,
  );
}

export function failReentrant(siteKey: string): never {
  fail(
    INSTANCE_LEDGER_REENTRANT,
    `the projection site ${siteKey} was retained from inside its own setup; setup runs exactly ` +
      `once and must not re-enter retention for the same site (the inner creation would be ` +
      `orphaned by the outer entry)`,
  );
}

export function failRollingBack(siteKey: string): never {
  fail(
    INSTANCE_LEDGER_ROLLBACK,
    `cannot retain the projection site ${siteKey} from a cleanup running inside an aborted ` +
      `instance pass; that pass is discarding its logical instances`,
  );
}

export function failDisposed(prose: string): never {
  fail(KERNEL_DISPOSED_CODE, prose);
}

export function ledgerFor(owner: LifetimeScope): Ledger {
  let ledger = ledgers.get(owner);
  if (ledger === undefined) {
    ledger = {
      entries: new Map(),
      inFlight: new Set(),
      rollingBack: false,
      pass: NO_PASS,
      marks: null,
      pending: null,
      transaction: null,
      joined: null,
    };
    ledgers.set(owner, ledger);
  }
  return ledger;
}

/**
 * True while `owner` is the live logical instance of a claim-recovery
 * rehearsal. Generated claim bodies skip their side-effectful sections and
 * the retention/pass APIs stay off the live ledger in that window.
 */
export function isClaimRehearsalOwner(owner: LifetimeScope): boolean {
  return (owner as unknown as Record<string, unknown>)[CLAIM_REHEARSAL_PROPERTY] === true;
}

/** Add one entry to its structural owner's release set. */
export function indexEntry(entry: LedgerEntry): void {
  if (entry.structuralOwner === null) return;
  let indexed = structuralIndex.get(entry.structuralOwner);
  if (indexed === undefined) {
    indexed = new Set();
    structuralIndex.set(entry.structuralOwner, indexed);
  }
  indexed.add(entry);
}

/** Remove one entry from its structural owner's release set. */
export function deindexEntry(entry: LedgerEntry): void {
  const structuralOwner = entry.structuralOwner;
  if (structuralOwner === null) return;
  const indexed = structuralIndex.get(structuralOwner);
  if (indexed === undefined) return;
  indexed.delete(entry);
  if (indexed.size === 0) structuralIndex.delete(structuralOwner);
}

/** Delete every piece of bookkeeping for one entry (idempotent). */
export function dropEntry(ledger: Ledger, entry: LedgerEntry): void {
  if (ledger.entries.get(entry.siteKey) === entry) ledger.entries.delete(entry.siteKey);
  ledger.pending?.delete(entry.siteKey);
  deindexEntry(entry);
}

/** Keep the first cleanup failure; later ones are attempted but do not replace it. */
export function firstFailure(collected: CleanupFailure, next: CleanupFailure): CleanupFailure {
  return collected ?? next;
}
