/**
 * ssg-helpers.ts - SSG helper utilities
 *
 * Pure utility functions used by the SSG render pipeline.
 * This module sits at the bottom of the dependency graph.
 */

import { normalizeRoutePatternForURLPattern } from '@openelement/router/router';
import { buildError, SsgDynamicErrorCode } from '../../../internal/error-codes.ts';
import { quoteGeneratedJavaScriptValue } from './codegen-literals.ts';

// ─── Route helpers ─────────────────────────────────────────────

/**
 * Resolve a dynamic route path by substituting param values.
 * Validates param values to prevent path traversal and control characters.
 */
export function resolveDynamicRoutePath(
  routePath: string,
  paramNames: string[],
  params: Record<string, string>,
): string {
  let resolvedPath = routePath;
  for (const name of paramNames) {
    const raw = params[name];
    if (raw === undefined || raw === null || raw === '') {
      throw buildError(
        SsgDynamicErrorCode.PARAM_MISSING,
        `Missing value for route parameter "${name}" in ${routePath}`,
      );
    }

    const value = String(raw);
    // A catch-all parameter (`:name{.+}`) legitimately spans multiple
    // segments, so `/` is allowed in its value; single-segment params keep
    // the strict no-slash rule. Traversal is rejected per segment so a
    // catch-all like `a/../b` cannot escape the route root (#1022).
    const catchAllToken = `:${name}{.+}`;
    const isCatchAll = resolvedPath.includes(catchAllToken);
    const segments = isCatchAll ? value.split('/') : [value];
    if (
      segments.some((segment) => segment === '.' || segment === '..') ||
      /[\\\0]/.test(value) ||
      (!isCatchAll && value.includes('/'))
    ) {
      throw buildError(
        SsgDynamicErrorCode.PARAM_UNSAFE,
        `Unsafe value for route parameter "${name}" in ${routePath}: ${value}`,
      );
    }

    // Encode spaces and URL-unsafe chars, but preserve @ for scoped packages.
    // Full encodeURIComponent would encode @ -> %40, breaking file-to-URL matching.
    // `%` is encoded first so an already-encoded sequence is not double-encoded.
    const encodeSegment = (segment: string) =>
      segment
        .replace(/%/g, '%25')
        .replace(/#/g, '%23')
        .replace(/\?/g, '%3F')
        .replace(/&/g, '%26')
        .replace(/ /g, '%20');
    const safeValue = isCatchAll
      ? value.split('/').map(encodeSegment).join('/')
      : encodeSegment(value);
    resolvedPath = isCatchAll
      ? resolvedPath.replace(catchAllToken, safeValue)
      : resolvedPath.replace(`:${name}`, safeValue);
  }
  return resolvedPath;
}

// ─── Hash helpers ──────────────────────────────────────────────

/**
 * Stable SHA-256 hash for SSG-generated asset names.
 * Returns a deterministic lowercase hex string.
 */
export async function stableHash(str: string): Promise<string> {
  const encoder = new TextEncoder();
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(str));
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

// ─── Request-time server entry module ────────────────────

/** One request-time route as recorded in server-manifest.json. */
interface RequestTimeRoutePattern {
  path: string;
}

/**
 * Serialize the request-time admission patterns embedded in the generated
 * server entry (#1215): each request-time route's URLPattern together with
 * its trailing-slash twin (declared `/live` admits `/live` and `/live/`; the
 * root has no other spelling), deduplicated — so a stale static artifact at
 * the other spelling (`live/index.html`) can never answer in place of a
 * request-time route. The twin is data, never slash logic in the predicate
 * loop.
 */
function renderRequestTimeAdmissionPatterns(routes: RequestTimeRoutePattern[]): string {
  const patterns = new Set<string>();
  for (const route of routes) {
    const declared = normalizeRoutePatternForURLPattern(route.path);
    patterns.add(declared);
    if (declared.length > 1) {
      patterns.add(declared.endsWith('/') ? declared.slice(0, -1) : `${declared}/`);
    }
  }
  return [...patterns]
    .map((pattern) => `  new URLPattern({ pathname: ${quoteGeneratedJavaScriptValue(pattern)} }),`)
    .join('\n');
}

/**
 * Source of the generated `dist/server/index.js`. Emitted when at least one
 * route declares `renderIntent: { mode: 'dynamic' }` OR any page exports an
 * action (hybrid pages keep their prerendered static GET; the dispatcher
 * admits their POSTs by method), so pure-static output trees stay
 * byte-identical. The module mounts the
 * prerendering SSR bundle (the same generated server entry, with
 * loaders/actions) on the
 * public `nitro-mount` seam; Nitro Node/Workers builds bundle it as the
 * server entry, and plain Node (>= 24 — the route table below builds
 * WHATWG URLPattern objects at module scope, #969) can run the portable
 * dist artifact without workspace packages installed.
 *
 * Runtime: Web Standard URLPattern.
 *
 * Env precedence inside the emitted `nitroHandler` (`runtimeEnv ?? event.env`)
 * mirrors {@linkcode resolveRequestEnv} minus the mount-options link: the
 * generated entry has no mount options, so the 2-link chain is the complete
 * chain there — not a second spelling of it. Keep it that way; if a third
 * link ever exists at this site, route it through the model helper instead
 * of extending the inline chain.
 *
 * The named `isRequestTimePath` export (#1215) is a DERIVED admission
 * predicate generated from the request-time route table: it answers only
 * "could this pathname belong to request-time handling?", so hosts dispatch
 * '/item/1' to the server entry without reading server-manifest.json or
 * re-implementing pattern matching. It owns nothing else: winner selection,
 * precedence, params, method semantics, query merging and basePath stay
 * with the canonical path (the entry's app, in declaration order). It is a
 * conservative superset of the request-time patterns — a false positive is
 * harmless: the server entry re-validates and answers its styled 404.
 */
export function renderRequestTimeServerModule(routes: RequestTimeRoutePattern[] = []): string {
  return `// Generated by openElement build — request-time server entry.
// Serves renderIntent: { mode: 'dynamic' } routes at request time through the
// same SSR bundle used for prerendering. Do not edit; regenerated per build.
//
// Runtime: Web Standard URLPattern is required.
if (typeof globalThis.URLPattern === 'undefined') {
  throw new Error(
    '[openElement] dist/server/index.js requires a runtime with WHATWG URLPattern.',
  );
}
import { openElementHandler, __setRequestTimeClientScript } from './entry.js';
import { clientAssets } from './client-assets.js';

// The entry's openElementHandler export already
// carries the composed middleware.use fetch middleware chain when configured,
// so the start CLI, the e2e fixture server, and Nitro run the same middleware
// semantics as the dev server.
const nitroHandler = async (event) => {
  const request = event.req;
  const runtimeEnv = request.runtime?.cloudflare?.env;
  return openElementHandler(request, {
    env: runtimeEnv ?? event.env,
    platform: event.platform,
    params: event.context?.params,
  });
};

// Island hydration parity with static pages: the SSG build hands the entry
// the same client entry URL from the structured client asset manifest
// (#1471) before prerendering, so request-time rendering embeds the same
// tag the static pages carry — both at document time, through the resolved
// document's script descriptors, so a per-request CSP nonce
// (middleware.csp.nonce) reaches it.
// An empty clientAssets.entry (no client bundle shipped) embeds nothing.
__setRequestTimeClientScript(clientAssets.entry, clientAssets.islands, clientAssets.entryPreloads);

// Request-time admission predicate (#1215): DERIVED from the request-time
// route table — a boolean OR over the route URLPatterns (#856), each listed
// with its trailing-slash twin (declared '/live' admits '/live' and
// '/live/'), so a stale static artifact at the other spelling never
// answers in place of a request-time route. Admission only: winner
// selection, methods, params and basePath belong to the entry's app. A
// false positive is harmless: the server entry re-validates and answers
// its 404.
const requestTimePatterns = [
${renderRequestTimeAdmissionPatterns(routes)}
];

export function isRequestTimePath(pathname) {
  for (let i = 0; i < requestTimePatterns.length; i++) {
    const match = requestTimePatterns[i].exec({ protocol: 'https', hostname: 'localhost', pathname });
    if (match) return true;
  }
  return false;
}

export default async function openElementRequestTimeServer(event) {
  return nitroHandler(event);
}
`;
}
