/** Shared route-entry expressions and document option emission. */
import type { ErrorBoundaryDecl, ImportDecl, RendererDecl } from '@openelement/protocol/ssg';
import { quoteGeneratedJavaScriptValue } from './codegen-literals.ts';
import { pageKindOf } from './page-classification.ts';

export function renderImport(imp: ImportDecl): string {
  const names = imp.alias ? `${imp.names[0]} as ${imp.alias}` : imp.names.join(', ');
  return `import { ${names} } from '${imp.from}'`;
}

/**
 * Page-route tag expression (#1276, B1.3-F1; C08 closed 2026-11-24): the
 * route→tag binding is a BUILD fact for every page kind this lane emits. A
 * generated element page's tag is the island scan's tag (also the tag the
 * compiler emitted the class and host producer under); a server function
 * page has no element at all, so the path-derived tag IS the binding. The
 * retired class lane's runtime `__resolvePageTag` program read went with the
 * class compiler — the entry evaluates a literal, never a module static.
 */
export function pageRouteTagExpr(_varName: string, fallbackTagName: string): string {
  return quoteGeneratedJavaScriptValue(fallbackTagName);
}

/* ------------------------------------------------------------------------- *
 * Build-only route → document stylesheet facts (task12; structure twin of the
 * router's route-style-links helper). Entry files never import that helper:
 * the value is handed in through the build-only descriptor side channel and
 * emitted as ONE literal data channel below.
 * ------------------------------------------------------------------------- */

/** key = `PageRouteDecl.path`; value = base-joined document stylesheet URLs. */
export type RouteDocumentStyleLinks = Readonly<Record<string, readonly string[]>>;

/** The build-only descriptor side channel carrying the route → urls facts. */
export interface RouteDocumentStyleLinksCarrier {
  readonly routeDocumentStyleLinks?: RouteDocumentStyleLinks;
}

/** Read + normalize the build-only side channel; absent/undefined = no links. */
export function readRouteDocumentStyleLinks(value: unknown): RouteDocumentStyleLinks {
  const carried = (value as RouteDocumentStyleLinksCarrier | undefined)?.routeDocumentStyleLinks;
  if (carried === undefined || carried === null || typeof carried !== 'object') return {};
  const normalized: Record<string, readonly string[]> = {};
  for (const route of Object.keys(carried).toSorted()) {
    const urls = carried[route];
    if (!Array.isArray(urls)) continue;
    normalized[route] = Object.freeze(urls.filter((url): url is string => typeof url === 'string'));
  }
  return Object.keys(normalized).length === 0 ? {} : Object.freeze(normalized);
}

/** The emitted literal data channel; empty links emit NO line (byte identity). */
export function routeDocumentStyleLinksLiteralLines(links: RouteDocumentStyleLinks): string[] {
  const routes = Object.keys(links).toSorted();
  if (routes.length === 0) return [];
  const fields = routes
    .map(
      (route) =>
        `${quoteGeneratedJavaScriptValue(route)}: [${links[route]!.map((url) =>
          quoteGeneratedJavaScriptValue(url),
        ).join(', ')}]`,
    )
    .join(', ');
  return [
    '// build-only route→document stylesheet URLs (task12; omitted when empty)',
    `const __routeDocumentStyleLinks = { ${fields} };`,
    '',
  ];
}

export function pageDefinitionExpr(varName: string): string {
  return `__pageDefinition(${varName})`;
}

export function routeMetaExpr(varName: string): string {
  return `__routeMeta(${varName})`;
}

/**
 * Renderer scope matching, case-sensitive (URL paths are case-sensitive and
 * Hono routes match case-sensitively). Used at codegen time by
 * renderRouteHandler; the runtime __matchingRenderers function emitted by
 * renderMatchingRenderersFn() must mirror these semantics exactly.
 */
export function rendererScopeMatches(routePath: string, scope: string): boolean {
  if (scope === '/') return true;
  return routePath === scope || routePath.startsWith(scope + '/');
}

/**
 * Emit the runtime __matchingRenderers(routePath) function for the SSG
 * renderRoute. Semantics mirror rendererScopeMatches() — keep them in sync.
 */
export function renderMatchingRenderersFn(lines: string[], renderers: RendererDecl[]): void {
  lines.push('function __matchingRenderers(routePath) {');
  lines.push('  const renderers = [];');
  for (const renderer of renderers) {
    if (renderer.scope === '/') {
      lines.push(`  renderers.push(${renderer.varName}.default);`);
    } else {
      lines.push(
        `  if (routePath === ${quoteGeneratedJavaScriptValue(
          renderer.scope,
        )} || routePath.startsWith(${quoteGeneratedJavaScriptValue(
          renderer.scope + '/',
        )})) renderers.push(${renderer.varName}.default);`,
      );
    }
  }
  lines.push('  return renderers;');
  lines.push('}');
}

/**
 * Emit the runtime helpers the generated entry uses to resolve and render
 * `_error.tsx` boundaries. Emitted only when the descriptor declares at least
 * one error boundary, so a project without `_error.tsx` keeps every generated
 * byte unchanged.
 *
 * - `__resolveErrorBoundary(routePath, failedLayoutScope)` resolves the
 *   nearest enclosing boundary (`boundaries` is already deepest-first). A
 *   page/loader/action failure passes `failedLayoutScope === undefined`; a
 *   `_layout.tsx` failure passes that layout's scope, so only a boundary in a
 *   STRICT ancestor scope may catch it (the failing layout is never re-applied;
 *   the root layout has no strict ancestor and falls through to the built-in
 *   500).
 * - `__errorLayoutAllowed(layoutScope, failedLayoutScope)` applies every
 *   route-matching layout/renderer around an error boundary page on a page
 *   failure, and only layouts strictly above the failing scope on a layout
 *   failure.
 * - `__matchingRendererScopes(routePath)` is the scoped counterpart of the
 *   SSG `__matchingRenderers` helper: its success path tracks which layout is
 *   currently wrapping so a thrown layout can be attributed.
 */
export function renderErrorBoundaryRuntime(
  lines: string[],
  boundaries: readonly ErrorBoundaryDecl[],
  renderers: readonly RendererDecl[],
): void {
  if (boundaries.length === 0) return;
  lines.push('// Error boundaries (app/routes/**/_error.tsx), deepest scope first');
  lines.push('const __errorBoundaries = [');
  for (const boundary of boundaries) {
    lines.push(
      `  { scope: ${quoteGeneratedJavaScriptValue(boundary.scope)}, module: ${boundary.varName} },`,
    );
  }
  lines.push('];');
  lines.push('function __errorBoundaryScopeMatches(routePath, scope) {');
  lines.push('  return scope === "/" || routePath === scope || routePath.startsWith(scope + "/");');
  lines.push('}');
  lines.push('function __resolveErrorBoundary(routePath, failedLayoutScope) {');
  lines.push('  for (const boundary of __errorBoundaries) {');
  lines.push('    if (!__errorBoundaryScopeMatches(routePath, boundary.scope)) continue;');
  lines.push('    if (failedLayoutScope !== undefined) {');
  lines.push(
    '      if (failedLayoutScope === "/" || boundary.scope === failedLayoutScope) continue;',
  );
  lines.push(
    '      if (!(boundary.scope === "/" || failedLayoutScope.startsWith(boundary.scope + "/"))) continue;',
  );
  lines.push('    }');
  lines.push('    return boundary;');
  lines.push('  }');
  lines.push('  return undefined;');
  lines.push('}');
  lines.push('function __errorLayoutAllowed(layoutScope, failedLayoutScope) {');
  lines.push('  if (failedLayoutScope === undefined) return true;');
  lines.push('  if (layoutScope === failedLayoutScope) return false;');
  lines.push(
    '  return layoutScope === "/" ? failedLayoutScope !== "/" : failedLayoutScope.startsWith(layoutScope + "/");',
  );
  lines.push('}');
  lines.push('function __matchingRendererScopes(routePath) {');
  lines.push('  const renderers = [];');
  for (const renderer of renderers) {
    if (renderer.scope === '/') {
      lines.push(`  renderers.push({ scope: "/", renderer: ${renderer.varName}.default });`);
    } else {
      lines.push(
        `  if (routePath === ${quoteGeneratedJavaScriptValue(
          renderer.scope,
        )} || routePath.startsWith(${quoteGeneratedJavaScriptValue(
          renderer.scope + '/',
        )})) renderers.push({ scope: ${quoteGeneratedJavaScriptValue(
          renderer.scope,
        )}, renderer: ${renderer.varName}.default });`,
      );
    }
  }
  lines.push('  return renderers;');
  lines.push('}');
  lines.push('');
}

/**
 * Emit the per-render resolved-Document setup (#1326): the descriptor head
 * (static object or resolver function) is resolved exactly once against the
 * same context object the props projector consumes, before wrapInDocument
 * serializes the page. The script decision waits until the body and layout
 * have rendered, while the head resolver keeps its request-time order.
 *
 * `__documentStyles` is emitted beside it (alpha15 S lane, S-C1.2) because the
 * two are the same lifespan: both are per-render products of the resolved
 * document, and every call site that wraps a document with
 * `documentWrapOptionsLines` already has `__doc` in scope. The page render
 * reports its light-root components' external sheets into the collection; the
 * wrap declares them in the head.
 */
export function documentResolutionSetupLines(
  pageExpr: string,
  contextExpr: string,
  indent: string,
  routePathExpr?: string,
): string[] {
  const lines = [
    `${indent}const __doc = __resolvePageDocument(${pageExpr}.head, ${contextExpr});`,
    `${indent}const __documentStyles = createDocumentStyleResources();`,
  ];
  if (routePathExpr !== undefined) {
    // task12: the build's route → document stylesheet facts seed the SAME
    // per-render collection the class lane's light-root components report
    // into; `wrapInDocument` is the one writer of the head links (no HTML
    // postprocess, no second channel). The literal only exists when the build
    // produced at least one route fact.
    lines.push(
      `${indent}const __routeStyles = __routeDocumentStyleLinks[${routePathExpr}];`,
      `${indent}if (__routeStyles !== undefined) __documentStyles.add(__routeStyles);`,
    );
  }
  return lines;
}

/**
 * Emit the request-time (server handler) page context + resolved-Document
 * setup: ONE context object per render feeds both the props projector and the
 * head resolver, so the Document never sees a divergent view of the render.
 * Shared by the page/action handlers and the styled-404 handler.
 *
 * The locale is derived ONLY for a project that declared i18n: `__locales`
 * is `openElement({ i18n })`'s declaration, and on a single-locale site
 * there is no resolved locale to derive. The old unconditional form fell
 * back to `getDefaultLocale()` ('en' even with no i18n) and fed that into
 * the resolved Document's `lang`, which then beat the configured
 * `head.lang` in every generated wrap expression
 * (`lang: __doc.lang || <configured>`), making `head.lang` a dead fallback
 * on request-time pages. Leaving the context locale undefined keeps
 * `ResolvedDocument.lang` undefined unless a locale is actually derived, so
 * the configured document language wins on single-locale sites and an i18n
 * locale still overrides it (the document-language decision record).
 */
export function requestTimePageContextLines(
  lines: string[],
  options: {
    dataExpr: string;
    actionDataExpr: string;
    indent: string;
    /** Route-path expression selecting this render's build-only document style facts. */
    routePathExpr?: string;
  },
): void {
  lines.push(
    `${options.indent}const __pageContext = { data: ${options.dataExpr}, actionData: ${options.actionDataExpr}, params: __params, request: c.req.raw, locale: __locales.length > 0 ? __localeFromPath(__locales, c.req.path, __getDefaultLocale()) : undefined, route: __routeContext, meta: __routeMetaValue };`,
  );
  lines.push(
    ...documentResolutionSetupLines(
      '__page',
      '__pageContext',
      options.indent,
      options.routePathExpr,
    ),
  );
}

/**
 * The build-time render shape of one page route, read from the SAME carried
 * page-kind fact every render channel uses (`pageKindOf`). Request-time page
 * handlers, the styled 404 and the SSG renderRoute all emit their page render
 * from this one mapping — a pipeline that reads `functionPage` only (the
 * styled 404 did) silently dropped the generated-page-root channel.
 */
export interface PageRenderShape {
  /** The server function page form: render through the function seam. */
  readonly functionPage: boolean;
  /** The generated Native Custom Element page form: emit the page-root marker. */
  readonly generatedElementPage: boolean;
}

/** The render shape of a page route (the ONE build-time mapping). */
export function pageRenderShapeOf(route: Parameters<typeof pageKindOf>[0]): PageRenderShape {
  const pageKind = pageKindOf(route);
  return {
    functionPage: pageKind === 'function-page',
    generatedElementPage: pageKind === 'generated-element-page',
  };
}

/** One page render emission (see {@linkcode pageRenderLines}). */
export interface PageRenderEmission {
  /** Indent for the emitted declaration / assignment lines. */
  readonly indent: string;
  /** The declared variable the render result lands in. */
  readonly name: string;
  /** `let`/`const` declaration form, or a bare assignment to an existing binding. */
  readonly binding: 'let' | 'const' | 'assign';
  /** The page descriptor expression (`__page`, `info.module`). */
  readonly pageExpr: string;
  /** The host tag expression (`__tag`, `info.tagName`). */
  readonly tagExpr: string;
  /** The props expression the render receives. */
  readonly propsExpr: string;
  /** The route path expression handed to `__ssr`'s render info. */
  readonly routeExpr: string;
  /** The document stylesheet sink variable; defaults to `__documentStyles`. */
  readonly documentStylesExpr?: string;
  /** Build-time render shape (omit when {@linkcode runtimePageKindExpr} is set). */
  readonly shape?: PageRenderShape;
  /**
   * The generated-page-root channel: `true` emits the literal, a string emits
   * a runtime expression (the SSG routeInfo page-kind read), `false`/undefined
   * omits the option entirely.
   */
  readonly generatedElementPage?: boolean | string;
  /**
   * Emit the SSG runtime fork over this page-kind expression instead of a
   * build-time shape: the routeInfo `pageKind` fact is data at render time, so
   * the function-page arm is selected at run time. Emits
   * `let <name>;` + the if/else assignment pair.
   */
  readonly runtimePageKindExpr?: string;
}

/**
 * Emit one page render from the ONE shape mapping ({@linkcode PageRenderShape})
 * and the ONE render-fork spelling. Every request-time handler (page/action
 * success and error boundary, styled 404) and the SSG renderRoute call this —
 * a drifted copy of the fork is what let the styled 404 lose the
 * generated-page-root channel (S3-05).
 */
export function pageRenderLines(options: PageRenderEmission): string[] {
  const indent = options.indent;
  const documentStyles = options.documentStylesExpr ?? '__documentStyles';
  const rootChannel =
    options.generatedElementPage === true
      ? ', generatedPageRoot: true'
      : typeof options.generatedElementPage === 'string'
        ? `, generatedPageRoot: ${options.generatedElementPage}`
        : '';
  const ssr = `__ssr(${options.tagExpr}, ${options.propsExpr}, { route: ${options.routeExpr}, documentStyles: ${documentStyles}${rootChannel} })`;
  const functionRender = `await __renderFunctionPageAwaited(${options.pageExpr}, ${options.propsExpr})`;
  if (options.runtimePageKindExpr !== undefined) {
    return [
      `${indent}let ${options.name};`,
      `${indent}if (${options.runtimePageKindExpr} === "function-page") {`,
      `${indent}  ${options.name} = ${functionRender};`,
      `${indent}} else {`,
      `${indent}  ${options.name} = ${ssr};`,
      `${indent}}`,
    ];
  }
  const expression = options.shape?.functionPage === true ? functionRender : ssr;
  if (options.binding === 'assign') return [`${indent}${options.name} = ${expression};`];
  return [`${indent}${options.binding} ${options.name} = ${expression};`];
}

/**
 * Emit the request-time page load context (the object every loader receives).
 *
 * ONE spelling for the page/action handler and the styled 404 handler; the SSG
 * `renderRoute` builds the build-time flavour (its request source is the
 * options bag, not a bound request scope), so it stays its own owner and the
 * two cannot drift into a third copy.
 */
export function requestLoadContextLines(lines: string[], indent: string): void {
  lines.push(
    `${indent}const __loadContext = {`,
    `${indent}  params: __params,`,
    `${indent}  request: c.req.raw,`,
    `${indent}  url: new URL(c.req.raw.url),`,
    `${indent}  searchParams: new URL(c.req.raw.url).searchParams,`,
    `${indent}  locale: __locales.length > 0 ? __localeFromPath(__locales, c.req.path, __getDefaultLocale()) : __getDefaultLocale() || 'en',`,
    `${indent}  responseHeaders: __responseHeaders,`,
    `${indent}  env: c.env || {},`,
    `${indent}  platform: (() => { try { return c.executionCtx } catch { return undefined } })(),`,
    `${indent}  route: __routeContext,`,
    `${indent}}`,
  );
}

/** wrapInDocument() options object shared by page handlers and the SSG renderRoute. */
export function documentWrapOptionsLines(options: {
  /** The rendered body after renderer and layout wrapping. */
  contentExpr: string;
  /** Expression yielding the title, reading the resolved document, e.g. `title || __doc.title || "Default"`. */
  titleExpr: string;
  /**
   * Expression yielding the document language, reading the resolved document.
   * Every call site spells the same three-tier precedence: an explicit render
   * option (`lang`, used by the SSG dynamic/i18n expansion) → the resolved
   * locale (`__doc.lang`) → the configured document `head.lang` fallback.
   * `__doc.lang` is only present when a locale was actually derived (a
   * declared i18n project), so the configured fallback is real on
   * single-locale sites (the document-language decision record).
   */
  langExpr: string;
  headExtrasExpr: string;
  allowHeadExtrasScripts: boolean;
  /** Whether the head extras can dynamically create island hosts. */
  headExtrasMayInjectIslands?: boolean;
  /** Emit the per-request CSP nonce line (request-time handlers only). */
  cspNonce?: boolean;
}): string[] {
  const executableHead = options.headExtrasMayInjectIslands ?? options.allowHeadExtrasScripts;
  const lines = [
    `title: ${options.titleExpr},`,
    `lang: ${options.langExpr},`,
    `meta: { description: __doc.description, tags: __doc.meta },`,
    `links: __doc.links,`,
    `structuredData: __doc.structuredData || [],`,
    `headExtras: ${options.headExtrasExpr},`,
    `dangerouslyHeadFragments: __doc.dangerouslyHeadFragments || [],`,
    `allowHeadExtrasScripts: ${JSON.stringify(options.allowHeadExtrasScripts)},`,
    `...__clientDocumentResources(${options.contentExpr}${executableHead ? `, ${options.headExtrasExpr}` : ''}),`,
    // alpha15 S lane (S-C1.2): the light-root component stylesheets this
    // render discovered, declared in the document head beside the site's own
    // document stylesheet.
    `styleLinks: __documentStyles.links,`,
  ];
  if (options.cspNonce) lines.push(`cspNonce: c.get('cspNonce'),`);
  return lines;
}
