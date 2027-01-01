/**
 * Node versions without a native URLPattern need the router's polyfill before
 * suites construct URL patterns directly. Browsers and newer Node keep the
 * native implementation.
 */
import { createRequire } from 'node:module';

if (typeof globalThis.URLPattern !== 'function') {
  const require = createRequire(new URL('../packages/router/package.json', import.meta.url));
  const polyfill = require('urlpattern-polyfill/urlpattern') as { URLPattern: unknown };
  Object.defineProperty(globalThis, 'URLPattern', {
    value: polyfill.URLPattern,
    configurable: true,
    writable: true,
  });
}
