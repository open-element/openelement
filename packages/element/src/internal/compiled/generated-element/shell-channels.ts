/**
 * The generated-element connection channels and lifetime roots: the
 * compiler-private host-record channels (context, host element, internals
 * states, property-change, error handler/report), the synthetic host records
 * the compiler's setup/recipe receive, the retained instance scope, the one
 * ElementInternals record, and the element's root resolution.
 *
 * `shell-properties.ts` imports the internals attach point from here,
 * never the other way around.
 */
import { propDependencyChannel } from '../runtime/props.ts';
import type { ContextScopeChannel } from '../runtime/context.ts';
import { FirstErrorSink } from '../first-error.ts';
import { frameworkError, RUNTIME_MESSAGES_ENABLED as verbose } from '@openelement/protocol/errors';
import { CLAIM_REHEARSAL_PROPERTY } from '@openelement/protocol/part-program';
import { signal } from '../../signal/preact-engine.ts';
import type { LifetimeScope } from '../lifetime-scope.ts';
import { retainGeneratedInstance } from './driver-ownership.ts';
import {
  assertGeneratedLightRoot,
  assertGeneratedRootOptions,
  generatedRootKind,
  resolveGeneratedElementRoot,
  SHELL_ROOT_MODE_MISMATCH,
} from './root.ts';
import { descriptorError } from './descriptor.ts';
import type { GeneratedElementHost, GeneratedElementInstanceHost } from './descriptor.ts';
import { FORM_INTERNALS_UNAVAILABLE } from './shell-state.ts';
import type { ElementState, ErrorHandler, PropertyChangeListener } from './shell-state.ts';

function inClaimRehearsal(state: ElementState): boolean {
  return (
    (state.instance as unknown as Record<string, unknown> | null)?.[CLAIM_REHEARSAL_PROPERTY] ===
    true
  );
}

function createRehearsalContextChannel(): ContextScopeChannel {
  const channel: ContextScopeChannel = {
    use: (token) => signal(token.defaultValue),
    provider: () => {},
    owner: () => channel,
  };
  return channel;
}

const REHEARSAL_CONTEXT_CHANNEL: ContextScopeChannel = createRehearsalContextChannel();

const stateContextChannels = new WeakMap<ElementState, ContextScopeChannel>();

function contextChannelForState(state: ElementState, element: HTMLElement): ContextScopeChannel {
  const cached = stateContextChannels.get(state);
  if (cached !== undefined) return cached;
  const liveChannel = (): ContextScopeChannel => {
    const createContext = state.features.context;
    if (createContext === undefined) {
      descriptorError(verbose && 'the generated context channel requires context support');
    }
    return (state.context ??= createContext(element)).channel;
  };
  const channel: ContextScopeChannel = {
    use: (token) =>
      inClaimRehearsal(state) ? REHEARSAL_CONTEXT_CHANNEL.use(token) : liveChannel().use(token),
    provider: (token, read) => {
      if (inClaimRehearsal(state)) return;
      liveChannel().provider(token, read);
    },
    owner: () => (inClaimRehearsal(state) ? REHEARSAL_CONTEXT_CHANNEL : liveChannel().owner()),
  };
  stateContextChannels.set(state, channel);
  return channel;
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
  return Object.defineProperties(record, {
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
    __oe_states: {
      get: () => ensureElementInternals(element, state).states,
    },
    __oe_context: {
      get: () => contextChannelForState(state, element),
    },
  });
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
      return ensureElementInternals(element, state).states;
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

/**
 * Attach the one element-lifetime ElementInternals record, failing closed with
 * a coded error when the platform cannot provide the channel. The record is
 * shared with closed-root discovery; a second attach is impossible by
 * construction (the record is checked first and the controller caches its
 * injected result).
 */
export function ensureElementInternals(
  element: HTMLElement,
  state: ElementState,
): ElementInternals {
  const existing = state.internalsRecord.internals;
  if (existing !== null) return existing;
  const attachInternals = (element as { attachInternals?: () => ElementInternals }).attachInternals;
  if (typeof attachInternals !== 'function') {
    throw frameworkError(
      FORM_INTERNALS_UNAVAILABLE,
      '[generated-element] formAssociated requires ElementInternals.attachInternals(), which this ' +
        'platform does not provide; form support is not claimed',
      { phase: 'csr' },
    );
  }
  let internals: ElementInternals;
  try {
    internals = attachInternals.call(element);
  } catch (error) {
    throw frameworkError(
      FORM_INTERNALS_UNAVAILABLE,
      '[generated-element] formAssociated could not attach ElementInternals; the one-shot ' +
        'channel was already consumed or the platform refused it',
      {
        phase: 'csr',
        cause: error instanceof Error ? error : new Error(String(error)),
      },
    );
  }
  state.internalsRecord.internals = internals;
  return internals;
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
        `[generated-element] retained root kind ${String(state.rootKind)} does not match descriptor root ${JSON.stringify(state.descriptor.rootMode)}`,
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
