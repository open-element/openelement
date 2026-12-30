/**
 * manifest.ts - CEM manifest and compatibility contract types.
 */

import type {
  CompatibilityClassification,
  CompatibilityTier,
  ComponentLayer,
  HydrationStrategy,
} from './framework.ts';

// --- Manifest descriptors (CEM-compatible) ------------------------

/** One documented attribute of a custom element declaration. */
export interface OpenElementAttribute {
  name: string;
  type?: string;
  default?: string;
  description?: string;
  reflects?: boolean;
  fieldName?: string;
}

/** One documented custom event of a custom element declaration. */
export interface OpenElementEvent {
  name: string;
  type?: string;
  description?: string;
}

/** One documented slot of a custom element declaration. */
export interface OpenElementSlot {
  name: string;
  description?: string;
}

/** One documented CSS part of a custom element declaration. */
export interface OpenElementCssPart {
  name: string;
  description?: string;
}

/**
 * A declaration's utility-compilation requirement and the package-owned style
 * sources that requirement compiles (the declared-compilation contract; see
 * the router's `style-plan` module for the resolution rules).
 *
 * `required` is the mandatory-compilation dependency: the component's
 * presentation cannot be delivered without the compile, so an application that
 * disables the entry (`tailwind: false`) fails the build with a coded
 * diagnostic instead of shipping an unstyled component. Merely offering a theme
 * source is NOT a requirement — leave `required` unset for a source a consumer
 * may adopt on its own.
 *
 * `sources` are package-relative paths (e.g. `./theme.css`) resolved against
 * THIS package, so a consumer never repeats the owner's declaration. They must
 * exist in the installed package (i.e. ship in the tarball).
 *
 * `dialect` names the CLASS LANGUAGE this component's utility tokens are
 * written in, not the engine that compiles them: the declaration stays
 * provider-neutral, and a selected provider that does not implement the
 * dialect fails the build before any compile. Omitted means `tailwind4` — the
 * language every declaration written before this field existed uses.
 */
export interface OpenElementTailwindDeclaration {
  required?: boolean;
  sources?: string[];
  dialect?: 'tailwind4';
}

/** The openElement-specific extension block of a package manifest declaration. */
export interface OpenElementExtensions {
  ssr?: boolean;
  dsd?: boolean;
  layer?: ComponentLayer;
  hydrate?: HydrationStrategy;
  /** Stability marker from the owning package's manifest policy. */
  status?: 'stable' | 'experimental';
  module?: string;
  export?: string;
  tailwind?: OpenElementTailwindDeclaration;
  /**
   * The host root a generated-element declaration was compiled with. Absent for
   * a class declaration (its descriptor owns the root) and for a generated
   * declaration whose sidecar declares none (the descriptor default is light).
   */
  root?: 'light' | 'shadow' | 'closed';
  /**
   * The authored package-relative `.css` specifiers a generated SHADOW host
   * declares, published so a consuming build can emit the sheet and hand its
   * URL to the DSD style-link carrier. Absent when the component declares none;
   * class declarations deliver their sheets through `static styles` instead.
   */
  styles?: readonly string[];
  /**
   * The compiler-emitted SSR host producer's export name
   * (`<Component>__ssrHost`) for a generated declaration whose root is
   * `shadow`.
   *
   * Use the compiler's `ssrHostExport` metadata instead of inferring the name
   * from the component. This lets a consuming build register the package
   * island through the same `__registerSsrIsland` channel as a local island,
   * so SSR emits the declarative shadow DOM template the client can claim.
   *
   * Absent for a class declaration and for a LIGHT-root generated declaration
   * (a light root serializes through the shell-attached `__ssr` static instead,
   * which the entry resolves from the class).
   */
  ssrHostExport?: string;
}

/** One custom element declaration in a package manifest: tag, members and delivery metadata. */
export interface OpenElementDeclaration {
  tagName: string;
  className?: string;
  superclassName?: string;
  /** Public properties without an HTML attribute channel. */
  propertyOnly?: { name: string; type: string; default: string }[];
  attributes?: OpenElementAttribute[];
  events?: OpenElementEvent[];
  slots?: OpenElementSlot[];
  cssParts?: OpenElementCssPart[];
  openElement?: OpenElementExtensions;
  description?: string;
}

/** Package manifest of component declarations (not a Custom Elements Manifest). */
export interface OpenElementPackageManifest {
  schemaVersion: string;
  packageName: string;
  version: string;
  description?: string;
  author?: string;
  license?: string;
  homepage?: string;
  repository?: string;
  declarations: OpenElementDeclaration[];
}

// --- Component package manifest (precompiled ABI v1, ADR-0186) -----
//
// A package that ships PRECOMPILED component recipe modules publishes them on
// the same `./manifest` channel the CE declarations above use: one additional
// named export `componentManifest` that states what the compiled bytes promise
// and how a consumer build must resolve them (ADR-0186 D-2/D-3).
//
// The document is generated by the package build from the compiler's own
// return values (entry names, class candidates) plus its declared styles; it is
// never hand-maintained per component. A consumer host reads it, checks runtime
// range compatibility and witnesses the declared entries in the resolved module
// before any import row is emitted (ADR-0186 D-7; compiler-side validator
// `validateComponentPackage`). Types only plus the two frozen constants:
// nothing here is read by the browser runtime.

/**
 * The `componentManifest` document format version. Consumers of v1 require
 * an exact match.
 */
export const COMPONENT_MANIFEST_SCHEMA_VERSION = 1;

/**
 * The compiled component ABI version is independent of the manifest format.
 * Consumers require an exact match. Changes to phase members, signatures,
 * claim ownership or the content-only invariant require a new ABI version.
 */
export const COMPONENT_ABI_VERSION = 1;

/**
 * ABI v1 exposes exactly three phases — `mount`, `claim` and `ssr`.
 * Exposing `setup` to consumers would require a new ABI version.
 */
export type ComponentManifestPhase = 'mount' | 'claim' | 'ssr';

/** The exact `@openelement/element` package and compile-time version the bytes bind against. */
export interface ComponentManifestRuntime {
  /** The one runtime package name the compiled bytes import; a fork/rename is a mismatch. */
  readonly package: '@openelement/element';
  /**
   * The exact `@openelement/element` version the package was compiled against.
   * Consumers accept an installed version within the derived compatibility range
   * (`runtimeVersionRange(version)`, e.g. `>=1.0.0-beta.3 <1.0.0` for a prerelease
   * compile version); a mismatch fails with `RUNTIME_MISMATCH`.
   */
  readonly version: string;
}

/** One precompiled component: its identity, declared entry and build-time facts. */
export interface ComponentManifestComponent {
  /**
   * The published package specifier that resolves to the compiled module (e.g.
   * `@acme/leaf-kit/leaf`). First half of the frozen identity `<module>#<export>`.
   */
  readonly module: string;
  /** The named function-component export the compiled module ships. Second identity half. */
  readonly export: string;
  /**
   * The frozen entry export the consumer imports, copied from the compiler's
   * return value (`entryName`) by the package build — a consumer must witness it
   * in the resolved module and must never re-derive it from a naming convention.
   */
  readonly entry: string;
  /** The phase members the entry exposes; ABI v1 requires exactly `mount`, `claim`, `ssr`. */
  readonly phases: readonly ComponentManifestPhase[];
  /**
   * Diagnostic label `<package-relative file>#<export>`; consumers may display
   * it and must not parse or import it. Not part of any check.
   */
  readonly source?: string;
  /**
   * Declared sheets the component's static class tokens need, as
   * package-relative `.css` specifiers (e.g. `./styles/leaf.css`) that must
   * ship inside this package's tarball. Absent means no declared sheet.
   */
  readonly styles?: readonly string[];
  /**
   * Build-only static class tokens for the consumer's utility/CSS scan. Data,
   * not behavior; never shipped to the browser as a contract.
   */
  readonly classCandidates?: readonly string[];
}

/**
 * The `componentManifest` named export of a package's `./manifest` module.
 * `schemaVersion` and `abiVersion` are matched exactly by a v1 consumer;
 * unknown fields are ignored (additive evolution only), and a producer must not
 * rely on an unknown field being read.
 */
export interface ComponentManifest {
  /** Format generation of this document; see {@link COMPONENT_MANIFEST_SCHEMA_VERSION}. */
  readonly schemaVersion: typeof COMPONENT_MANIFEST_SCHEMA_VERSION;
  /** Generation of the emitted entry/phase contract; see {@link COMPONENT_ABI_VERSION}. */
  readonly abiVersion: typeof COMPONENT_ABI_VERSION;
  /** Producer identity for diagnostics; must equal the installed `package.json` name. */
  readonly packageName: string;
  /** Producer version for diagnostics; must equal the installed `package.json` version. */
  readonly packageVersion: string;
  /** The runtime package (exact name) and compile-time version the bytes bind against. */
  readonly runtime: ComponentManifestRuntime;
  /** One row per precompiled component; non-empty for a component package. */
  readonly components: readonly ComponentManifestComponent[];
}

// --- Compatibility ------------------------------------------------

export type { CompatibilityClassification, CompatibilityTier };

/** The compatibility classification report for one custom element manifest. */
export interface CemCompatibilityReport {
  totalClassified: number;
  ssrCapableCount: number;
  clientOnlyCount: number;
  rejectedCount: number;
  experimentalDomCount: number;
  classifications: CompatibilityClassification[];
  summary: string;
}
