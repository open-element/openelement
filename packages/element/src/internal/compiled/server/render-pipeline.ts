/**
 * The generated SSR composition pipeline: `renderToString` and its recursive
 * nested-host expansion. The compiler-emitted host producers and light-root
 * constructors render through the ONE typed channel here, including the live
 * per-template stylesheet-link list (F16) and the error-boundary report
 * channel (16b-EB).
 *
 * Split out of `public-runtime.ts` (Alpha18 wave-5 size pass); every
 * declaration below is the original file's text, moved verbatim (only the
 * export keywords were added). It builds on the light-root serializer and the
 * host-renderer resolver, so the family stays acyclic.
 */
import { MAX_COMPOSITION_DEPTH } from '@openelement/protocol/policy';
import type { DocumentStyleResources } from '../../core/html-escape.ts';
import { ErrorCode, FacadeErrorCode, OpenElementError } from '../../core/errors.ts';
import { type TrustedHtml, trustedHtmlValue } from '../../core/security.ts';
import type { NestedHostFallback, NestedHostRequest } from '../runtime/nested-host.ts';
import {
  type GeneratedSsrConstructor,
  type NestedStyleDestination,
  type NestedStyleLinkSink,
  type RegisteredGeneratedHostRenderer,
  compositionDepthError,
  createNestedStyleLinkSink,
  failMissingRenderer,
  generatedTagOf,
  nestedStyleSinkOf,
  registeredGeneratedHostRenderer,
} from './generated-host-renderer.ts';
import { normalizeHostAttributePairs } from './host-attributes.ts';
import {
  lightResult,
  mergeHostAttributes,
  serializeLightGeneratedHost,
} from './light-root-serialization.ts';
import { requestTimeIslandStyleLinks } from './style-links.ts';

/**
 * The half of {@linkcode DocumentStyleResources} a render needs: it only ever
 * reports the sheets it discovered, so the seam is typed by that one method
 * and stays assignable from any structurally identical collector.
 */
export type DocumentStyleSink = Pick<DocumentStyleResources, 'add'>;

/**
 * Options for one `renderToString()` call: the compiled component class to
 * serialize, the values projected onto its compiled properties, optional
 * route/source diagnostics metadata, the nested compiled tags the build
 * admitted, and trusted parent-owned light children keyed by slot name.
 */
export interface RenderToStringOptions {
  componentClass?: CustomElementConstructor;
  props?: Record<string, unknown>;
  sourceInfo?: { route?: string; source?: string };
  /** Build-admitted nested generated tags. Omitted means shell-only rendering. */
  ssrRenderableTags?: readonly string[];
  /** Trusted parent-owned light children keyed by slot name. */
  projectedChildren?: ReadonlyMap<string, TrustedHtml>;
  /**
   * Trusted parent-owned light children emitted AFTER the host's DSD template
   * (a shadow-root host's slotted content). This is the shadow-side sibling of
   * `projectedChildren`: a light root substitutes projections into its own
   * `<slot>` elements, a shadow root distributes appended light DOM natively.
   * Both are the compiled children channel — compiler-produced final HTML
   * carrying the trustedHtml brand, never loader data — and a value on a LIGHT
   * root fails closed (its children are projections, not appendages).
   */
  hostChildren?: TrustedHtml;
  /**
   * `16b-EB` (execution plan §19.2): the report channel for a descendant producer
   * that threw while the enclosing error boundary owns it.
   *
   * The boundary supplies this; the renderer routes the caught failure here
   * instead of failing the whole render, and renders the boundary's fallback
   * bytes in the failing descendant's place. OMITTED is the no-boundary render:
   * the failure re-raises, which is the unchanged pre-`16b-EB` behaviour, so this
   * can never become a silent swallow.
   */
  onNestedFailure?: (error: unknown) => void;
  /** Sheet URLs a nested LIGHT child lifted into the enclosing template (F16). */
  nestedStyleSink?: Set<string>;
  /**
   * The render's document stylesheet collection (alpha15 S lane, S-C1.2).
   * Every light-root component serialized in this render reports its external
   * sheet URLs here, and the document wrapper declares them in the head. The
   * caller owns the collection's lifetime — one per document render — so
   * styles discovered for one page can never reach another page's head.
   */
  documentStyles?: DocumentStyleSink;
}

/** Element-private normalized options used while recursively composing components. */
interface InternalRenderToStringOptions extends Omit<
  RenderToStringOptions,
  'projectedChildren' | 'hostChildren'
> {
  /** One registry for the whole composition, including paired producers and their assets. */
  registry?: {
    get(tag: string): unknown;
    styleLinks?: ReadonlyMap<string, readonly string[] | null>;
  };
  hostAttrs?: readonly (readonly [string, unknown])[];
  projectedChildren?: ReadonlyMap<string, string>;
  /** Caller authored a child list that may project after a later update. */
  lightProjectionIntent?: boolean;
  /** The brand-checked, reserved form of {@linkcode RenderToStringOptions.hostChildren}. */
  hostChildren?: string;
  /** The resource tree that owns styles discovered by this render. */
  styleDestination?: NestedStyleDestination;
  /** Live stylesheet destination inherited while composing nested light roots. */
  nestedStyleLinkSink?: NestedStyleLinkSink;
  /** Precomputed set of `ssrRenderableTags` reused across nested recursion frames. */
  admittedNestedTags?: ReadonlySet<string>;
}

/**
 * Expand only tags admitted by this render. Light descendants share the
 * enclosing stylesheet sink, while a shadow template starts a fresh sink.
 */
function createNestedHostExpander(
  options: InternalRenderToStringOptions,
  depth: number,
  sharedStyleSink?: NestedStyleLinkSink,
  styleDestination: NestedStyleDestination = 'shadow',
): ((request: NestedHostRequest) => string | undefined | NestedHostFallback) | undefined {
  const admittedNested = options.admittedNestedTags ?? new Set(options.ssrRenderableTags ?? []);
  // The host needs its DSD flag even when there are no nested admissions.
  const scoped = options.registry !== undefined;
  if (admittedNested.size === 0 && !scoped) return undefined;
  const childOptions =
    options.admittedNestedTags === admittedNested
      ? options
      : { ...options, admittedNestedTags: admittedNested };
  const nestedStyleSink = sharedStyleSink ?? createNestedStyleLinkSink();
  const expander = (request: NestedHostRequest): string | undefined | NestedHostFallback => {
    if (!admittedNested.has(request.tag)) return undefined;
    // `16b-EB` (execution plan §19.2): a descendant producer that throws is owned
    // by the enclosing error boundary, so the throw must not fail the whole
    // render. Catching HERE is what makes the boundary's fallback bytes possible
    // at all — the producer is the failing phase, and this is the only frame that
    // both knows the failure and can still emit the boundary's reset output. A
    // render with NO boundary keeps the pre-`16b-EB` behaviour because this
    // re-raises when the host supplies no reporter.
    try {
      return expandNestedHostOnce(childOptions, depth, request, nestedStyleSink, styleDestination);
    } catch (error) {
      if (options.onNestedFailure === undefined) throw error;
      options.onNestedFailure(error);
      return request.fallback;
    }
  };
  // The enclosing producer reads the lifted sheets back off the expander it was
  // given, so the collector never widens the producer's signature.
  return Object.assign(expander, { nestedStyleSink, scoped });
}

/** Expand through the registered host producer or generated light-root constructor. */
function expandNestedHostOnce(
  options: InternalRenderToStringOptions,
  depth: number,
  request: NestedHostRequest,
  /**
   * The enclosing template's live sheet list (F16): a nested LIGHT child's
   * sheets cannot live in the child, which has no template, so they are
   * appended to the template being built.
   */
  nestedStyleSink: NestedStyleLinkSink,
  styleDestination: NestedStyleDestination,
): string | undefined {
  if (depth + 1 > MAX_COMPOSITION_DEPTH) throw compositionDepthError();
  return expandNestedHostInner(options, depth, request, nestedStyleSink, styleDestination);
}

function expandNestedHostInner(
  options: InternalRenderToStringOptions,
  depth: number,
  request: NestedHostRequest,
  nestedStyleSink: NestedStyleLinkSink,
  styleDestination: NestedStyleDestination,
): string | undefined {
  const nestedGenerated = registeredGeneratedHostRenderer(request.tag, options.registry);
  if (nestedGenerated !== undefined) {
    // A generated SHADOW host declares its own links inside its own template and
    // lifts nothing; only a producer with no `styleLinks` slot (a LIGHT root, which
    // has no template to put them in) contributes to the enclosing one. The
    // producer's own arity is that fact: a shadow host declares
    // `(props, lightChildren, attributes, styleLinks, nestedHost)`, a light root
    // takes no `styleLinks` slot.
    const liftsIntoEnclosingTemplate = nestedGenerated.length < 5;
    if (liftsIntoEnclosingTemplate) {
      nestedStyleSink.add(requestTimeIslandStyleLinks(request.tag, options.registry));
    }
    // RECURSION (P-6): the child's own content is expanded by the SAME factory, so
    // a generated shadow host nested inside another keeps its inner components —
    // otherwise the gap would simply move one level down. A lifted LIGHT child's
    // own content lands in the SAME enclosing template, so it keeps the sink.
    return renderRegisteredGeneratedHost(
      options.registry,
      request.tag,
      nestedGenerated,
      undefined,
      request.children === '' ? undefined : request.children,
      request.attributes,
      createNestedHostExpander(
        options,
        depth + 1,
        liftsIntoEnclosingTemplate ? nestedStyleSink : undefined,
        liftsIntoEnclosingTemplate ? styleDestination : 'shadow',
      ),
    );
  }
  const nestedClass = (options.registry ?? globalThis.customElements)?.get(request.tag) as
    | GeneratedSsrConstructor
    | undefined;
  if (nestedClass === undefined) return undefined;
  if (typeof nestedClass.__ssr !== 'function') failMissingRenderer(nestedClass, request.tag);

  // Light roots project the caller's named groups into the producer's anchors
  // and keep the enclosing style destination.
  const groups =
    request.groups ?? (request.children === '' ? [] : [['', request.children] as const]);
  const projectedChildren = new Map<string, string>();
  for (const [slotName, html] of groups) {
    projectedChildren.set(slotName, (projectedChildren.get(slotName) ?? '') + html);
  }
  return renderToStringAtDepth(
    request.tag,
    {
      registry: options.registry,
      componentClass: nestedClass,
      props: {},
      hostAttrs: request.attributes,
      projectedChildren,
      lightProjectionIntent: request.hasChildren === true || request.children !== '',
      ssrRenderableTags: options.ssrRenderableTags,
      documentStyles: options.documentStyles,
      nestedStyleLinkSink: nestedStyleSink,
      styleDestination,
      onNestedFailure: options.onNestedFailure,
    },
    depth + 1,
  );
}

/**
 * Render one paired generated host through the ONE typed channel shared by the
 * generated page ROOT path and nested expansion: the compiler-emitted host
 * producer receives the props/lightChildren/attributes plus the per-island
 * stylesheet URLs from the same request-time style-link channel the generated
 * entry fills.
 *
 * `null` is the explicit "declared but carrier unavailable" state and fails
 * closed instead of rendering the host silently unstyled (M09-2e / #1803).
 * A non-string result is a malformed emitted artifact and fails closed too.
 */
function renderRegisteredGeneratedHost(
  registry: InternalRenderToStringOptions['registry'],
  tag: string,
  hostRenderer: RegisteredGeneratedHostRenderer,
  props: Readonly<Record<string, unknown>> | undefined,
  lightChildren: string | undefined,
  attributes: readonly (readonly [string, string])[] | undefined,
  /**
   * The render's nested-host expander (P-6, 2026-11-21). A generated shadow host
   * is a STRING BUILDER exactly like a light root, so the components inside its
   * template reach their producer only through this expander. Omitted means no
   * expansion, which is the pre-P-6 answer for a call site that has none.
   */
  nestedHost?: unknown,
): string {
  const islandStyleLinks = requestTimeIslandStyleLinks(tag, registry);
  if (islandStyleLinks === null) {
    throw new OpenElementError(
      `[openElement] admitted generated host <${tag}> declares ` +
        'IslandConfig.styles on a shadow root, but this render has no DSD ' +
        'style-link carrier for it (the dev server emits no style assets). ' +
        'Run a production build, or remove the declaration; rendering it ' +
        'unstyled would silently drop the authored sheets.',
      { code: ErrorCode.SSR_RENDER_ERROR, phase: 'ssr' },
    );
  }
  // P-6 ARGUMENT ORDER: the producer's parameters are, in order,
  // (props, lightChildren, attributes, styleLinks?, nestedHost). A producer whose
  // module declares no stylesheet channel omits `styleLinks`, so the expander must
  // still travel in the FIFTH position — passing it fourth handed a function to a
  // parameter the producer treats as a URL list, and the leaf then saw no expander
  // at all. Both optional slots are therefore always passed, in order.
  //
  // The template's link list starts from THIS host's per-island plan entry and is
  // then filled LIVE by the expander as a nested LIGHT child is actually expanded
  // into the content (F16): reading an app-wide union here is the defect, and
  // reading a pre-filled list is the same defect one level down — a tag the
  // admission set admits is not necessarily content in this template. The live
  // list is complete when the DSD leaf serializes because the compiler-emitted
  // wrapper builds `content:` before it spreads `styleLinks`; the leaf appends
  // during that build. A render with no expander has no lift channel, so its list
  // is just its own sheets (`undefined` keeps the pre-existing bytes for a host
  // that declares none).
  const sink = nestedStyleSinkOf(nestedHost) ?? createNestedStyleLinkSink();
  sink.add(islandStyleLinks);
  const styleLinks = nestedHost === undefined && sink.size === 0 ? undefined : sink.links;
  const rendered = hostRenderer(props ?? {}, lightChildren, attributes, styleLinks, nestedHost);
  if (typeof rendered !== 'string') {
    throw new OpenElementError(
      `[openElement] admitted generated host <${tag}> produced ` +
        `${typeof rendered} instead of an HTML string; the compiler-emitted host ` +
        'producer must always return the serialized host markup.',
      { code: ErrorCode.SSR_RENDER_ERROR, phase: 'ssr' },
    );
  }
  return rendered;
}

/** Render a paired host or a generated light-root constructor. */
function renderToStringAtDepth(
  input: string | CustomElementConstructor,
  options: InternalRenderToStringOptions = {},
  depth = 0,
): string {
  if (depth > MAX_COMPOSITION_DEPTH) throw compositionDepthError();
  if (typeof input === 'string') {
    const rootGeneratedHostRenderer = registeredGeneratedHostRenderer(input, options.registry);
    if (rootGeneratedHostRenderer !== undefined) {
      // A nested host can supply light children and attributes. A page root
      // leaves both absent so the producer receives its normal root inputs.
      const hostAttributes =
        options.hostAttrs === undefined
          ? undefined
          : normalizeHostAttributePairs(options.hostAttrs);
      return renderRegisteredGeneratedHost(
        options.registry,
        input,
        rootGeneratedHostRenderer,
        options.props,
        options.hostChildren,
        hostAttributes,
        createNestedHostExpander(options, 0),
      );
    }
  }
  const resolvedClass = (options.componentClass ??
    (typeof input === 'string'
      ? (options.registry ?? globalThis.customElements)?.get(input)
      : input)) as GeneratedSsrConstructor | undefined;
  if (!resolvedClass) {
    throw new OpenElementError(
      `[openElement] renderToString(${typeof input === 'string' ? JSON.stringify(input) : 'class'}) found no registered generated element.`,
      { code: FacadeErrorCode.PROGRAM_MISSING, phase: 'ssr' },
    );
  }
  const resolvedTag = typeof input === 'string' ? input : generatedTagOf(resolvedClass);
  const lightSsr = resolvedClass.__ssr;
  if (typeof lightSsr !== 'function') {
    failMissingRenderer(resolvedClass, resolvedTag ?? '<unknown>');
  }
  if (resolvedTag === undefined) {
    throw new OpenElementError(
      '[openElement] renderToString(class) cannot derive the custom-element tag for this generated light root; ' +
        'render it by its registered tag or use a constructor emitted by the generated-element runtime.',
      { code: FacadeErrorCode.PROGRAM_MISSING, phase: 'ssr' },
    );
  }

  const declaredLightSheets = requestTimeIslandStyleLinks(resolvedTag, options.registry);
  if (declaredLightSheets === null) {
    throw new OpenElementError(
      `[openElement] admitted generated light host <${resolvedTag}> declares IslandConfig.styles, ` +
        'but this render has no emitted asset carrier for it (the dev server emits no style assets). ' +
        'Run a production build, or remove the declaration; rendering it unstyled would silently ' +
        'drop the authored sheets.',
      { code: ErrorCode.SSR_RENDER_ERROR, phase: 'ssr' },
    );
  }
  if (declaredLightSheets !== undefined && declaredLightSheets.length > 0) {
    if (options.styleDestination === 'shadow')
      options.nestedStyleLinkSink?.add(declaredLightSheets);
    else options.documentStyles?.add(declaredLightSheets);
  }
  const styleDestination: NestedStyleDestination = options.styleDestination ?? 'document';
  const nestedHost = createNestedHostExpander(
    options,
    depth,
    options.nestedStyleLinkSink,
    styleDestination,
  );
  // THE HOST-ATTRIBUTE WIRE (#1846). `hostAttrs` reaches this render with the
  // AUTHORED values the server function page wrote (`__ssr('host', { 'flag-on':
  // true })` — a raw boolean, number or `""` for a bare attribute), while the
  // light `__ssr` class static folds its props from a STRING pair list: the
  // generated-element seeder matches a pair against the declared kebab-derived
  // attribute and converts the matched string through `convertFromAttribute`.
  // A raw boolean/number pair therefore used to miss the declared row entirely
  // and silently fall back to its declared default (the content rendered the
  // wrong value while the host tag still carried the presence attribute). The
  // generated SHADOW host path above has always converted its authored pairs
  // the same way; normalizing ONCE here, before the seed fold, is that same
  // conversion for the light lane — one wire, no second dialect, and a value
  // the wire cannot express (false/null/undefined) is absent instead of a
  // non-string the fold would have to guess about.
  const hostAttributes =
    options.hostAttrs === undefined ? undefined : normalizeHostAttributePairs(options.hostAttrs);
  const rendered: unknown = lightSsr.call(resolvedClass, options.props, hostAttributes, nestedHost);
  const light = lightResult(rendered, 'light-root', resolvedTag);
  if (styleDestination === 'document') {
    options.documentStyles?.add(nestedStyleSinkOf(nestedHost)?.links ?? []);
  }
  return serializeLightGeneratedHost(
    resolvedTag,
    light.content,
    mergeHostAttributes(hostAttributes, light.hostAttributes, light.seedRows),
    options.projectedChildren,
    options.lightProjectionIntent,
  );
}

/** Render a generated component and its admitted nested hosts to HTML. */
export function renderToString(
  input: string | CustomElementConstructor,
  options: RenderToStringOptions = {},
): string {
  const { projectedChildren, hostChildren, ...publicOptions } = options;
  const normalizedProjectedChildren = projectedChildren
    ? new Map(
        [...projectedChildren].map(([slot, value]) => [slot, trustedHtmlValue(value)] as const),
      )
    : undefined;
  return renderToStringAtDepth(input, {
    ...publicOptions,
    projectedChildren: normalizedProjectedChildren,
    // The shadow-side sibling goes through the same ONE brand check: only
    // compiler-produced trusted HTML may append light children to a host.
    ...(hostChildren === undefined ? {} : { hostChildren: trustedHtmlValue(hostChildren) }),
  });
}
