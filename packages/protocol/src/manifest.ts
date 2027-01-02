/** One documented attribute of a custom element declaration. */
export interface ComponentManifestAttribute {
  name: string;
  type?: string;
  default?: string;
  description?: string;
  reflects?: boolean;
  fieldName?: string;
}

/** One documented member of a custom element declaration. */
export interface ComponentManifestMember {
  name: string;
  kind?: string;
  type?: string;
  description?: string;
  static?: boolean;
  readonly?: boolean;
}

/** One documented event of a custom element declaration. */
export interface ComponentManifestEvent {
  name: string;
  type?: string;
  description?: string;
}

/** One documented slot of a custom element declaration. */
export interface ComponentManifestSlot {
  name: string;
  description?: string;
}

/** One documented CSS part of a custom element declaration. */
export interface ComponentManifestCssPart {
  name: string;
  description?: string;
}

/** One documented CSS custom property of a custom element declaration. */
export interface ComponentManifestCssProperty {
  name: string;
  description?: string;
}

/** Minimal WCCG custom-elements-manifest declaration entry. */
export interface ComponentManifestEntry {
  kind: 'class' | 'function' | 'mixin' | 'variable';
  name: string;
  tagName?: string;
  description?: string;
  customElement?: boolean;
  attributes?: readonly ComponentManifestAttribute[];
  members?: readonly ComponentManifestMember[];
  events?: readonly ComponentManifestEvent[];
  slots?: readonly ComponentManifestSlot[];
  cssParts?: readonly ComponentManifestCssPart[];
  cssProperties?: readonly ComponentManifestCssProperty[];
  [key: string]: unknown;
}

/** Minimal CEM-compatible module declaration list. */
export interface ComponentManifestModule {
  kind: 'javascript-module';
  path: string;
  declarations?: readonly ComponentManifestEntry[];
  exports?: readonly {
    kind: 'js' | 'custom-element-definition' | 'declaration';
    name: string;
    declaration?: { name?: string; module?: string };
    [key: string]: unknown;
  }[];
  [key: string]: unknown;
}

/** Minimal WCCG CEM v2.1.0 manifest subset. */
export interface CustomElementsManifest {
  schemaVersion: string;
  readme?: string;
  modules: readonly ComponentManifestModule[];
  [key: string]: unknown;
}

/** Package-level component manifest subset (own package format). */
export interface ComponentManifest {
  schemaVersion: string;
  name?: string;
  version?: string;
  components?: readonly ComponentManifestEntry[];
  modules?: readonly ComponentManifestModule[];
  [key: string]: unknown;
}
