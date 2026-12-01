/**
 * Generated-leaf runtime symbol table: WHICH primitives the emitted module
 * imports and WHEN.
 *
 * The generated leaf imports its primitives from the CLOSED leaf entry
 * (`@openelement/element/internal/compiled/leaf-runtime`), never from the
 * `internal/compiled/runtime` facade. The facade re-exports the generic
 * executor's three endpoints and their kernels, so importing it put the whole
 * executor in every generated island chunk (measured at M10-P1: one 64-module
 * `element-runtime-<hash>.js` reachable from all eight www islands). The leaf
 * entry re-exports the same symbols from their ORIGIN modules and nothing else;
 * see its module doc for why each import site matters.
 *
 * This table is split from `generate.ts` so the generator file stays at its
 * served size. It is a fact of EMISSION: `RUNTIME_IMPORTS` always ship, and
 * `OPTIONAL_RUNTIME_IMPORTS` register by a body predicate, so a new emission
 * site cannot forget to register the symbol it calls (the symbol is named in
 * the call it emits) and a module that never uses one never pays for it.
 */

/** Compiler-private runtime entry the emitted module imports from. */
// M11-3: the generated leaf imports its primitives from the CLOSED leaf entry,
// never from the `internal/compiled/runtime` facade. The facade re-exports the
// generic executor's three endpoints and their kernels, so importing it put the
// whole executor in every generated island chunk (measured at M10-P1: one
// 64-module `element-runtime-<hash>.js` reachable from all eight www islands).
// The leaf entry re-exports the same symbols from their ORIGIN modules and
// nothing else; see its module doc for why each import site matters.
export const GENERATED_LEAF_RUNTIME_SPECIFIER =
  '@openelement/element/internal/compiled/leaf-runtime';

export const RUNTIME_IMPORTS = [
  'assertSafeUrlAttribute',
  'attributeValueOf',
  'bindSignalWrites',
  'createRecipe',
  'displayValue',
  'insertRecipe',
  'removeNodes',
] as const;

/**
 * Runtime symbols a generated module imports only when it uses them. The
 * predicate reads the emitted body, so a new emission site cannot forget to
 * register its import (the symbol is named in the call it emits).
 */
export const OPTIONAL_RUNTIME_IMPORTS: readonly {
  readonly symbol: string;
  readonly predicate: (body: string, usesClaimRecipe: boolean, usesDirectory: boolean) => boolean;
}[] = [
  { symbol: 'claimRecipe', predicate: (_body, usesClaimRecipe) => usesClaimRecipe },
  { symbol: 'leafClaimMismatch', predicate: (body) => body.includes('leafClaimMismatch(') },
  { symbol: 'leafRuntimeError', predicate: (body) => body.includes('leafRuntimeError(') },
  {
    symbol: 'selectOptionSelected',
    predicate: (body) => body.includes('selectOptionSelected('),
  },
  // The canonical class-value coercion (`string | number | array | record`) the
  // reactive `class` channel writes through on every phase; a module without a
  // class channel keeps its import list and bytes.
  { symbol: 'classValueOf', predicate: (body) => body.includes('classValueOf(') },
  {
    symbol: 'selectOptionValue',
    predicate: (body) => body.includes('selectOptionValue('),
  },
  // alpha16 nested-expansion: the emitted producer routes every custom-element
  // tag through this ONE helper, which asks the render's host to expand it.
  { symbol: 'nestedHost', predicate: (body) => body.includes('nestedHost(') },
  // Keyed-list placement (each blocks): the emitted sync tail names this ONE
  // helper, whose LIS rule leaves the stable chain untouched and moves exactly
  // the displaced entries.
  { symbol: 'reconcileEachEntries', predicate: (body) => body.includes('reconcileEachEntries(') },
  // ADR-0183 D-4: a root-owned binding declared in the retained setup factory
  // (a `signal`/`computed` resource) and the SSR producer's per-render copy are
  // the only emitters of these calls.
  { symbol: 'signal', predicate: (body) => body.includes('= signal((') },
  { symbol: 'computed', predicate: (body) => body.includes('= computed(') },
  {
    symbol: 'assertElementInHtmlNamespace',
    predicate: (body) => body.includes('assertElementInHtmlNamespace('),
  },
  {
    symbol: 'assertElementInNamespace',
    predicate: (body) => body.includes('assertElementInNamespace('),
  },
  {
    symbol: 'assertStaticAttributeSeed',
    predicate: (body) => body.includes('assertStaticAttributeSeed('),
  },
  // alpha16 nested-expansion, claim half: a dash tag's seed is checked through
  // the host-aware assertion (runtime-only child attributes are not the parent's
  // seed), and a childless host's expanded light interior is consumed opaquely
  // instead of walked.
  {
    symbol: 'assertNestedHostStaticAttributeSeed',
    predicate: (body) => body.includes('assertNestedHostStaticAttributeSeed('),
  },
  {
    symbol: 'isExpandedLightRootHost',
    predicate: (body) => body.includes('isExpandedLightRootHost('),
  },
  { symbol: 'emitComment', predicate: (body) => body.includes('emitComment(') },
  { symbol: 'escapeAttrValue', predicate: (body) => body.includes('escapeAttrValue(') },
  { symbol: 'escapeText', predicate: (body) => body.includes('escapeText(') },
  { symbol: 'rangeMarker', predicate: (body) => body.includes('rangeMarker(') },
  { symbol: 'MARKERS', predicate: (body) => body.includes('MARKERS.') },
  { symbol: 'markerText', predicate: (body) => body.includes('markerText(') },
  {
    symbol: 'assertTextSlotMarker',
    predicate: (body) => body.includes('assertTextSlotMarker('),
  },
  {
    symbol: 'textSlotMarker',
    predicate: (body) => body.includes('textSlotMarker('),
  },
  {
    symbol: 'slotAnchorMarker',
    predicate: (body) => body.includes('slotAnchorMarker('),
  },
  {
    symbol: 'assertWhenAnchor',
    predicate: (body) => body.includes('assertWhenAnchor('),
  },
  {
    symbol: 'assertWhenEndMarker',
    predicate: (body) => body.includes('assertWhenEndMarker('),
  },
  {
    symbol: 'isWhenEndMarker',
    predicate: (body) => body.includes('isWhenEndMarker('),
  },
  {
    symbol: 'assertEachAnchor',
    predicate: (body) => body.includes('assertEachAnchor('),
  },
  {
    symbol: 'assertEachEndMarker',
    predicate: (body) => body.includes('assertEachEndMarker('),
  },
  {
    symbol: 'parseEntryKeyMarker',
    predicate: (body) => body.includes('parseEntryKeyMarker('),
  },
  {
    symbol: 'readEntryKeyMarker',
    predicate: (body) => body.includes('readEntryKeyMarker('),
  },
  {
    symbol: 'entrySeedMismatch',
    predicate: (body) => body.includes('entrySeedMismatch('),
  },
  {
    symbol: 'entryKeyMarker',
    predicate: (body) => body.includes('entryKeyMarker('),
  },
  {
    symbol: 'encodeListKey',
    predicate: (body) => body.includes('encodeListKey('),
  },
  {
    symbol: 'tryEncodeListKey',
    predicate: (body) => body.includes('tryEncodeListKey('),
  },
  {
    symbol: 'runUntracked',
    predicate: (body) => body.includes('runUntracked('),
  },
  // `16b-EB`: the update-phase isolation contract. Registered by the same body
  // predicate, so a module without an `onError` handler never imports it.
  {
    symbol: 'guardUpdate',
    predicate: (body) => body.includes('guardUpdate('),
  },
  {
    symbol: 'claimStaticSiblingRange',
    predicate: (_body, _usesClaimRecipe, usesDirectory) => usesDirectory,
  },
  {
    symbol: 'openStaticSiblingDirectory',
    predicate: (_body, _usesClaimRecipe, usesDirectory) => usesDirectory,
  },
  // 16b-LC retained-child depth-1 nested retention: the root pass bracket, the ref-site
  // retain/release and the R1–R6 structural release text name these runtime
  // functions, so the same body predicate registers their imports.
  {
    symbol: 'retainChildInstance',
    predicate: (body) => body.includes('retainChildInstance('),
  },
  {
    symbol: 'releaseChildInstance',
    predicate: (body) => body.includes('releaseChildInstance('),
  },
  {
    symbol: 'releaseUnderStructuralScope',
    predicate: (body) => body.includes('releaseUnderStructuralScope('),
  },
  {
    symbol: 'beginInstancePass',
    predicate: (body) => body.includes('beginInstancePass('),
  },
  {
    symbol: 'endInstancePass',
    predicate: (body) => body.includes('endInstancePass('),
  },
  {
    // 16b-LC depth >= 2: a retained body that retains its own children joins the
    // root attempt's transaction token and never commits.
    symbol: 'joinInstancePass',
    predicate: (body) => body.includes('joinInstancePass('),
  },
  // `16b-CTX` SERVER side: the per-render owner scope a producer creates when it
  // is the module root of the render. Registered by the body predicate like the
  // other optional symbols, so a module that never renders a context consumer
  // does not import it (and keeps its graph and bytes).
  {
    symbol: 'createRenderContextScope',
    predicate: (body) => body.includes('createRenderContextScope('),
  },
];
