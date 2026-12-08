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

const RUNTIME_IMPORTS = [
  'assertSafeUrlAttribute',
  'attributeValueOf',
  'bindSignalWrites',
  'createRecipe',
  'displayValue',
  'insertRecipe',
  'removeNodes',
] as const;

type OptionalRuntimeImport =
  | 'MARKERS'
  | 'assertEachAnchor'
  | 'assertEachEndMarker'
  | 'assertElementInHtmlNamespace'
  | 'assertElementInNamespace'
  | 'assertNestedHostStaticAttributeSeed'
  | 'assertStaticAttributeSeed'
  | 'assertTextSlotMarker'
  | 'assertWhenAnchor'
  | 'assertWhenEndMarker'
  | 'beginInstancePass'
  | 'claimRecipe'
  | 'claimStaticSiblingRange'
  | 'classValueOf'
  | 'computed'
  | 'createRenderContextScope'
  | 'emitComment'
  | 'encodeListKey'
  | 'endInstancePass'
  | 'entryKeyMarker'
  | 'entrySeedMismatch'
  | 'escapeAttrValue'
  | 'escapeText'
  | 'guardUpdate'
  | 'isExpandedLightRootHost'
  | 'isMarkedStyleLinkNode'
  | 'isWhenEndMarker'
  | 'joinInstancePass'
  | 'leafClaimMismatch'
  | 'leafRuntimeError'
  | 'markerText'
  | 'nestedHost'
  | 'openStaticSiblingDirectory'
  | 'parseEntryKeyMarker'
  | 'rangeMarker'
  | 'readEntryKeyMarker'
  | 'reconcileEachEntries'
  | 'releaseChildInstance'
  | 'releaseUnderStructuralScope'
  | 'retainChildInstance'
  | 'runUntracked'
  | 'selectOptionSelected'
  | 'selectOptionValue'
  | 'signal'
  | 'slotAnchorMarker'
  | 'textSlotMarker'
  | 'tryEncodeListKey';

/** Shared by the module's emitters. Only generated call sites register helpers. */
export class EmissionHelpers {
  private readonly optional = new Set<OptionalRuntimeImport>();
  needsListMatching = false;
  needsPropWriteBinding = false;
  needsSpreadProps = false;

  use(name: OptionalRuntimeImport): string {
    this.optional.add(name);
    return name;
  }

  /** Commit the imports of an SSR attempt that produced code. */
  mergeRuntime(emitted: EmissionHelpers): void {
    for (const name of emitted.optional) this.optional.add(name);
  }

  runtimeImports(): readonly string[] {
    if (this.optional.size === 0) return RUNTIME_IMPORTS;
    return [...RUNTIME_IMPORTS, ...this.optional].sort();
  }
}
