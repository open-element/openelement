// Server-only polyfill boundary: install globalThis.URLPattern only when the
// runtime lacks native URLPattern (e.g. Node 22.12), never overwriting native.
// Loaded by http-middleware.ts (the WinterCG route middleware boundary) and
// never by url-pattern-router.ts, router.ts or router-client.ts, so browser
// bundles and the pure matching entries carry zero polyfill bytes.
// Retirement condition (P5): delete this module and the urlpattern-polyfill
// dependency once the minimum supported Node floor ships native URLPattern.
// Import the non-global entry so its ambient declarations cannot collide with
// the DOM and Node URLPattern declarations in application type checking.
import { URLPattern as Polyfill } from 'urlpattern-polyfill/urlpattern';

if (typeof globalThis.URLPattern !== 'function') {
  (globalThis as unknown as { URLPattern: unknown }).URLPattern = Polyfill;
}
