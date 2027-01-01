/**
 * The instance contract's compiler-owned names: the retained setup factory, the
 * root connect records, the host-record property channels (element, states,
 * property-change, error, context) and the setup-record spellings.
 */

import { INTERNAL_PREFIX } from './emission-names.ts';

/**
 * T3 / 16b-LC-1: the module-local ROOT setup factory name.
 *
 * The emitted CE descriptor's `createInstance` row references exactly this
 * name (the tail appends the row when this declaration exists), and the root
 * mount/claim alias the record it returns instead of re-evaluating the setup
 * initializers. It is compiler-owned generated code, not an author hook and
 * not a package export: the `__oe_` prefix is refused for every authored
 * identifier, and `nextName` always emits a counter suffix, so neither an
 * authored name nor a generator-local name can collide with this fixed
 * module-scope declaration.
 */
export const GENERATED_ROOT_INSTANCE_NAME: string = `${INTERNAL_PREFIX}rootInstance`;

/**
 * `16b-LC` option 1a: the compiler-owned key/array name carrying the ROOT's
 * admitted `onConnect` callbacks through the retained instance record.
 *
 * The `__oe_rootInstance` factory pushes every lowered callback into this
 * array and returns it with the setup record; the root mount/claim PROLOGUE
 * replays the array on the per-connection scope the shell handed it and
 * registers each returned cleanup on that same scope. It is not a runtime hook
 * dispatcher and not author syntax: the record field is read by generated code
 * only, the `__oe_` prefix is refused for every authored identifier, and the
 * name is a fixed compiler-owned local, so it cannot collide with an authored
 * name or a `nextName` identifier.
 */
export const GENERATED_ROOT_CONNECT_RECORD: string = `${INTERNAL_PREFIX}connect`;

/**
 * `16b-LC` option 1a env form: the compiler-owned retained-record key carrying
 * the callbacks that declare the one `env` parameter. It is a SEPARATE record
 * on purpose: a module whose hooks are all zero-argument keeps the exact
 * pre-env bytes, and the replay for each form is emitted only when that form is
 * present. Like `__oe_connect`, the key is read by generated code only.
 */
export const GENERATED_ROOT_CONNECT_ENV_RECORD: string = `${INTERNAL_PREFIX}connectEnv`;

/**
 * The compiler-private host-record property carrying the element a connection
 * belongs to: the generated element itself for the root, and the nearest
 * ancestor generated element for a depth-1 retained hostless child. The shell
 * attaches it as a runtime property (`hostFor`/`instanceHostFor`) — the
 * exported host types are not changed and no exported symbol is added.
 */
export const HOST_ELEMENT_PROPERTY: string = `${INTERNAL_PREFIX}hostElement`;

/**
 * The host-record getter exposing the element's one ElementInternals record
 * to `useFormInternals()` (ADR-0207 §3). The shell's internals feature attaches
 * the getter lazily through its feature hook, so the value is the same shared
 * record form association and closed-root discovery use.
 */
export const FORM_INTERNALS_PROPERTY: string = `${INTERNAL_PREFIX}internals`;

/** The instance-lifetime signal an `onDispose(env)` registration captures. */
export const TEARDOWN_SIGNAL_VAR: string = `${INTERNAL_PREFIX}teardownSignal`;

/**
 * The compiler-private host-record property that registers an element-lifetime
 * `onPropertyChange` callback. The shell owns the actual listener list and the
 * env it builds; generated code only registers through this channel, exactly
 * like `__oe_hostElement` is a runtime property and not an exported symbol.
 */
export const PROPERTY_CHANGE_PROPERTY: string = `${INTERNAL_PREFIX}onPropertyChange`;

/** The host-record property exposing the element's `CustomStateSet` to the env. */
export const STATES_PROPERTY: string = `${INTERNAL_PREFIX}states`;

/**
 * `16b-EB`: the compiler-private host-record property that registers the
 * element-lifetime `onError` handler. The shell owns the capture points and the
 * handler list; generated code only registers through this channel, exactly like
 * `__oe_onPropertyChange`. Registration is FORWARDED through host literals only
 * for modules that use the intrinsic, so every other module keeps its bytes.
 */
export const ERROR_HANDLER_PROPERTY: string = `${INTERNAL_PREFIX}onError`;

/**
 * `16b-CTX`: the compiler-private host-record property that exposes the
 * generated element's ONE context scope. The shell owns the service; generated
 * code only calls `provider(token, read)`, `use(token)` and `owner()` through
 * this channel, exactly like `__oe_onPropertyChange` and `__oe_onError` are
 * runtime properties rather than exported symbols.
 */
export const CONTEXT_SCOPE_PROPERTY: string = `${INTERNAL_PREFIX}context`;

/**
 * `16b-CTX`: the compiler-owned retained record field carrying THIS component's
 * owner scope channel.
 *
 * A generated element ROOT provides and consumes on the element anchor itself
 * (so every depth-1 child sees its providers). A hostless component is an owner
 * in its own right: its scope is `anchor.owner()`, a CHILD of the anchor, so its
 * provider is invisible to its siblings while its own consumers still resolve
 * the anchor's ancestors. Storing that channel in the retained record is what
 * makes the component's whole subtree — and its own consumers — agree on one
 * scope across a reconnect.
 */
export const GENERATED_CONTEXT_SCOPE_RECORD: string = `${INTERNAL_PREFIX}contextScope`;

/**
 * `16b-CTX` — the SSR producer's optional trailing parameter carrying the
 * ENCLOSING render scope channel.
 *
 * It is a PARAMETER, never a module global: two concurrent server renders each
 * own their scope, and a producer that reads one request's value out of module
 * state would share it with the other. A context-using component's producer does
 *
 *   `const __oe_contextScope = __oe_ssrContext === undefined
 *      ? createRenderContextScope()
 *      : __oe_ssrContext.owner();`
 *
 * which is the SERVER spelling of the client's two owner shapes: the module root
 * creates the render's anchor (the host wrapper and the light serializer pass no
 * scope), and a depth-1 child joins it as `anchor.owner()` — the identical rule
 * the client's retained setup factory uses.
 */
export const SSR_CONTEXT_PARAM: string = `${INTERNAL_PREFIX}ssrContext`;
