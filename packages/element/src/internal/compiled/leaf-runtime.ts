/**
 * @openelement/element — the GENERATED-LEAF runtime entry (M11-3).
 *
 * The compiled-leaf modules the compiler emits (mount/claim/SSR factories)
 * import their primitives from here instead of from the
 * `internal/compiled/runtime` facade.
 *
 * WHY THIS ENTRY EXISTS. The facade re-exports `serializeToHtml`,
 * `createFreshDom`, `hydrateExistingDom` and their kernels. A generated island
 * chunk that imported the facade therefore pulled the whole generic executor
 * into its chunk — measured at M10-P1: `element-runtime-<hash>.js` was ONE
 * 64-module bundle holding both the generated-element shell and the six
 * executor endpoints (`facade-host`, `runtime-program`,
 * `runtime/{kernel,program-kernel,hydrate,fresh-dom}`), reachable from all
 * eight www islands. The generated lane never calls those endpoints: its shell
 * claims and mounts through `generated-element/shell.ts`, and its leaves only
 * need the primitives re-exported below.
 *
 * SO THIS FILE IS A CLOSED SET, NOT A CONVENIENCE INDEX. Every symbol here must
 * resolve to a leaf-safe module (`values`, `markers`, `claim-invariants`, `claim-markers`,
 * `recipe`, `instance-ledger`, `static-sibling-ranges`, `list-key`,
 * `bindings`, `observability`, `style-link-tags`, `signal/*`). Importing from `program-kernel.ts`
 * — even just to re-export `removeNodes` — would put the executor back in the
 * graph, which is exactly the defect this entry removes. `values.ts`,
 * `markers.ts`, `claim-markers.ts` and `claim-invariants.ts` are the ORIGIN modules for the
 * symbols the facade re-exports through `program-kernel.ts`; import from the
 * origin, never from the re-export.
 */

// Values, escaping and attribute reads (the origin module the facade re-exports
// through program-kernel.ts — importing the kernel would be the defect).
export {
  assertSafeUrlAttribute,
  attributeValueOf,
  classValueOf,
  displayValue,
  removeNodes,
  selectOptionSelected,
  selectOptionValue,
} from './runtime/values.ts';
// Compact production DOM writes: generated client bundles call these instead
// of repeating the same slot/attribute/event boilerplate per island.
export {
  __oe_bindPropWrites,
  assertCursorEnd,
  claimElement,
  claimStaticText,
  claimTextSlot,
  mountTemplate,
  setTextSlot,
  createWhen,
  syncAttr,
  writeAttr,
} from './runtime/dom-write.ts';
export { claimElementNs } from './runtime/dom-write-ns.ts';
export {
  claimTake,
  createStaticElement,
  createTextSlot,
  listen,
  setClass,
} from './runtime/dom-write-optional.ts';
// The escaping pair lives in the shared core (one HTML-escape contract with
// the server serializer); `escapeText` is its text-node half.
export { escapeAttrValue } from '../core/html-escape.ts';
// ADR-0183 D-4: the ONE reactive entry. A generated module creates the root's
// `signal`/`computed` resources in its retained setup factory and its SSR
// producer creates the same resources per render, so the emitted code needs both
// factories from THIS closed entry — importing them from the package root would
// drag the root's side effects (the executor installs) into an island chunk,
// which is the P1 property this entry exists to keep.
export { computed, signal } from '../signal/preact-engine.ts';
export { escapeText } from './escape-text.ts';

// Marker protocol: the wire the SSR and claim paths must agree on.
export {
  MARKERS,
  emitComment,
  entryKeyMarker,
  markerText,
  parseEntryKeyMarker,
  rangeMarker,
  slotAnchorMarker,
  textSlotMarker,
} from './runtime/markers.ts';

// Claim invariants: the static-seed and structural assertions.
export {
  assertElementInHtmlNamespace,
  assertElementInNamespace,
  assertStaticAttributeSeed,
  isExpandedLightRootHost,
  leafClaimMismatch,
  leafRuntimeError,
} from './runtime/claim-invariants.ts';
export { assertTextSlotMarker } from './runtime/claim-markers.ts';
export {
  assertEachAnchor,
  assertEachEndMarker,
  entrySeedMismatch,
  readEntryKeyMarker,
} from './runtime/claim-markers.ts';
export { assertWhenAnchor, assertWhenEndMarker, isWhenEndMarker } from './runtime/claim-markers.ts';
export { assertNestedHostStaticAttributeSeed } from './runtime/nested-host-claims.ts';

// Recipes and their projection ownership.
export { claimRecipe, createRecipe, insertRecipe } from './runtime/recipe.ts';
// Keyed-list minimal-move placement (each blocks): the emitted `__oe_eachSync`
// tail calls this ONE helper instead of an inline backward walk, which
// re-inserted every entry between a distant swap and the list's tail (measured
// 997 of 1000 entries, 1994 insertBefore calls, stationary focus lost). The
// LIS rule leaves the stable chain untouched; a distant swap moves exactly
// the swapped pair.
export { reconcileEachEntries } from './runtime/each-reconcile.ts';
// `nestedHost` (alpha16 nested-expansion slice): the emitted SSR producer
// routes every custom-element (dash) tag through this ONE call, which asks the
// render's host for the nested expansion and falls back to the literal bytes the
// producer would otherwise have pushed. The fallback path is what makes the
// slice additive: an un-admitted tag, or a render with no expander, emits
// exactly today's markup.
export { nestedHost } from './runtime/nested-host.ts';

// The retained-child ledger the LC-2 hooks use: the root pass bracket/commit,
// the ref-site retain/release, and (depth >= 2) the token a retained body joins
// when it retains its own children.
export {
  beginInstancePass,
  endInstancePass,
  joinInstancePass,
} from './runtime/instance-ledger-passes.ts';
export {
  releaseChildInstance,
  releaseUnderStructuralScope,
  retainChildInstance,
} from './runtime/instance-ledger-retention.ts';

// Directory / range ownership.
export {
  claimStaticSiblingRange,
  openStaticSiblingDirectory,
} from './runtime/static-sibling-ranges.ts';

// The canonical marked-style-delivery reader (S1-05): the emitted Strict Claim
// prefix walk consumes the ONE shape rule instead of re-deriving
// `nodeName === "LINK"` + marker inline; the static-sibling directory parser
// reads the same predicate from its owner module (the style-adoption guard
// keeps the link-only predicate).
export { isMarkedStyleDeliveryNode } from './style-link-tags.ts';

// List keys.
export { encodeListKey, tryEncodeListKey } from './runtime/list-key.ts';

// Signal writes and untracked evaluation.
export { bindSignalWrites } from './runtime/bindings.ts';
export { runUntracked } from './runtime/bindings.ts';
// `16b-EB`: the ONE update-phase isolation contract a generated element body
// uses for its refresh/each/event handlers. It is the executor's existing
// `guardUpdate` (report to the supplied sink, never rethrow) — re-exported from
// its origin module, not re-implemented, and NOT imported by any module that
// does not register an `onError` handler.
export { guardUpdate } from './runtime/bindings.ts';
export { scopeSignal } from './runtime/scope-signal.ts';

// `16b-CTX` SERVER half: the per-render owner scope an emitted `__ssr` producer
// builds for one call. It is the SAME engine the client anchor uses
// (`runtime/context.ts` `CompiledContextService.forRender`), re-exported from its
// origin module and imported only by a module that renders a context consumer —
// a module without the intrinsic keeps its bytes and its module graph.
export { createRenderContextScope } from './runtime/context.ts';
