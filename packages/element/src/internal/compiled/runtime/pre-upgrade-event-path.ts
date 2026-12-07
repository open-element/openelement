/**
 * The pre-upgrade event PATH kernel: the bounded record queue, the capture
 * listener, the composed-path ownership/filter rules and replay/release.
 *
 * Split out of `pre-upgrade-events.ts` (Alpha18 wave-5 size pass); every
 * declaration below is the original file's text, moved verbatim (only the
 * export keywords were added so the facade registry and the entry facade can
 * reach them). It imports nothing from the capture registry, so the registry
 * can build on it without a cycle.
 */
import { isPreUpgradeIslandSettled } from './pre-upgrade-replay-hook.ts';

export interface PreUpgradeEvent {
  readonly target: EventTarget;
  readonly type: string;
  readonly event?: Event;
  readonly init?: EventInit;
  /**
   * Capture order assigned by the page-lifetime capture that recorded this
   * event. A root replays only records that predate its first activation, so
   * a morph reconnect (cached claim activation) never re-handles an
   * interaction the live island already processed. Hand-built records omit
   * it and sort before every captured event.
   */
  readonly seq?: number;
}

export interface PreUpgradeEventCapture {
  readonly events: readonly PreUpgradeEvent[];
  stop(): void;
}

export interface CapturedPreUpgradeEvent extends PreUpgradeEvent {
  readonly event: Event;
  readonly seq: number;
}

export const SUPPORTED_PRE_UPGRADE_EVENTS: ReadonlySet<string> = new Set([
  'change',
  'click',
  'input',
  'keydown',
  'keyup',
  'pointerdown',
  'pointerup',
  'submit',
]);

/**
 * Hard bound on retained pre-upgrade records per page-lifetime capture.
 * One record per target/type; hits beyond the bound fail closed (the new
 * interaction is dropped, pending replays are never evicted). 64 covers a
 * large island page (8 event types x 8 pending islands) while keeping the
 * queue provably finite in a long-lived SPA.
 *
 * The cap is fixed, not LRU — evicting pending replays would silently
 * drop pre-hydration clicks; upgrade path is per-pending-root local capture
 * if a page ever legitimately exceeds this bound (no such page known).
 */
export const MAX_PRE_UPGRADE_CAPTURED_EVENTS = 64;

const consumedEventRecords = new WeakSet<object>();
const consumedEventObjects = new WeakSet<object>();
/**
 * Page-lifetime capture order. Bumped for every recorded interaction so a
 * claim root can distinguish pre-upgrade events (replayable) from
 * post-activation events the live island already handled (never replayed).
 */
let preUpgradeCaptureSequence = 0;
/**
 * First-activation cutoff per claim root. Pinned at a root's first replay
 * pass; later passes for the same root node (morph reconnect reuses the
 * cached claim activation) replay nothing newer. Keyed by root node, so a
 * nested pending island keeps its own later cutoff.
 */
const claimRootActivationSequence = new WeakMap<object, number>();

/**
 * Resolve the original interaction target for a captured event (#942).
 * Prefers the composed path head (shadow-aware) and falls back to the
 * retargeted event.target where composedPath is unavailable. Never throws:
 * a hostile or exotic event object degrades to event.target.
 */
function resolveCaptureTarget(event: Event): EventTarget | null {
  try {
    const withPath = event as Event & { composedPath?: () => EventTarget[] };
    if (typeof withPath.composedPath === 'function') {
      const path = withPath.composedPath();
      if (Array.isArray(path) && path.length > 0 && path[0]) return path[0];
    }
  } catch {
    // Fall through to event.target below.
  }
  return event.target;
}

function isIslandHostTag(node: unknown): boolean {
  try {
    const element = node as { localName?: unknown; tagName?: unknown };
    if (!element || typeof element !== 'object') return false;
    const rawName =
      typeof element.localName === 'string'
        ? element.localName
        : typeof element.tagName === 'string'
          ? element.tagName.toLowerCase()
          : '';
    return rawName.includes('-');
  } catch {
    return false;
  }
}

export function tagNameOf(node: unknown): string {
  try {
    const element = node as { localName?: unknown; tagName?: unknown };
    if (!element || typeof element !== 'object') return '';
    if (typeof element.localName === 'string') return element.localName.toLowerCase();
    if (typeof element.tagName === 'string') return element.tagName.toLowerCase();
    return '';
  } catch {
    return '';
  }
}

function eventPathNodes(event: Event, target: EventTarget): readonly unknown[] {
  try {
    const withPath = event as Event & { composedPath?: () => unknown };
    if (typeof withPath.composedPath === 'function') {
      const path = withPath.composedPath();
      if (Array.isArray(path)) return path;
    }
  } catch {
    // Fall through to the target-ancestor walk below.
  }
  // No composedPath (older harness / exotic event): walk the target chain
  // directly, crossing shadow boundaries through hosts where visible.
  const out: unknown[] = [];
  let current: unknown = target;
  let depth = 0;
  while (current && typeof current === 'object' && depth < 1024) {
    out.push(current);
    const node = current as { parentNode?: unknown; host?: unknown };
    if (node.parentNode) current = node.parentNode;
    else if (node.host) current = node.host;
    else break;
    depth++;
  }
  return out;
}

/**
 * Facade document-capture filter: only interactions that could belong to a
 * still-pending DECLARED OpenElement island enter the queue.
 *
 * The closest host on the composed path whose tag is in the entry's declared
 * set owns the event. A live inner island already received the interaction,
 * so a pending ancestor must never capture it for redispatch. A pending inner
 * island can still capture through a settled ancestor. Undeclared custom
 * elements never claim a queue slot on their own.
 *
 * Legacy: with no declared set (empty/omitted — direct kernel callers and
 * older ensure() calls without tags), falls back to the dash heuristic so
 * existing call sites keep working.
 */
function declaredTagCount(declaredTags: ReadonlySet<string> | readonly string[]): number {
  // Array.isArray does not narrow readonly arrays under strict settings;
  // branch on the runtime shape explicitly instead.
  if (typeof (declaredTags as ReadonlySet<string>).size === 'number') {
    return (declaredTags as ReadonlySet<string>).size;
  }
  return (declaredTags as readonly string[]).length;
}

export function acceptPendingIslandEvent(
  event: Event,
  target: EventTarget,
  declaredTags?: ReadonlySet<string> | readonly string[],
): boolean {
  try {
    const hasDeclared = declaredTags !== undefined && declaredTagCount(declaredTags) > 0;
    const path = eventPathNodes(event, target);
    if (hasDeclared) {
      const lookup = Array.isArray(declaredTags)
        ? new Set(declaredTags.map((tag) => tag.toLowerCase()))
        : (declaredTags as ReadonlySet<string>);
      for (const node of path) {
        const tag = tagNameOf(node);
        if (tag && lookup.has(tag)) return !isPreUpgradeIslandSettled(node as object);
      }
      return false;
    }
    for (const node of path) {
      if (!isIslandHostTag(node)) continue;
      // A pending host anywhere on the path (delayed / idle / visible /
      // nested-late / morph-added) keeps the record capturable.
      if (!isPreUpgradeIslandSettled(node as object)) return true;
    }
    // No island host (background) or every host settled (live traffic).
    return false;
  } catch {
    // Strict mode fails closed (never let an undecodable event occupy the
    // bounded queue); legacy mode preserves the old uncertainty-captures rule.
    const hasDeclared = declaredTags !== undefined && declaredTagCount(declaredTags) > 0;
    return !hasDeclared;
  }
}

function isDetachedTarget(target: EventTarget): boolean {
  try {
    const node = target as { isConnected?: unknown };
    return (node as { isConnected?: boolean }).isConnected === false;
  } catch {
    return false;
  }
}

/**
 * Drop records whose target left the document. Detached nodes can never
 * hydrate, so holding them only leaks memory until page end.
 */
export function pruneDetachedTargets(events: PreUpgradeEvent[]): void {
  for (let position = events.length - 1; position >= 0; position--) {
    if (isDetachedTarget(events[position].target)) events.splice(position, 1);
  }
}

/**
 * Bounded queue for a standalone capture or the facade's shared pending pool.
 * One latest record per target/type, with detached records swept under
 * pressure and removals expressible as order-preserving takes.
 */
export interface PreUpgradeRecordStore<Record extends PreUpgradeEvent = PreUpgradeEvent> {
  /** Retained records in capture order. */
  readonly events: Record[];
  /** Retain one latest record per target/type; drops the newcomer at the cap. */
  replaceFor(record: Record): void;
  /** Remove and return the matching records, order preserved. */
  takeWhere(predicate: (record: Record) => boolean): Record[];
  /** Deterministically drop every retained record. */
  clear(): void;
}

export function createPreUpgradeRecordStore<
  Record extends PreUpgradeEvent,
>(): PreUpgradeRecordStore<Record> {
  const events: Record[] = [];
  return {
    events,
    replaceFor(record: Record): void {
      // This lookup examines at most 64 slots and honors removals made by
      // releasePreUpgradeEvents through the same array.
      const position = events.findIndex(
        (pending) => pending.target === record.target && pending.type === record.type,
      );
      if (position !== -1) {
        events[position] = record;
        return;
      }
      if (events.length >= MAX_PRE_UPGRADE_CAPTURED_EVENTS) {
        // One detached sweep before failing closed: a burst of removals
        // (navigation / morph) must free budget for genuinely pending islands.
        pruneDetachedTargets(events);
        if (events.length >= MAX_PRE_UPGRADE_CAPTURED_EVENTS) return;
      }
      events.push(record);
    },
    takeWhere(predicate: (record: Record) => boolean): Record[] {
      const taken: Record[] = [];
      const kept: Record[] = [];
      for (const record of events) {
        (predicate(record) ? taken : kept).push(record);
      }
      // Classify before mutating the pool: composed ownership can throw.
      if (taken.length > 0) events.splice(0, events.length, ...kept);
      return taken;
    },
    clear(): void {
      events.length = 0;
    },
  };
}

/**
 * One listener records the real interaction at either entry point. Closed
 * shadow roots expose only the platform's retargeted path to document capture.
 */
export function listenForPreUpgradeEvent(
  root: EventTarget,
  type: string,
  store: Pick<PreUpgradeRecordStore<CapturedPreUpgradeEvent>, 'replaceFor'>,
  accept: (event: Event, target: EventTarget) => boolean,
): EventListener {
  const listener: EventListener = (event) => {
    const target = resolveCaptureTarget(event);
    if (!target || !accept(event, target)) return;
    store.replaceFor({ target, type, event, seq: ++preUpgradeCaptureSequence });
  };
  root.addEventListener(type, listener, { capture: true });
  return listener;
}

export function isNodeValue(value: unknown): value is Node {
  return (
    typeof value === 'object' && value !== null && 'nodeType' in value && 'childNodes' in value
  );
}

/**
 * One step up the composed tree. ShadowRoot.parentNode is null by spec, so
 * crossing out of a shadow tree goes through its host. Both fields are
 * standard: parentNode for ordinary nodes, host for shadow roots.
 */
export function composedParentNode(node: Node): Node | null {
  if (node.parentNode) return node.parentNode;
  const host = (node as { host?: unknown }).host;
  return isNodeValue(host) ? host : null;
}

/**
 * Canonical composed-tree ownership predicate shared by replay and release:
 * a target belongs to `root` when walking parentNode (crossing each shadow
 * root through its host) reaches `root`. Traversal only follows the target's
 * own ancestor chain, so unrelated shadow trees, sibling islands, and
 * detached subtrees never match.
 */
export function isInsideRoot(root: Node, target: EventTarget): target is Node {
  if (!isNodeValue(target)) return false;
  let current: Node | null = target;
  while (current) {
    if (current === root) return true;
    current = composedParentNode(current);
  }
  return false;
}

/**
 * Replay each captured record at most once, and only while its target remains
 * owned by this root. Records owned by OTHER roots stay pending: an element
 * that upgrades late (delayed/lazy island) must still receive its replay when
 * its own activation arrives (#1170), so an outside-root record is neither
 * replayed nor consumed here. Records captured after this root's first
 * activation stay pending too: the live island already handled them, and a
 * later pass for the same root (morph reconnect) must not re-handle them.
 */
export function replayPreUpgradeEvents(root: Node, captured: readonly PreUpgradeEvent[]): number {
  return replayOwnedPreUpgradeEvents(
    root,
    captured,
    (record) =>
      record.event ??
      (typeof globalThis.Event === 'function'
        ? new Event(record.type, {
            bubbles: true,
            cancelable: true,
            composed: true,
            ...record.init,
          })
        : undefined),
    (type) => SUPPORTED_PRE_UPGRADE_EVENTS.has(type),
  );
}

export function replayOwnedPreUpgradeEvents<Record extends PreUpgradeEvent>(
  root: Node,
  captured: readonly Record[],
  materialize: (record: Record) => Event | undefined,
  acceptsType?: (type: string) => boolean,
): number {
  // Pin this root's first-activation cutoff. Records captured after the pin
  // are interactions a live island already handled: replaying them on a
  // later pass for the same root (morph reconnect) would double-handle one
  // event per target/type. Records owned by other (nested, still-pending)
  // roots are unaffected: each root pins its own cutoff, and a skipped
  // record stays pending for the root it actually belongs to.
  const seenCutoff = claimRootActivationSequence.get(root as object);
  const cutoff = seenCutoff ?? preUpgradeCaptureSequence;
  if (seenCutoff === undefined) claimRootActivationSequence.set(root as object, cutoff);
  let replayed = 0;
  for (const record of captured) {
    if ((record.seq ?? 0) > cutoff) continue;
    if (consumedEventRecords.has(record)) continue;
    if (acceptsType !== undefined && !acceptsType(record.type)) {
      consumedEventRecords.add(record);
      continue;
    }
    if (!isInsideRoot(root, record.target)) continue;
    const target = record.target;
    if (record.event && typeof record.event === 'object') {
      if (consumedEventObjects.has(record.event)) {
        consumedEventRecords.add(record);
        continue;
      }
      consumedEventObjects.add(record.event);
    }
    consumedEventRecords.add(record);
    // Fail closed on detached targets: an interaction whose node left the
    // document before its island hydrated replays nowhere (never throws,
    // never delivers to a recycled node, never retries on a later upgrade).
    if (
      isNodeValue(target) &&
      typeof target.isConnected === 'boolean' &&
      target.isConnected === false
    ) {
      continue;
    }
    if (typeof target.dispatchEvent !== 'function') continue;
    const event = materialize(record);
    if (!event) continue;
    target.dispatchEvent(event);
    replayed++;
  }
  return replayed;
}

/**
 * Release the captured records owned by one activated root, dropping the
 * strong references to their event targets (including detached DOM). Runs at
 * that element's activation decision — success or failure — so retained
 * records never outlive it (the M1 leak). Records owned by other roots stay
 * pending for their own activation. The capture's listener set is untouched:
 * one fixed listener set per page is installed once by the generated entry
 * and is not the leak.
 */
export function releasePreUpgradeEvents(root: Node, captured: readonly PreUpgradeEvent[]): void {
  const events = captured as PreUpgradeEvent[];
  for (let index = events.length - 1; index >= 0; index--) {
    if (isInsideRoot(root, events[index].target)) events.splice(index, 1);
  }
  // Removal / navigation / morph replacement detaches pending targets that
  // no activation will ever own: sweep them with every release so they never
  // survive to page end waiting for an island that is already gone.
  pruneDetachedTargets(events);
}
