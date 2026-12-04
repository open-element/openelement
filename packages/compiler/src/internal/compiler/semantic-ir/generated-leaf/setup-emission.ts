/**
 * Setup-local emission for the generated leaf bodies (split from
 * `instance-emission.ts` to keep that grandfathered file inside its recorded
 * size and because "how one SetupLocal becomes emitted text" is a semantic seam
 * of its own).
 *
 * The retained root/leaf setup factories and the legacy per-phase bodies all
 * emit the SAME local vocabulary through this ONE function; A18-06 increment B
 * added the per-projection `signal`/`computed` forms without a second emitter.
 */

import type { EmitState } from './emission.ts';
import { MOUNT_PROPS, push, pushParts } from './emission.ts';
import {
  GENERATED_CONTEXT_SCOPE_RECORD,
  HOST_ELEMENT_PROPERTY,
  type SetupLocal,
} from './instance-emission.ts';

export function emitPropsPattern(state: EmitState): void {
  const pattern = state.component.propsPattern;
  if (pattern !== undefined) {
    push(state, `const ${pattern.source} = ${MOUNT_PROPS};`, pattern.span);
  }
}

export function emitUnretainedSetup(state: EmitState, locals: readonly SetupLocal[]): void {
  emitPropsPattern(state);
  for (const local of locals) emitSetupBinding(state, local);
}

export function emitSetupBinding(state: EmitState, local: SetupLocal): void {
  if (local.kind === 'local') {
    if (local.record === null) return;
    pushParts(state, [`const ${local.name} = (`, { record: local.record }, ');'], local.span);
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
