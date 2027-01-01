/**
 * A18-06 increment B — the component setup-local / own-state collector, shared by
 * the mount and claim emitters.
 *
 * Both phases classify one component's `resources` the SAME way; before this
 * extraction the two loops were copies, which is exactly how the own-state
 * admission could drift between mount and claim. It is a pure classification
 * pass: it records the host-binding demands on the emit state and returns the
 * ordered setup-local list the phase body emits at its head.
 *
 * The `projectionOwnState` option is the cross-module recipe-child form: a
 * `signal`/`computed` resource becomes a per-projection `SetupLocal` instead of a
 * host-binding demand, because the child has no retained bindings record and
 * creates the value in its own body.
 */

import type { FunctionModelComponent } from '../../semantic-core/function-frontend.ts';
import type { LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { IDENTIFIER_PATTERN, INTERNAL_PREFIX } from './emission-names.ts';
import { type EmitState } from './emission-state.ts';
import { recordFor, declareReads } from './emission-dependencies.ts';
import type { SetupLocal } from './instance-retention.ts';

/** How one phase classifies the component's resources. */
export interface ComponentLocalsOptions {
  /**
   * A18-06 increment B: `true` only for a cross-module recipe module. Its
   * `signal`/`computed` resources are created per projection inside the phase
   * body, so they are local captures rather than host-binding demands.
   */
  readonly projectionOwnState: boolean;
}

/** Parameter snapshots take the same retained capture slots as setup locals. */
export function collectPropsPatternLocals(
  state: EmitState,
  component: FunctionModelComponent,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
): SetupLocal[] {
  const pattern = component.propsPattern;
  if (pattern === undefined) return [];
  const locals = pattern.bindings.map(({ name, span }) => {
    state.localResources.add(name);
    return { name, kind: 'local' as const, record: null, span };
  });
  if (pattern.expression) {
    const record = recordFor(state, pattern.expression, records);
    if (record) declareReads(state, record);
  }
  return locals;
}

/**
 * Classify one component's resources into the ordered setup-local list, recording
 * host-binding demands / declared locals on `state`. Every shape the leaf slice
 * cannot place fails closed through `recordFor`/`declareReads` diagnostics.
 */
export function collectComponentLocals(
  state: EmitState,
  component: FunctionModelComponent,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
  options: ComponentLocalsOptions,
): SetupLocal[] {
  const localLines = collectPropsPatternLocals(state, component, records);
  for (const resource of component.resources) {
    if (!IDENTIFIER_PATTERN.test(resource.name) || resource.name.startsWith(INTERNAL_PREFIX)) {
      continue;
    }
    if (resource.kind === 'ref') {
      // `16b-REF`: a handle is a compiler-owned value, not a lowered snapshot;
      // only its OPTIONAL notification record needs read classification. A
      // DECLARED notification that cannot be resolved fails closed through
      // `recordFor`'s own diagnostic — it never silently degrades to the
      // handle-only form, which would drop the author's callback.
      if (resource.expression === null) {
        localLines.push({ name: resource.name, kind: 'ref', record: null, span: resource.span });
        continue;
      }
      const record = recordFor(state, resource.expression, records);
      if (record === null || !declareReads(state, record)) continue;
      state.localResources.add(resource.name);
      localLines.push({ name: resource.name, kind: 'ref', record, span: resource.span });
      continue;
    }
    if (resource.kind === 'host') {
      // `16b-REF` / `useHost`: no lowered expression and no read classification
      // — the value is a compiler-owned host-record field, exactly like a ref
      // handle is a compiler-owned object.
      state.localResources.add(resource.name);
      localLines.push({ name: resource.name, kind: 'host', record: null, span: resource.span });
      continue;
    }
    if (resource.kind === 'internals') {
      // ADR-0207 §3: `useFormInternals()` resolves to the element's one
      // ElementInternals record through the host record channel, exactly like
      // `useHost()` reads the owning element.
      state.localResources.add(resource.name);
      localLines.push({
        name: resource.name,
        kind: 'internals',
        record: null,
        span: resource.span,
      });
      continue;
    }
    if (resource.kind === 'context') {
      // `16b-CTX`: a consumer is a retained setup value (the signal identity is
      // the contract, so a reconnect writes into the same object). Only its
      // TOKEN record needs read classification; a declared token that cannot be
      // resolved fails closed through `recordFor`'s own diagnostic.
      if (resource.expression === null) continue;
      const record = recordFor(state, resource.expression, records);
      if (record === null || !declareReads(state, record)) continue;
      state.localResources.add(resource.name);
      localLines.push({ name: resource.name, kind: 'context', record, span: resource.span });
      continue;
    }
    if (resource.kind === 'local') {
      // A reusable JSX value has no lowered initializer: its recipe is emitted
      // by `emitRecipes` only when at least one insertion site references it.
      if (resource.recipeId !== null || resource.expression === null) continue;
      const record = recordFor(state, resource.expression, records);
      if (record === null || !declareReads(state, record)) continue;
      state.localResources.add(resource.name);
      localLines.push({
        name: resource.name,
        kind: 'local',
        ...(resource.mutable === true ? { mutable: true } : {}),
        record,
        span: resource.span,
      });
      continue;
    }
    if (
      options.projectionOwnState &&
      (resource.kind === 'signal' || resource.kind === 'computed') &&
      resource.expression !== null
    ) {
      // A18-06 increment B: the recipe child owns this reactive resource for ONE
      // projection. It is created at the head of this phase body (the same
      // evaluated-once position a setup local has in a non-retained child), its
      // tracked slots subscribe to it on the projection scope, and that scope is
      // what the parent disposes. It needs no setup record and no entry member.
      const record = recordFor(state, resource.expression, records);
      if (record === null || !declareReads(state, record)) continue;
      state.localResources.add(resource.name);
      localLines.push({
        name: resource.name,
        kind: resource.kind,
        record,
        span: resource.span,
      });
      continue;
    }
    // Everything else (signal/computed in every retained/legacy island body) is
    // a host-binding demand resolved through the bindings record.
    state.hostBindings.add(resource.name);
    state.requiredBindings.add(resource.name);
  }
  return localLines;
}
