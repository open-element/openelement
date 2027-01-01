/**
 * The retained setup record's consumers: the mount/claim alias, the
 * connect-callback replays and the depth >= 2 transaction join.
 */

import type { LoweredExpressionRecord } from '../../semantic-core/expression-registry.ts';
import { INTERNAL_PREFIX, MOUNT_HOST, MOUNT_SCOPE, TRANSACTION_VAR } from './emission-names.ts';
import { type EmitState } from './emission-state.ts';
import { type SpanLike, push } from './emission-text.ts';
import {
  GENERATED_CONTEXT_SCOPE_RECORD,
  GENERATED_ROOT_CONNECT_ENV_RECORD,
  GENERATED_ROOT_CONNECT_RECORD,
  HOST_ELEMENT_PROPERTY,
  STATES_PROPERTY,
} from './instance-records.ts';
import { ROOT_SETUP_RECORD, ROOT_SETUP_REQUIRE } from './instance-setup-contract.ts';
import { componentUsesContextIntrinsic } from './instance-context-emission.ts';
import type { SetupLocal } from './instance-retention.ts';

/** Replay locals the root mount/claim prologue uses (all compiler-owned). */
const LIFECYCLE_HOOKS_VAR = `${INTERNAL_PREFIX}lifecycleHooks`;

const LIFECYCLE_HOOK_VAR = `${INTERNAL_PREFIX}lifecycleHook`;
const LIFECYCLE_CLEANUP_VAR = `${INTERNAL_PREFIX}lifecycleCleanup`;

/** Env-form replay locals (separate from the zero-argument ones). */
const LIFECYCLE_ENV_HOOKS_VAR = `${INTERNAL_PREFIX}lifecycleEnvHooks`;

const LIFECYCLE_ENV_HOOK_VAR = `${INTERNAL_PREFIX}lifecycleEnvHook`;
const LIFECYCLE_ENV_CLEANUP_VAR = `${INTERNAL_PREFIX}lifecycleEnvCleanup`;

/**
 * One admitted `16b-LC` lifecycle intrinsic callback after read classification.
 * `kind` mirrors the frontend model; `record` is the lowered (type-erased)
 * callback expression the factory emits verbatim as an ordinary closure.
 */
export interface AdmittedLifecycleHook {
  readonly kind: 'connect' | 'dispose' | 'property-change' | 'error';
  readonly record: LoweredExpressionRecord;
  /** `true` when the authored callback declares the one admitted env parameter. */
  readonly receivesEnv: boolean;
  /** `true` for an auto-scoped top-level `effect(fn)` lowered to a connect hook. */
  readonly wrapsEffect?: true;
  readonly span: SpanLike;
}

/**
 * The retained-setup alias prologue (T3 / 16b-LC-1 for the root, 16b-LC retained-child for a
 * leaf instance body).
 *
 * One body shape per component: a body that must NOT re-evaluate its setup
 * reads each setup name from the retained record by OWN-PROPERTY presence
 * instead of re-running the authored initializer. The ROOT body aliases
 * `host.bindings` (the shell's `ensureInstance` publishes it before the recipe
 * is created); a LEAF instance body aliases the compiler-private
 * `host.setup` property of the child host literal its retaining reference site
 * built. Presence, not value, is checked: a setup value that legitimately is
 * `undefined` is retained. A missing key is the coded leaf missing-value
 * failure, thrown before any claim write — the same fail-closed identity the
 * host-binding helper uses for an absent binding.
 */
export function emitSetupAlias(
  state: EmitState,
  localLines: readonly SetupLocal[],
  hostProperty: string,
): void {
  const rootBindings = hostProperty === 'bindings';
  // A ref handle / host element / owner scope is always defined in the root
  // retained record, so it can ride the shared host-binding helper (which is
  // hoisted once per module). Props-pattern and reusable-local captures keep
  // the own-property presence helper (an undefined local is a legitimate
  // retained value). Leaf setup records (host.setup) keep the own-property
  // helper because they are not the host bindings channel.
  const bindable = rootBindings
    ? new Set(
        localLines
          .filter((line) => line.kind === 'ref' || line.kind === 'host' || line.kind === 'context')
          .map((line) => line.name),
      )
    : new Set<string>();
  const ownRequired =
    localLines.some((line) => !bindable.has(line.name)) ||
    (rootBindings &&
      componentUsesContextIntrinsic(state.component) &&
      !bindable.has(GENERATED_CONTEXT_SCOPE_RECORD));
  if (ownRequired) {
    push(state, `const ${ROOT_SETUP_RECORD} = ${state.hostVar}.${hostProperty} ?? {};`);
    push(
      state,
      `const ${ROOT_SETUP_REQUIRE} = (name) => { if (!${state.helpers.global('Object')}.hasOwn(${ROOT_SETUP_RECORD}, name)) throw new ${state.helpers.global('Error')}("OEIR_LEAF_MISSING_VALUE: " + name); return ${ROOT_SETUP_RECORD}[name]; };`,
    );
  }
  // `16b-CTX`: the retained record carries this component's OWNER SCOPE, so the
  // mount/claim body resolves consumers against the same owner a reconnect
  // would. Emitted only for a component that uses a context intrinsic.
  if (componentUsesContextIntrinsic(state.component)) {
    push(
      state,
      `const ${GENERATED_CONTEXT_SCOPE_RECORD} = ${
        rootBindings && bindable.has(GENERATED_CONTEXT_SCOPE_RECORD)
          ? `${INTERNAL_PREFIX}requireBinding`
          : ROOT_SETUP_REQUIRE
      }(${JSON.stringify(GENERATED_CONTEXT_SCOPE_RECORD)});`,
    );
  }
  if (bindable.size > 0) state.helpers.needsBindingRequire = true;
  for (const line of localLines) {
    const isBindable = bindable.has(line.name);
    const helper = isBindable ? `${INTERNAL_PREFIX}requireBinding` : ROOT_SETUP_REQUIRE;
    const pure = isBindable && state.emission.compactDom === true ? '/*#__PURE__*/ ' : '';
    push(state, `const ${line.name} = ${pure}${helper}(${JSON.stringify(line.name)});`);
  }
}

/**
 * `16b-LC` option 1a — replay the retained `onConnect` callbacks on the
 * per-connection scope of the ROOT body that is about to mount or claim.
 *
 * The callbacks were lowered into the compiler-owned
 * `__oe_rootInstance`/`<Name>__setup` factory and carried by the retained instance record, so
 * replaying here never repeats setup. Each callback's optional returned cleanup
 * is registered on the SAME per-connection scope the projection owns, so the
 * shell's existing disconnect/rollback disposal releases it (LIFO, first error
 * surfaced after every cleanup was attempted). Nothing here is a second
 * lifecycle engine: mount and claim call the one retained list, and the
 * intrinsic itself never reaches the emitted module.
 *
 * A throwing callback stops the replay and propagates into the shell's existing
 * connect catch: the projection/connection rollback disposes the entries the
 * earlier callbacks already registered, then the original error surfaces.
 * Absence of the key is the hand-built-descriptor / hook-free shape and is a
 * no-op (never a fabricated subscription).
 */
export function emitLifecycleReplay(
  state: EmitState,
  hostRecordProperty: 'bindings' | 'setup',
): string[] {
  return [
    `  const ${LIFECYCLE_HOOKS_VAR} = ${MOUNT_HOST}.${hostRecordProperty}.${GENERATED_ROOT_CONNECT_RECORD};`,
    `  if (${LIFECYCLE_HOOKS_VAR} !== ${state.helpers.global('undefined')}) {`,
    `    for (const ${LIFECYCLE_HOOK_VAR} of ${LIFECYCLE_HOOKS_VAR}) {`,
    `      const ${LIFECYCLE_CLEANUP_VAR} = ${LIFECYCLE_HOOK_VAR}();`,
    `      if (typeof ${LIFECYCLE_CLEANUP_VAR} === "function") ${MOUNT_SCOPE}.add(${LIFECYCLE_CLEANUP_VAR});`,
    '    }',
    '  }',
  ];
}

/**
 * `16b-LC` option 1a, env form — replay the retained `onConnect(env)` callbacks
 * on the per-connection scope of the body that is about to mount or claim.
 *
 * The env argument is built HERE, from data the body already has: the host
 * element the shell attached to the host record (runtime property; no exported
 * type change) and the per-connection scope's own `signal`. `LifetimeScope`
 * aborts that signal at the FIRST step of `dispose()`, before children and
 * before any registered cleanup, so a cleanup that runs at disconnect observes
 * an aborted signal. Each returned cleanup registers on the same scope, exactly
 * like the zero-argument form. The env form has its own retained record and its
 * own replay lines, so a module whose callbacks are all zero-argument keeps its
 * exact pre-env bytes.
 */
export function emitLifecycleEnvReplay(
  state: EmitState,
  hostRecordProperty: 'bindings' | 'setup',
): string[] {
  return [
    `  const ${LIFECYCLE_ENV_HOOKS_VAR} = ${MOUNT_HOST}.${hostRecordProperty}.${GENERATED_ROOT_CONNECT_ENV_RECORD};`,
    `  if (${LIFECYCLE_ENV_HOOKS_VAR} !== ${state.helpers.global('undefined')}) {`,
    `    for (const ${LIFECYCLE_ENV_HOOK_VAR} of ${LIFECYCLE_ENV_HOOKS_VAR}) {`,
    `      const ${LIFECYCLE_ENV_CLEANUP_VAR} = ${LIFECYCLE_ENV_HOOK_VAR}({ host: ${MOUNT_HOST}.${HOST_ELEMENT_PROPERTY}, signal: ${state.helpers.use('scopeSignal')}(${MOUNT_SCOPE}), states: ${MOUNT_HOST}.${STATES_PROPERTY} });`,
    `      if (typeof ${LIFECYCLE_ENV_CLEANUP_VAR} === "function") ${MOUNT_SCOPE}.add(${LIFECYCLE_ENV_CLEANUP_VAR});`,
    '    }',
    '  }',
  ];
}

/**
 * Emit `<Name>__claim` for a claimable component. Returns null when the shape
 * is outside the admitted claim slice; the caller then leaves the recipe mount-only.
 */
/**
 * The depth >= 2 transaction-token field a retained child body joins with, as a
 * fragment of its compiler-private host literal. A target that retains no
 * children gets no field, so every depth-1 host literal keeps its exact bytes.
 * The root body threads its own captured token; a retained body forwards the
 * one it received.
 */
export function retainedTransactionField(state: EmitState, target: string): string {
  if (state.retention?.retainingBodies.has(target) !== true) return '';
  return `, txn: ${state.retainBody ? TRANSACTION_VAR : `${state.hostVar}.txn`}`;
}

/**
 * 16b-LC depth >= 2 (2026-11-21): a retained body that retains its own children
 * joins the root attempt's transaction before any retain call. The token arrives
 * in the compiler-private host literal (`host.txn`); a hand-built fixture host
 * without one emits nothing (such a body would then be legacy-shaped and has no
 * retain calls to coordinate).
 */
export function emitJoinTransaction(state: EmitState, liveGuard?: string): void {
  if (!state.leafBody || !state.retainsChildren) return;
  push(state, `const ${TRANSACTION_VAR} = ${MOUNT_HOST}.txn;`);
  push(
    state,
    `if (${liveGuard === undefined ? '' : `!(${liveGuard}) && `}${TRANSACTION_VAR} !== ${state.helpers.global('undefined')}) ${state.helpers.use('joinInstancePass')}(${MOUNT_HOST}.instance, ${TRANSACTION_VAR});`,
  );
}
