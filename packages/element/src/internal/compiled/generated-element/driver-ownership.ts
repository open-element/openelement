import { STYLE_SHEET_URL, type StyleSheetLike } from '@openelement/protocol/style-sheet';
import type { CompiledStyleScope } from '../../../open-element-styles.ts';
import type { ClaimRecoveryLedger, GeneratedClaimRecoveryRequest } from './claim-recovery.ts';
import { getClaimMismatchInfo, LEAF_CLAIM_MISMATCH } from '../runtime/claim-invariants.ts';
import { isNestedClaimRegionError } from '../runtime/claim-pass.ts';
import { hasMarkedInlineStyleNode } from '../style-link-tags.ts';
import { LifetimeScope } from '../lifetime-scope.ts';
import { claimRecipe, insertRecipe, type Recipe, type Projection } from '../runtime/recipe.ts';
import {
  releasePreUpgradeCapturesFor,
  replayPreUpgradeCaptures,
} from '../runtime/pre-upgrade-replay-hook.ts';

/**
 * Create and retain the element/island-lifetime instance scope and its setup
 * record (LC-0). Called from the first connect's call-once/retain site.
 *
 * The setup factory receives a real owner: setup-owned resources register on it
 * and are released only by explicit teardown. A throw is rolled back HERE with
 * every setup cleanup attempted (detach mode, because a failed setup never
 * attaches a region) and the ORIGINAL setup error rethrown; the fields are
 * cleared so the next connect retries setup on a fresh instance.
 */
export function retainGeneratedInstance(
  state: {
    instance: LifetimeScope | null;
    bindings: Readonly<Record<string, unknown>> | null;
  },
  createBindings: (instance: LifetimeScope) => Readonly<Record<string, unknown>>,
): LifetimeScope {
  const existing = state.instance;
  if (existing !== null) return existing;
  const instance = new LifetimeScope();
  try {
    const record = createBindings(instance);
    state.instance = instance;
    state.bindings = record;
    return instance;
  } catch (error) {
    try {
      instance.dispose(true);
    } catch {
      // Keep the original setup error; every cleanup was still attempted.
    }
    state.instance = null;
    state.bindings = null;
    throw error;
  }
}

/**
 * Release a FAILED connect's own state without letting a cleanup error replace
 * the original connect/claim error: every step runs, in order, errors dropped.
 */
export function releaseIgnoringErrors(steps: readonly (() => void)[]): void {
  for (const step of steps) {
    try {
      step();
    } catch {
      // The original connect/claim error is what surfaces.
    }
  }
}

// Only light roots and newly created shadow roots need declared sheets.
// Adopted DSD roots already have marked stylesheet links.
export function adoptGeneratedClientStyles(
  scope: CompiledStyleScope,
  root: HTMLElement | ShadowRoot,
  constructor: unknown,
  styles: readonly StyleSheetLike[],
  canAdoptDeclared: boolean,
): void {
  const selected = generatedClientStyles(constructor, styles, canAdoptDeclared, root);
  if (selected !== undefined) scope.connect(root, selected);
}

export function generatedClientStyles(
  constructor: unknown,
  styles: readonly StyleSheetLike[],
  canAdoptDeclared: boolean,
  root?: HTMLElement | ShadowRoot,
): readonly StyleSheetLike[] | undefined {
  // Dev installs mutable sheets on the constructor, even for adopted DSD roots.
  const devLive = (constructor as { __oeDevLiveStyles?: readonly StyleSheetLike[] } | undefined)
    ?.__oeDevLiveStyles;
  if (devLive !== undefined && devLive.length > 0) {
    return devLive;
  }
  if (canAdoptDeclared) return styles.length > 0 ? styles : undefined;
  // An adopted DSD shadow root whose template delivered no marked inline
  // `<style data-oe-static-styles>` node (an older/synthetic host artifact)
  // still needs its inline standalone sheets; URL-bearing sheets keep the
  // existing link-identity guard. A marked external `<link>` is a different
  // resource and must not suppress inline adoption; only a direct marked
  // `<style>` delivery child skips adoption so the server delivery stays the
  // one copy.
  if (root === undefined || root.nodeType !== 11 || hasMarkedInlineStyleNode(root)) {
    return undefined;
  }
  const inline = styles.filter((sheet) => {
    const url = (sheet as { [STYLE_SHEET_URL]?: unknown })[STYLE_SHEET_URL];
    return typeof url !== 'string' || url === '';
  });
  return inline.length > 0 ? inline : undefined;
}

// A synchronous initial subscription may detach the host before its projection
// and unsubscribe callback exist. Keep the re-entry guard until both are ready.
export type Connecting = boolean | 'removed';

export type RegionState = 'unobserved' | 'present' | 'absent' | 'mounted-only';

export function observeGeneratedRegion(
  state: { regionState: RegionState },
  root: HTMLElement | ShadowRoot,
  canClaimExisting: boolean,
): void {
  if (state.regionState === 'unobserved') {
    state.regionState = canClaimExisting && root.childNodes.length > 0 ? 'present' : 'absent';
  }
}

const everProjectedStates = new WeakSet<object>();

export type RecoveryFunction = (
  root: HTMLElement | ShadowRoot,
  cause: unknown,
  request: GeneratedClaimRecoveryRequest,
) => Projection<Record<string, unknown>>;

export interface GeneratedRegionProjectionOptions {
  readonly allowRecovery?: boolean;
  readonly instance?: LifetimeScope | null;
  readonly ledger?: ClaimRecoveryLedger;
  readonly recover?: RecoveryFunction;
  /**
   * Production client loader: the recovery chunk is fetched only after a
   * recoverable initial mismatch has actually been observed.
   */
  readonly loadRecover?: () => Promise<RecoveryFunction>;
}

/**
 * One deferred recovery ticket. `complete` runs the recovery implementation
 * against the captured request and commits the region-state bookkeeping only
 * after recovery succeeds; a rejection leaves the original fail-closed error.
 */
export interface ClaimRecoveryTicket {
  readonly error: unknown;
  readonly complete: (recover: RecoveryFunction) => Projection<Record<string, unknown>>;
}

export type RecoveringRegionOutcome =
  | {
      readonly projection: Projection<Record<string, unknown>>;
      readonly recovery: null;
    }
  | { readonly projection: null; readonly recovery: ClaimRecoveryTicket };

export interface RecoveringRegionAttempt {
  readonly canClaim: boolean;
  readonly claim: (
    owner: LifetimeScope,
    parent: HTMLElement | ShadowRoot,
  ) => Projection<Record<string, unknown>>;
  readonly mount: (
    owner: LifetimeScope,
    parent: HTMLElement | ShadowRoot,
  ) => Projection<Record<string, unknown>>;
}

/**
 * The ONE recovery admission rule (spec 03 "Claim 与生产自愈"): only an initial
 * connected, mid-position (`where !== '/0'`) `element-tag` mismatch may enter
 * local repair or host remount. Root `/0`, leading/trailing extra nodes,
 * reconnect and nested claim regions fail closed.
 */
function isRecoverableInitialClaimMismatch(error: unknown): boolean {
  if (typeof error !== 'object' || error === null) return false;
  if (!('code' in error) || error.code !== LEAF_CLAIM_MISMATCH) return false;
  if (isNestedClaimRegionError(error)) return false;
  const info = getClaimMismatchInfo(error);
  return (
    info?.kind === 'element-tag' &&
    info.expectedTag !== undefined &&
    info.expectedTag !== '' &&
    info.where !== undefined &&
    info.where !== '/0'
  );
}

/**
 * Project one generated region through the shared initial-claim recovery gate.
 * Both the recipe-backed full shell and the direct shadow lane call this with
 * their own claim/mount attempts, so both recover a first-connect SSR mismatch
 * the same way and report the same telemetry.
 */
export function prepareRecoveringRegion(
  state: { regionState: RegionState },
  owner: LifetimeScope,
  parent: HTMLElement | ShadowRoot,
  attempt: RecoveringRegionAttempt,
  options?: GeneratedRegionProjectionOptions,
): RecoveringRegionOutcome {
  if (state.regionState === 'present' || state.regionState === 'mounted-only') {
    try {
      const projection = attempt.claim(owner, parent);
      everProjectedStates.add(state);
      return { projection, recovery: null };
    } catch (error) {
      if (
        options?.allowRecovery !== true ||
        state.regionState !== 'present' ||
        !attempt.canClaim ||
        (options.recover === undefined && options.loadRecover === undefined) ||
        everProjectedStates.has(state) ||
        !parent.isConnected ||
        !isRecoverableInitialClaimMismatch(error)
      ) {
        throw error;
      }
      const info = getClaimMismatchInfo(error);
      const request: GeneratedClaimRecoveryRequest = {
        owner,
        instance: options.instance ?? null,
        ledger: options.ledger,
        expectedTag: info?.expectedTag ?? '',
        claim: (claimOwner, target) => attempt.claim(claimOwner, target),
        mount: (mountOwner, target) => attempt.mount(mountOwner, target),
      };
      return {
        projection: null,
        recovery: {
          error,
          complete: (recover) => {
            const projection = recover(parent, error, request);
            everProjectedStates.add(state);
            state.regionState = 'present';
            return projection;
          },
        },
      };
    }
  }
  const projection = attempt.mount(owner, parent);
  everProjectedStates.add(state);
  state.regionState = attempt.canClaim ? 'present' : 'mounted-only';
  return { projection, recovery: null };
}

export function projectRecoveringRegion(
  state: { regionState: RegionState },
  owner: LifetimeScope,
  parent: HTMLElement | ShadowRoot,
  attempt: RecoveringRegionAttempt,
  options?: GeneratedRegionProjectionOptions,
): Projection<Record<string, unknown>> {
  const outcome = prepareRecoveringRegion(state, owner, parent, attempt, options);
  if (outcome.recovery === null) return outcome.projection;
  if (options?.recover === undefined) throw outcome.recovery.error;
  return outcome.recovery.complete(options.recover);
}

export function prepareGeneratedRegion(
  state: { regionState: RegionState },
  owner: LifetimeScope,
  recipe: Recipe<Record<string, unknown>>,
  parent: HTMLElement | ShadowRoot,
  options?: GeneratedRegionProjectionOptions,
): RecoveringRegionOutcome {
  return prepareRecoveringRegion(
    state,
    owner,
    parent,
    {
      canClaim: recipe.claim !== undefined,
      claim: (claimOwner, target) => claimRecipe(claimOwner, recipe, target),
      mount: (mountOwner, target) => insertRecipe(mountOwner, recipe, target),
    },
    options,
  );
}

export function projectGeneratedRegion(
  state: { regionState: RegionState },
  owner: LifetimeScope,
  recipe: Recipe<Record<string, unknown>>,
  parent: HTMLElement | ShadowRoot,
  options?: GeneratedRegionProjectionOptions,
): Projection<Record<string, unknown>> {
  const outcome = prepareGeneratedRegion(state, owner, recipe, parent, options);
  if (outcome.recovery === null) return outcome.projection;
  if (options?.recover === undefined) throw outcome.recovery.error;
  return outcome.recovery.complete(options.recover);
}

/** A mounted recipe without a claim body must release its nodes before a remount. */
export function forgetMountOnlyRegion(
  state: { regionState: RegionState; ownedNodes: readonly Node[] | null },
  projection: Projection<Record<string, unknown>> | null,
): boolean {
  if (projection === null || state.regionState !== 'mounted-only') return false;
  state.regionState = 'absent';
  state.ownedNodes = null;
  return true;
}

export function replayFirstGeneratedConnection(element: HTMLElement, hadInstance: boolean): void {
  // The capture registry discards detached targets. A host removed and
  // reinserted during setup can still own its original live controls.
  if (!hadInstance) replayPreUpgradeCaptures(element);
}

interface ConnectionState {
  connecting: Connecting;
  connection: LifetimeScope | null;
}

/** During setup wait for the cleanup. During replay the live connection can
 * be released immediately, so a synchronous move must be able to reconnect. */
export function deferGeneratedDisconnect(state: ConnectionState): boolean {
  if (state.connecting && !state.connection) {
    state.connecting = 'removed';
    return true;
  }
  state.connecting = false;
  return false;
}

export function finishGeneratedConnection(
  element: HTMLElement,
  state: ConnectionState,
  hadInstance: boolean,
  driver: { connectedCallback(): void; disconnectedCallback(): void },
): void {
  const removed = state.connecting === 'removed';
  state.connecting = false;
  // A reconnect nested in the first replay must not empty its remaining events.
  if (!hadInstance) releasePreUpgradeCapturesFor(element);
  // Failed connects have already rolled back. Finish a successful projection
  // through the driver itself, without replaying subclass lifecycle callbacks.
  if (removed && state.connection) {
    driver.disconnectedCallback.call(element);
    if (element.isConnected) driver.connectedCallback.call(element);
  }
}
