/**
 * Cache policy shared by publish manifests and the static HTTP response.
 *
 * This module is the ONE owner of the framework cache policy: the Router build
 * stamps `cacheControlFor(...)` into the verified publish manifest
 * (`dist/publish-manifest.json`), and every static HTTP answer (dev server,
 * `oe start`, the E2E static server) serves the same values. Anything that
 * needs to state the policy a second time — the Site's generated Cloudflare
 * Pages `_headers` file is the current consumer — must import these constants
 * rather than retype the directives (S5-02 / ADR-0163 seam discipline).
 */
import { ssgViewTransitionStyleHash } from './paths.ts';

/**
 * The one long-lived value: only a content-hashed URL may claim it, because the
 * URL itself changes whenever the bytes do.
 */
export const IMMUTABLE_CACHE_CONTROL = 'public, max-age=31536000, immutable';

/**
 * The one revalidating value: every stable URL (HTML documents, the unhashed
 * client entry, authored public files) must be checked with the origin before
 * reuse.
 */
export const REVALIDATE_CACHE_CONTROL = 'no-cache';

const CONTENT_HASHED_ASSET_RE =
  /(?:^|\/)client\/(?:assets|islands)\/(?:[^/]*-[0-9a-zA-Z_-]{8,}|[0-9a-f]{12})\.[^/]+$/;

export function cacheControlFor(filePath: string): string {
  const path = filePath.replaceAll('\\', '/');
  return CONTENT_HASHED_ASSET_RE.test(path) || ssgViewTransitionStyleHash(path) !== undefined
    ? IMMUTABLE_CACHE_CONTROL
    : REVALIDATE_CACHE_CONTROL;
}
