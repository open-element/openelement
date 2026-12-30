/**
 * The generated-element connection channels and lifetime roots: the
 * compiler-private host-record channels (context, host element, internals
 * states, property-change, error handler/report), the synthetic host records
 * the compiler's setup/recipe receive, the retained instance scope, the one
 * ElementInternals record, and the element's root resolution.
 *
 */
import { propDependencyChannel } from '../runtime/props.ts';
import { FirstErrorSink } from '../first-error.ts';
import { frameworkError, RUNTIME_MESSAGES_ENABLED as verbose } from '@openelement/protocol/errors';
import { CLAIM_REHEARSAL_PROPERTY } from '@openelement/protocol/part-program';
import type { LifetimeScope } from '../lifetime-scope.ts';
import { retainGeneratedInstance } from './driver-ownership.ts';
import {
  assertGeneratedLightRoot,
  assertGeneratedRootOptions,
  generatedRootKind,
  resolveGeneratedElementRoot,
  SHELL_ROOT_MODE_MISMATCH,
} from './root.ts';
import { descriptorError } from './descriptor-contract.ts';
import type { GeneratedElementHost, GeneratedElementInstanceHost } from './descriptor.ts';
import type { ElementState, ErrorHandler, PropertyChangeListener } from './shell-state.ts';
import { featureHook, statesForFeature } from './feature-hooks.ts';

function inClaimRehearsal(state: ElementState): boolean {
  return (
    (state.instance as unknown as Record<string, unknown> | null)?.[CLAIM_REHEARSAL_PROPERTY] ===
    true
  );
}

/**
 * Connection and instance hosts expose the same non-enumerable channels.
 * Internals and context are acquired only when a generated callback reads them.
 */
function attachHostChannels<T extends object>(
  record: T,
  element: HTMLElement,
  state: ElementState,
): T {
  const attached = Object.defineProperties(record, {
    __oe_hostElement: { value: element },
    customElementRegistry: { value: state.root?.customElementRegistry },
    __oe_onPropertyChange: {
      value: (listener: PropertyChangeListener) => {
        if (inClaimRehearsal(state)) return;
        state.propertyChangeCallbacks.push(listener);
      },
    },
    __oe_onError: {
      value: (handler: ErrorHandler) => {
        if (inClaimRehearsal(state)) return;
        state.errorHandlers.push(handler);
      },
    },
    __oe_reportError: {
      get: () => (state.errorReporter ??= errorReporterFor(element, state)),
    },
  });
  for (const hook of state.hooks) hook.attachHostChannels?.(attached, element, state);
  return attached;
}

/**
 * Dispatch to a stable snapshot. Connect rollback may have already cleared
 * the live handler list. Every handler runs and the first handler error wins.
 * The environment carries the failed phase's signal and attaches internals
 * only if a handler reads states.
 */
export function runErrorHandlers(
  element: HTMLElement,
  state: ElementState,
  signal: AbortSignal,
  error: unknown,
  handlers: readonly ErrorHandler[],
): void {
  const env = {
    host: element,
    signal,
    error,
    get states(): CustomStateSet {
      return statesForFeature(state, element);
    },
  };
  // Snapshot: a handler that registers another handler must not run it for the
  // error that was raised before its registration.
  const failures = new FirstErrorSink();
  for (const handler of [...handlers]) failures.run(() => handler(env));
  failures.throwIfFailed();
}

/**
 * A shared already-aborted signal for the one case where a capture point has no
 * live scope to name: a connect-phase failure that happened BEFORE any
 * connection/instance scope existed. A handler that inspects `signal.aborted`
 * then correctly learns "there is no live connection".
 */
const noLiveScopeController = new AbortController();
noLiveScopeController.abort();
export const NO_LIVE_SCOPE_SIGNAL: AbortSignal = noLiveScopeController.signal;

/**
 * Resolve handlers and the instance signal at dispatch. Late registrations
 * own earlier subscriptions and clearing the handlers restores propagation.
 */
function errorReporterFor(element: HTMLElement, state: ElementState): (error: unknown) => void {
  return (error: unknown): void => {
    const handlers = state.errorHandlers;
    if (handlers.length === 0) throw error;
    runErrorHandlers(
      element,
      state,
      state.instance?.signal ?? NO_LIVE_SCOPE_SIGNAL,
      error,
      handlers,
    );
  };
}

export function hostFor(
  state: ElementState,
  element: HTMLElement,
  props: Readonly<Record<string, unknown>> = state.tracked.props,
): GeneratedElementHost<Record<string, unknown>> {
  return attachHostChannels(
    {
      // Private claim channel like propDepsFor. Initial SSR adoption has no retained roots.
      retained: state.ownedNodes,
      bindings: state.bindings ?? {},
      instance: state.instance ?? undefined,
      props,
      propsChanged: state.tracked.version,
      propDepsFor: propDependencyChannel((names) =>
        names === null ? [state.tracked.version] : state.tracked.dependenciesFor(names),
      ),
    },
    element,
    state,
  );
}

export function snapshotProps(state: ElementState): Record<string, unknown> {
  return Object.fromEntries(
    state.descriptor.properties.map(({ name }) => [name, state.tracked.read(name)]),
  );
}

function instanceHostFor(
  state: ElementState,
  element: HTMLElement,
): GeneratedElementInstanceHost<Record<string, unknown>> {
  return attachHostChannels(
    {
      props: state.tracked.props,
      propsChanged: state.tracked.version,
    },
    element,
    state,
  );
}

export function ensureInstance(state: ElementState, element: HTMLElement): LifetimeScope {
  return retainGeneratedInstance(state, (instance) =>
    state.descriptor.createInstance !== undefined
      ? state.descriptor.createInstance(instance, instanceHostFor(state, element))
      : {},
  );
}

/** A light host is its own root. Check for a conflicting shadow root only on first resolution. */
export function lightRootFor(element: HTMLElement, state: ElementState): HTMLElement {
  if (state.descriptor.rootMode !== 'light')
    descriptorError(verbose && 'the light shell requires a light root');
  if (state.root === null) {
    assertGeneratedLightRoot(element);
    state.root = element;
    state.rootKind = 'light';
  }
  return element;
}

/**
 * Retain the root before validating its options. A retry must report the
 * same mismatch and must never attach a second root or clear borrowed DOM.
 */
export function rootFor(element: HTMLElement, state: ElementState): HTMLElement | ShadowRoot {
  if (state.root !== null) {
    const expected = generatedRootKind(state.descriptor.rootMode);
    if (state.rootKind !== expected) {
      throw frameworkError(
        SHELL_ROOT_MODE_MISMATCH,
        verbose
          ? `[generated-element] retained root kind ${String(state.rootKind)} does not match descriptor root ${JSON.stringify(state.descriptor.rootMode)}`
          : SHELL_ROOT_MODE_MISMATCH,
        { phase: 'csr' },
      );
    }
    if (state.rootKind !== 'light') {
      assertGeneratedRootOptions(
        state.root as ShadowRoot,
        state.rootKind,
        state.descriptor.delegatesFocus,
      );
    }
    return state.root;
  }
  const resolved = resolveGeneratedElementRoot(
    element,
    state.descriptor.rootMode,
    state.descriptor.delegatesFocus,
    state.internalsRecord,
    featureHook(state, 'discoverClosedRoot'),
  );
  state.root = resolved.root;
  state.rootKind = resolved.kind;
  state.rootCreatedByShell = resolved.created;
  if (resolved.kind !== 'light') {
    assertGeneratedRootOptions(
      resolved.root as ShadowRoot,
      resolved.kind,
      state.descriptor.delegatesFocus,
    );
  }
  return resolved.root;
}
