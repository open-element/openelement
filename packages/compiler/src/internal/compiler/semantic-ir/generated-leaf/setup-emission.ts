/**
 * Setup-local emission for the generated leaf bodies.
 *
 * The retained root/leaf setup factories and the legacy per-phase bodies all
 * emit the SAME local vocabulary through this ONE function; A18-06 increment B
 * added the per-projection `signal`/`computed` forms without a second emitter.
 */

import type { LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import type { EmitState } from './emission-state.ts';
import type { SpanLike } from './emission-text.ts';
import { MOUNT_PROPS } from './emission-names.ts';
import { declareReads, recordFor } from './emission-dependencies.ts';
import { push, pushParts } from './emission-text.ts';
import {
  FORM_INTERNALS_PROPERTY,
  GENERATED_CONTEXT_SCOPE_RECORD,
  HOST_ELEMENT_PROPERTY,
} from './instance-records.ts';
import { type SetupLocal } from './instance-retention.ts';

export function emitPropsPattern(state: EmitState): boolean {
  const pattern = state.component.propsPattern;
  if (pattern !== undefined) {
    push(state, `const ${pattern.source} = ${MOUNT_PROPS};`, pattern.span);
    // Parameter defaults see the enclosing scope, never the function body's locals.
    if (pattern.expression) {
      push(state, '{');
      return true;
    }
  }
  return false;
}

export interface SetupCondition {
  readonly kind: 'setup-condition';
  readonly record: LoweredExpressionRecord;
  readonly span: SpanLike;
}

export function setupConditions(
  state: EmitState,
  records: ReadonlyMap<string, LoweredExpressionRecord>,
): readonly SetupCondition[] {
  return (state.component.setupConditions ?? []).flatMap((ref) => {
    const record = recordFor(state, ref, records);
    return record === null ? [] : [{ kind: 'setup-condition', record, span: ref.span }];
  });
}

export function withSetupConditions<T extends { readonly span: SpanLike }>(
  declarations: readonly T[],
  conditions: readonly SetupCondition[],
): readonly (T | SetupCondition)[] {
  if (conditions.length === 0) return declarations;
  return [...declarations, ...conditions].sort(
    (left, right) => left.span.line - right.span.line || left.span.column - right.span.column,
  );
}

export function emitSetupCondition(state: EmitState, condition: SetupCondition): void {
  if (declareReads(state, condition.record)) {
    pushParts(state, [{ record: condition.record }], condition.span);
  }
}

export function emitUnretainedSetup(
  state: EmitState,
  locals: readonly SetupLocal[],
  conditions: readonly SetupCondition[],
): boolean {
  const scoped = emitPropsPattern(state);
  for (const local of withSetupConditions(locals, conditions)) {
    if (local.kind === 'setup-condition') emitSetupCondition(state, local);
    else emitSetupBinding(state, local);
  }
  return scoped;
}

/** Keep declarations hoisted even when an earlier local calls the function. */
export function emitLocal(
  state: EmitState,
  name: string,
  record: LoweredExpressionRecord,
  span: SpanLike,
  mutable = false,
): void {
  if (record.declarationForm === 'function') pushParts(state, [{ record }], span);
  else pushParts(state, [`${mutable ? 'let' : 'const'} ${name} = (`, { record }, ');'], span);
}

export function emitSetupBinding(state: EmitState, local: SetupLocal): void {
  if (local.kind === 'local') {
    if (local.record === null) return;
    emitLocal(state, local.name, local.record, local.span, local.mutable);
    return;
  }
  if (local.kind === 'signal' || local.kind === 'computed') {
    // A18-06 increment B: one per-projection reactive resource. The signal
    // protocol is the shipped one (`signal((initial))` / `computed((derive))`
    // from the closed leaf-runtime entry); disposal is the subscription cleanup
    // the tracked slots register on the projection scope, so no second
    // lifetime mechanism (and no setup record) is introduced.
    if (local.record === null) return;
    pushParts(
      state,
      [
        local.kind === 'computed'
          ? `const ${local.name} = ${state.helpers.use('computed')}(`
          : `const ${local.name} = ${state.helpers.use('signal')}((`,
        { record: local.record },
        local.kind === 'computed' ? ');' : '));',
      ],
      local.span,
    );
    return;
  }
  if (local.kind === 'host') {
    // `16b-REF` / `useHost`: the owning element is ALREADY on the retained
    // setup factory's host record (the shell attaches it for the lifecycle env
    // form), so the lowering is one field read — no channel, no allocation and
    // no cleanup. The value never changes for an instance, which is why no
    // reactivity or lifetime work is needed here.
    push(state, `const ${local.name} = ${state.hostVar}.${HOST_ELEMENT_PROPERTY};`, local.span);
    return;
  }
  if (local.kind === 'internals') {
    // ADR-0207 §3: one field read of the host record's lazy ElementInternals
    // getter; the same shared record form association and closed-root discovery
    // use, never a second attach.
    push(state, `const ${local.name} = ${state.hostVar}.${FORM_INTERNALS_PROPERTY};`, local.span);
    return;
  }
  if (local.kind === 'context') {
    // `16b-CTX`: ONE persistent consumer-local signal per declaration. The
    // token record is the authored expression; the shell's context channel
    // builds the signal and starts the bridge on connect. This is the reactive
    // counterpart of the `ref` handle: a tracked slot reading `.value` is a
    // real dependency, which is why no read-position gate exists for it.
    if (local.record === null) return;
    pushParts(
      state,
      [
        `const ${local.name} = ${GENERATED_CONTEXT_SCOPE_RECORD}.use((`,
        { record: local.record },
        '));',
      ],
      local.span,
    );
    return;
  }
  const handle = local.name;
  // The `current` seed and the two writes live in the closure; the notification
  // (if any) is the ONE authored record, passed in verbatim.
  const tail = ` fn.current = null; return fn; })();`;
  if (local.record === null) {
    pushParts(
      state,
      [`const ${handle} = (() => { const fn = (element) => { fn.current = element; };${tail}`],
      local.span,
    );
    return;
  }
  pushParts(
    state,
    [
      `const ${handle} = (() => { const notify = (`,
      { record: local.record },
      `); const fn = (element) => { fn.current = element; return notify(element); };${tail}`,
    ],
    local.span,
  );
}
