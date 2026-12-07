/**
 * The generated code's fixed compiler-owned names and patterns: the `__oe_`
 * prefix, the internal suffixes, the mount/claim/SSR parameter names, the
 * namespace URIs and the admitted tag/attribute/identifier shapes.
 *
 * Split out of `emission.ts` (Alpha18 wave 5) as a verbatim move; the entry
 * re-exports this module's surface unchanged.
 */

export const INTERNAL_PREFIX = '__oe_';

export const LIST_ENTRY_INDEX: string = `${INTERNAL_PREFIX}indexListEntries`;

export const LIST_ENTRY_MATCHER: string = `${INTERNAL_PREFIX}matchListEntries`;

/**
 * 16b-LC depth >= 2 (2026-11-21): the transaction token local of a retaining
 * body. The root body captures `beginInstancePass`'s return in it; a retained
 * body reads the token from its compiler-private host literal and joins. The
 * `__oe_` prefix is refused for authored identifiers, so it cannot collide.
 */
export const TRANSACTION_VAR: string = `${INTERNAL_PREFIX}txn`;

/** The namespace URI an `<svg>` subtree is created and claimed in. */
export const SVG_NAMESPACE = 'http://www.w3.org/2000/svg';

export const HTML_NAMESPACE = 'http://www.w3.org/1999/xhtml';

/**
 * `16b-EB`: the compiler-private host-record property that carries the
 * update-phase error sink into `guardUpdate`. A GETTER on the shell side, so
 * registration order cannot matter; generated code only reads it where a refresh
 * subscription is opened.
 */
export const ERROR_REPORT_PROPERTY: string = `${INTERNAL_PREFIX}reportError`;

/**
 * The M02 marked-printer placeholder for a JSX value lowered inside an
 * expression (`__oe_recipe_ref("id")`). The function model keeps the recipe
 * identity for the M02 §recipe model, but the generated leaf module can only
 * execute recipes created by a direct component-local JSX initializer, so any
 * lowered record carrying this placeholder fails closed.
 */
export const RECIPE_REFERENCE_CALLEE = '__oe_recipe_ref';

/**
 * Module-level component mount (M06b1a-1): `<Name>__mount(scope, props, host)`.
 * The mount builds one detached instance and returns its top-level nodes; both
 * the exported root factory and every component-reference call site delegate to
 * it, so one component body is emitted exactly once per module.
 */
export const MOUNT_SUFFIX = '__mount';

/** Fixed module-level mount parameters; they define the emitted host record shape. */
export const MOUNT_SCOPE: string = `${INTERNAL_PREFIX}scope`;

export const MOUNT_PROPS: string = `${INTERNAL_PREFIX}props`;

export const MOUNT_HOST: string = `${INTERNAL_PREFIX}host`;

/**
 * Module-level claim (M07a): `<Name>__claim(scope, props, host, parent)` adopts
 * the existing children of `parent`. Emitted only for the static leaf shape.
 */
export const CLAIM_SUFFIX = '__claim';

/** Static SSR producer (M08-1a): `<Name>__ssr()` returns the mount HTML. */
export const SSR_SUFFIX = '__ssr';

/**
 * M08 composition SSR: the third parameter of the module-local
 * `__oe_ssrComponent_<Component>` helper. It renders the children recipe a
 * `<Frame>…</Frame>` reference passed, once per `{props.children}` projection.
 * The exported `<Name>__ssr(props, host)` wrapper passes null, so a root
 * instance of a children-projecting component still fails closed.
 */
export const SSR_CHILDREN_RENDER: string = `${INTERNAL_PREFIX}renderChildren`;

/** Module-local helper name prefix for a composition component (`__oe_ssrComponent_<Name>`). */
export const SSR_HELPER_PREFIX: string = `${INTERNAL_PREFIX}ssrComponent_`;

export const CLAIM_PARENT: string = `${INTERNAL_PREFIX}parent`;

export const IDENTIFIER_PATTERN: RegExp = /^[A-Za-z_$][A-Za-z0-9_$]*$/;

export const TAG_PATTERN: RegExp = /^[a-z][a-z0-9-]*$/;

export const ATTRIBUTE_PATTERN: RegExp = /^[A-Za-z_:][A-Za-z0-9_:.-]*$/;
