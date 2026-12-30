/**
 * Production-client dynamic recovery seam. Only bundles that opt into the
 * client recovery feature reference this module, so the recovery implementation
 * stays in a lazy chunk and dev/unbundled classes keep synchronous recovery.
 */
import type { RecoveryFunction } from './driver-ownership.ts';
import type { GeneratedElementRecoveryFeature } from './shell-state.ts';

let claimRecoveryLoad: Promise<RecoveryFunction> | null = null;

/** Load recovery only after a recoverable initial claim mismatch was observed. */
export function loadGeneratedClaimRecovery(): Promise<RecoveryFunction> {
  return (claimRecoveryLoad ??= import('./claim-recovery.ts').then(
    (module) => module.recoverGeneratedClaim,
  ));
}

/** Lightweight feature token passed by production client bundles. */
export const generatedElementClientClaimRecovery = {
  loadClaimRecovery: loadGeneratedClaimRecovery,
} as unknown as GeneratedElementRecoveryFeature;
