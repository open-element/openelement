/**
 * Island delivery descriptor contracts: the public `IslandConfig` type an
 * authored `export const openElement = { ... }` sidecar is checked against.
 *
 * The sidecar is a plain object literal; the static island scan and compiler
 * read it directly without executing the module. The former runtime
 * `defineIslandConfig()` normalizer is gone — its shape and value rules are
 * enforced by the build scan and compiler lane.
 */
import type { IslandDeliveryStrategy } from '@openelement/protocol/ssg';

/**
 * Delivery strategy for an island: a hydration trigger or media-gated loading.
 * The protocol package owns the contract (`@openelement/protocol/ssg`); this
 * face re-exports it rather than restating the union.
 */
export type { IslandDeliveryStrategy };

/**
 * The per-property platform facts an island's typed props cannot express.
 *
 * The component's typed props supply names and types. Each matching entry
 * declares reflection, attribute mapping and the initial value. The compiler
 * checks both declarations and rejects mismatches. Arrays, objects and
 * `trustedHtml` require `attribute: false` and an explicit default.
 */
export interface IslandPropertyConfig {
  /**
   * Reflect property writes back to the attribute. Requires an attribute
   * channel: `reflect: true` with `attribute: false` is refused.
   */
  reflect?: boolean;
  /**
   * Attribute name. Omitted derives `camelToKebab(propertyName)`; `false`
   * declares a property with no attribute channel (property-only). A string is
   * lowercased and must be a safe HTML attribute name — the shell applies the
   * same normalization.
   */
  attribute?: string | false;
  /**
   * A declared initial value takes precedence over a matching primitive
   * parameter default. Without either, required primitives start at their
   * type's zero value. An optional string can remain undefined, while an
   * optional number or boolean needs a default. A property-only
   * array/object member requires an explicit recursively literal graph
   * (`[]`, `{…}`, nested values); `trustedHtml` requires the canonical
   * `trustedHtml('…')` value. The build validates the shape and provenance;
   * defaults are materialised fresh per element instance / SSR render.
   */
  default?:
    | string
    | number
    | boolean
    | readonly unknown[]
    | Readonly<Record<string, unknown>>
    | { readonly html: string };
}

/** Per-island rendering and client delivery configuration. */
export interface IslandConfig {
  /** Whether the server renders the island's content. */
  ssr?: boolean;
  /** Compatibility metadata carried by the build. The root controls DSD markup. */
  dsd?: boolean;
  /**
   * Client delivery strategy. The `load`, `idle` and `visible` strategies
   * schedule imports. With `visible`, the first nearby host triggers registration
   * for the whole tag in its registry. The `media` strategy requires a matching media query.
   * Use `only` for browser-only rendering and `none` to omit the client chunk.
   */
  hydrate?: IslandDeliveryStrategy;
  /** Media query required by the `media` delivery strategy. */
  media?: string;
  /**
   * Relative `.css` paths resolved against the island module. The build
   * tracks these files in the client asset manifest. Server-rendered shadow
   * roots link styles inside the shadow template. Light roots use document
   * styles. For client-only rendering, the generated module imports the
   * stylesheets and the element adopts them when it creates its root.
   */
  styles?: readonly string[];
  /**
   * The default, `light`, renders children in the document tree. Use
   * `shadow` for an open shadow root or `closed` for a closed one. When
   * server rendering is enabled, both shadow modes use Declarative Shadow DOM.
   */
  root?: 'light' | 'shadow' | 'closed';
  /** Imported, registration-free constructors local to this shadow island. */
  scopedElements?: Readonly<Record<string, CustomElementConstructor>>;
  /**
   * Delegate focus to this island's shadow root (`shadowrootdelegatesfocus`
   * in the DSD template, `attachShadow({ delegatesFocus: true })` for a
   * client-created root): focusing the host forwards focus to its first
   * focusable descendant.
   *
   * Requires `root: 'shadow'` when enabled.
   */
  delegatesFocus?: boolean;
  /**
   * Associate the generated element host with its surrounding native form
   * (`static formAssociated = true` + `ElementInternals`). The form value is
   * the declared string property named `value`; optional boolean `required`
   * and `disabled` properties enable the required/valueMissing mirror and the
   * fieldset disabled state. There is deliberately no separate `formValue`
   * field: one declared property is the source.
   *
   * The shell owns the single `ElementInternals` record shared with closed-root
   * discovery; no author internals/host callback API exists in this slice.
   */
  formAssociated?: boolean;
  /**
   * Declare one entry per typed prop. Only strings, numbers and booleans
   * have an attribute channel. See `IslandPropertyConfig` for defaults
   * and property-only values.
   */
  properties?: Readonly<Record<string, IslandPropertyConfig>>;
  /** Custom-element tags delivered by this one capability module. */
  tags?: readonly string[];
  /** Alias accepted by generated artifact producers. */
  tagNames?: readonly string[];
  /** Named constructor exports keyed by delivered custom-element tag. */
  exportNames?: Readonly<Record<string, string>>;
  /**
   * The generated element's custom-element tag, declared EXPLICITLY.
   *
   * An island's tag is its file path's (`pathToTagName`) and a package
   * component's is its manifest declaration. A page-local component under a
   * directory neither convention owns (e.g. `app/site-ui/`) has no tag source
   * at all, so the build's generated-element site resolver declines it and the
   * module never compiles. Declaring the tag here is the authored identity that
   * admits such a module.
   *
   * Rank: the package manifest (the most explicit published identity) first,
   * then this declared tag, then the path convention. A module the path
   * convention already owns must declare this field only when it agrees with
   * the derived tag — the build refuses a disagreement rather than ship an
   * element whose descriptor and registration disagree.
   */
  tag?: string;
}
