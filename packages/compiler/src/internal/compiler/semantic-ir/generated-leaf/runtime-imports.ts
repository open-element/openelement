import type {
  FunctionModelComponent,
  FunctionModelList,
} from '../../semantic-core/function-model.ts';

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
  'attributeValueOf',
  'bindSignalWrites',
  'createRecipe',
  'displayValue',
  'insertRecipe',
  'removeNodes',
] as const;

type OptionalRuntimeImport =
  | '__oe_bindPropWrites'
  | 'MARKERS'
  | 'assertCursorEnd'
  | 'assertEachAnchor'
  | 'assertEachEndMarker'
  | 'assertElementInHtmlNamespace'
  | 'assertElementInNamespace'
  | 'assertNestedHostStaticAttributeSeed'
  | 'assertSafeUrlAttribute'
  | 'assertStaticAttributeSeed'
  | 'assertTextSlotMarker'
  | 'assertWhenAnchor'
  | 'assertWhenEndMarker'
  | 'beginInstancePass'
  | 'claimElement'
  | 'claimElementNs'
  | 'claimRecipe'
  | 'claimStaticSiblingRange'
  | 'claimStaticText'
  | 'claimTake'
  | 'claimTextSlot'
  | 'classValueOf'
  | 'computed'
  | 'createRenderContextScope'
  | 'createStaticElement'
  | 'createWhen'
  | 'createTextSlot'
  | 'emitComment'
  | 'encodeListKey'
  | 'endInstancePass'
  | 'entryKeyMarker'
  | 'entrySeedMismatch'
  | 'escapeAttrValue'
  | 'escapeText'
  | 'guardUpdate'
  | 'isExpandedLightRootHost'
  | 'isMarkedStyleDeliveryNode'
  | 'isWhenEndMarker'
  | 'joinInstancePass'
  | 'leafClaimMismatch'
  | 'listen'
  | 'leafRuntimeError'
  | 'markerText'
  | 'mountTemplate'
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
  | 'scopeSignal'
  | 'selectOptionValue'
  | 'setClass'
  | 'setTextSlot'
  | 'signal'
  | 'syncAttr'
  | 'slotAnchorMarker'
  | 'textSlotMarker'
  | 'tryEncodeListKey'
  | 'writeAttr';

type RuntimeImport = (typeof RUNTIME_IMPORTS)[number] | OptionalRuntimeImport;
// Browser and language globals read inside the emitted phase bodies. The
// runtime helpers are checked separately using the actual generated imports.
export const GENERATED_BODY_GLOBALS = [
  'Boolean',
  'document',
  'Error',
  'Object',
  'Set',
  'String',
  'undefined',
] as const;

// The list input check also constructs a TypeError. It is not a reserved setup name.
type BodyGlobal = (typeof GENERATED_BODY_GLOBALS)[number] | 'TypeError';

/** Shared by the module's emitters. Only generated call sites register helpers. */
export class EmissionHelpers {
  private readonly imports = new Set<RuntimeImport>(RUNTIME_IMPORTS);
  readonly captures?: ReadonlyMap<string, 'import' | 'local'>;
  private shadows?: Set<string>;
  private globals?: Set<BodyGlobal>;
  private aliases?: Set<RuntimeImport | BodyGlobal>;
  needsListMatching = false;
  needsEntryAttribute = false;
  needsPropWriteBinding = false;
  needsSpreadProps = false;
  needsBindingRequire = false;

  constructor(captures?: EmissionHelpers['captures']) {
    this.captures = captures;
  }

  // A local can hide helpers in nested builders too. Subsequent generated
  // sites in the module can reuse the same private alias.
  registerBinding(name: string): void {
    (this.shadows ??= new Set()).add(name);
  }

  registerComponent(component: FunctionModelComponent): void {
    if (component.propsParam !== null) this.registerBinding(component.propsParam);
    if (component.propsPattern) {
      for (const binding of component.propsPattern.bindings) this.registerBinding(binding.name);
    }
    for (const resource of component.resources) this.registerBinding(resource.name);
  }

  registerEntry(node: FunctionModelList): void {
    this.registerBinding(node.parameter);
    if (node.indexParameter !== undefined) this.registerBinding(node.indexParameter);
    if (node.locals) for (const local of node.locals) this.registerBinding(local.binding.name);
  }

  use(name: RuntimeImport): string {
    this.imports.add(name);
    return this.reference(name);
  }

  global(name: BodyGlobal): string {
    const reference = this.reference(name);
    if (this.captures?.get(name) === 'import' && (name !== 'undefined' || reference === name)) {
      (this.globals ??= new Set()).add(name);
    }
    return reference;
  }

  /** In addition to phase bodies, the module-level helpers and recipe factory
   * read globals directly. Only include helpers emitted in this module. */
  importConflicts(requiresPropsChanged: boolean): string[] {
    const names: string[] = [...(this.globals ?? [])];
    if (this.needsListMatching) names.push('Map', 'undefined');
    if (this.needsPropWriteBinding) names.push('undefined');
    if (this.needsSpreadProps) names.push('Proxy', 'Reflect');
    if (requiresPropsChanged) names.push('undefined', 'Error');
    return names;
  }

  private reference(name: RuntimeImport | BodyGlobal): string {
    if (!this.shadows?.has(name) && this.captures?.get(name) !== 'local') return name;
    if (name === 'undefined') return 'void 0';
    (this.aliases ??= new Set()).add(name);
    return name === 'document' ? '__oe_readDocument()' : `__oe_runtime_${name}`;
  }

  appendAliases(header: string[]): void {
    // Keep the DOM lookup at the creation site. SSR can load the same module
    // without a document, and separate mounts can use different documents.
    if (this.aliases === undefined) return;
    for (const name of this.aliases) {
      header.push(
        name === 'document'
          ? 'function __oe_readDocument() { return document; }'
          : `const __oe_runtime_${name} = ${name};`,
      );
    }
  }

  /** Commit the imports of an SSR attempt that produced code. */
  mergeRuntime(emitted: EmissionHelpers): void {
    this.needsBindingRequire ||= emitted.needsBindingRequire;
    for (const name of emitted.imports) this.imports.add(name);
    if (emitted.globals !== undefined) {
      for (const name of emitted.globals) (this.globals ??= new Set()).add(name);
    }
    if (emitted.aliases !== undefined) {
      for (const name of emitted.aliases) (this.aliases ??= new Set()).add(name);
    }
  }

  runtimeImports(): readonly string[] {
    if (this.imports.size === RUNTIME_IMPORTS.length) return RUNTIME_IMPORTS;
    return [...this.imports].sort();
  }
}
