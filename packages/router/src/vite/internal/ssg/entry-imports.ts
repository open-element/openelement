/**
 * The generated entry's import table (extracted from entry-descriptor.ts).
 *
 * One producer for the imports the emitted server entry carries: the
 * generated-app factory, the native renderer's server imports and runtime
 * seam, the Document seam, the action protocol channel, the built-in
 * middleware factories and the CSP nonce helpers. Conditional imports are
 * emitted only for the route kinds/middleware the project actually declares.
 */

import type { ImportDecl, PageRouteDecl } from '@openelement/protocol/ssg';
import { isFunctionPage } from './page-classification.ts';
import { nativePageImports, nativeServerImport } from './renderer-adapter.ts';

export function buildEntryImports(
  pageRoutes: readonly PageRouteDecl[],
  options: EntryDescriptorOptions,
  hasErrorBoundaries = false,
): ImportDecl[] {
  // --- Imports ---
  const imports: ImportDecl[] = [];

  // The generated-app factory (#1470 block e): the entry's
  // assembly — the WinterCG app, the composed handler exports, the
  // registry guard, and the page-render bindings — is the imported runtime;
  // the entry keeps imports + descriptor data + wiring. It replaces the
  // entry-emitted `new Hono()` and the bridge import.
  imports.push({
    from: '@openelement/router/internal/server-runtime',
    names: ['createGeneratedApp'],
  });
  if (pageRoutes.length > 0) {
    imports.push(nativeServerImport());
    imports.push({
      from: '@openelement/router/internal/document',
      names: ['resolvePageDocument'],
      alias: '__resolvePageDocument',
    });
    imports.push({
      from: '@openelement/router/internal/server-runtime',
      names: ['ACTION_FETCH_HEADER'],
      alias: '__actionFetchHeader',
    });
    imports.push({
      from: '@openelement/router/internal/server-runtime',
      names: ['mergeChannelHeaders'],
      alias: '__mergeChannelHeaders',
    });
    imports.push({
      from: '@openelement/router/internal/server-runtime',
      names: ['composeRouteMiddleware'],
      alias: '__composeRouteMiddleware',
    });
    if (hasErrorBoundaries || pageRoutes.some(isFunctionPage)) {
      imports.push({
        from: '@openelement/router/internal/server-runtime',
        names: ['renderFunctionPageAwaited'],
        alias: '__renderFunctionPageAwaited',
      });
    }
    // The action POST protocol (CSRF floor, dispatch, classification,
    // problem+json, PRG, the 303 coercion and the 500 error mapping) is the
    // imported runtime module; the entry
    // keeps the call sites. The default body limit is bound inside the
    // generated-app factory to the canonical policy constant (#1470 block e).
    imports.push({
      from: '@openelement/router/internal/server-runtime',
      names: ['runActionProtocol'],
      alias: '__runActionProtocol',
    });
    imports.push({
      from: '@openelement/router/internal/server-runtime',
      names: ['actionRedirectResponse'],
      alias: '__actionRedirectResponse',
    });
    imports.push({
      from: '@openelement/router/internal/server-runtime',
      names: ['actionErrorResponse'],
      alias: '__actionErrorResponse',
    });
    imports.push({
      from: '@openelement/router/internal/server-runtime',
      names: ['redirectLocationFromResponse'],
      alias: '__redirectLocationFromResponse',
    });
    // The generated app binds the renderer. Page handlers import only the
    // page-definition, route-meta and locale helpers.
    imports.push(...nativePageImports());
  }

  // Conditional middleware imports: the built-in HTTP middleware runs on the
  // Hono app through `app.useHono`; the imported factories are thin wrappers
  // over Hono's upstream `hono/cors`, `hono/secure-headers`,
  // `hono/request-id` and `hono/logger` middleware.
  const mw = options.middleware;
  if (mw?.requestId !== false) {
    imports.push({
      from: '@openelement/router/internal/server-runtime',
      names: ['createRequestIdMiddleware'],
      alias: '__requestId',
    });
  }
  if (mw?.logger !== false) {
    imports.push({
      from: '@openelement/router/internal/server-runtime',
      names: ['createLoggerMiddleware'],
      alias: '__logger',
    });
  }
  if (mw?.cors !== false) {
    imports.push({
      from: '@openelement/router/internal/server-runtime',
      names: ['createCorsMiddleware'],
      alias: '__cors',
    });
  }
  if (mw?.securityHeaders !== false) {
    imports.push({
      from: '@openelement/router/internal/server-runtime',
      names: ['createSecureHeadersMiddleware'],
      alias: '__secureHeaders',
    });
  }
  // The CSP response header is applied after next() through the shared
  // mutable-header helper: a header-guard-immutable answer (a redirect, a
  // proxied fetch()) is rebuilt instead of throwing into the dispatch
  // guard's contained 500. The policy itself stays generated data.
  if (mw?.csp) {
    imports.push({
      from: '@openelement/router/internal/server-runtime',
      names: ['withMutableHeaders'],
      alias: '__withMutableHeaders',
    });
  }
  // The CSP auto-nonce is the same imported-runtime seam: the middleware
  // emission below only references __ssgPrerenderPass/__cspCreateNonce/
  // __cspApplyNonce, and the policy template stays generated data derived
  // from middleware.csp. The prerender-pass gate keeps per-request nonces
  // out of static bytes (the SSG nonce contract — SSG output carries none).
  if (mw?.csp?.nonce) {
    imports.push({
      from: '@openelement/router/internal/server-runtime',
      names: ['isSsgPrerenderDispatch'],
      alias: '__ssgPrerenderPass',
    });
    imports.push({
      from: '@openelement/router/internal/server-runtime',
      names: ['createCspNonce'],
      alias: '__cspCreateNonce',
    });
    imports.push({
      from: '@openelement/router/internal/server-runtime',
      names: ['applyCspNonce'],
      alias: '__cspApplyNonce',
    });
  }

  if (options.globalMiddlewareModule !== undefined) {
    imports.push({
      from: '@openelement/router/internal/server-runtime',
      names: ['wrapHttpRouteHandlers'],
      alias: '__wrapHttpRouteHandlers',
    });
    imports.push({
      from: '@openelement/router/internal/server-runtime',
      names: ['wrapHttpRouteFunction'],
      alias: '__wrapHttpRouteFunction',
    });
  }

  return imports;
}

import type {
  CompatibilityClassification,
  FrameworkOptions,
  HydrationStrategy,
  OpenElementPackageManifest,
} from '../../framework.ts';
import type { IslandDecl, StaticComponentDecl } from '@openelement/protocol/ssg';
import type { GeneratedElementHostIdentity } from './generated-element-host-metadata.ts';
import type { RouteDocumentStyleLinks } from './entry-route-helpers.ts';

export interface EntryDescriptorOptions {
  routesDir?: string;
  islandsDir?: string;
  /**
   * The RESOLVED project root (Vite's `configResolved` root, or the build
   * root). The descriptor uses it for the ONE filesystem resolution it owns:
   * anchoring a package island's module specifier so the compiler-owned host
   * identity can be attached. Absent means "no resolved root supplied" — the
   * declarations keep their manifest-published identity; this option is never
   * defaulted from `process.cwd()`.
   */
  projectRoot?: string;
  middleware?: FrameworkOptions['middleware'];
  ssg?: boolean;
  islandTagNames?: string[];
  /** Relative file paths for local islands (preserves subdirectory structure) */
  islandFiles?: string[];
  /**
   * Page renderer. Only 'native' (the default, compiled renderToString) is
   * supported; a retired 'lit' value fails closed in assertNativeRenderer.
   */
  renderer?: 'native';
  /** Local island metadata indexed by tag name. */
  islandMeta?: Record<string, Partial<IslandDecl>>;
  /** Compiled non-island components reachable from local page imports. */
  staticComponents?: StaticComponentDecl[];
  /** Package manifests discovered from npm packages */
  packageManifests?: OpenElementPackageManifest[];
  /** CEM-derived compatibility classifications (from compatibility classifier) */
  cemClassifications?: CompatibilityClassification[];
  /**
   * #979: foreign custom-element tags discovered by
   * scanForeignTags() in page/island JSX. Recorded in the admission plan as
   * explicit client-only entries (visibility only — no SSR behavior change).
   */
  foreignTags?: string[];
  /** @security Injected as raw HTML without sanitization */
  headExtras?: string;
  allowHeadExtrasScripts?: boolean;
  html?: { lang?: string; title?: string };
  upgradeStrategy?: HydrationStrategy;
  layout?: FrameworkOptions['layout'];
  layouts?: FrameworkOptions['layouts'];
  /**
   * The declared-tag scan's compiler facts (alpha16 layout-pair slice): the
   * module -> tag map and the module -> compiler-emitted host export map. A
   * convention layout that is a generated element needs them to be registered
   * through the host PAIR channel; absent maps keep every class layout's bytes.
   */
  declaredElementTags?: ReadonlyMap<string, string>;
  declaredElementHostExports?: ReadonlyMap<string, string>;
  /**
   * The full generated-host identity map (kind + producer name) the
   * declared-tag scan records and the post-recipe-scan refresh upgrades. Page
   * classification reads it FIRST, so a generated page root's refusal names
   * the honest lane kind (`light-producer` vs `missing-producer`); absent
   * keeps the producer-name fallback.
   */
  declaredElementHostIdentities?: ReadonlyMap<string, GeneratedElementHostIdentity>;
  /**
   * #1411: emit the default-CORS production advisory into the generated
   * entry. The dev server passes false so a first dev run is warning-free;
   * production builds keep the warning (default true).
   */
  warnOnDefaultCors?: boolean;
  /** Declared project locales; absent keeps the single-locale descriptor shape. */
  i18n?: { locales: string[]; defaultLocale: string };
  /** Compile-time CSRF policy from `openElement({ csrf })`. */
  csrf?: false | { readonly allowedOrigins?: readonly string[] };
  /** Resolved module specifier of global `app/middleware.ts` when present. */
  globalMiddlewareModule?: string;
  /**
   * Build-only route → document stylesheet facts (task12), obtained by the
   * build from the router's internal carrier getter. Rides the descriptor as
   * a build-only side channel (never the public protocol shape / PageRouteDecl).
   */
  routeDocumentStyleLinks?: RouteDocumentStyleLinks;
}
