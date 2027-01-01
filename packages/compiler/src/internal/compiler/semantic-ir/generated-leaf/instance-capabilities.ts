/**
 * Which module-level features need a host channel forwarded: the context,
 * states, property-change, error-boundary, host-access and env-form lifecycle
 * gates, and the per-reference-site literal fields a retained child needs.
 */

import type { FunctionModelComponentRef } from '../../semantic-core/function-frontend.ts';
import { type EmitState } from './emission-state.ts';
import { ERROR_REPORT_PROPERTY } from './emission-names.ts';
import { moduleUsesErrorBoundary } from './emission-features.ts';
import {
  CONTEXT_SCOPE_PROPERTY,
  ERROR_HANDLER_PROPERTY,
  FORM_INTERNALS_PROPERTY,
  HOST_ELEMENT_PROPERTY,
  PROPERTY_CHANGE_PROPERTY,
  STATES_PROPERTY,
} from './instance-records.ts';

/**
 * Whether any component in the module uses a `16b-CTX` intrinsic. The channel is
 * forwarded through the host-record literals only for such a module, so every
 * other module keeps its exact bytes.
 */
export function moduleUsesContext(state: Pick<EmitState, 'componentByName'>): boolean {
  for (const component of state.componentByName.values()) {
    if (component.contextProviders.length > 0) return true;
    if (component.resources.some((resource) => resource.kind === 'context')) return true;
  }
  return false;
}

/**
 * Whether any component in the module reads the lifecycle `states` channel.
 * Such a module needs the ElementInternals capability injected; every other
 * module keeps the production bundle free of the internals subsystem.
 */
export function moduleUsesStates(state: Pick<EmitState, 'componentByName'>): boolean {
  for (const component of state.componentByName.values()) {
    if (component.lifecycle.some((hook) => hook.usesStates)) return true;
  }
  return false;
}

/**
 * Whether any component in the module registers an `onPropertyChange`
 * callback. The registration channel is forwarded through the host-record
 * literals only for such a module, so every other module keeps its exact bytes.
 */
export function moduleUsesPropertyChange(state: EmitState): boolean {
  for (const component of state.componentByName.values()) {
    if (component.lifecycle.some((hook) => hook.kind === 'property-change')) return true;
  }
  return false;
}

/**
 * Whether any component in the module declares an env-form lifecycle callback.
 * The host-element property is forwarded through the host-record literals only
 * for such a module, so a module that never opts into the env form keeps its
 * exact pre-env bytes (including every hook-free SHA pin).
 */
/**
 * True when ANY component in the module declares a `useHost()` accessor
 * (`16b-REF`).
 *
 * The lowering is a field read on the setup host record, so the record must
 * carry the element. A generated element ROOT gets it unconditionally (the
 * shell attaches it), but a RETAINED depth-1 hostless child's host literal is
 * built by the parent and only forwards the fields the child actually reads —
 * which is why this fact has to be module-wide, exactly like the env-form
 * lifecycle gate beside it.
 */
export function moduleUsesHostAccess(state: EmitState): boolean {
  for (const component of state.componentByName.values()) {
    if (
      component.resources.some((resource) => resource.kind === 'host') ||
      component.usesHostElement === true
    ) {
      return true;
    }
  }
  return false;
}

/**
 * True when ANY component in the module declares a `useFormInternals()`
 * accessor (ADR-0207 §3). The host record forwards the ElementInternals
 * channel only for such a module; every other module keeps its exact bytes.
 */
export function moduleUsesFormInternals(state: Pick<EmitState, 'componentByName'>): boolean {
  for (const component of state.componentByName.values()) {
    if (component.resources.some((resource) => resource.kind === 'internals')) return true;
  }
  return false;
}

export function moduleUsesLifecycleEnv(state: EmitState): boolean {
  for (const component of state.componentByName.values()) {
    if (
      component.lifecycle.some(
        (hook) => hook.kind !== 'property-change' && hook.kind !== 'error' && hook.receivesEnv,
      )
    ) {
      return true;
    }
  }
  return false;
}

/**
 * The host-element field a RETAINED reference-site host literal forwards to a
 * depth-1 child that declares an env-form lifecycle callback. Empty otherwise,
 * so every other module and reference site keeps its exact bytes.
 */
export function childHostElementField(state: EmitState, node: FunctionModelComponentRef): string {
  const child = state.componentByName.get(node.name);
  if (child === undefined) return '';
  // `16b-REF` / emit: a module that uses host access forwards the element
  // channel to every local child host literal. A depth-2 tree's intermediate
  // component does not itself read the channel, but its own child does, so the
  // intermediate host literal must still carry it through.
  const needsElement =
    (moduleUsesLifecycleEnv(state) && child.lifecycle.some((hook) => hook.receivesEnv)) ||
    moduleUsesHostAccess(state);
  const needsInternals = moduleUsesFormInternals(state);
  if (!needsElement && !needsInternals) return '';
  const fields: string[] = [];
  if (needsElement) {
    fields.push(
      `${HOST_ELEMENT_PROPERTY}: ${state.hostVar}.${HOST_ELEMENT_PROPERTY}`,
      `${STATES_PROPERTY}: ${state.hostVar}.${STATES_PROPERTY}`,
    );
  }
  if (needsInternals) {
    fields.push(`${FORM_INTERNALS_PROPERTY}: ${state.hostVar}.${FORM_INTERNALS_PROPERTY}`);
  }
  return `, ${fields.join(', ')}`;
}

/** The change channel a retained child setup host forwards (empty otherwise). */
export function childPropertyChangeField(
  state: EmitState,
  node: FunctionModelComponentRef,
): string {
  if (!moduleUsesPropertyChange(state)) return '';
  const child = state.componentByName.get(node.name);
  if (child === undefined || !child.lifecycle.some((hook) => hook.kind === 'property-change')) {
    return '';
  }
  return `, ${PROPERTY_CHANGE_PROPERTY}: ${state.hostVar}.${PROPERTY_CHANGE_PROPERTY}`;
}

/**
 * The `16b-CTX` channel a RETAINED reference-site host literal forwards to a
 * depth-1 child that uses a context intrinsic. Empty otherwise, so every other
 * module and reference site keeps its exact bytes. Both the child's setup host
 * (provider registration and consumer construction) and its mount/claim host
 * (the alias the body reads) need it, which is why the same field rides both.
 */
export function childContextField(state: EmitState, node: FunctionModelComponentRef): string {
  if (!moduleUsesContext(state)) return '';
  const child = state.componentByName.get(node.name);
  if (child === undefined) return '';
  const uses =
    child.contextProviders.length > 0 ||
    child.resources.some((resource) => resource.kind === 'context');
  if (!uses) return '';
  return `, ${CONTEXT_SCOPE_PROPERTY}: ${state.hostVar}.${CONTEXT_SCOPE_PROPERTY}`;
}

/**
 * The `16b-EB` channels a RETAINED reference-site host literal forwards to a
 * depth-1 child that declares `onError`: the registration channel (so the
 * child's `<Name>__setup` can register on the element's one handler list) and
 * the update-phase sink (so the child's own refresh subscriptions are guarded).
 * Empty otherwise, so every other module and reference site keeps its bytes.
 */
export function childErrorBoundaryField(state: EmitState, node: FunctionModelComponentRef): string {
  if (!moduleUsesErrorBoundary(state)) return '';
  const child = state.componentByName.get(node.name);
  if (child === undefined || !child.lifecycle.some((hook) => hook.kind === 'error')) return '';
  return `, ${ERROR_HANDLER_PROPERTY}: ${state.hostVar}.${ERROR_HANDLER_PROPERTY}, ${ERROR_REPORT_PROPERTY}: ${state.hostVar}.${ERROR_REPORT_PROPERTY}`;
}

/**
 * The `16b-EB` update-phase sink alone, for the `__oe_childHost` literal a
 * retained child's MOUNT/CLAIM body reads. Registration belongs to the setup
 * host, but the refresh subscriptions are opened by the mount/claim body, so it
 * needs the sink there too. Without this the child's refresh would call
 * `guardUpdate(fn, undefined)` and propagate — the enclosing element's handler
 * would never see the throw. Empty otherwise, keeping every other site's bytes.
 */
export function childErrorReportField(state: EmitState, node: FunctionModelComponentRef): string {
  if (!moduleUsesErrorBoundary(state)) return '';
  const child = state.componentByName.get(node.name);
  if (child === undefined || !child.lifecycle.some((hook) => hook.kind === 'error')) return '';
  return `, ${ERROR_REPORT_PROPERTY}: ${state.hostVar}.${ERROR_REPORT_PROPERTY}`;
}
