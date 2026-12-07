/**
 * The generated-element connection channels and lifetime roots: the
 * compiler-private host-record channels (context, host element, internals
 * states, property-change, error handler/report), the synthetic host records
 * the compiler's setup/recipe receive, the retained instance scope, the one
 * ElementInternals record, and the element's root resolution.
 *
 * Split out of `shell.ts` (Alpha18 bigpass-l2); every body below is the
 * original file's text, moved verbatim. This module is lower than the property
 * runtime: `shell-properties.ts` imports the internals attach point from here,
 * never the other way around.
 */
import { propDependencyChannel } from '../runtime/props.ts';
import { frameworkError } from '@openelement/protocol/errors';
import type { LifetimeScope } from '../lifetime-scope.ts';
import { retainGeneratedInstance } from './driver-ownership.ts';
import {
  assertGeneratedRootOptions,
  generatedRootKind,
  resolveGeneratedElementRoot,
  SHELL_ROOT_MODE_MISMATCH,
} from './root.ts';
import { descriptorError } from './descriptor.ts';
import type { GeneratedElementHost, GeneratedElementInstanceHost } from './descriptor.ts';
import { FORM_INTERNALS_UNAVAILABLE } from './shell-state.ts';
import type { ElementState, ErrorHandler, PropertyChangeListener } from './shell-state.ts';

/**
 * The compiler-private runtime property that carries the element a connection
 * belongs to. The generated code reads it when it builds the `env` argument of
 * an `onConnect(env)` / `onDispose(env)` callback. It is attached as a
 * NON-enumerable runtime property: the exported host types
 * (`GeneratedElementHost`, `GeneratedElementInstanceHost`) are unchanged, no
 * exported symbol is added, and no host-record key enumeration changes.
 */
const HOST_ELEMENT_PROPERTY = '__oe_hostElement';

/**
 * The compiler-private runtime property that registers an element-lifetime
 * `onPropertyChange` listener. Like `__oe_hostElement` it rides the instance
 * host record as a NON-enumerable property: no exported type or symbol changes.
 */
const PROPERTY_CHANGE_PROPERTY = '__oe_onPropertyChange';

/**
 * The compiler-private runtime property that registers the element-lifetime
 * `onError` handler(s) (`16b-EB`). Same posture as
 * `__oe_onPropertyChange`: a NON-enumerable property on the host records the
 * compiler-owned setup factory receives, so no exported type or symbol changes
 * and a depth-1 retained child's generated setup host can forward the channel
 * as a plain property.
 */
const ERROR_HANDLER_PROPERTY = '__oe_onError';

/**
 * Lazy access to the cached update error reporter. A retained child can
 * register its handler after the enclosing host record has been constructed,
 * so the reporter reads the live handler list at dispatch.
 */
const ERROR_REPORT_PROPERTY = '__oe_reportError';

/**
 * The compiler-private runtime property that exposes the element's
 * `CustomStateSet` (`ElementInternals.states`) to a generated component's env.
 * A getter: the one-shot internals record is attached on first read, so an
 * element that never touches custom states pays nothing.
 */
const INTERNALS_STATES_PROPERTY = '__oe_states';

/**
 * The shared lazy context adapter. The root registers providers on the
 * element anchor. Each retained hostless child uses its own child owner so
 * sibling providers stay isolated while both can resolve the root's context.
 */
const CONTEXT_SCOPE_PROPERTY = '__oe_context';

/** Give both host records the same lazy adapter over the element's anchor. */
function withContextChannel<T extends object>(
  record: T,
  element: HTMLElement,
  state: ElementState,
): T {
  Object.defineProperty(record, CONTEXT_SCOPE_PROPERTY, {
    get: () => {
      const createContext = state.features.context;
      if (createContext === undefined) {
        descriptorError('the generated context channel requires context support');
      }
      return (state.context ??= createContext(element)).channel;
    },
    enumerable: false,
    configurable: false,
  });
  return record;
}

/** Attach the owning element to a host record without changing its shape. */
function withHostElement<T extends object>(record: T, element: HTMLElement): T {
  Object.defineProperty(record, HOST_ELEMENT_PROPERTY, {
    value: element,
    enumerable: false,
    configurable: false,
    writable: false,
  });
  return record;
}

/**
 * Attach the element's custom-state channel to a host record. The getter
 * attaches `ElementInternals` on first read (the record is shared with the form
 * and closed-root paths, so a second attach is impossible) and returns the
 * live `CustomStateSet`.
 */
function withInternalsStates<T extends object>(
  record: T,
  element: HTMLElement,
  state: ElementState,
): T {
  Object.defineProperty(record, INTERNALS_STATES_PROPERTY, {
    get: () => ensureElementInternals(element, state).states,
    enumerable: false,
    configurable: false,
  });
  return record;
}

/**
 * Attach the element-lifetime change-registration channel to a host record.
 * Both host records carry it (the instance record the setup factory receives
 * and the connection record the recipe receives), so a depth-1 retained child's
 * generated setup host can forward the SAME channel as a plain property.
 */
function withPropertyChangeChannel<T extends object>(record: T, state: ElementState): T {
  Object.defineProperty(record, PROPERTY_CHANGE_PROPERTY, {
    value: (listener: PropertyChangeListener): void => {
      state.propertyChangeCallbacks.push(listener);
    },
    enumerable: false,
    configurable: false,
    writable: false,
  });
  return record;
}

/**
 * Attach the element-lifetime `onError` registration channel to a host record
 * (`16b-EB`). Both host records carry it, exactly like the change channel, so a
 * depth-1 retained child's generated setup host can forward the SAME channel as
 * a plain property. An element with no compiled `onError` never calls it and
 * pays one non-enumerable define per host record.
 */
function withErrorHandlerChannel<T extends object>(record: T, state: ElementState): T {
  Object.defineProperty(record, ERROR_HANDLER_PROPERTY, {
    value: (handler: ErrorHandler): void => {
      state.errorHandlers.push(handler);
    },
    enumerable: false,
    configurable: false,
    writable: false,
  });
  return record;
}

/**
 * Attach the update-phase error sink to a host record (`16b-EB`).
 *
 * A getter, so the reader observes whatever handlers are registered when a
 * refresh is subscribed (a retained child registers from its `<Name>__setup`,
 * which runs after the parent's host literals were built). The closure is
 * cached on the state because it re-reads the handler list at dispatch time —
 * caching it cannot make it stale.
 */
function withErrorReportChannel<T extends object>(
  record: T,
  element: HTMLElement,
  state: ElementState,
): T {
  Object.defineProperty(record, ERROR_REPORT_PROPERTY, {
    get: () => (state.errorReporter ??= errorReporterFor(element, state)),
    enumerable: false,
    configurable: false,
  });
  return record;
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
  let firstError: unknown;
  let failed = false;
  for (const handler of [...handlers]) {
    try {
      handler(env);
    } catch (handlerError) {
      if (!failed) {
        firstError = handlerError;
        failed = true;
      }
    }
  }
  if (failed) throw firstError;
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
  props: Readonly<Record<string, unknown>> = state.props,
): GeneratedElementHost<Record<string, unknown>> {
  return withContextChannel(
    withInternalsStates(
      withErrorReportChannel(
        withErrorHandlerChannel(
          withPropertyChangeChannel(
            withHostElement(
              {
                // `ensureInstance` publishes the retained setup record before this host is
                // built; the empty fallback keeps the contract total for a hand-built
                // descriptor that names neither factory.
                bindings: state.bindings ?? {},
                // The one logical instance (LC-2 nesting): the generated root body opens a
                // pass on it and retains direct hostless children. Omitted while no
                // instance exists (hand-built descriptor without createInstance); the
                // retention path is only emitted for a generated root, whose instance is
                // always established before this host is built.
                instance: state.instance ?? undefined,
                props,
                propsChanged: state.propsChanged,
                propDepsFor: propDependencyChannel((names) =>
                  names === null ? [state.propsChanged] : state.tracked.dependenciesFor(names),
                ),
              },
              element,
            ),
            state,
          ),
          state,
        ),
        element,
        state,
      ),
      element,
      state,
    ),
    element,
    state,
  );
}

export function snapshotProps(state: ElementState): Record<string, unknown> {
  return Object.fromEntries(
    state.descriptor.properties.map(({ name }) => [name, state.tracked.read(name)]),
  );
}

export function instanceHostFor(
  state: ElementState,
  element: HTMLElement,
): GeneratedElementInstanceHost<Record<string, unknown>> {
  return withContextChannel(
    withInternalsStates(
      withErrorReportChannel(
        withErrorHandlerChannel(
          withPropertyChangeChannel(
            withHostElement(
              {
                props: state.props,
                propsChanged: state.propsChanged,
              },
              element,
            ),
            state,
          ),
          state,
        ),
        element,
        state,
      ),
      element,
      state,
    ),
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
