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
import type { EntryDescriptorOptions } from './entry-descriptor-options.ts';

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
