/**
 * The optional ElementInternals capability: the one element-lifetime
 * `attachInternals()` record shared by form association, `env.states` and
 * closed-root discovery, plus the closed-root discovery helpers moved out of
 * `root.ts` so a non-internals production class never bundles them.
 */
import { frameworkError, RUNTIME_MESSAGES_ENABLED as verbose } from '@openelement/protocol/errors';
import type { ElementState, GeneratedElementInternalsFeature } from './shell-state.ts';
import { FORM_INTERNALS_UNAVAILABLE } from './shell-state.ts';
import { SHELL_CLOSED_ROOT_UNREACHABLE, type ElementInternalsRecord } from './root.ts';
import type { GeneratedElementFeatureHooks } from './feature-hooks.ts';

function closedRootFail(code: string, message: string | false, cause?: Error): never {
  throw frameworkError(code, `[generated-element] ${message || code}`, {
    phase: 'csr',
    cause,
  });
}

function closedRootFrom(internals: ElementInternals): ShadowRoot | null {
  if (!('shadowRoot' in internals)) {
    return closedRootFail(
      SHELL_CLOSED_ROOT_UNREACHABLE,
      verbose && 'internals.shadowRoot is unavailable, so a closed root cannot be discovered',
    );
  }
  return internals.shadowRoot;
}

function discoverClosedRoot(
  host: HTMLElement,
  discovery: ElementInternalsRecord,
): ShadowRoot | null {
  if (discovery.internals !== null) return closedRootFrom(discovery.internals);
  const attachInternals = (host as { attachInternals?: () => ElementInternals }).attachInternals;
  if (typeof attachInternals !== 'function') {
    return closedRootFail(
      SHELL_CLOSED_ROOT_UNREACHABLE,
      verbose && 'closed root discovery needs the platform internals channel',
    );
  }
  let internals: ElementInternals;
  try {
    internals = attachInternals.call(host);
  } catch (error) {
    return closedRootFail(
      SHELL_CLOSED_ROOT_UNREACHABLE,
      verbose &&
        'internals were already attached outside this shell, so a closed root is unreachable',
      error instanceof Error ? error : new Error(String(error)),
    );
  }
  // Store the instance before reading it: the shell now owns this one-shot
  // channel, and every retry must see the same internals and the same root.
  discovery.internals = internals;
  return closedRootFrom(internals);
}

/**
 * Attach the one element-lifetime ElementInternals record, failing closed with
 * a coded error when the platform cannot provide the channel. The record is
 * shared with closed-root discovery; a second attach is impossible by
 * construction (the record is checked first and the controller caches its
 * injected result).
 */
function attachElementInternals(element: HTMLElement, state: ElementState): ElementInternals {
  const existing = state.internalsRecord.internals;
  if (existing !== null) return existing;
  const attachInternals = (element as { attachInternals?: () => ElementInternals }).attachInternals;
  if (typeof attachInternals !== 'function') {
    throw frameworkError(
      FORM_INTERNALS_UNAVAILABLE,
      verbose
        ? '[generated-element] the platform does not provide the ElementInternals attach channel; ' +
            'form support is not claimed'
        : FORM_INTERNALS_UNAVAILABLE,
      { phase: 'csr' },
    );
  }
  let internals: ElementInternals;
  try {
    internals = attachInternals.call(element);
  } catch (error) {
    throw frameworkError(
      FORM_INTERNALS_UNAVAILABLE,
      verbose
        ? '[generated-element] could not attach ElementInternals; the one-shot channel was ' +
            'already consumed or the platform refused it'
        : FORM_INTERNALS_UNAVAILABLE,
      {
        phase: 'csr',
        cause: error instanceof Error ? error : new Error(String(error)),
      },
    );
  }
  state.internalsRecord.internals = internals;
  return internals;
}

interface GeneratedElementInternalsRuntime {
  attach(element: HTMLElement, state: ElementState): ElementInternals;
}

const internalsRuntime: GeneratedElementInternalsRuntime = {
  attach: attachElementInternals,
};

export const generatedElementInternals: GeneratedElementInternalsFeature =
  internalsRuntime as unknown as GeneratedElementInternalsFeature;

const featureHooks = internalsRuntime as unknown as GeneratedElementFeatureHooks;
featureHooks.attachHostChannels = (record, element, state) => {
  Object.defineProperty(record, '__oe_states', {
    get: () => attachElementInternals(element, state).states,
  });
};
featureHooks.statesFor = (element, state) => attachElementInternals(element, state).states;
featureHooks.discoverClosedRoot = discoverClosedRoot;
