/** Island delivery declarations and their normalization in `defineIslandConfig`. */
import { ERROR_PREFIX, isValidTagName } from '@openelement/element/authoring';
import { ISLAND_DELIVERY_STRATEGIES, isIslandDeliveryStrategy } from './internal/island-media.ts';
import { hasControlCharacter } from './internal/control-characters.ts';
import { authoringError, IslandErrorCode } from './internal/error-codes.ts';
import type { IslandDeliveryStrategy } from '@openelement/protocol/ssg';
import {
  validateIslandMedia,
  validateIslandProperties,
  validateIslandStyles,
  validateIslandTags,
} from './authoring-island-validation.ts';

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
   * schedule imports. The `media` strategy requires a matching media query.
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

const ISLAND_CONFIG_FIELDS = new Set([
  'ssr',
  'dsd',
  'hydrate',
  'media',
  'styles',
  'root',
  'scopedElements',
  'delegatesFocus',
  'formAssociated',
  'properties',
  'tags',
  'tagNames',
  'exportNames',
  'tag',
]);

/** Validate and register an island delivery descriptor; returns the normalized config. */
export function defineIslandConfig(config: IslandConfig): IslandConfig {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    throw authoringError(
      IslandErrorCode.DESCRIPTOR_SHAPE,
      `${ERROR_PREFIX} defineIslandConfig() requires an object descriptor. ` +
        'Write export const openElement = defineIslandConfig({ ssr, dsd, hydrate, media, ' +
        'styles, root, scopedElements, delegatesFocus, formAssociated, properties, tags, tagNames, ' +
        'exportNames }).',
    );
  }
  for (const key of Object.keys(config)) {
    if (!ISLAND_CONFIG_FIELDS.has(key)) {
      throw authoringError(
        IslandErrorCode.DESCRIPTOR_SHAPE,
        `${ERROR_PREFIX} defineIslandConfig() does not accept "${key}". ` +
          'Use only ssr, dsd, hydrate, media, styles, root, scopedElements, delegatesFocus, formAssociated, ' +
          'properties, tags, tagNames, and exportNames. ' +
          `Remove "${key}" from the descriptor.`,
      );
    }
  }
  if (config.ssr !== undefined && typeof config.ssr !== 'boolean') {
    throw authoringError(
      IslandErrorCode.DESCRIPTOR_SHAPE,
      `${ERROR_PREFIX} defineIslandConfig() ssr must be a boolean. ` +
        'Write ssr: true to render the island content on the server, or ssr: false to omit it.',
    );
  }
  if (config.dsd !== undefined && typeof config.dsd !== 'boolean') {
    throw authoringError(
      IslandErrorCode.DESCRIPTOR_SHAPE,
      `${ERROR_PREFIX} defineIslandConfig() dsd must be a boolean. ` +
        'Write dsd: true or dsd: false, or omit dsd. ' +
        'The build carries dsd as compatibility metadata. ' +
        'Use root to choose the DOM boundary and hydrate to choose client delivery.',
    );
  }
  if (config.hydrate !== undefined && !isIslandDeliveryStrategy(config.hydrate)) {
    throw authoringError(
      IslandErrorCode.HYDRATE,
      `${ERROR_PREFIX} Invalid island hydrate strategy "${String(config.hydrate)}". ` +
        `Use one of: ${ISLAND_DELIVERY_STRATEGIES.join(', ')}.`,
    );
  }
  const media = config.media === undefined ? undefined : validateIslandMedia(config.media);
  if (config.hydrate === 'media' && media === undefined) {
    throw authoringError(
      IslandErrorCode.HYDRATE,
      `${ERROR_PREFIX} defineIslandConfig() media is required when hydrate is "media". ` +
        "Add media: '(min-width: 48rem)' naming the query that gates hydration.",
    );
  }
  if (config.hydrate !== 'media' && media !== undefined) {
    throw authoringError(
      IslandErrorCode.HYDRATE,
      `${ERROR_PREFIX} defineIslandConfig() media is only valid with hydrate "media". ` +
        "Either set hydrate: 'media' or remove the media field — the two must agree.",
    );
  }
  if (
    config.root !== undefined &&
    config.root !== 'light' &&
    config.root !== 'shadow' &&
    config.root !== 'closed'
  ) {
    throw authoringError(
      IslandErrorCode.DESCRIPTOR_SHAPE,
      `${ERROR_PREFIX} defineIslandConfig() root must be "light", "shadow" or "closed". ` +
        "Write root: 'light' for document content, root: 'shadow' for an open DSD root, " +
        "or root: 'closed' for an encapsulated one — the build fails closed on any other value.",
    );
  }
  if (config.formAssociated !== undefined && typeof config.formAssociated !== 'boolean') {
    throw authoringError(
      IslandErrorCode.DESCRIPTOR_SHAPE,
      `${ERROR_PREFIX} defineIslandConfig() formAssociated must be a boolean. ` +
        'Write formAssociated: true to associate the host with its surrounding form, or remove ' +
        'the field. The static island scan rejects a non-literal value for the same field.',
    );
  }
  if (config.delegatesFocus !== undefined && typeof config.delegatesFocus !== 'boolean') {
    throw authoringError(
      IslandErrorCode.DESCRIPTOR_SHAPE,
      `${ERROR_PREFIX} defineIslandConfig() delegatesFocus must be a boolean. ` +
        'Write delegatesFocus: true to delegate focus to the shadow root, or remove the field. ' +
        'The static island scan rejects a non-literal value for the same field.',
    );
  }
  if (config.delegatesFocus === true && config.root !== 'shadow') {
    throw authoringError(
      IslandErrorCode.DESCRIPTOR_SHAPE,
      `${ERROR_PREFIX} defineIslandConfig() delegatesFocus requires root: 'shadow'. ` +
        "Write root: 'shadow' beside delegatesFocus: true — a light root has no shadow boundary " +
        'to delegate focus through, and a generated element refuses the combination.',
    );
  }
  const styles = config.styles === undefined ? undefined : validateIslandStyles(config.styles);
  // A shadow-root island's declared sheets are DELIVERABLE: the compiler emits the
  // typed `styleLinks` channel on the host producer and `serializeGeneratedElementHtml`
  // declares the canonical marked `<link>` prefix INSIDE the DSD template
  // (M09-2e / #1803). An earlier revision of this face refused the combination
  // with "the carrier is not wired yet", which the build-time admission
  // (`island-scanner.ts`, `producer` → root `shadow`) already contradicted — two
  // faces reading one fact differently. The carrier is the later fact, so this
  // face admits it and keeps only the shape validation above.
  //
  // The one case that stays refused is OWED TO THE BUILD, not to this face: a
  // shadow-root island whose leaf emits NO host producer has no DSD template to
  // declare the sheet in. The authoring face cannot see the lane, so the scan
  // owns that coded refusal (`ISLAND_STYLES_SHADOW_UNWIRED_CODE`) where the
  // producer identity is known.
  if (config.properties !== undefined) validateIslandProperties(config.properties);
  if (config.tag !== undefined && !isValidTagName(config.tag)) {
    // The same platform predicate the generated lane's sidecar read applies:
    // this face exists to tell the author early, and one rule keeps the two
    // readers from accepting different spellings.
    throw authoringError(
      IslandErrorCode.TAGS,
      `${ERROR_PREFIX} defineIslandConfig() tag "${String(config.tag)}" is not a valid ` +
        "custom-element name. Write tag: 'open-page-rail' — a lowercase hyphenated name.",
    );
  }
  const tags = config.tags === undefined ? undefined : validateIslandTags(config.tags, 'tags');
  const tagNames =
    config.tagNames === undefined ? undefined : validateIslandTags(config.tagNames, 'tagNames');
  if (
    tags &&
    tagNames &&
    (tags.length !== tagNames.length || tags.some((tag, index) => tag !== tagNames[index]))
  ) {
    throw authoringError(
      IslandErrorCode.TAGS,
      `${ERROR_PREFIX} defineIslandConfig() tags and tagNames must agree. ` +
        'The two fields are positionally paired — make them identical arrays, or declare only one.',
    );
  }
  if (config.scopedElements !== undefined) {
    const local = config.scopedElements;
    if (
      config.root !== 'shadow' ||
      tags ||
      tagNames ||
      config.exportNames ||
      !local ||
      typeof local !== 'object' ||
      !Object.keys(local).length ||
      Object.entries(local).some(
        ([name, ctor]) => !isValidTagName(name) || typeof ctor !== 'function',
      )
    ) {
      throw authoringError(
        IslandErrorCode.TAGS,
        'scopedElements requires a single shadow owner and a map of custom element names to imported constructors',
      );
    }
  }
  const deliveryTags = tags ?? tagNames;
  const exportNames = config.exportNames;
  if (exportNames !== undefined) {
    if (typeof exportNames !== 'object' || exportNames === null || Array.isArray(exportNames)) {
      throw authoringError(
        IslandErrorCode.EXPORT_NAMES,
        `${ERROR_PREFIX} defineIslandConfig() exportNames must be an object. ` +
          "Write exportNames: { 'my-island': 'MyIslandElement' }, mapping each delivery tag to " +
          'the export that provides it.',
      );
    }
    const allowedTags = new Set(deliveryTags ?? []);
    for (const [tag, exportName] of Object.entries(exportNames)) {
      if (
        !isValidTagName(tag) ||
        (deliveryTags !== undefined && !allowedTags.has(tag)) ||
        typeof exportName !== 'string' ||
        exportName.trim() === '' ||
        hasControlCharacter(exportName)
      ) {
        throw authoringError(
          IslandErrorCode.EXPORT_NAMES,
          `${ERROR_PREFIX} defineIslandConfig() exportNames contains an invalid entry. ` +
            'Every key must be a custom-element tag from tags/tagNames and every value a ' +
            "non-empty export name, e.g. exportNames: { 'my-island': 'MyIslandElement' }.",
        );
      }
    }
  }
  return {
    ...config,
    ...(media === undefined ? {} : { media }),
    ...(styles === undefined ? {} : { styles }),
    ...(tags === undefined ? {} : { tags }),
    ...(tagNames === undefined ? {} : { tagNames }),
  };
}
