/**
 * SSR Polyfills for browser-only APIs.
 *
 * Polyfill layering:
 * - Entry code body (this module): CSSStyleSheet — needs `import { StyleSheet } from @openelement/element`
 * - Output banner (build-ssg.ts): HTMLElement + customElements — no import, runs before module evaluation
 *
 * Browser globals are provided for the Node SSR bundle and the dev-server
 * virtual entries; the shipped request-time output never depends on them
 * being absent.
 */

import { SSR_REGISTRY_STUB_MARKER } from '@openelement/protocol/registry-markers';

/**
 * Generates the entry-code polyfill (CSSStyleSheet only).
 *
 * HTMLElement and customElements are in output.banner (build-ssg.ts)
 * because they must execute BEFORE any ESM import is evaluated.
 * CSSStyleSheet lives here because it needs `import { StyleSheet }`.
 *
 * The global is element's cross-realm `StyleSheet` itself — the same
 * in-memory implementation the runtime contract names (`StyleSheetLike`:
 * `replaceSync` + `cssRules`), NOT a second stub. A divergent stub whose
 * `replaceSync` dropped its argument and whose `cssRules` always returned []
 * silently discarded every URL-less author sheet constructed through the
 * global: the SSR serializer reads rules back through `cssRules`, so the
 * sheet vanished from the server-rendered document (alpha15 N-2B). The
 * guard never overwrites a runtime that provides the platform API.
 */
export function generateSsrPolyfillBanner(): string {
  return `\
import { StyleSheet } from '@openelement/element/internal/style-sheet';
if (typeof globalThis.CSSStyleSheet === 'undefined') {
  globalThis.CSSStyleSheet = StyleSheet;
}
`;
}

/**
 * customElements registry stub. Must run before any route module
 * evaluates: route modules call customElements.define() at module top level.
 * At build time this ships as the Rollup output banner (build-ssg.ts); in
 * dev the virtual SSR entry imports it as its first module (plugin.ts), which
 * ESM evaluates before all other imports. Uses Map-backed define()/get();
 * renderToStringByName() looks up components via customElements.get(tagName).
 */
export function generateCustomElementsPolyfill(): string {
  return `\
if (typeof globalThis.customElements === 'undefined') {
  const __openCeRegistry = new Map();
  globalThis.customElements = {
    // #952: marks the SSR stub so define() call sites allow re-definition.
    // The stub persists on globalThis across vite dev module-runner
    // re-evaluations; without the marker, idempotent-define guards keep the
    // FIRST registered class forever and route edits never reach SSR output.
    // Contract: SSR_REGISTRY_STUB_MARKER in ../protocol/registry-markers.ts
    // (#965) is injected here; generated code cannot import it.
    '${SSR_REGISTRY_STUB_MARKER}': true,
    define(name, ctor, _opts) {
      __openCeRegistry.set(name, ctor);
      // HTML Custom Elements spec: reading observedAttributes triggers class
      // finalization for spec-compliant bases (e.g. Lit ReactiveElement).
      if (typeof ctor === 'function') { void ctor.observedAttributes; }
    },
    get(name) { return __openCeRegistry.get(name); },
    whenDefined(name) { return Promise.resolve(__openCeRegistry.get(name)); },
    upgrade(_root) {},
  };
}
`;
}
