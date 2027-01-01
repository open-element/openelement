/**
 * @openelement/router - Entry Orchestrator
 *
 * Top-level composition axis of the entry-* family (#901): renderEntry()
 * composes the codegen fragments (entry-codegen.ts), the serialized runtime
 * data + the createGeneratedApp factory call, and the SSG section
 * (entry-render-ssg.ts) into the complete virtual server entry module.
 *
 * Pure function: routes + options -> server entry virtual module code.
 *
 * The generated entry's final form (#1470 block e) is
 * imports + route descriptor data + one createGeneratedApp(...) factory call
 * plus per-route wiring. The assembly logic — the internal WinterCG
 * composition layer (#1560: middleware chain, API mounts, 404 terminal), the
 * composed handler exports, the client-script plumbing, the SSR
 * registry guard, the dispatch table, and the page-render bindings — is the
 * imported server-runtime factory (server-runtime/app.ts); the entry keeps
 * only route wiring: it imports route modules, emits the per-route
 * GET/POST/404 handlers, registers components through the guard, and
 * re-exports the factory results under the consumer contract names.
 *
 * Architecture notes:
 * - API routes join the shared route middleware as functions or method-keyed
 *   records. After path selection, a function receives every method; records
 *   use 405/Allow semantics from @openelement/router/http.
 * - Island upgrade is handled by the client entry (built by Vite in Phase 2).
 *   No inline script in SSG HTML; the client entry is a Vite-built module
 *   referenced via <script type="module" src="..."> and imports island modules
 *   for side-effect custom element registration.
 * - HTML document wrapping delegates to wrapInDocument from html-escape.ts
 *   (imported at runtime - single source of truth, no duplicate HTML logic)
 * - DSD output must remain plain HTML, with no renderer-specific marker comments.
 *
 * Thin orchestrator: delegates code generation to focused sub-modules:
 *   - entry-codegen.ts         — entry code string generation (#901)
 *   - renderer-adapter.ts      — the typed page-render runtime seam (imports
 *                                + factory config)
 *   - entry-render-ssg.ts      — SSG re-export & routeInfo/renderRoute/getStaticPaths
 *
 * v0.41.0-alpha.1: Consumers build a descriptor via `buildEntryDescriptor()`
 * (entry-descriptor.ts; the EntryDescriptor type lives in protocol/ssg.ts)
 * and pass it directly to `renderEntry()`.
 */

import type { EntryDescriptor } from '@openelement/protocol/ssg';
import { STYLE_LINKS_VIRTUAL_ID } from '../element-style-links.ts';
import { validateIslandModuleSpecifier } from './entry-generators.ts';
import { renderActionRoute, renderPageRoute } from './entry-codegen.ts';
import { renderNotFoundRoute } from './entry-not-found-codegen.ts';
import {
  renderErrorBoundaryRuntime,
  readRouteDocumentStyleLinks,
  renderImport,
  rendererScopeMatches,
  routeDocumentStyleLinksLiteralLines,
} from './entry-route-helpers.ts';
import { renderApiRoute, renderMiddleware } from './entry-server-codegen.ts';
import { renderSsgSection } from './entry-render-ssg.ts';
import type { RouteHandlerRouteOptions } from './entry-codegen.ts';
import { NOT_FOUND_ROUTE_PATH, pageUrlVariants } from './page-url-forms.ts';
import { hasControlCharacter } from '../../../internal/control-characters.ts';
import { buildError, DescriptorErrorCode } from '../../../internal/error-codes.ts';
import { quoteGeneratedJavaScriptValue } from './codegen-literals.ts';
import { assertNativeRenderer, NATIVE_PAGE_RUNTIME_LINES } from './renderer-adapter.ts';
import { resolveGeneratedHostProducers } from './entry-host-producers.ts';
import { generatedTagIdentifierSuffix, renderSsrRegistrations } from './entry-ssr-registration.ts';

/**
 * One module import the generated entry embeds: `import * as $v from <q>`.
 *
 * The path comes from a project filename (route/renderer/middleware), so it is
 * always QUOTED with {@linkcode quoteGeneratedJavaScriptValue}: an apostrophe,
 * backslash or line terminator in the filename is a character inside the
 * emitted string, never a quote that ends the specifier and injects code into
 * the entry the build and SSG phases import. This gate refuses the values a
 * module graph cannot carry at all — a non-string from a hand-built
 * descriptor, an empty path, or control characters — with a stable code
 * instead of emitting a specifier that parses but can never resolve.
 */
function assertEmittableModuleImportPath(
  importPath: unknown,
  kind: string,
): asserts importPath is string {
  if (
    typeof importPath !== 'string' ||
    importPath.length === 0 ||
    hasControlCharacter(importPath)
  ) {
    throw buildError(
      DescriptorErrorCode.MODULE_IMPORT,
      `A ${kind} module import path cannot be emitted into the generated entry: ` +
        `${JSON.stringify(importPath)}. Module paths must be non-empty printable strings.`,
    );
  }
}

interface EntryMiddlewareCsrfSideChannels {
  csrf?: false | { readonly allowedOrigins?: readonly string[] };
  globalMiddlewareModule?: string;
}

function readEntrySideChannels(desc: EntryDescriptor): EntryMiddlewareCsrfSideChannels {
  const raw = desc as EntryDescriptor & EntryMiddlewareCsrfSideChannels;
  return {
    ...(raw.csrf !== undefined ? { csrf: raw.csrf } : {}),
    ...(typeof raw.globalMiddlewareModule === 'string'
      ? { globalMiddlewareModule: raw.globalMiddlewareModule }
      : {}),
  };
}

function declHasMiddleware(decl: unknown): boolean {
  return (
    decl !== null &&
    typeof decl === 'object' &&
    (decl as { hasMiddleware?: unknown }).hasMiddleware === true
  );
}

/**
 * Render an EntryDescriptor into a complete virtual module string.
 *
 * Pure function - deterministic, testable, side-effect-free.
 */
export function renderEntry(desc: EntryDescriptor, pageClient?: string): string {
  const lines: string[] = [];
  const ssrAdmissionPlan = desc.ssrAdmissionPlan;
  assertNativeRenderer(desc.renderer);
  for (const island of desc.islands) validateIslandModuleSpecifier(island.modulePath);

  const { ssrIslands, generatedHostExports } = resolveGeneratedHostProducers(desc);

  const hasPages = desc.pageRoutes.length > 0;
  const errorBoundaries = hasPages ? (desc.errorBoundaries ?? []) : [];
  if (hasPages) {
    lines.push(
      `import { isOpenElementNotFound as __isOpenElementNotFound } from '@openelement/router';`,
    );
    lines.push(
      `import { readOpenElementRedirect as __readOpenElementRedirect, readOpenElementRedirectResponse as __readOpenElementRedirectResponse } from '@openelement/router/internal/server-runtime';`,
    );
  }
  // Component stylesheet URLs for DSD link emission.
  // The module hands the emitted addresses to the element runtime (a setter);
  // the SSG build provides the real addresses, every other build an empty
  // list, so the import is always resolvable and the runtime's no-link state
  // is explicit.
  lines.push(`import '${STYLE_LINKS_VIRTUAL_ID}';`);

  // --- Imports ---
  for (const imp of desc.imports) {
    lines.push(renderImport(imp));
  }

  // --- Island lookup (build-time known list) ---
  const islandLookup: Record<string, string> = {};
  for (const island of desc.islands) {
    islandLookup[island.tagName] = island.modulePath;
  }
  // --- Layout imports + explicit registration ---
  // Compiled layout modules do not self-register: the entry imports the
  // module namespace and registers the default-exported compiled class under
  // the configured layout tag. renderToString fails closed on a tag mismatch.
  // Deduped by importPath — one module maps to one compiled class and tag.
  const layoutModules = new Map<string, { tagName: string; hostExport?: string }>();
  const collectLayoutModule = (shell: typeof desc.layout.default) => {
    if (shell && !layoutModules.has(shell.importPath)) {
      layoutModules.set(shell.importPath, {
        tagName: shell.tagName,
        ...(shell.generatedHostExport === undefined
          ? {}
          : { hostExport: shell.generatedHostExport }),
      });
    }
  };
  collectLayoutModule(desc.layout.default);
  for (const shell of Object.values(desc.layout.layouts)) collectLayoutModule(shell);

  lines.push(`// Known islands (determined at build time by scanning islandsDir)`);
  lines.push(`const __islandMap = ${quoteGeneratedJavaScriptValue(islandLookup, 2)}`);
  lines.push('');

  // --- Island client script (#951, descriptor-driven) ---
  // The island client entry lives at one deterministic public URL in dev and
  // prod (cli/build-client.ts emits hash-free islands/[name].js; in dev the
  // open:dev-island-client plugin serves the same URL). Whoever knows the URL
  // hands it to the entry. The final rendered body selects the descriptor
  // and wrapInDocument writes it with the request's CSP nonce (#1471).
  // - Dev: no client build exists, so the entry computes the URL itself
  //   (import.meta.env.DEV/BASE_URL are compile-time constants in both the
  //   dev module runner and the build; the built bundle keeps this branch as
  //   dead code). The setter seam and the descriptor list live in the
  //   generated-app factory (server-runtime/app.ts).
  // - Prod request-time: whether Phase 2 actually shipped a client bundle is
  //   only known at request time, so the generated dist/server/index.js
  //   calls __setRequestTimeClientScript (with the entry URL from the
  //   structured client asset manifest, ./client-assets.js) once at startup.
  // - Prod SSG: the build calls the same setter before prerendering with the
  //   Phase 2 manifest entry (client-before-SSG build order), so the static
  //   pages embed the final script tag at document time too.
  const clientIslandTags = desc.islands
    .filter((island) => island.hydrate !== 'none')
    .map((island) => island.tagName);
  const hasClientEntry = clientIslandTags.length > 0 || desc.hasEnhancedForms === true;
  lines.push('// #951: island client script descriptors (serialized by wrapInDocument)');
  lines.push('');

  // Element owns document and compiled-render semantics; this entry wires them.
  const layoutModuleList = [...layoutModules].map(([importPath, facts], index) => ({
    importPath,
    tagName: facts.tagName,
    hostExport: facts.hostExport,
    varName: `__layout_${index}`,
  }));
  for (const layoutModule of layoutModuleList) {
    lines.push(
      `import * as ${layoutModule.varName} from ${quoteGeneratedJavaScriptValue(
        layoutModule.importPath,
      )};`,
    );
    if (layoutModule.hostExport !== undefined) {
      // A GENERATED layout: its render artifact is the compiler-emitted host
      // producer, so the entry must pair it like an island. A lost export is a
      // bundler BUILD error, never a silent runtime miss.
      lines.push(
        `import { ${layoutModule.hostExport} as __layouthost_${generatedTagIdentifierSuffix(layoutModule.tagName)} } from ${quoteGeneratedJavaScriptValue(
          layoutModule.importPath,
        )};`,
      );
    }
  }
  const staticComponentModules = desc.staticComponents.map((component, index) => ({
    ...component,
    varName: `__static_component_${index}`,
  }));
  for (const component of staticComponentModules) {
    lines.push(
      `import * as ${component.varName} from ${quoteGeneratedJavaScriptValue(
        component.modulePath,
      )};`,
    );
    if (component.generatedHostExport !== undefined) {
      lines.push(
        `import { ${component.generatedHostExport} as __statichost_${component.varName} } from ${quoteGeneratedJavaScriptValue(
          component.modulePath,
        )};`,
      );
    }
  }
  lines.push('');

  // --- Route module imports ---
  // Paths are project filenames: quote them (a filename may contain `'`, `\`
  // or line terminators) and fail closed on values the emitter cannot carry.
  for (const route of [...desc.apiRoutes, ...desc.pageRoutes]) {
    assertEmittableModuleImportPath(route.importPath, 'route');
    lines.push(
      `import * as ${route.varName} from ${quoteGeneratedJavaScriptValue(route.importPath)}`,
    );
  }
  for (const renderer of desc.renderers) {
    assertEmittableModuleImportPath(renderer.importPath, 'renderer');
    lines.push(
      `import * as ${renderer.varName} from ${quoteGeneratedJavaScriptValue(renderer.importPath)}`,
    );
  }
  for (const boundary of errorBoundaries) {
    assertEmittableModuleImportPath(boundary.importPath, 'error boundary');
    lines.push(
      `import * as ${boundary.varName} from ${quoteGeneratedJavaScriptValue(boundary.importPath)}`,
    );
  }
  // middleware.use entries are MODULE PATHS — the entry imports each module
  // and hands its default export to the factory, which registers them
  // outermost on the Hono app, so user middleware keeps its module graph
  // (closures, helpers, third-party deps) instead of being serialized into
  // the entry.
  const fetchMiddlewareVars = (desc.fetchMiddleware ?? []).map((importPath, index) => {
    const varName = `__mw_${index}`;
    lines.push(`import * as ${varName} from ${quoteGeneratedJavaScriptValue(importPath)}`);
    return varName;
  });
  const entrySideChannels = readEntrySideChannels(desc);
  const hasGlobalMiddleware = entrySideChannels.globalMiddlewareModule !== undefined;
  if (hasGlobalMiddleware) {
    assertEmittableModuleImportPath(entrySideChannels.globalMiddlewareModule, 'global middleware');
    lines.push(
      `import * as __globalMiddleware from ${quoteGeneratedJavaScriptValue(
        entrySideChannels.globalMiddlewareModule as string,
      )};`,
    );
  }
  lines.push('');
  renderErrorBoundaryRuntime(lines, errorBoundaries, desc.renderers);

  // --- Serialized route-descriptor data ---
  // The admission plan, shell plan, and locale declaration are per-project
  // build data (the descriptor's own values — there is no importable source
  // for them), so they stay generated data handed to the factory.
  lines.push('// SSR admission plan');
  lines.push(
    `export const ssrAdmissionPlan = ${quoteGeneratedJavaScriptValue(ssrAdmissionPlan, 2)};`,
  );
  lines.push('');

  // --- SSG: headExtras via define injection ---
  // Every SSG page handler reads this binding, even with no configured head.
  if (desc.isSSG && hasPages) {
    lines.push('// SSG: headExtras injected via Vite define');
    lines.push('const __headExtras = __HEAD_EXTRAS__ || "";');
    lines.push('');
  }

  // --- Generated-app assembly (#1470 block e) ---
  // One factory call owns what the entry template used to emit as assembly
  // code: the WinterCG app, the composed openElementHandler
  // exports, the island client-script plumbing, the SSR registry guard, the
  // page handler/dispatch tables, the body-limit middleware, and the
  // page-render runtime bindings. The entry passes its serialized build data
  // and its Element imports; dangerous keys and the body-limit budget are
  // NOT passed — the factory imports the canonical policy values from the
  // kernel-free /authoring leaf, so the entry carries no serialized copy.
  lines.push('// Generated-app assembly: the factory owns the WinterCG app,');
  lines.push('// the request-scope accessor, the handler exports, the SSR registry');
  lines.push('// guard, and the page-render bindings; the entry keeps the route');
  lines.push('// wiring below.');
  // Nav data is not part of the 1.0 surface: the layout props keep
  // their contract with empty defaults. Locales, by contrast, are a project
  // declaration (`openElement({ i18n })`) — the entry carries them so
  // path-derived locale resolution and layout href localization agree with
  // the pages the build emits (see expandI18nLocales).
  lines.push('const __app = createGeneratedApp({');
  // Deployment base: the generated app strips it for route matching while
  // middleware/loaders keep the public request URL (Vite inlines BASE_URL).
  lines.push('  base: import.meta.env.BASE_URL,');
  lines.push('  islands: __islandMap,');
  lines.push(`  clientIslandTags: ${quoteGeneratedJavaScriptValue(clientIslandTags)},`);
  lines.push(`  layoutPlan: ${quoteGeneratedJavaScriptValue(desc.layout, 2)},`);
  lines.push(`  locales: ${quoteGeneratedJavaScriptValue(desc.i18n?.locales ?? [])},`);
  lines.push('  navSections: [],');
  lines.push('  headerNav: [],');
  lines.push(
    `  defaultLocale: ${quoteGeneratedJavaScriptValue(desc.i18n?.defaultLocale ?? 'en')},`,
  );
  lines.push(
    `  devClientScriptSrc: import.meta.env.DEV && ${quoteGeneratedJavaScriptValue(
      hasClientEntry,
    )} ? import.meta.env.BASE_URL + 'client/islands/client.js' : null,`,
  );
  lines.push(
    `  pageHandlerPaths: ${quoteGeneratedJavaScriptValue(desc.pageRoutes.map((r) => r.path))},`,
  );
  if (desc.fetchMiddleware?.length) {
    lines.push('  fetchMiddleware: [');
    for (const varName of fetchMiddlewareVars) {
      lines.push(`    ${varName}.default,`);
    }
    lines.push('  ],');
  }
  if (hasPages) {
    lines.push('  pageRuntime: {');
    for (const configLine of NATIVE_PAGE_RUNTIME_LINES) {
      lines.push(`    ${configLine}`);
    }
    lines.push(
      `    ssrRenderableTags: ${quoteGeneratedJavaScriptValue([
        ...desc.ssrAdmissionPlan.renderableTags,
        ...desc.staticComponents.map((component) => component.tagName),
      ])},`,
    );
    lines.push('  },');
  }
  lines.push('});');
  lines.push('');
  // --- Factory bindings: the names the emitted wiring below calls ---
  lines.push('const {');
  lines.push('  app,');
  if (hasPages) {
    lines.push('  ssr: __ssr,');
    lines.push('  pageProps: __pageProps,');
    lines.push('  statusHtml: __statusHtml,');
    lines.push('  resolveLayout: __resolveLayout,');
    lines.push('  renderLayout: __renderLayout,');
    lines.push('  pageHandlers: __pageHandlers,');
    lines.push('  documentResponse: __documentResponse,');
  }
  if (desc.apiRoutes.length > 0) {
    lines.push('  apiRouteRecords: __apiRouteRecords,');
  }
  lines.push('  methodNotAllowed: __methodNotAllowed,');
  if (hasPages) lines.push('  actionBodyLimit: __actionBodyLimit,');
  lines.push('  registerSsrComponent: __registerSsrComponent,');
  // A static component or a generated layout also needs the pair channel: the
  // factory binding is a union of every consumer, never the island map alone.
  if (
    generatedHostExports.size > 0 ||
    desc.staticComponents.some((component) => component.generatedHostExport !== undefined) ||
    [...layoutModules.values()].some((layout) => layout.hostExport !== undefined)
  ) {
    lines.push('  registerSsrIsland: __registerSsrIsland,');
  }
  if (hasPages) {
    lines.push(
      pageClient
        ? '  clientDocumentResources: __resources,'
        : '  clientDocumentResources: __clientDocumentResources,',
    );
    lines.push('  locales: __locales,');
    lines.push('  getDefaultLocale: __getDefaultLocale,');
  }
  lines.push('} = __app;');
  if (hasPages && pageClient) {
    lines.push(`const __clientDocumentResources = (...args) => {
      const resources = __resources(...args);
      resources.scripts.push({ type: 'module', src: import.meta.env.BASE_URL + '@vite/client' });
      resources.scripts.push({ type: 'module', src: import.meta.env.BASE_URL + ${quoteGeneratedJavaScriptValue(pageClient)} });
      return resources;
    };`);
  }
  lines.push('');
  // The internal request scope (never user-visible): the generated handlers
  // bind the per-request scope by request identity — one scope per dispatch,
  // no cross-request leakage (#1560).
  lines.push('const { requestScope: __requestScope } = __app;');
  lines.push('');
  lines.push('export const __setRequestTimeClientScript = __app.setRequestTimeClientScript;');
  lines.push('');

  renderSsrRegistrations(
    lines,
    desc,
    ssrIslands,
    generatedHostExports,
    layoutModuleList,
    staticComponentModules,
  );

  // --- App middleware ---
  for (const mw of desc.middleware) {
    renderMiddleware(lines, mw);
  }

  // --- API routes ---
  for (const route of desc.apiRoutes) {
    renderApiRoute(lines, route);
  }
  if (hasGlobalMiddleware && desc.apiRoutes.length > 0) {
    // Global `app/middleware.ts` also wraps API route handlers (outermost on
    // each record's method chains, before user handlers; record CSRF unchanged).
    lines.push(`for (let __i = 0; __i < __apiRouteRecords.length; __i++) {`);
    lines.push(`  const __rec = __apiRouteRecords[__i];`);
    lines.push(`  if (typeof __rec.handlers === 'function') {`);
    lines.push(
      `    __apiRouteRecords[__i] = { ...__rec, handlers: __wrapHttpRouteFunction(__rec.handlers, __globalMiddleware.default) };`,
    );
    lines.push(`  } else if (__rec.handlers && typeof __rec.handlers === 'object') {`);
    lines.push(
      `    __apiRouteRecords[__i] = { ...__rec, handlers: __wrapHttpRouteHandlers(__rec.handlers, __globalMiddleware.default) };`,
    );
    lines.push(`  }`);
    lines.push(`}`);
  }

  // task12: build-only route → document stylesheet facts. Empty emits NO line,
  // so a project without light-root generated styles keeps byte identity.
  const routeDocumentStyleLinks = readRouteDocumentStyleLinks(desc);
  lines.push(...routeDocumentStyleLinksLiteralLines(routeDocumentStyleLinks));

  // --- Page routes ---
  const docConfig = {
    title: desc.document.title,
    lang: desc.document.lang,
    headExtras: desc.document.headExtras,
    allowHeadExtrasScripts: desc.document.allowHeadExtrasScripts,
    headExtrasMayInjectIslands:
      desc.document.headExtrasMayInjectIslands ?? desc.document.allowHeadExtrasScripts,
  };
  const routeHandlerOptionsFor = (
    route: (typeof desc.pageRoutes)[number],
  ): RouteHandlerRouteOptions => {
    // `desc.renderers` is sorted deepest-first; route middleware runs
    // outer-to-inner (shallowest matching `_layout` first). The emitted list
    // gates layout middleware on the page's runtime `render = 'dynamic'` mode
    // (D4): static page handlers — including the build-time prerender — must
    // not run request-time layout middleware.
    const layoutMiddlewareVars = desc.renderers
      .filter(
        (renderer) =>
          declHasMiddleware(renderer) && rendererScopeMatches(route.path, renderer.scope),
      )
      .reverse()
      .map((renderer) => renderer.varName);
    return {
      ...(entrySideChannels.csrf !== undefined ? { csrf: entrySideChannels.csrf } : {}),
      hasGlobalMiddleware,
      layoutMiddlewareVars,
      hasPageMiddleware: declHasMiddleware(route),
      errorBoundaries,
    };
  };
  for (const route of desc.pageRoutes) {
    renderPageRoute(
      lines,
      route,
      desc.renderers,
      docConfig,
      desc.isSSG,
      routeDocumentStyleLinks,
      routeHandlerOptionsFor(route),
    );
  }

  // --- Action POST handlers ---
  for (const route of desc.pageRoutes) {
    renderActionRoute(
      lines,
      route,
      desc.renderers,
      docConfig,
      desc.isSSG,
      routeDocumentStyleLinks,
      routeHandlerOptionsFor(route),
    );
  }

  // --- Shared dispatch: register ordered records after their handlers exist. ---
  lines.push(`const __routeRecords = [`);
  if (desc.apiRoutes.length > 0) lines.push(`  ...__apiRouteRecords,`);
  for (const route of desc.pageRoutes) {
    // The SSG pass materializes the /404 document from its canonical page
    // handler. The dev entry hands direct requests to the styled terminal.
    if (!desc.isSSG && route.path === NOT_FOUND_ROUTE_PATH) continue;
    lines.push(
      `  { id: ${quoteGeneratedJavaScriptValue(route.filePath)}, path: ${quoteGeneratedJavaScriptValue(
        route.path,
      )}, handlers: __pageHandlers[${quoteGeneratedJavaScriptValue(route.path)}] },`,
    );
  }
  // Every page URL variant the static build emits (the other slash spelling,
  // the locale-prefixed copy and its twin) is one GET-only record of this same
  // strict table, appended after every canonical record: the matching core
  // takes the first full match in registration order, so a declared route
  // keeps its own URL. One literal line per record.
  for (const variant of pageUrlVariants(desc)) {
    lines.push(
      `  { id: ${quoteGeneratedJavaScriptValue(variant.id)}, path: ${quoteGeneratedJavaScriptValue(
        variant.path,
      )}, handlers: { GET: __pageHandlers[${quoteGeneratedJavaScriptValue(
        variant.canonicalPath,
      )}].GET } },`,
    );
  }
  lines.push(`];`);

  // The app owns exactly one strict route layer, with no fallback: a variant
  // record is an ordinary GET-only record, so a method it does not serve is
  // answered 405 by the route layer.
  // Page actions own their response protocol and CSRF errors. API routes use
  // the same origin policy through the HTTP dispatcher.
  const apiPolicy = !desc.apiRoutes.length
    ? '() => false'
    : entrySideChannels.csrf === false
      ? '() => false'
      : entrySideChannels.csrf !== undefined
        ? `(request, route) => {
        if (!__apiRouteRecords.some((record) => record.id === route.id)) return false;
        const env = __requestScope(request).env || {};
        if (env.OPEN_ELEMENT_DISABLE_CSRF === '1') return false;
        const compileAllowed = ${quoteGeneratedJavaScriptValue(
          entrySideChannels.csrf.allowedOrigins ?? [],
        )};
        const envAllowed = Array.isArray(env.OPEN_ELEMENT_CSRF_ALLOWED_ORIGINS) ? env.OPEN_ELEMENT_CSRF_ALLOWED_ORIGINS : [];
        return { allowedOrigins: [...compileAllowed, ...envAllowed] };
      }`
        : `(request, route) => {
        if (!__apiRouteRecords.some((record) => record.id === route.id)) return false;
        const env = __requestScope(request).env || {};
        if (env.OPEN_ELEMENT_DISABLE_CSRF === '1') return false;
        return { allowedOrigins: Array.isArray(env.OPEN_ELEMENT_CSRF_ALLOWED_ORIGINS) ? env.OPEN_ELEMENT_CSRF_ALLOWED_ORIGINS : undefined };
      }`;
  lines.push(
    `${desc.isSSG ? 'export const __ssgMatchRouteId = ' : ''}app.route(__routeRecords, { methodNotAllowed: __methodNotAllowed, csrfForRoute: ${apiPolicy} });`,
  );
  if (desc.isSSG && desc.apiRoutes.length > 0) {
    lines.push(
      'export const __ssgFileApis = __apiRouteRecords.map(({ path, id }) => ({ path, filePath: id }));',
    );
  }
  lines.push('');

  // --- Styled 404 (#923): unmatched paths render the /404 page ---
  const notFoundPage = desc.pageRoutes.find((r) => r.path === NOT_FOUND_ROUTE_PATH);
  if (notFoundPage) {
    renderNotFoundRoute(
      lines,
      notFoundPage,
      desc.renderers,
      docConfig,
      desc.isSSG,
      routeDocumentStyleLinks,
    );
  }

  // --- Exports: the consumer contract names are the factory results ---
  lines.push('// Handler contract: the factory composed the fetch-middleware onion');
  lines.push('// (#858) around the WinterCG dispatch — every runtime (dev server,');
  lines.push('// start CLI, e2e fixture server, Nitro production entry) shares one');
  lines.push('// composed handler.');
  lines.push('export const openElementHandler = __app.handler;');
  lines.push('');
  lines.push('export const openElementRuntimeAdapter = __app.runtimeAdapter;');
  lines.push('');
  lines.push('export default app');

  // --- SSG section ---
  const ssgSection = renderSsgSection(desc);
  if (ssgSection) {
    lines.push(ssgSection);
  }

  return lines.join('\n');
}
