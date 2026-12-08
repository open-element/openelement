/**
 * The pre-upgrade capture facade registry: the shared pending pool, the
 * per-root adoption buckets, the declared-island adoption filter and the
 * installed page capture (`ensurePreHydrationClickCapture`).
 *
 * Split out of `pre-upgrade-events.ts` (Alpha18 wave-5 size pass); every
 * declaration below is the original file's text, moved verbatim (only the
 * export keywords were added for the entry facade). It builds on the event
 * path kernel and never the other way round, so the family stays acyclic.
 */
// The shell's side of the replay contract (see that module's doc): this capture
// module is the ONLY publisher, and it publishes at install time.
import {
  installPreUpgradeReplayHook,
  isPreUpgradeIslandSettled,
} from './pre-upgrade-replay-hook.ts';
import {
  type CapturedPreUpgradeEvent,
  type PreUpgradeEvent,
  type PreUpgradeEventCapture,
  type PreUpgradeRecordStore,
  SUPPORTED_PRE_UPGRADE_EVENTS,
  acceptPendingIslandEvent,
  composedParentNode,
  createPreUpgradeRecordStore,
  isInsideRoot,
  isNodeValue,
  listenForPreUpgradeEvent,
  pruneDetachedTargets,
  replayOwnedPreUpgradeEvents,
  tagNameOf,
} from './pre-upgrade-event-path.ts';

/**
 * Capture the bounded pre-upgrade interaction set on an owning root. One
 * latest event per target/type is retained, matching the one-click-per-host
 * queue contract while keeping replay deterministic and finite.
 *
 * Boundedness (three independent mechanisms, any one suffices):
 *   1. pending-owner filter (opt-in via `options.accept`, used by the facade
 *      document capture) — only interactions that could belong to a
 *      still-pending island enter the queue; ordinary events inside
 *      already-settled islands are skipped. Kernel-level callers pass no
 *      filter and keep the "everything inside the claim root" contract;
 *   2. capacity cap — beyond MAX_PRE_UPGRADE_CAPTURED_EVENTS the incoming
 *      record is dropped (fail closed, pending replays are never evicted);
 *   3. detached prune — removed nodes are swept (on capture pressure and on
 *      every release) instead of being held to page end.
 */
export function capturePreUpgradeEvents(
  root: EventTarget,
  eventTypes: readonly string[] = [...SUPPORTED_PRE_UPGRADE_EVENTS],
  options: {
    accept?: (event: Event, target: EventTarget) => boolean;
    /** Internal seam: record into a caller-owned store (the facade's shared
     * pending pool) instead of a capture-private queue. */
    store?: PreUpgradeRecordStore;
  } = {},
): PreUpgradeEventCapture {
  const store = options.store ?? createPreUpgradeRecordStore<PreUpgradeEvent>();
  const listeners: Array<{ type: string; listener: EventListener }> = [];
  for (const type of eventTypes) {
    if (!SUPPORTED_PRE_UPGRADE_EVENTS.has(type)) continue;
    const listener = listenForPreUpgradeEvent(
      root,
      type,
      store,
      (event, target) => !options.accept || options.accept(event, target),
    );
    listeners.push({ type, listener });
  }
  let stopped = false;
  return {
    events: store.events,
    stop(): void {
      if (stopped) return;
      stopped = true;
      for (const { type, listener } of listeners) {
        root.removeEventListener(type, listener, {
          capture: true,
        });
      }
    },
  };
}

// ─── Facade capture registry (claim replay seam) ─────────────────────

/**
 * The facade's shared pending pool. Every facade capture records into this
 * one bounded store (same cap and per-target dedup as any capture queue), so
 * a claimed root has a single place to adopt from and the page-wide pending
 * set stays bounded no matter how many capture roots install listeners.
 * Records leave only by adoption into a claim root's bucket or by the
 * detached sweep; nothing here is keyed by target, so there is no
 * page-lifetime entry table to grow.
 */
const preUpgradePendingRecords = createPreUpgradeRecordStore<CapturedPreUpgradeEvent>();

/**
 * The DECLARED-ISLAND tag set for the facade captures, keyed by
 * `pageCaptureKey(target)` — the page document that owns the listener target,
 * or the exotic target itself when it is neither a Node nor window-like (see
 * {@linkcode pageCaptureKey}). It is page truth, not listener-root truth:
 * every capture root in one page (document, a shadow root, an element, a
 * window) contributes its declared tags to the SAME document-keyed set, and
 * the only reader (`pendingDeclaredIslandBetween`) resolves it from any claim
 * root's ownerDocument without knowing which target installed the capture.
 *
 * WeakMap, not Map: the entry is pinned by that key's lifetime (the page
 * document, or the exotic target), not by the capture root that wrote it, so
 * its size is bounded by the page (a small set of tag strings) and there is no
 * remove-before-activation cleanup duty. The fixed listener set itself is
 * page-lifetime by design and was never the leak; the retained records live in
 * the bounded pool above and the per-root buckets below, never here.
 * Per-target listener idempotency is a separate fact in
 * `preUpgradeCaptureTargets` below.
 */
const preUpgradeCaptureRoots = new WeakMap<EventTarget, Set<string>>();

/**
 * The listener-installation ledger, keyed by the exact event target the fixed
 * listener set was installed on. Page-keyed declared tags and target-keyed
 * listeners are different facts: several targets of one page (the document,
 * a shadow root) each install their own listener set exactly once, and all of
 * them merge their declared tags into the ONE page-keyed set above.
 */
const preUpgradeCaptureTargets = new WeakSet<EventTarget>();

/**
 * The ONE registry key for a capture root: the page document that owns it.
 *
 * The facade installs capture listeners on whatever root the caller hands it
 * (the document by default, but also a shadow root, an element, or a window),
 * while the declared-island filter is asked about a CLAIM root and only has
 * `ownerDocument` to go on. Keying the declared set by the caller's listener
 * target made the write unreachable from the read: a capture installed on a
 * shadow root wrote a set no lookup ever read, silently disabling the nested-
 * island filter for that page. Both sides now derive the key through this one
 * function, so "which document declares these islands" has one answer.
 *
 * A Document is its own page. Any other Node contributes its ownerDocument. A
 * non-Node EventTarget (a window) contributes its `document`. The target
 * itself is the last resort for an exotic EventTarget that has neither.
 */
function pageCaptureKey(target: EventTarget): EventTarget {
  const node = target as Node & { readonly document?: EventTarget };
  if (node.nodeType === 9) return target;
  if (node.ownerDocument) return node.ownerDocument as EventTarget;
  if (node.document) return node.document;
  return target;
}

/**
 * Per-claim-root record ownership (the M1 data model). A claimed root adopts
 * its records exactly once out of the shared pool into its own bounded
 * per-target bucket; from then on replay and release touch ONLY this root's
 * bucket — O(the root's own share), never the page-wide pool — and release
 * deterministically empties it. Keyed by root in a WeakMap: the bucket lives
 * and dies with its root by construction. That keying is the memory
 * guarantee; JS cannot observe GC, so nothing asserts collection behavior.
 */
const preUpgradeRootBuckets = new WeakMap<Node, CapturedPreUpgradeEvent[]>();

/**
 * The nearest still-pending DECLARED island host strictly between a captured
 * target and the root that is about to adopt it.
 *
 * Containment alone cannot own a record when islands nest: an outer island
 * and an inner one hydrated from the same deferred callback race their module
 * chains (each island chunk carries its own top-level style await), so the
 * OUTER element can claim and activate while the inner host is still
 * un-upgraded. An outer activation that adopted the inner's record would
 * dispatch it into a tree with no handlers yet, consume it, and release it —
 * the inner island's own activation would then replay nothing. The adoption
 * filter below keeps such records pending for the inner host's activation
 * (the same pending-for-my-own-upgrade rule as #1170, one level up).
 *
 * The declared set is the page capture's (the generated entry's island tag
 * list, merged by ensurePreHydrationClickCapture); without one — kernel-level
 * callers, legacy no-tags captures — the filter is inert and adoption keeps
 * the pure containment contract.
 */
function pendingDeclaredIslandBetween(root: Node, target: EventTarget): boolean {
  if (!isNodeValue(target)) return false;
  // The page key, not the claim root: the capture may have been installed on
  // any root of the page (the document entry uses the document, but a caller
  // may install on a shadow root), and the declared set is page truth.
  const declared = preUpgradeCaptureRoots.get(pageCaptureKey(root));
  if (!declared || declared.size === 0) return false;
  let current: Node | null = target;
  while (current) {
    if (current === root) return false;
    const tag = tagNameOf(current);
    if (tag && declared.has(tag) && !isPreUpgradeIslandSettled(current)) return true;
    current = composedParentNode(current);
  }
  return false;
}

/**
 * The root's own bucket, claiming its share of the shared pool on first
 * touch. Adoption is the one-time ownership handoff that makes per-root
 * replay possible at all: records are captured before their claim root
 * exists (delayed/lazy upgrade, #1170 — the upgraded element replaces the
 * un-upgraded host), so a root must claim its share when it first arrives,
 * sweeping detached records in the same pass. Records under a still-pending
 * declared inner island host stay in the pool for that host's own activation
 * (nested-island activation order, see pendingDeclaredIslandBetween).
 * Afterwards the pool holds only records owned by still-pending roots, which
 * adopt them at their own activation.
 */
function adoptRootBucket(root: Node): CapturedPreUpgradeEvent[] {
  const existing = preUpgradeRootBuckets.get(root);
  if (existing) return existing;
  const bucket: CapturedPreUpgradeEvent[] = [];
  preUpgradeRootBuckets.set(root, bucket);
  // Detached records can never hydrate: sweep them first so removals free
  // their slot for genuinely pending islands.
  pruneDetachedTargets(preUpgradePendingRecords.events);
  bucket.push(
    ...preUpgradePendingRecords.takeWhere(
      (candidate) =>
        isInsideRoot(root, candidate.target) &&
        !pendingDeclaredIslandBetween(root, candidate.target),
    ),
  );
  return bucket;
}

/**
 * Install the bounded pre-upgrade interaction capture on an owning root
 * (default: the document). Generated client entries call this with their
 * declared island tags before any compiled element upgrades; after a
 * successful claim the element replays the captured events whose targets
 * live inside its root (compiled claim capture/replay,
 * internal/compiled/runtime.ts). Idempotent per root (repeat calls merge
 * tags, never reinstall listeners) and a no-op where no DOM exists (SSR).
 *
 * Invariant: the capture itself — one fixed listener set per owning root,
 * installed once per page — is page-lifetime by design and is NOT the leak.
 * The M1 leak was retained event-target records; each element releases exactly
 * its own records at its activation decision (success or failure), while
 * records owned by still-pending elements survive for their delayed/lazy
 * upgrade (#1170).
 *
 * Boundedness: the facade capture passes the declared-island filter, so only
 * interactions under a still-pending DECLARED island tag enter the queue —
 * ordinary events and undeclared third-party custom elements are skipped
 * (nested pending declared islands still capture through their own unsettled
 * host). With no tags declared the legacy dash heuristic applies. The shared
 * queue carries a hard capacity cap (fail closed), detached records are
 * swept when a claim root adopts its share (and under queue pressure), and
 * each activation decision deterministically empties that root's own bucket,
 * so post-hydration traffic and removals never grow retention.
 */
export function ensurePreHydrationClickCapture(
  root?: EventTarget,
  pendingTags?: readonly string[],
): void {
  const target =
    root ?? (typeof document !== 'undefined' ? (document as unknown as EventTarget) : undefined);
  if (!target || typeof target.addEventListener !== 'function') return;
  // Declared tags are PAGE truth: every install merges into the document-keyed
  // set, whichever root the listeners land on. The filter reads that same key,
  // so a capture installed on a shadow root is not a dead write.
  const pageKey = pageCaptureKey(target);
  const existing = preUpgradeCaptureRoots.get(pageKey);
  const declared = existing ?? new Set<string>();
  if (pendingTags) {
    for (const tag of pendingTags) {
      if (typeof tag === 'string' && tag) declared.add(tag.toLowerCase());
    }
  }
  preUpgradeCaptureRoots.set(pageKey, declared);
  if (preUpgradeCaptureTargets.has(target)) return;
  // The accept closure holds the LIVE declared set: later merges into the
  // same Set are visible to the filter without reinstalling listeners.
  const accept = (event: Event, eventTarget: EventTarget): boolean =>
    acceptPendingIslandEvent(event, eventTarget, declared);
  for (const type of SUPPORTED_PRE_UPGRADE_EVENTS) {
    listenForPreUpgradeEvent(target, type, preUpgradePendingRecords, accept);
  }
  preUpgradeCaptureTargets.add(target);
  // Publish the per-root replay pair to the generated shell's neutral hook
  // (2026-11-21): the shell may not import THIS module, so the capture install is
  // the one moment the implementation becomes reachable from the shell's side.
  // Pages without capture install no replay pair. The shell still records its
  // activation decisions so a later installation can filter live hosts.
  installPreUpgradeReplayHook({
    replay: (root) => replayPreUpgradeCaptures(root),
    release: (root) => releasePreUpgradeCapturesFor(root),
  });
}

/** Replay captured pre-upgrade events owned by a successfully claimed root. */
export function replayPreUpgradeCaptures(root: Node): void {
  replayOwnedPreUpgradeEvents(root, adoptRootBucket(root), (record) => record.event);
}

/**
 * Per-element release at the activation decision — success or failure:
 * deterministically empty this root's own bucket, dropping its strong
 * event-target references in the same tick. Other roots' buckets and the
 * pool's still-pending records (#1170) are untouched. The shared listener
 * set stays installed for elements that have not yet activated.
 */
export function releasePreUpgradeCapturesFor(root: Node): void {
  adoptRootBucket(root).length = 0;
}

/**
 * Test-only structural introspection: how many records the registry retains
 * for `root`'s own bucket right now (0 for a released or never-adopted
 * root). Retention is pinned by state assertions like this one — the WeakMap
 * keying above is the memory guarantee itself.
 */
export function preUpgradeRetainedRecordCount(root: Node): number {
  return preUpgradeRootBuckets.get(root)?.length ?? 0;
}
