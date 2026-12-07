/**
 * The generated entry's import table (extracted from entry-descriptor.ts).
 *
 * One producer for the imports the emitted server entry carries: the
 * generated-app factory, the renderer adapter's server imports and runtime
 * seam, the Document seam, the action protocol channel, the built-in
 * middleware factories and the CSP nonce helpers. Conditional imports are
 * emitted only for the route kinds/middleware the project actually declares,
 * so a class-page-only project's entry bytes stay identical.
 */

import type { ImportDecl } from '@openelement/protocol/ssg';
import type { ScannedRouteEntry } from './route-scanner.ts';
import { pageKindOf } from './page-classification.ts';
import type { selectRendererAdapter } from './renderer-adapter.ts';

export function buildEntryImports(
  routes: ScannedRouteEntry[],
  options: EntryDescriptorOptions,
  adapter: ReturnType<typeof selectRendererAdapter>,
): ImportDecl[] {
  // --- Imports ---
  const imports: ImportDecl[] = [];

  // The generated-app factory (#1470 block e): the entry's
  // assembly — the WinterCG app, the composed handler exports, the
  // registry guard, and the page-render bindings — is the imported runtime;
  // the entry keeps imports + descriptor data + wiring. It replaces the
  // entry-emitted `new Hono()` and the bridge import.
  imports.push({ from: '@openelement/router/server-runtime', names: ['createGeneratedApp'] });
  imports.push(...adapter.serverImports());
  // #1326: page meaning is resolved through the one Document seam before
  // wrapInDocument serializes it.
  imports.push({
    from: '@openelement/router/document',
    names: ['resolvePageDocument'],
    alias: '__resolvePageDocument',
  });
  // The action protocol response-channel negotiation header (the Vary value
  // the POST preamble sets) — the wire constant from the runtime module,
  // never a literal in generated code (#743). The 405 fallback sets it inside
  // the typed dispatch module.
  imports.push({
    from: '@openelement/router/server-runtime',
    names: ['ACTION_FETCH_HEADER'],
    alias: '__actionFetchHeader',
  });
  // The response-header channel and CSP auto-nonce are runtime modules the
  // generated handlers call — the entry imports them instead of carrying
  // emitted function bodies. Needed only when a page handler exists (every
  // page/not-found handler merges the channel), plus the stream channel when
  // any page streams.
  if (routes.some((route) => route.type === 'page' && !route.special)) {
    imports.push({
      from: '@openelement/router/server-runtime',
      names: ['mergeChannelHeaders'],
      alias: '__mergeChannelHeaders',
    });
    // The server function page render seam (alpha15 server lane, M14
    // full-await): generated routes call the published awaited entry on
    // `@openelement/router/server-runtime`. It shares the sync seam's
    // boundary checks (render is a function; props never carry the
    // compiler-owned `children` channel) and waits for an async render
    // before the HTML string exists. Emitted only when a function-page
    // route exists, so a class-page-only entry stays byte-identical.
    // The render seam import is gated by the build-time page-kind fact (M11-1),
    // the same fact the emitted call sites branch on.
    if (routes.some((route) => pageKindOf(route) === 'function-page')) {
      imports.push({
        from: '@openelement/router/server-runtime',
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
      from: '@openelement/router/server-runtime',
      names: ['runActionProtocol'],
      alias: '__runActionProtocol',
    });
    imports.push({
      from: '@openelement/router/server-runtime',
      names: ['actionRedirectResponse'],
      alias: '__actionRedirectResponse',
    });
    imports.push({
      from: '@openelement/router/server-runtime',
      names: ['actionErrorResponse'],
      alias: '__actionErrorResponse',
    });
    // The page-render seam: the
    // page-definition/route-meta/locale extractors are pure helpers the
    // emitted call sites reference; the runtime binding itself (renderer,
    // props projection, status pages, layout) happens inside the
    // generated-app factory per the renderer adapter (#1470 block e).
    // The class lane's startup stream guard and its program read retired
    // with the lane (C09, 2026-11-24): no emitted page kind carries a
    // stream manifest.
    imports.push(...adapter.runtimeSeam().imports);
  }

  // Conditional middleware imports (#1560): the built-ins are the
  // WinterCG middleware factories from the imported server runtime —
  // the entry imports no composition framework.
  const mw = options.middleware;
  if (mw?.requestId !== false) {
    imports.push({
      from: '@openelement/router/server-runtime',
      names: ['createRequestIdMiddleware'],
      alias: '__requestId',
    });
  }
  if (mw?.logger !== false) {
    imports.push({
      from: '@openelement/router/server-runtime',
      names: ['createLoggerMiddleware'],
      alias: '__logger',
    });
  }
  if (mw?.cors !== false) {
    imports.push({
      from: '@openelement/router/server-runtime',
      names: ['createCorsMiddleware'],
      alias: '__cors',
    });
  }
  if (mw?.securityHeaders !== false) {
    imports.push({
      from: '@openelement/router/server-runtime',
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
      from: '@openelement/router/server-runtime',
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
      from: '@openelement/router/server-runtime',
      names: ['isSsgPrerenderDispatch'],
      alias: '__ssgPrerenderPass',
    });
    imports.push({
      from: '@openelement/router/server-runtime',
      names: ['createCspNonce'],
      alias: '__cspCreateNonce',
    });
    imports.push({
      from: '@openelement/router/server-runtime',
      names: ['applyCspNonce'],
      alias: '__cspApplyNonce',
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
   * supported; a retired 'lit' value fails closed in selectRendererAdapter.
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
  /**
   * Build-only route → document stylesheet facts (task12), obtained by the
   * build from the router's internal carrier getter. Rides the descriptor as
   * a build-only side channel (never the public protocol shape / PageRouteDecl).
   */
  routeDocumentStyleLinks?: RouteDocumentStyleLinks;
}
