/**
 * Node 22 (the supported floor) has no native URLPattern; the router's
 * server boundary installs the polyfill in production, and the test
 * process needs the same global before suites construct URLPatternRouter
 * or a bare URLPattern directly. Browsers and Node 24 keep the native
 * implementation — the initializer never overwrites it.
 */
import '../packages/router/src/internal/router/url-pattern-init.ts';
