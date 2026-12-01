// Module split (ADR-0189): this module owns the ISLAND DELIVERY surface — the island config types, the accepted field vocabulary and defineIslandConfig()'s normalize/validate pass. Island authoring is one declaration, so its schema and its one entry function live together; the boundary is unchanged: no Vite/build import.
/**
 * @openelement/router - the island delivery surface of the authoring API
 *
 * Extracted from `authoring.ts` (1298 lines) by the Alpha18 size pass: the
 * authoring contract is unchanged, only its module boundary moved.
 */
import { ERROR_PREFIX, HYDRATION_STRATEGIES, isValidTagName } from '@openelement/element/authoring';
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
 * The primitive **names and types** come from the root component's typed props
 * parameter (an inline object type literal, or a local `type`/`interface` in
 * the same module); this entry carries only what a TS type cannot say:
 * reflection, the attribute channel and a declared initial value. The
 * compiler lane cross-checks the two declarations and fails closed on any
 * mismatch, so one side can never be silently inferred from the other.
 *
 * The table is deliberately the `@property` option vocabulary minus `type`
 * and `converter`: the typed member IS the type (a duplicated `type` field
 * would be a second source with no added power), and a custom converter is not
 * expressible on this lane. Array/object/`trustedHtml` members are retained as
 * PROPERTY-ONLY rows (plan §14): they must spell `attribute: false`, require an
 * explicit literal default, and never become an attribute or a JSON wire.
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
   * Declared initial value, used before any property write. A
   * `string`/`number`/`boolean` literal matching a primitive typed member may
   * be omitted (the shell applies the type zero value). A property-only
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

/** Per-island delivery configuration (SSR/DSD participation and hydration strategy). */
export interface IslandConfig {
  ssr?: boolean;
  dsd?: boolean;
  /**
   * Delivery strategy for this island: one of the four element hydration
   * triggers ('load' | 'idle' | 'visible' | 'only' — the element package's
   * `HydrationStrategy`), or the router-level 'media' delivery strategy,
   * which fetches the chunk only while the required `media` query matches.
   */
  hydrate?: IslandDeliveryStrategy;
  /** Media query required by the `media` delivery strategy. */
  media?: string;
  /**
   * Authored stylesheets for a GENERATED-element (function) island: relative
   * `.css` specifiers resolved against the island module and fed into the
   * existing router style plan — the same style-edge registry, Vite CSS
   * pipeline, content-addressed emitted asset and client asset manifest
   * (`styles`) the class lane's `static styles` imports ride. One style
   * channel, no second pipeline.
   *
   * A class island does not use this field: it declares sheets through `.css`
   * imports arrayed in its `static styles`, and the build refuses `styles` on a
   * lane that owns that other channel instead of silently dropping it.
   *
   * One declaration, one delivery per root/delivery shape (GH issue #1800):
   *
   * - an SSR/DSD shadow island declares the sheet as the canonical marked
   *   `<link>` INSIDE its shadow template (M09-2e / #1803);
   * - a light-root island's sheet is delivered to the document (the head
   *   `<link>` / the render's document sink), exactly as a light-root class
   *   component's sheet is;
   * - a CLIENT-ONLY island (`ssr: false`) has no template and no server render,
   *   so the compiler emits a real module-graph `import` of the same sheet and
   *   the generated shell adopts the resulting sheet object into the root it
   *   creates (2026-11-20). The declaration remains the ONE source: the build
   *   asset, the manifest entry and that import are resolved from it.
   *
   * None of these is a second style pipeline: the sheet rides the existing
   * style-edge registry, Vite CSS pipeline and content-addressed emitted asset.
   * Keep the list small (bounded): every entry is one emitted asset edge.
   */
  styles?: readonly string[];
  /**
   * The root family this island is delivered in: `'shadow'` (the compiled
   * default, DSD markup in a shadow root) or `'light'` (the component's
   * children live in the document tree, which is what lets a light island use
   * utility classes without a shadow-boundary workaround).
   *
   * Declarative only: `@element(tag, { root: 'light' })` on the component
   * class is the single source of truth, and the build fails closed when this
   * declaration disagrees with the compiled program's root. Declaring it here
   * puts the island's root next to its delivery policy so a reader does not
   * have to open the component to learn it.
   *
   * For a function island the compiler lane re-reads this field from the
   * authored sidecar (D-root-source, 2026-11-13), so the generated element's
   * descriptor carries it without a second declaration.
   */
  root?: 'light' | 'shadow' | 'closed';
  /**
   * Delegate focus to this island's shadow root (`shadowrootdelegatesfocus`
   * in the DSD template, `attachShadow({ delegatesFocus: true })` for a
   * client-created root): focusing the host forwards focus to its first
   * focusable descendant.
   *
   * Only valid with `root: 'shadow'` — a light root has no shadow boundary to
   * delegate through, so `delegatesFocus: true` without `root: 'shadow'` is
   * refused instead of silently ignored. This is the existing
   * `@element(tag, { delegatesFocus })` vocabulary, not a second mechanism.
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
   * The island element's declared **primitive** properties, keyed by the root
   * component's typed props member names. Every typed member must have an entry
   * and every entry must name a typed member (the compiler lane refuses a
   * mismatch); the entry supplies the platform facts a type cannot express.
   *
   * Only `string`, `number` and `boolean` members are admitted. Array, object
   * and `trustedHtml` conversion, custom converters and form-value policy are
   * out of this lane.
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
  'delegatesFocus',
  'formAssociated',
  'properties',
  'tags',
  'tagNames',
  'exportNames',
  'tag',
]);
const ISLAND_DELIVERY_STRATEGIES = [...HYDRATION_STRATEGIES, 'media'] as const;
const HYDRATION_STRATEGY_SET: ReadonlySet<string> = new Set(ISLAND_DELIVERY_STRATEGIES);

/** Validate and register an island delivery descriptor; returns the normalized config. */
export function defineIslandConfig(config: IslandConfig): IslandConfig {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    throw authoringError(
      IslandErrorCode.DESCRIPTOR_SHAPE,
      `${ERROR_PREFIX} defineIslandConfig() requires an object descriptor. ` +
        'Write export const openElement = defineIslandConfig({ ssr, dsd, hydrate, media, ' +
        'styles, root, delegatesFocus, formAssociated, properties, tags, tagNames, ' +
        'exportNames }).',
    );
  }
  for (const key of Object.keys(config)) {
    if (!ISLAND_CONFIG_FIELDS.has(key)) {
      throw authoringError(
        IslandErrorCode.DESCRIPTOR_SHAPE,
        `${ERROR_PREFIX} defineIslandConfig() does not accept "${key}". ` +
          'Use only ssr, dsd, hydrate, media, styles, root, delegatesFocus, formAssociated, ' +
          'properties, tags, tagNames, and exportNames. ' +
          `Remove "${key}" from the descriptor.`,
      );
    }
  }
  if (config.ssr !== undefined && typeof config.ssr !== 'boolean') {
    throw authoringError(
      IslandErrorCode.DESCRIPTOR_SHAPE,
      `${ERROR_PREFIX} defineIslandConfig() ssr must be a boolean. ` +
        'Write ssr: true to server-render the island, or ssr: false to ship it client-only.',
    );
  }
  if (config.dsd !== undefined && typeof config.dsd !== 'boolean') {
    throw authoringError(
      IslandErrorCode.DESCRIPTOR_SHAPE,
      `${ERROR_PREFIX} defineIslandConfig() dsd must be a boolean. ` +
        'Write dsd: true to keep this island in the client entry, or dsd: false to leave it out. ' +
        'This flag only feeds the client-entry predicate — it never adds or omits DSD markup. ' +
        "To omit DSD markup, declare the component light-DOM via @element(tag, { root: 'light' }).",
    );
  }
  if (config.hydrate !== undefined && !HYDRATION_STRATEGY_SET.has(config.hydrate)) {
    throw authoringError(
      IslandErrorCode.HYDRATE,
      `${ERROR_PREFIX} Invalid island hydrate strategy "${String(config.hydrate)}". ` +
        'Use one of: load, idle, visible, media, only.',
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
  // `closed` is the third root family (F16): the shell has always resolved
  // `shadow-closed` (adopting `ElementInternals.shadowRoot` or attaching a closed
  // root), but the AUTHORING face could not spell it, so a closed component could
  // only be written as a class. Spelling it here closes that asymmetry; `shadow`
  // stays the open default and the two remain distinct facts.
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
