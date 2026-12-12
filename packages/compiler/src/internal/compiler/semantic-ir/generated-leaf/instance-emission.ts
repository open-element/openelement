/**
 * Instance retention, setup and lifecycle emission.
 *
 * The instance lane is split by the contract it serves (Alpha18 wave 5), and
 * this entry re-exports the same surface the emitters have always imported:
 *
 * - `instance-records.ts` — the compiler-owned names of the retained setup
 *   factory, the connect records and the host-record property channels;
 * - `instance-capabilities.ts` — the module-wide feature gates and the
 *   per-reference-site literal fields a retained child needs forwarded;
 * - `instance-setup-contract.ts` — the `<Name>__setup` suffix, the host-record
 *   property each body mode aliases and the root setup record names;
 * - `instance-retention.ts` — the retention plan and the setup-body facts;
 * - `instance-context-emission.ts` — `16b-CTX` providers, owner scopes and the
 *   SSR render scope;
 * - `instance-replay.ts` — the retained-record alias, the connect-callback
 *   replays and the depth >= 2 transaction join;
 * - `instance-mount-cycle.ts` — the mount graph and its cycle refusal.
 *
 * The split is a verbatim move: no retention, setup or lifecycle decision
 * changed, and the byte-identity corpus gate covers the emitters that consume
 * it.
 */

export {
  CONTEXT_SCOPE_PROPERTY,
  ERROR_HANDLER_PROPERTY,
  GENERATED_CONTEXT_SCOPE_RECORD,
  GENERATED_ROOT_CONNECT_ENV_RECORD,
  GENERATED_ROOT_CONNECT_RECORD,
  GENERATED_ROOT_INSTANCE_NAME,
  HOST_ELEMENT_PROPERTY,
  PROPERTY_CHANGE_PROPERTY,
  SSR_CONTEXT_PARAM,
  STATES_PROPERTY,
  TEARDOWN_SIGNAL_VAR,
} from './instance-records.ts';
export {
  childContextField,
  childErrorBoundaryField,
  childErrorReportField,
  childHostElementField,
  childPropertyChangeField,
  moduleUsesContext,
  moduleUsesHostAccess,
  moduleUsesLifecycleEnv,
  moduleUsesPropertyChange,
} from './instance-capabilities.ts';
export {
  LEAF_SETUP_HOST_PROPERTY,
  LEAF_SETUP_SUFFIX,
  ROOT_SETUP_HOST_PROPERTY,
  ROOT_SETUP_RECORD,
  ROOT_SETUP_REQUIRE,
  siteKeyLiteral,
} from './instance-setup-contract.ts';
export { planRetention, type SetupLocal } from './instance-retention.ts';
export {
  componentNeedsSsrContextScope,
  componentUsesContextIntrinsic,
  emitContextProviders,
  emitContextScopeDeclaration,
  emitSsrContextScope,
} from './instance-context-emission.ts';
export {
  type AdmittedLifecycleHook,
  emitJoinTransaction,
  emitLifecycleEnvReplay,
  emitLifecycleReplay,
  emitSetupAlias,
  retainedTransactionField,
} from './instance-replay.ts';
export { analyzeMountGraph } from './instance-mount-cycle.ts';
