/**
 * Pre-upgrade event capture/replay (claim-activation helpers), plus the one
 * facade capture registry (single bookkeeping layer — the registry lives
 * beside this module, not in the generated shell).
 *
 * The event family is split by concern under the same `pre-upgrade-` prefix
 * (Alpha18 wave-5 size pass); this module is the stable import target of
 * `document-services.ts` / `public-runtime.ts` and the event test suites, and
 * keeps the entry's exported surface identical: the same names, re-exported
 * from the module that now owns each one.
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
export {
  MAX_PRE_UPGRADE_CAPTURED_EVENTS,
  acceptPendingIslandEvent,
  releasePreUpgradeEvents,
  replayPreUpgradeEvents,
} from './pre-upgrade-event-path.ts';
export type { PreUpgradeEvent, PreUpgradeEventCapture } from './pre-upgrade-event-path.ts';
export {
  capturePreUpgradeEvents,
  ensurePreHydrationClickCapture,
  preUpgradeRetainedRecordCount,
  releasePreUpgradeCapturesFor,
  replayPreUpgradeCaptures,
} from './pre-upgrade-capture.ts';
