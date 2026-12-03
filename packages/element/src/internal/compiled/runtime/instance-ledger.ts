/**
 * The instance ledger entry: retain hostless child setup across mount and
 * claim, and bracket one mount/claim attempt as a cross-ledger transaction.
 *
 * The ledger family is split by concern under the same `instance-ledger-`
 * prefix (Alpha18 wave-5 size pass); this module is the stable import target
 * of the generated-element shell and the runtime tests, and keeps the entry's
 * exported surface identical: the same names, re-exported from the module
 * that now owns each one.
 *
 * - `instance-ledger-core.ts` — weak registries, record shapes, error
 *   identity and ledger lookup/index helpers;
 * - `instance-ledger-retention.ts` — retain/release of retained children;
 * - `instance-ledger-passes.ts` — the mount/claim pass bracket.
 */
export {
  INSTANCE_LEDGER_DUPLICATE,
  INSTANCE_LEDGER_REENTRANT,
  INSTANCE_LEDGER_ROLLBACK,
  INSTANCE_LEDGER_STATE,
} from './instance-ledger-core.ts';
export type { InstanceTransaction, RetainedChildInstance } from './instance-ledger-core.ts';
export {
  releaseChildInstance,
  releaseRetainedChildren,
  releaseUnderStructuralScope,
  retainChildInstance,
} from './instance-ledger-retention.ts';
export {
  abortInstancePass,
  beginInstancePass,
  endInstancePass,
  joinInstancePass,
} from './instance-ledger-passes.ts';
