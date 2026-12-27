/**
 * @openelement/router/internal/server-runtime — the page SSR renderer seam.
 *
 * `__ssr` renders one registered page/island host to HTML through Element's
 * compiled serializer (`renderToString`, which fails closed for unregistered
 * or uncompiled classes). The generated app binds the native renderer from
 * the entry's page runtime configuration.
 *
 * Element functions are injected, never imported: the typed module carries no
 * @openelement/element edge, so the runtime's import graph stays free of the
 * compiled kernel and the bundler inlines the module into every generated
 * entry. The admitted tag list is generated data (serialized into the entry)
 * for the same reason.
 *
 * Bodies are migrated verbatim from the generated-entry helpers
 * (entry-render-runtime.ts).
 */

import { PAGE_ROOT_ATTRIBUTE } from '../ssg/document-island-catalogue.ts';
import { RendererErrorCode, serveError } from '../../../internal/error-codes.ts';

/** Opaque capability marking HTML the application has explicitly vetted as trusted. */
export interface TrustedHtmlValue {
  readonly html: string;
}

/**
 * The document stylesheet collection a page render reports its light-root
 * components' external sheets into (alpha15 S lane, S-C1.2), declared
 * structurally for the same reason {@linkcode TrustedHtmlValue} is: this seam
 * injects Element functions, it never imports them. The generated entry
 * creates the collection and lists it in `wrapInDocument`; the page render
 * only ever adds to it.
 */
export interface DocumentStyleSink {
  add(urls: readonly string[]): void;
}

/** Source metadata the serializer attributes to a render (the `{ route }` seam). */
export interface PageSsrSourceInfo {
  route?: string;
  source?: string;
  generatedPageRoot?: boolean;
  /**
   * The render's document stylesheet collection. It rides this per-render
   * object because every emitted `__ssr` call site already builds one, and the
   * collection's lifetime IS the render's.
   */
  documentStyles?: DocumentStyleSink;
}

/** Trusted parent-owned light children keyed by slot name (the shell slot claim). */
export type ProjectedChildren = ReadonlyMap<string, TrustedHtmlValue>;

/**
 * The generated entry's `__ssr` binding: render one registered host tag to
 * HTML. `depth` bounds nested island expansion; `projectedChildren` claims
 * external content (the layout slot). Fails closed per the forks below.
 */
export type PageSsrRenderer = (
  tag: string,
  props?: Record<string, unknown>,
  sourceInfo?: PageSsrSourceInfo,
  depth?: number,
  projectedChildren?: ProjectedChildren,
  /**
   * The SHADOW-side sibling of `projectedChildren`: light children appended
   * after a DSD template. A generated SHADOW-root host distributes its children
   * through the platform (`<slot>` in the template plus light DOM after it), so
   * a page projected into a generated shadow LAYOUT rides this channel — the
   * class lane used in-template slot substitution, which a generated template
   * does not perform.
   */
  hostChildren?: TrustedHtmlValue,
) => string;

/** The subset of the Element serializer the native renderer needs. */
export interface NativePageRendererDeps {
  /** Element's sync compiled serializer (`renderToString`, returning HTML directly). */
  renderToString: (
    tag: string,
    options: {
      componentClass?: unknown;
      props?: Record<string, unknown>;
      sourceInfo?: PageSsrSourceInfo;
      ssrRenderableTags?: readonly string[];
      projectedChildren?: ProjectedChildren;
      documentStyles?: DocumentStyleSink;
      hostChildren?: TrustedHtmlValue;
      hostAttrs?: readonly (readonly [string, unknown])[];
    },
  ) => string;
  /** The SSR registry (the runtime's `customElements` global). */
  customElements: { get(tag: string): unknown };
  /** Build-admitted nested compiled tags (serialized generated data). */
  ssrRenderableTags: readonly string[];
}

/**
 * The native renderer (default): render a registered compiled element class
 * through Element composition. Fails closed for invalid tags, depth-bound
 * violations, and unregistered hosts — an unknown OpenElement host cannot be
 * server-rendered (client-only and foreign tags pass through per the
 * admission plan).
 */
export function createNativePageRenderer(deps: NativePageRendererDeps): PageSsrRenderer {
  const { renderToString, customElements, ssrRenderableTags } = deps;
  return (
    tag,
    props = {},
    sourceInfo = {},
    __depth = 0,
    projectedChildren,
    hostChildren,
  ): string => {
    // Validate tag name - must be a valid Custom Element (contains hyphen)
    if (!tag || !tag.includes('-')) {
      throw serveError(
        RendererErrorCode.TAG_INVALID,
        '[openElement] Invalid custom element tag: ' + String(tag) + '. Must contain a hyphen.',
      );
    }
    if (__depth > 8) {
      throw serveError(
        RendererErrorCode.DEPTH_BOUND,
        '[openElement] Nested element expansion exceeded the depth bound at <' +
          tag +
          '>; cyclic island nesting is not renderable.',
      );
    }
    const Cls = customElements.get(tag);
    if (!Cls) {
      throw serveError(
        RendererErrorCode.TAG_UNREGISTERED,
        '[openElement] <' +
          tag +
          '> is not registered in the SSR registry. Generated entries register every admitted route/island class explicitly; an unknown OpenElement host cannot be server-rendered (client-only and foreign tags pass through per the admission plan).',
      );
    }
    // The collection is a render-side channel, not render diagnostics: it is
    // split out of sourceInfo so the serializer's source attribution stays
    // exactly what the call site declared (alpha15 S lane, S-C1.2).
    const { documentStyles, generatedPageRoot, ...diagnostics } = sourceInfo ?? {};
    return renderToString(tag, {
      componentClass: Cls,
      ...(customElements === globalThis.customElements ? {} : { registry: customElements }),
      props,
      sourceInfo: diagnostics,
      documentStyles,
      ssrRenderableTags,
      projectedChildren,
      ...(generatedPageRoot ? { hostAttrs: [[PAGE_ROOT_ATTRIBUTE, '']] } : {}),
      ...(hostChildren === undefined ? {} : { hostChildren }),
    });
  };
}

/*
 * Compiled page-tag resolution (#1276, B1.3-F1; C08 closed 2026-11-24): the
 * runtime `__partProgram.tag` read retired with the class compiler. Every
 * page kind this lane emits resolves its tag at BUILD time — a generated
 * element page from the island scan's tag, a server function page from the
 * path itself — and the emitted entry evaluates a literal (see
 * entry-route-helpers.ts). No runtime reader remains.
 */
