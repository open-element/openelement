/**
 * Pre-upgrade event capture/replay (claim-activation helpers), plus the one
 * facade capture registry (single bookkeeping layer — the registry lives
 * beside this module, not in the generated shell).
 *
 * The event family is split by concern under the same `pre-upgrade-` prefix
 * (Alpha18 wave-5 size pass); this module is the stable import target of
 * `document-services.ts` / `public-runtime.ts`, and re-exports the names those
 * two entry points take from the module that now owns each one.
 *
 * The barrel deliberately carries ONLY the surface the production entry points
 * consume (`ensurePreHydrationClickCapture`, plus the replay-hook pair and the
 * retention introspection the event suites read). The kernel-level entry points
 * that no production path reaches — `capturePreUpgradeEvents`,
 * `releasePreUpgradeEvents`, `replayPreUpgradeEvents` and
 * `MAX_PRE_UPGRADE_CAPTURED_EVENTS` — are NOT re-exported here: they stay
 * exported from their owning modules (`pre-upgrade-capture.ts` /
 * `pre-upgrade-event-path.ts`), which is where the suites that exercise them
 * import them from. The module itself stays in place because
 * `packages/router/src/vite/internal/browser-entry-graph-artifact-schema.ts`
 * lists it in the P1 boundary set.
 *
 * - `pre-upgrade-event-path.ts` — the bounded record queue, capture listener,
 *   composed-path filter and replay/release;
 * - `pre-upgrade-capture.ts` — the shared pending pool, per-root buckets and
 *   the installed page capture.
 *
 * Registry retention is organized BY ROOT: a bounded shared pending pool holds
 * records until their claim root adopts them into its own WeakMap-keyed
 * bucket; replay and release then touch only that bucket, and every registry
 * map is a WeakMap, so entries live exactly as long as their key (no
 * page-lifetime retention, no page-lifetime entry table).
 */
export { acceptPendingIslandEvent } from './pre-upgrade-event-path.ts';
export type { PreUpgradeEvent, PreUpgradeEventCapture } from './pre-upgrade-event-path.ts';
export {
  ensurePreHydrationClickCapture,
  preUpgradeRetainedRecordCount,
  releasePreUpgradeCapturesFor,
  replayPreUpgradeCaptures,
} from './pre-upgrade-capture.ts';
