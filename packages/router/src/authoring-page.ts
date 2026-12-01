// Module split (ADR-0189): this module owns the PAGE surface — the page descriptor types, the compiled class / server function discriminants, definePage() and the default request-to-props projection. Page authoring is one shape, so its types and its one entry function live together; the boundary is unchanged: no Vite/build import.
/**
 * @openelement/router - the page surface of the authoring API
 *
 * Extracted from `authoring.ts` (1298 lines) by the Alpha18 size pass: the
 * authoring contract is unchanged, only its module boundary moved.
 */
import { ERROR_PREFIX, isDangerousKey } from '@openelement/element/authoring';
import { authoringError, PageErrorCode } from './internal/error-codes.ts';

type PageRenderingMode = 'static' | 'dynamic';
export type PageMeta = Record<string, unknown>;

interface PageRouteIntent {
  id?: string;
  params?: readonly string[];
  /**
   * Named layout selection (decision 0123): a string picks one of the
   * `openElement({ layouts })` entries by name (unknown names fall back to
   * the default layout); `false` renders the page without any layout.
   * Unset means the default shell.
   */
  layout?: string | false;
}

interface PageRenderIntent {
  mode?: PageRenderingMode;
  stream?: { defer: readonly string[] };
}

interface NormalizedPageRenderIntent {
  mode: PageRenderingMode;
}

export interface PageRouteContext {
  path?: string;
  filePath?: string;
}

/**
 * A JSON value: the complete set of shapes the structured-data channel
 * admits (JSON primitives, arrays and plain objects, all readonly).
 * Functions, `undefined`, bigint, symbols, class instances, Date, Map and
 * Set are rejected by the runtime normalizer and by this type, so an
 * author cannot write a document the serializer would refuse.
 */
export type JsonValue =
  | null
  | boolean
  | number
  | string
  | readonly JsonValue[]
  | { readonly [key: string]: JsonValue };

/**
 * One structured-data document — a JSON-LD node such as a schema.org
 * BlogPosting or WebSite. Its values are JSON data (string, finite number,
 * boolean, null, array, plain object) and nothing else: the serializer emits
 * the document as data, so an HTML string is not a document here.
 */
export type StructuredDataEntry = { readonly [key: string]: JsonValue };

/**
 * Page <head> meaning declared by a route descriptor (decision 0143;
 * canonical/alternates in #1326; structured data via the typed JSON-LD
 * channel). Either a static object or — via PageHeadResolver — resolved per
 * render from the request-scoped context by resolvePageDocument
 * (@openelement/router/document) before the serializer runs.
 */
export interface PageHead {
  title?: string;
  description?: string;
  meta?: Array<Record<string, string | number | boolean>>;
  /**
   * Canonical URL of this page (#1326), resolved into
   * <link rel="canonical"> by the shared Document seam.
   */
  canonical?: string;
  /**
   * Locale alternates of this page (#1326), resolved into
   * <link rel="alternate" hreflang="..."> entries in author order.
   */
  alternates?: Array<{ href: string; hreflang?: string }>;
  /**
   * Structured data (JSON-LD) for this page, resolved into one
   * `<script type="application/ld+json">` element per document in <head>.
   *
   * This is a DATA channel, not a markup channel: entries must be JSON data,
   * and resolvePageDocument fails closed on anything JSON cannot represent
   * (functions, undefined, non-finite numbers, non-plain objects, cycles).
   * It is deliberately NOT reachable through `dangerouslyHeadFragments`, which
   * keeps rejecting every `<script>` tag — including a well-formed ld+json
   * string — so structured data can never smuggle raw markup into <head>.
   */
  structuredData?: StructuredDataEntry[];
  dangerouslyHeadFragments?: string[];
}

/**
 * The request-scoped context handed to a page's props projector. Everything a
 * compiled page can render must pass through here: the compiled render() only
 * reads `this.<property>`, so the projector is the single deterministic seam
 * that maps loader data, action data, params and request onto the page's
 * compiled properties (decision 0143).
 */
export interface PagePropsContext<
  Data = unknown,
  Params extends Record<string, string> = Record<string, string>,
> {
  data: Data | undefined;
  /**
   * The 422 re-render payload of a RETURNED action failure (`fail(status,
   * data)`): the classified `failure.data`, verbatim. It is `undefined` on
   * every other render — a successful action answers 303 (PRG), and the
   * projector runs again only on the redirected GET, where success data
   * arrives through the loader's re-run (read the PRG target's query state
   * there). There is no success envelope on this channel by design: a
   * successful non-GET action answers 303 (the PRG contract).
   */
  actionData: unknown;
  params: Params;
  request?: Request;
  /** Resolved application locale for this render, when i18n is configured. */
  locale?: string;
  route: PageRouteContext;
  meta: PageMeta;
}

/**
 * Maps the request-scoped context onto the page's compiled properties.
 * Declared as part of the page descriptor; the generated server entry and the
 * SPA bootstrap call it per render and feed the result to renderToString() props
 * (server) or pre-connect property sets (SPA).
 */
export type PagePropsProjector<
  Data = unknown,
  Params extends Record<string, string> = Record<string, string>,
> = (context: PagePropsContext<Data, Params>) => Record<string, unknown>;

/**
 * Maps a caught render/loader/action failure onto the error variant of the
 * page's compiled properties. Its presence declares that the page's compiled
 * markup carries an error variant (the generated entry renders the page with
 * these props and status 500 — the POST/GET error-boundary channel of
 * decision 0121 §7); without it the generic status page answers.
 */
export type PageErrorProjector<
  Data = unknown,
  Params extends Record<string, string> = Record<string, string>,
> = (error: unknown, context: PagePropsContext<Data, Params>) => Record<string, unknown>;

/**
 * Resolves a page's head from the request-scoped context (#1326).
 * The resolver receives the same context object the props projector gets and
 * must stay a pure function of it — the Document seam (@openelement/router/
 * document) never fetches, caches, or schedules loaders on its own.
 */
export type PageHeadResolver<
  Data = unknown,
  Params extends Record<string, string> = Record<string, string>,
> = (context: PagePropsContext<Data, Params>) => PageHead;

interface PageDescriptorInput<
  Data = unknown,
  Params extends Record<string, string> = Record<string, string>,
> {
  route?: PageRouteIntent;
  head?: PageHead | PageHeadResolver<Data, Params>;
  renderIntent?: PageRenderIntent;
  props?: PagePropsProjector<Data, Params>;
  error?: PageErrorProjector<Data, Params>;
}

/**
 * The page descriptor the pipeline reads (`module.default.openElementPage`).
 * Attached to the compiled page class by definePage(); the class owns the
 * render program, so the descriptor carries metadata and projectors only.
 */
export interface OpenElementPageDescriptor<
  Data = unknown,
  Params extends Record<string, string> = Record<string, string>,
> {
  kind: 'page';
  route?: PageRouteIntent;
  head?: PageHead | PageHeadResolver<Data, Params>;
  renderIntent: NormalizedPageRenderIntent;
  props?: PagePropsProjector<Data, Params>;
  error?: PageErrorProjector<Data, Params>;
}

/** A compiled element class carrying the page descriptor static. */
export type PageComponentConstructor<
  Data = unknown,
  Params extends Record<string, string> = Record<string, string>,
> = CustomElementConstructor & {
  openElementPage: OpenElementPageDescriptor<Data, Params>;
};

/**
 * A compiled server page component function (alpha15 server lane): the route
 * module's exported TSX component after the server component lane compiled it
 * — props in, final HTML out. While authoring, the TSX function's inferred
 * type is JSX.Element-returning (the compiler owns the body), so this type
 * admits every function shape; the runtime discriminant in definePage() is
 * the authority on which branch a value takes.
 */
export type ServerPageComponent = (...args: never[]) => unknown;

/**
 * The function-page descriptor the pipeline reads
 * (`module.default.openElementPage` with `kind: 'function-page'`): same
 * metadata/projector shape as {@link OpenElementPageDescriptor} plus the
 * compiled component function — no element class exists, so the generated
 * entry registers nothing and renders through the render function.
 */
export interface OpenElementFunctionPageDescriptor<
  Data = unknown,
  Params extends Record<string, string> = Record<string, string>,
> {
  kind: 'function-page';
  route?: PageRouteIntent;
  head?: PageHead | PageHeadResolver<Data, Params>;
  renderIntent: NormalizedPageRenderIntent;
  props?: PagePropsProjector<Data, Params>;
  error?: PageErrorProjector<Data, Params>;
  render: ServerPageComponent;
}

/** The route-module default export shape a definePage() component call produces. */
export type FunctionPageComponent<
  Data = unknown,
  Params extends Record<string, string> = Record<string, string>,
> = ServerPageComponent & {
  openElementPage: OpenElementFunctionPageDescriptor<Data, Params>;
};

const PAGE_DESCRIPTOR_FIELDS = new Set(['route', 'head', 'renderIntent', 'props', 'error']);

/**
 * The class-branch discriminant of definePage()'s first argument: an ES class.
 *
 * Class syntax defines `prototype` as a NON-writable own property; a plain
 * function's `prototype` is writable and an arrow function has none, so this
 * is the language's own class fact, not a module-shape convention.
 *
 * This is deliberately NOT the page classifier. Whether a route is a class
 * page or a server function page is a BUILD-TIME fact owned by the route scan
 * and consumed by route/page generation (`vite/internal/ssg/
 * page-classification.ts`, M11-1). definePage only decides which descriptor
 * shape to attach to the value the page module exports, and an ES class takes
 * the class shape.
 *
 * No compiled-artifact field is read here. The retired M01 C07 form
 * (`component.__partProgram !== undefined`) made an ABI field the page
 * classifier for every route — including the build-only classification
 * question — and turned the runtime module shape into a framework contract.
 * The compiled page class is a real ES class, so it is recognized as a class
 * by class syntax alone.
 */
function isElementPageClass(component: (...args: never[]) => unknown): boolean {
  const prototype = Object.getOwnPropertyDescriptor(component, 'prototype');
  return prototype !== undefined && prototype.writable === false;
}

/**
 * Attach a page descriptor to a compiled page element class.
 *
 * Canonical page authoring: the route module default-exports the
 * compiled class (produced by the open:compiled-element transform) wrapped in
 * definePage(). The descriptor holds head/route/renderIntent metadata plus
 * the optional props/error projectors; it must NOT create classes or hold a
 * render function — the compiled class's Part Program is the render.
 *
 *   import { definePage } from '@openelement/router';
 *   import { HomePage } from '../components/page-home.tsx';
 *   export const loader = async (ctx) => ({ ... });   // module named exports
 *   export default definePage(HomePage, {
 *     head: { title: 'Home' },
 *     props: ({ data }) => ({ heading: data?.heading ?? '' }),
 *   });
 *
 * The server function page form (alpha15 server lane) passes the module's
 * exported TSX component function instead — the compiler has already lowered
 * it to a generative HTML constructor, so the same call admits it as a
 * `kind: 'function-page'` descriptor whose render IS that function:
 *
 *   export function Home(props: { heading: string }) {
 *     return <main><h1>{props.heading}</h1></main>;
 *   }
 *   export const loader = async () => ({ heading: 'Home' });
 *   export default definePage(Home, { head: { title: 'Home' } });
 *
 * Descriptor-shape discriminant (one rule, no text sniffing, no ABI field): a
 * first argument that is an ES class (its `prototype` is a non-writable own
 * property; plain functions and arrows are not classes) takes the class
 * branch; any other function takes the function-page branch. Non-functions
 * fail closed with NOT_COMPILED_CLASS. The class-vs-function PAGE
 * classification is a build-time route fact owned by the Router plugin, not
 * this discriminant (M11-1 / M01 C07); definePage only picks the descriptor
 * shape for the value it is handed.
 */
export function definePage<
  Data = unknown,
  Params extends Record<string, string> = Record<string, string>,
>(
  componentClass: CustomElementConstructor,
  descriptor?: PageDescriptorInput<Data, Params>,
): PageComponentConstructor<Data, Params>;
export function definePage<
  Data = unknown,
  Params extends Record<string, string> = Record<string, string>,
>(
  component: ServerPageComponent,
  descriptor?: PageDescriptorInput<Data, Params>,
): FunctionPageComponent<Data, Params>;
export function definePage<
  Data = unknown,
  Params extends Record<string, string> = Record<string, string>,
>(
  componentOrClass: CustomElementConstructor | ServerPageComponent,
  descriptor?: PageDescriptorInput<Data, Params>,
): PageComponentConstructor<Data, Params> | FunctionPageComponent<Data, Params> {
  if (typeof componentOrClass !== 'function') {
    throw authoringError(
      PageErrorCode.NOT_COMPILED_CLASS,
      `${ERROR_PREFIX} definePage() requires the compiled page element class as its first ` +
        'argument: definePage(HomePage, { head, renderIntent, props, error }). The class is ' +
        'produced by the open:compiled-element transform (@element(...) class extends OpenElement). ' +
        'Pass the imported class itself, not a call to it — write definePage(HomePage, …), ' +
        'never definePage(HomePage(), …).',
    );
  }
  const isClass = isElementPageClass(componentOrClass as (...args: never[]) => unknown);
  if (descriptor !== undefined) {
    if (typeof descriptor !== 'object' || descriptor === null || Array.isArray(descriptor)) {
      throw authoringError(
        PageErrorCode.DESCRIPTOR_SHAPE,
        `${ERROR_PREFIX} definePage() requires an object descriptor. ` +
          'Pass definePage(HomePage, { route?, head?, renderIntent?, props?, error? }), or omit ' +
          'the second argument entirely for a static page.',
      );
    }
    for (const key of Object.keys(descriptor)) {
      if (PAGE_DESCRIPTOR_FIELDS.has(key)) continue;
      throw authoringError(
        PageErrorCode.DESCRIPTOR_SHAPE,
        `${ERROR_PREFIX} definePage() does not accept top-level "${key}". ` +
          'Use only route, head, renderIntent, props, and error. Compiled pages render from ' +
          `their Part Program — there is no render() function field. Remove "${key}" ` +
          'from the descriptor; to compute values, return them from props instead.',
      );
    }
    if (descriptor.route && Object.hasOwn(descriptor.route, 'path')) {
      throw authoringError(
        PageErrorCode.ROUTE_INTENT,
        `${ERROR_PREFIX} definePage route.path is not supported; the route file owns its URL ` +
          'path. Remove route.path — the path is derived from the route file location ' +
          '(app/routes/posts/index.tsx serves /posts).',
      );
    }
    // Fail fast on a mistyped layout selector — a truthy non-string (or
    // `true`) would otherwise silently fall back to the default shell.
    if (
      descriptor.route?.layout !== undefined &&
      typeof descriptor.route.layout !== 'string' &&
      descriptor.route.layout !== false
    ) {
      throw authoringError(
        PageErrorCode.ROUTE_INTENT,
        `${ERROR_PREFIX} definePage route.layout must be a layout name string or false ` +
          `(got ${JSON.stringify(descriptor.route.layout)}). ` +
          `Write route: { layout: 'post' } to select a named layout, or ` +
          'route: { layout: false } to render without one.',
      );
    }
    if (descriptor.props !== undefined && typeof descriptor.props !== 'function') {
      throw authoringError(
        PageErrorCode.PROJECTOR,
        `${ERROR_PREFIX} definePage() props must be a projector function. ` +
          'Write props: ({ data, params }) => ({ … }) — the returned record is projected onto ' +
          "the page's declared properties.",
      );
    }
    if (descriptor.error !== undefined && typeof descriptor.error !== 'function') {
      throw authoringError(
        PageErrorCode.PROJECTOR,
        `${ERROR_PREFIX} definePage() error must be an error projector function. ` +
          'Write error: ({ error }) => ({ … }), or drop the field to keep the default ' +
          'error projection.',
      );
    }
  }
  // decision 0121 (#572): validate the mode at definition time — a typo like
  // 'dynmaic' must not silently prerender a request-time page.
  const renderMode = descriptor?.renderIntent?.mode ?? 'static';
  if (renderMode !== 'static' && renderMode !== 'dynamic') {
    throw authoringError(
      PageErrorCode.RENDER_MODE,
      `${ERROR_PREFIX} renderIntent.mode must be 'static' or 'dynamic' ` +
        `(got "${String(descriptor?.renderIntent?.mode)}"). ` +
        "Use 'static' for a build-time prerendered page (the default) or 'dynamic' for a " +
        'per-request page that runs its loader on every request.',
    );
  }
  const stream = descriptor?.renderIntent?.stream;
  if (stream !== undefined) {
    if (
      renderMode !== 'dynamic' ||
      typeof stream !== 'object' ||
      stream === null ||
      Array.isArray(stream) ||
      Object.keys(stream).some((key) => key !== 'defer') ||
      !Array.isArray(stream.defer) ||
      stream.defer.length === 0 ||
      stream.defer.some(
        (field) =>
          typeof field !== 'string' || !/^[a-zA-Z_$][\w$]*$/.test(field) || isDangerousKey(field),
      ) ||
      new Set(stream.defer).size !== stream.defer.length
    ) {
      throw authoringError(
        PageErrorCode.RENDER_MODE,
        `${ERROR_PREFIX} renderIntent.stream requires mode: 'dynamic' and a nonempty, ` +
          'duplicate-free defer list of safe property names. Use literal field names, ' +
          'or remove stream to keep the existing render path.',
      );
    }
    throw authoringError(
      PageErrorCode.RENDER_MODE,
      `${ERROR_PREFIX} renderIntent.stream is not supported on page routes. ` +
        'Remove the stream declaration.',
    );
  }
  const sharedDescriptor = {
    ...(descriptor?.route !== undefined ? { route: descriptor.route } : {}),
    ...(descriptor?.head !== undefined ? { head: descriptor.head } : {}),
    renderIntent: { mode: renderMode },
    ...(descriptor?.props !== undefined ? { props: descriptor.props } : {}),
    ...(descriptor?.error !== undefined ? { error: descriptor.error } : {}),
  };

  if (isClass) {
    const pageDescriptor: OpenElementPageDescriptor<Data, Params> = {
      kind: 'page',
      ...sharedDescriptor,
    };
    Object.defineProperty(componentOrClass, 'openElementPage', {
      value: pageDescriptor,
      writable: true,
      configurable: true,
    });
    return componentOrClass as PageComponentConstructor<Data, Params>;
  }

  // Server function page (alpha15 server lane): the compiled component
  // function IS the render. The descriptor attaches to the function itself —
  // the route module's default export.
  const render = componentOrClass as ServerPageComponent;
  const pageDescriptor: OpenElementFunctionPageDescriptor<Data, Params> = {
    kind: 'function-page',
    ...sharedDescriptor,
    render,
  };
  Object.defineProperty(render, 'openElementPage', {
    value: pageDescriptor,
    writable: true,
    configurable: true,
  });
  return render as FunctionPageComponent<Data, Params>;
}

/**
 * Default request-to-props projection used when a page descriptor declares no
 * props projector: route params first, then loader-data record entries. The
 * compiled serializer consumes only the page's declared compiled properties,
 * so extra entries are ignored. Shared by the generated server entries and
 * the SPA bootstrap (each carries its own copy — generated code cannot import
 * this module's internals).
 *
 * Dangerous keys are filtered through the canonical isDangerousKey predicate
 * (#1214): a hostile loader payload such as JSON.parse('{"__proto__": ...}')
 * can never re-prototype the projection record or the page host it is
 * projected onto. The generated server runtime enforces the same rule by
 * importing this canonical predicate through the kernel-free /authoring leaf
 * (#1470 block e: the old build-time serialization copy of DANGEROUS_KEYS
 * into generated code is retired).
 */
export function projectPageProps(context: {
  params?: Record<string, string>;
  data?: unknown;
}): Record<string, unknown> {
  const props: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(context.params ?? {})) {
    if (isDangerousKey(key)) continue;
    props[key] = value;
  }
  const data = context.data;
  if (typeof data === 'object' && data !== null && !Array.isArray(data)) {
    for (const [key, value] of Object.entries(data as Record<string, unknown>)) {
      if (isDangerousKey(key)) continue;
      props[key] = value;
    }
  }
  return props;
}
