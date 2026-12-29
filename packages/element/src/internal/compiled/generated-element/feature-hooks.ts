/**
 * The generic hook seam between the generated-element shell and its injected
 * feature modules (form, context, internals, styles).
 *
 * The shell iterates these hooks instead of importing an optional subsystem,
 * so a production class whose feature object omits that subsystem never pulls
 * its module (and its diagnostics/helpers) into the bundle.
 */
import { RUNTIME_MESSAGES_ENABLED as verbose } from '@openelement/protocol/errors';
import { descriptorError } from './descriptor-contract.ts';
import type {
  FormMapping,
  GeneratedElementDescriptor,
  NormalizedProperty,
} from './descriptor-contract.ts';
import type { ElementInternalsRecord } from './root.ts';
import type { GeneratedClaimRecoveryRequest } from './claim-recovery.ts';
import type { Projection } from '../runtime/recipe.ts';
import type {
  ElementState,
  GeneratedElementConstructor,
  GeneratedElementFeatures,
} from './shell-state.ts';

export type RecoverClaimFunction = (
  root: HTMLElement | ShadowRoot,
  cause: unknown,
  request: GeneratedClaimRecoveryRequest,
) => Projection<Record<string, unknown>>;

export interface GeneratedElementFeatureHooks {
  normalizeForm?(
    descriptor: GeneratedElementDescriptor,
    properties: readonly NormalizedProperty[],
  ): FormMapping | null;
  installClass?(constructor: GeneratedElementConstructor, formMapping: FormMapping | null): void;
  attachHostChannels?(record: object, element: HTMLElement, state: ElementState): void;
  connectState?(state: ElementState): void;
  disconnectState?(state: ElementState): void;
  disposeState?(state: ElementState): void;
  refreshState?(state: ElementState): void;
  statesFor?(element: HTMLElement, state: ElementState): CustomStateSet;
  discoverClosedRoot?(host: HTMLElement, discovery: ElementInternalsRecord): ShadowRoot | null;
  recoverClaim?(
    root: HTMLElement | ShadowRoot,
    cause: unknown,
    request: GeneratedClaimRecoveryRequest,
  ): Projection<Record<string, unknown>>;
  /**
   * Production-client seam: load the recovery implementation only when an
   * initial connected claim actually throws a recoverable mismatch. Normal
   * hydration pays zero bytes for the recovery chunk.
   */
  loadClaimRecovery?(): Promise<RecoverClaimFunction>;
}

/** Flatten one class's feature map into the hook records the shell invokes. */
export function collectFeatureHooks(
  features: GeneratedElementFeatures,
): readonly GeneratedElementFeatureHooks[] {
  const hooks: GeneratedElementFeatureHooks[] = [];
  for (const feature of Object.values(features)) {
    if (feature !== null && (typeof feature === 'function' || typeof feature === 'object')) {
      hooks.push(feature as GeneratedElementFeatureHooks);
    }
  }
  return hooks;
}

export type StateFeatureHookName =
  | 'connectState'
  | 'disconnectState'
  | 'disposeState'
  | 'refreshState';

/** Run one state-scoped hook across every injected feature that provides it. */
export function runFeatureHooks(state: ElementState, name: StateFeatureHookName): void {
  for (const hook of state.hooks) {
    const fn = hook[name];
    if (fn !== undefined) (fn as (state: ElementState) => void)(state);
  }
}

/** Find one feature hook (first provider wins; the compiler injects at most one). */
export function featureHook<K extends keyof GeneratedElementFeatureHooks>(
  state: ElementState,
  name: K,
): GeneratedElementFeatureHooks[K] | undefined {
  for (const hook of state.hooks) {
    const fn = hook[name];
    if (fn !== undefined) return fn;
  }
  return undefined;
}

/** Find the production asynchronous recovery loader, when one is injected. */
export function claimRecoveryLoader(
  state: ElementState,
): (() => Promise<RecoverClaimFunction>) | undefined {
  for (const hook of state.hooks) {
    const load = hook.loadClaimRecovery;
    if (load !== undefined) return () => load.call(hook);
  }
  return undefined;
}

/** The element's CustomStateSet, supplied only when the internals feature is injected. */
export function statesForFeature(state: ElementState, element: HTMLElement): CustomStateSet {
  for (const hook of state.hooks) {
    if (hook.statesFor !== undefined) return hook.statesFor(element, state);
  }
  descriptorError(verbose && 'element states require the internals feature');
}
