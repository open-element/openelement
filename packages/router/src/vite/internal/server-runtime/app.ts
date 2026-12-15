/**
 * @openelement/router/server-runtime — the generated-app factory.
 *
 * `createGeneratedApp` is the assembly half of the generated server entry
 * (#1470 block e): the entry's final form is imports + a
 * route descriptor + one factory call, and this module owns the entry
 * assembly — the internal WinterCG composition layer (#1560: the middleware
 * chain, the fn-form API mounts, and the 404 terminal — no Hono), the
 * composed `openElementHandler` (with the middleware.use onion), the
 * runtime adapter exports, the island client-script plumbing (#951), the
 * SSR registration seam (security.ts), the page-render runtime
 * bindings (renderer/page-props/status/layout), and the action body-limit
 * middleware bound to the canonical policy constant.
 *
 * The generated entry still owns route wiring: it imports the route modules,
 * emits the per-route GET/POST/404 wiring, registers components through the
 * guard, and re-exports the factory results under the contract names the
 * consumers read (`default` app, `openElementHandler`, `openElementDevFetch`,
 * `openElementRuntimeAdapter`, `__setRequestTimeClientScript`).
 *
 * Imports stay on the kernel-free leaves: element/logger,
 * element/build-utils, element/authoring and the zero-dependency
 * protocol/stream-frame-policy contracts — the same leaves the generated
 * entries already carried — so the LIT entry's module graph never reaches the
 * Native runtime kernel (#1339). Hono is an optional peer behind the single
 * `@openelement/router/hono` adapter and never appears in this graph.
 */

import { MAX_ACTION_BODY_BYTES } from '@openelement/element/authoring';
import { composeFetchMiddleware, createRuntimeAdapter } from '@openelement/element/build-utils';
import { decodeUrlSchemeCharacterReferences } from '@openelement/protocol/stream-frame-policy';
import type { LayoutPlan } from '@openelement/protocol/ssg';
import type { ClientIslandAsset } from '@openelement/protocol/client-assets';
import type { ClientScriptDescriptor } from '../../../loading/module/nonce.ts';
import {
  ISLAND_CATALOGUE_SCRIPT_TYPE,
  resolveDocumentIslandCatalogue,
} from '../ssg/document-island-catalogue.ts';
import { contextTags, scanRenderedTags } from '../ssg/rendered-html.ts';
import { createActionBodyLimit } from './action-runtime.ts';
import { createLayoutRuntime, createStatusHtml } from './document-runtime.ts';
import type { LayoutRuntime, StatusHtmlRenderer } from './document-runtime.ts';
import { createPagePropsRuntime } from './page-render.ts';
import type { PagePropsRuntime } from './page-render.ts';
import { createNativePageRenderer } from './renderer-runtime.ts';
import type {
  NativePageRendererDeps,
  PageSsrRenderer,
  TrustedHtmlValue,
} from './renderer-runtime.ts';
import { createMethodNotAllowedResponder, createPageHandlerTable } from './route-dispatch.ts';
import { DANGEROUS_KEYS, registryGuardFor } from './security.ts';
import { createWinterCgApp, documentResponse } from './wintercg.ts';
import type { OpenElementRequestScope, WinterCgApp } from './wintercg.ts';

/** The WinterCG fetch middleware a `middleware.use` module default-exports. */
type FetchMiddleware = (request: Request, next: () => Promise<Response>) => Promise<Response>;

/**
 * The generated entry supplies native Element bindings only for page routes.
 */
export interface GeneratedPageRuntime {
  mode: 'native';
  /** Build-admitted SSR-renderable tags (serialized generated data). */
  ssrRenderableTags: readonly string[];
  trustedHtml: (html: string) => TrustedHtmlValue;
  escapeHtml: (value: string) => string;
  /** The compiled serializer and the SSR registry. */
  renderToString?: NativePageRendererDeps['renderToString'];
  customElements?: { get(tag: string): unknown };
}

/** The route-descriptor data the generated entry hands the factory. */
export interface GeneratedAppConfig {
  /** Build-time island map: tag -> client module path (#951 upgrade URLs). */
  islands: Record<string, string>;
  /** Dev delivery tags with a client upgrade strategy. */
  clientIslandTags?: readonly string[];
  /** The build's layout plan (serialized generated data). */
  layoutPlan: LayoutPlan;
  /** Declared project locales (serialized generated data). */
  locales: readonly string[];
  /** Nav sections (serialized generated data; empty on the 1.0 surface). */
  navSections: readonly unknown[];
  /** Header nav links (serialized generated data; empty on the 1.0 surface). */
  headerNav: readonly Record<string, unknown>[];
  /** The project's default locale (generated data). */
  defaultLocale: string;
  /**
   * The dev island-client URL the entry computed from its compile-time
   * `import.meta.env` constants; null when the app ships no client entry.
   */
  devClientScriptSrc: string | null;
  /** Page route paths, in route order — the handler table's keys. */
  pageHandlerPaths: readonly string[];
  /** `middleware.use` module defaults, user-configured order (use[0] outermost). */
  fetchMiddleware?: readonly FetchMiddleware[];
  pageRuntime?: GeneratedPageRuntime;
}

/** Everything the generated entry destructures and re-exports. */
export interface GeneratedApp {
  /** The internal WinterCG app — the entry's default export. */
  app: WinterCgApp;
  /**
   * The per-request scope accessor the generated handlers bind
   * (`__requestScope`): one scope per dispatch, keyed by request identity.
   */
  requestScope: (request: Request) => OpenElementRequestScope | undefined;
  /**
   * The WinterCG request handler: the app's composed dispatch with the
   * fetch-middleware onion composed around it when `middleware.use` is
   * configured (#858).
   */
  handler: (request: Request, context?: { env?: unknown; platform?: unknown }) => Promise<Response>;
  /** Dev-server boundary export, present only with `middleware.use` (#858). */
  devFetch?: {
    fetch: (request: Request, env: unknown, executionContext: unknown) => Promise<Response>;
  };
  /** Deployment adapter record (`openElementRuntimeAdapter`). */
  runtimeAdapter: Record<string, unknown>;
  /** Per-path page handler table the generated GET/POST wiring populates. */
  pageHandlers: Record<string, Record<string, unknown>>;
  /** API route records the generated API wiring pushes into. */
  apiRouteRecords: Array<{ id: string; path: string; handlers: unknown }>;
  /** The 405 responder for `createRouteMiddleware({ methodNotAllowed })` (#572). */
  methodNotAllowed: (request: Request, allow: string[]) => Response;
  /** The default action body-limit middleware (#568), bound to the policy constant. */
  actionBodyLimit: ReturnType<typeof createActionBodyLimit>;
  /** SSR registration seam (security.ts). */
  registerSsrComponent(tag: string, ctor: unknown): void;
  /**
   * Generated-island registration seam (M11): pairs the generated element
   * class with its compiler-emitted host renderer atomically, through the same
   * guard owner. The generated entry calls it only for ssr-admitted islands
   * whose compiler fact names a host producer.
   */
  registerSsrIsland(tag: string, ctor: unknown, hostRenderer: unknown): void;
  /** Request-time client-script src setter (`dist/server/index.js` startup). */
  setRequestTimeClientScript(
    src: string | null | undefined,
    islands?: readonly string[] | Readonly<Record<string, ClientIslandAsset>>,
    entryPreloads?: readonly string[],
  ): void;
  /** wrapInDocument `scripts` descriptors for the rendered document (#951). */
  clientScriptDescriptors(html?: string, executableHead?: string): ClientScriptDescriptor[];
  clientDocumentResources(
    html?: string,
    executableHead?: string,
  ): {
    scripts: ClientScriptDescriptor[];
    entryPreloads?: readonly string[];
  };
  locales: readonly string[];
  getDefaultLocale(): string;
  /** Page-render bindings — present only when the config carried `pageRuntime`. */
  ssr?: PageSsrRenderer;
  pageProps?: PagePropsRuntime['pageProps'];
  pageErrorProps?: PagePropsRuntime['pageErrorProps'];
  statusHtml?: StatusHtmlRenderer;
  resolveLayout?: LayoutRuntime['resolveLayout'];
  renderLayout?: LayoutRuntime['renderLayout'];
}

const DATA_SCRIPT_TYPES = new Set([
  'application/json',
  ISLAND_CATALOGUE_SCRIPT_TYPE,
  'application/ld+json',
  'importmap',
  'speculationrules',
]);

type TagAttributes = ReadonlyMap<string, string>;

const FRAME_TAGS = new Set(['iframe', 'object', 'embed', 'frame']);

// Only plain, attribute-free HTML can prove the absence of client work
// without walking every node. Custom element names always include a hyphen.
const needsWalk = new RegExp(
  `<(?!(?:/)?[a-z][a-z0-9]*>)|<(?:${[...contextTags, ...FRAME_TAGS].join('|')})>`,
);

/**
 * Read the protocol the browser sees: attribute character references are
 * decoded before a URL is parsed. V1-04: the decoder is the protocol's ONE
 * URL-scheme character-reference owner (`@openelement/protocol/
 * stream-frame-policy`), not a narrower private copy — the rendered-tag walker
 * reads raw attribute text, so a second decoder would let this bootstrap and
 * the frame-attribute admission disagree about the same obfuscated URL.
 */
function readUrlProtocol(value: string | undefined): string | null {
  if (!value) return null;
  const decoded = value.includes('&') ? decodeUrlSchemeCharacterReferences(value) : value;
  // Without a base URL a protocol requires a colon, possibly supplied by a reference.
  if (!decoded.includes(':')) return null;
  return URL.parse(decoded)?.protocol ?? null;
}

function isJavaScriptUrl(value: string | undefined): boolean {
  // This is a document capability check. Only a navigation that can run
  // script in the current context can introduce the first island here.
  return readUrlProtocol(value) === 'javascript:';
}

function hasJavaScriptNavigation(name: string, attributes: TagAttributes): boolean {
  switch (name) {
    case 'a':
    case 'area':
      return isJavaScriptUrl(attributes.get('href') ?? attributes.get('xlink:href'));
    case 'form':
      return isJavaScriptUrl(attributes.get('action'));
    case 'button':
    case 'input':
      return isJavaScriptUrl(attributes.get('formaction'));
    default:
      return false;
  }
}

/**
 * A sandbox is provably isolating unless it may grant both script and
 * same-origin access: without one of the tokens the frame either cannot run
 * script or keeps an opaque origin that cannot reach this document.
 */
function sandboxNotProvablyIsolated(value: string): boolean {
  // Attribute values are decoded before the sandbox token set is read. An
  // entity can spell the whitespace separator, so an entity-bearing value is
  // not provable and retains the bootstrap.
  if (value.includes('&')) return true;
  const tokens = new Set(value.toLowerCase().split(/[\t\n\f\r ]+/));
  return tokens.has('allow-scripts') && tokens.has('allow-same-origin');
}

/**
 * Embedded documents can execute authored script with access to this document.
 * This decision sees rendered HTML only, never the request URL, so a frame's
 * origin is not provable. Lead-ratified fail-closed policy: every embedded
 * document whose isolation is not provable retains the bootstrap. Consequence:
 * the zero-JS guarantee covers documents with no embedded documents or only
 * provably isolated ones, and an unprovable cross-origin frame costs the
 * bootstrap. Passing the document URL into this decision would be a later
 * refinement, out of scope here.
 *
 * A `data:` document is not a proof of isolation (#1826). Its opaque origin
 * covers the initial document only: a parent form/link `target` navigation or
 * the frame's own navigation can later load a same-origin document whose
 * script reaches this one. The only provably isolated embedded document is an
 * iframe `sandbox` without both tokens (`sandbox` is inert on object and
 * embed), so every other frame retains the bootstrap.
 */
function canFrameRunAuthoredScript(name: string, attributes: TagAttributes | undefined): boolean {
  if (name !== 'iframe' || !attributes?.has('sandbox')) return true;
  return sandboxNotProvablyIsolated(attributes.get('sandbox') ?? '');
}

/** Executable markup on the element itself, independent of any embedded document. */
function canRunElementScript(name: string, attributes: TagAttributes | undefined): boolean {
  if (
    name === 'script' &&
    !DATA_SCRIPT_TYPES.has(attributes?.get('type')?.trim().toLowerCase() ?? '')
  ) {
    return true;
  }
  if (!attributes?.size) return false;
  for (const attribute of attributes.keys()) {
    if (attribute.startsWith('on')) return true;
  }
  return hasJavaScriptNavigation(name, attributes);
}

function documentClientFacts(
  html: string | undefined,
  islands: ReadonlySet<string>,
  executableHead: string | undefined,
) {
  const observed = new Set<string>();
  let enhanced = false;
  let fragments = false;
  let authoredCode = html === undefined;
  let opaque = false;
  // Authored code already requires the full activation catalogue. Neither
  // later hosts nor an unreadable suffix can change that decision.
  const inspectScript = (name: string, attributes: TagAttributes | undefined) => {
    const frame = FRAME_TAGS.has(name);
    opaque ||= frame || attributes?.has('is') === true;
    authoredCode =
      (frame && canFrameRunAuthoredScript(name, attributes)) ||
      canRunElementScript(name, attributes);
    return !authoredCode;
  };
  if (
    html !== undefined &&
    (needsWalk.test(html) || [...islands].some((tag) => !tag.includes('-')))
  ) {
    const complete = scanRenderedTags(html, (name, attributes, inOpenShadow) => {
      if (islands.has(name)) observed.add(name);
      if (name === 'form' && attributes?.has('data-open-enhance')) enhanced = true;
      if (inOpenShadow && attributes?.get('id')) fragments = true;
      return inspectScript(name, attributes);
    });
    authoredCode ||= !complete;
  }
  if (executableHead && !authoredCode) {
    const complete = scanRenderedTags(executableHead, inspectScript);
    authoredCode ||= !complete;
  }
  return { observed, enhanced, fragments, authoredCode, opaque };
}

function isIslandTagList(value: unknown): value is readonly string[] {
  return Array.isArray(value);
}

/**
 * Assembles the generated app from the entry's route descriptor.
 * Pure factory: descriptor data in, handler contract out — every emitted
 * call site in the entry binds a property of the returned record.
 */
export function createGeneratedApp(config: GeneratedAppConfig): GeneratedApp {
  const app = createWinterCgApp();
  const guard = registryGuardFor(config.pageRuntime?.customElements ?? globalThis.customElements);

  // #951: one render-time seam for the island client entry. The dev URL was
  // computed by the entry from its compile-time import.meta.env constants;
  // the prod src arrives from whoever knows the final asset addresses — the
  // generated dist/server/index.js at request-time startup, and the SSG
  // build before prerendering (both hand in the Phase 2 client asset
  // manifest's entry URL and delivery tags, #1471). A caller that has
  // rendered the body can select the descriptor from the actual document.
  let requestTimeClientScriptSrc: string | null = null;
  const devIslandTags = new Set(config.clientIslandTags ?? Object.keys(config.islands));
  let requestTimeIslandTags = devIslandTags;
  let requestTimeIslands: Readonly<Record<string, ClientIslandAsset>> | undefined;
  let requestTimeEntryPreloads: readonly string[] = [];
  const fetchMiddleware = config.fetchMiddleware ?? [];
  const clientScriptDescriptors = (
    html?: string,
    executableHead?: string,
  ): ClientScriptDescriptor[] => {
    const src = config.devClientScriptSrc || requestTimeClientScriptSrc;
    if (!src) return [];
    const islands = config.devClientScriptSrc ? devIslandTags : requestTimeIslandTags;
    // Fetch middleware can replace the rendered body. Its full catalogue is
    // already required, so treat that body as unknown and skip both scans.
    const facts = documentClientFacts(
      fetchMiddleware.length ? undefined : html,
      islands,
      executableHead,
    );
    if (!facts.authoredCode && facts.observed.size === 0 && !facts.enhanced && !facts.fragments)
      return [];
    const module = { type: 'module', src };
    if (config.devClientScriptSrc || !requestTimeIslands) return [module];
    const catalogue = resolveDocumentIslandCatalogue(
      requestTimeIslands,
      facts.observed,
      facts.authoredCode || facts.opaque || facts.enhanced,
    );
    if (
      catalogue.length === 0 &&
      !Object.values(requestTimeIslands).some((asset) => asset.activation)
    )
      return [module];
    const code = JSON.stringify(catalogue).replaceAll('<', '\\u003c');
    return [{ type: ISLAND_CATALOGUE_SCRIPT_TYPE, code }, module];
  };

  // The composed handler contract (#858): fetch middleware
  // composes at the handler boundary in onion order (use[0] outermost),
  // outside the app's own chain, so the dev server, the start CLI, the e2e
  // fixture server, and the Nitro production entry share one composed
  // handler.
  type HandlerContext = { env?: unknown; platform?: unknown };
  const dispatchApp = (request: Request, context: HandlerContext = {}): Promise<Response> =>
    app.fetch(request, (context.env || {}) as Record<string, unknown>, context.platform);
  const handler =
    fetchMiddleware.length > 0
      ? composeFetchMiddleware([...fetchMiddleware], dispatchApp)
      : dispatchApp;

  // Private binding for the generated entry, outside the public app contract.
  const generated: GeneratedApp & { documentResponse: typeof documentResponse } = {
    documentResponse,
    app,
    requestScope: app.requestScope,
    handler,
    ...(fetchMiddleware.length > 0
      ? {
          devFetch: {
            // The dev server (@hono/vite-dev-server) reads this named export
            // instead of the default app when middleware.use is configured
            // (see plugin.ts); it adapts the (request, env, executionCtx) call
            // shape onto the same composed handler every other runtime uses.
            fetch: (request: Request, env: unknown, executionContext: unknown) =>
              handler(request, { env: env || {}, platform: executionContext }),
          },
        }
      : {}),
    runtimeAdapter: {
      ...createRuntimeAdapter({ name: 'openelement', fetch: handler }),
    },
    pageHandlers: createPageHandlerTable(config.pageHandlerPaths),
    apiRouteRecords: [],
    methodNotAllowed: createMethodNotAllowedResponder(),
    actionBodyLimit: createActionBodyLimit(MAX_ACTION_BODY_BYTES),
    registerSsrComponent: (tag, ctor) => guard.register(tag, ctor),
    registerSsrIsland: (tag, ctor, hostRenderer) => guard.registerIsland(tag, ctor, hostRenderer),
    setRequestTimeClientScript: (src, islands, entryPreloads = []) => {
      requestTimeClientScriptSrc = src || null;
      requestTimeIslands = isIslandTagList(islands) ? undefined : islands;
      requestTimeEntryPreloads = entryPreloads;
      const tags = isIslandTagList(islands) ? islands : islands && Object.keys(islands);
      requestTimeIslandTags = tags === undefined ? devIslandTags : new Set(tags);
    },
    clientScriptDescriptors,
    clientDocumentResources: (html, executableHead) => {
      const scripts = clientScriptDescriptors(html, executableHead);
      return scripts.length > 0 && !config.devClientScriptSrc && requestTimeEntryPreloads.length > 0
        ? { scripts, entryPreloads: requestTimeEntryPreloads }
        : { scripts };
    },
    locales: config.locales,
    getDefaultLocale: () => config.defaultLocale,
  };

  // The page-render seam binds to the entry's injected
  // Element functions and its serialized build data. The
  // dangerous keys are the canonical policy imported from the kernel-free
  // /authoring leaf: the entry carries no serialized copy of it (#1214,
  // #1470 block e).
  const page = config.pageRuntime;
  if (page) {
    const ssr = createNativePageRenderer({
      renderToString: page.renderToString!,
      customElements: page.customElements!,
      ssrRenderableTags: page.ssrRenderableTags,
    });
    const layout = createLayoutRuntime({
      ssr,
      trustedHtml: page.trustedHtml,
      layoutPlan: config.layoutPlan,
      locales: config.locales,
      navSections: config.navSections,
      headerNav: config.headerNav,
      defaultLocale: config.defaultLocale,
    });
    const props = createPagePropsRuntime({ dangerousKeys: DANGEROUS_KEYS });
    generated.ssr = ssr;
    generated.statusHtml = createStatusHtml(page.escapeHtml);
    generated.resolveLayout = layout.resolveLayout;
    generated.renderLayout = layout.renderLayout;
    generated.pageProps = props.pageProps;
    generated.pageErrorProps = props.pageErrorProps;
  }

  return generated;
}
