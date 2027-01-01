/**
 * The canonical two-tier standard global allowlist consumed by the lexical
 * scope resolver (ADR-0207 §7). Hosts extend Tier 1 through
 * `ResolveModuleOptions.globals`; the browser/DOM tier is compiler-owned and
 * fenced to client-only scopes rather than host-extensible, so SSR safety
 * cannot be widened by a build host.
 *
 * Split from `scope-resolution.ts` so the resolver file stays at its served
 * size; the lists are data tables, not a second semantic model.
 */

/** ECMAScript globals that are universal across every supported runtime. */
const ECMASCRIPT_GLOBALS: readonly string[] = [
  'undefined',
  'NaN',
  'Infinity',
  'globalThis',
  'Object',
  'Function',
  'Boolean',
  'Symbol',
  'Error',
  'AggregateError',
  'EvalError',
  'RangeError',
  'ReferenceError',
  'SyntaxError',
  'TypeError',
  'URIError',
  'Number',
  'BigInt',
  'Math',
  'Date',
  'String',
  'RegExp',
  'Array',
  'Int8Array',
  'Uint8Array',
  'Uint8ClampedArray',
  'Int16Array',
  'Uint16Array',
  'Int32Array',
  'Uint32Array',
  'Float32Array',
  'Float64Array',
  'BigInt64Array',
  'BigUint64Array',
  'Map',
  'Set',
  'WeakMap',
  'WeakSet',
  'WeakRef',
  'FinalizationRegistry',
  'ArrayBuffer',
  'SharedArrayBuffer',
  'DataView',
  'Atomics',
  'JSON',
  'Promise',
  'Reflect',
  'Proxy',
  'Intl',
  'WebAssembly',
  'parseInt',
  'parseFloat',
  'isNaN',
  'isFinite',
  'decodeURI',
  'decodeURIComponent',
  'encodeURI',
  'encodeURIComponent',
  'escape',
  'unescape',
];

/** WinterCG / Web Platform universal globals available in SSR and the browser. */
const WINTERCG_GLOBALS: readonly string[] = [
  'URL',
  'URLSearchParams',
  'TextEncoder',
  'TextDecoder',
  'AbortController',
  'AbortSignal',
  'Headers',
  'Request',
  'Response',
  'FormData',
  'crypto',
  'structuredClone',
  'console',
  'atob',
  'btoa',
  'fetch',
  'ReadableStream',
  'WritableStream',
  'TransformStream',
  'Blob',
  'File',
  'EventTarget',
  'DOMException',
];

/**
 * Tier 1 — universal ECMAScript and WinterCG globals (allowed anywhere: SSR
 * setup, render expressions, computed, handlers, lifecycle). Hosts extend this
 * tier via `ResolveModuleOptions.globals`.
 */
export const BUILTIN_GLOBALS: ReadonlySet<string> = new Set([
  ...ECMASCRIPT_GLOBALS,
  ...WINTERCG_GLOBALS,
]);

/**
 * Tier 2 — browser/DOM globals (ADR-0207 §7). Admitted only inside client-only
 * scopes: JSX event handlers, `effect`, `onConnect`/`onDispose`/`onError`/
 * `onPropertyChange`, `ref` callbacks, and client-only components
 * (`ssr: false` / `hydrate: 'only'`). Referencing one in SSR setup, computed or
 * render expressions fails closed in the scope resolver.
 */
export const BROWSER_DOM_GLOBALS: ReadonlySet<string> = new Set([
  'window',
  'document',
  'navigator',
  'location',
  'history',
  'localStorage',
  'sessionStorage',
  'performance',
  'setTimeout',
  'clearTimeout',
  'setInterval',
  'clearInterval',
  'requestAnimationFrame',
  'cancelAnimationFrame',
  'queueMicrotask',
  'customElements',
  'CustomEvent',
  'Event',
  'HTMLElement',
  'Element',
  'Node',
  'ResizeObserver',
  'IntersectionObserver',
  'MutationObserver',
  'matchMedia',
  'getComputedStyle',
]);
