/**
 * M09-1a — the compiler-private contract between the generated native element
 * emitter and the landed M09-0/M09-shadow runtime shell.
 *
 * This module carries no behavior: it names the one internal shell specifier
 * the emitted tail imports, the host-supplied site fact that admits an island
 * file to the lane, and the closed set of internal `OEIR_GENERATED_ELEMENT_*`
 * diagnostics. None of these is author syntax, a package export, or part of
 * the public `RuntimeErrorCode` catalogue.
 *
 * Descriptor ABI (owned by the shell; read by the emitted tail):
 *
 * - `tag` (required string) — a hyphenated custom-element name. M09-1a takes it
 *   from the host site fact; the emitter never derives it and never invents a
 *   second source.
 * - `root` (optional `RootMode`) — `light | shadow-open | shadow-closed`. The
 *   shell defaults to `light`; the emitter omits the property when the author
 *   pinned no root. Since D-root-source (2026-11-13) the value is read by the
 *   compiler lane from the authored island sidecar
 *   (`site.ts` `readIslandMetadata`), not supplied on the host site fact: the
 *   host fact carries only the tag, so the root can never go stale between the
 *   host's scan and this transform. The sidecar's `'shadow'` is the DSD
 *   default and maps to `shadow-open`; closed roots have no author spelling
 *   (`D-closed`), so nothing maps to `shadow-closed` yet.
 * - `delegatesFocus` (optional `boolean`) — the native shadow-root focus
 *   delegation fact. The emitter emits it only when the sidecar declares
 *   `delegatesFocus: true`; `true` with a non-shadow root is refused by the
 *   sidecar reader (and again by the emitter), and the emitted
 *   `<Name>__ssrHost` threads it into the DSD template's typed option set so
 *   the parser-adopted root carries `shadowrootdelegatesfocus`.
 * - `properties` (optional array) — the declared primitive property rows the
 *   M09-2b lane emits: exactly the shell's landed `GeneratedElementProperty`
 *   shape (`name`, `attribute`, `type`, `reflect`, `default`). The authoring
 *   source is the island sidecar `properties` table cross-checked against the
 *   root component's typed props parameter; the shell owns observedAttributes,
 *   conversion, reflection and defaults. A module with no declaration emits
 *   `properties: []` exactly as M09-1a did. Array/object/`trustedHtml`
 *   conversion and custom converters are NOT representable here (the shell's
 *   `PROPERTY_TYPES` admits the three primitives only).
 * - `styles` (optional array) — a CLIENT-ONLY island's declared stylesheets, as
 *   the bucket of sheet objects its emitted `.css` imports resolve to
 *   (2026-11-20 client style-adoption slice). Emitted only when the sidecar's
 *   client-only phase (`ssr: false` / `hydrate: 'only'`) and a declared
 *   `styles` list meet; the shell adopts them into the root it created. An SSR
 *   island never carries the row — its marked DSD `<link>` is the delivery.
 * - `createRecipe` (required function) — the leaf's exported
 *   `create<Name>Recipe` factory. The claim stays reachable only through the
 *   returned `recipe.claim`; no leaf symbol is renamed.
 * - `createInstance` (optional function) — the compiler-private call-once
 *   retained setup site (T3 / 16b-LC-1). The leaf emits one module-local
 *   `__oe_rootInstance(owner, host)` factory for the ROOT component when its
 *   local setup snapshots exist; the tail emits
 *   `createInstance: __oe_rootInstance,` exactly when the generator reports
 *   that factory, so the shell creates the element/island-lifetime instance
 *   once and the root mount/claim alias its returned bindings record. A root
 *   with no setup snapshot emits neither and receives an empty bindings record.
 *
 * The emitted tail executes no `customElements.define`; registration remains
 * the router entry's decision and belongs to M09-1b.
 */

import type { ImportClassifier } from '../../semantic-core/scope-resolution.ts';

/**
 * The internal shell specifier the emitted CE module imports.
 *
 * Deliberately NOT a package `exports` subpath in M09-1a: the directory is
 * still excluded from `@openelement/element`'s packed `files` set, and the
 * compiler lane has no production caller. M09-1b deletes the exclusion, adds
 * the export subpath, and points the emitted module at the exported spelling.
 * Source-level M09-1a tests alias this specifier to the workspace source; the
 * unresolved spelling cannot reach a real build because no production host
 * passes a site fact yet.
 */
export const GENERATED_ELEMENT_SHELL_SPECIFIER =
  '@openelement/element/internal/compiled/generated-element/shell';

/**
 * The host-supplied fact that admits one module to the generated-element lane.
 * It is an internal compiler option value, never author syntax: the router
 * derives it from the island path (M09-1b) and the compiler cannot derive it
 * itself because the island transform runs after this compiler plugin.
 *
 * The fact carries the TAG only. The root used to ride here too; D-root-source
 * (2026-11-13) moved it to the compiler lane's own read of the authored
 * sidecar (`site.ts` `readIslandRoot`), so one stale host scan can no longer
 * pin a root that the source no longer declares.
 */
export interface GeneratedElementSite {
  /** The custom-element tag the host's island pipeline will register. */
  readonly tag: string;
  /**
   * The descriptor root the host will create, when the host already knows it
   * (P-1, 2026-11-21). The router resolves this from the island's OWN
   * declaration — the same fact the DSD link list and the shell's `root` come
   * from — so a shadow generated island's statically admitted class tokens can
   * be registered as SHADOW candidates (the component stylesheet) rather than
   * light ones (the document sheet, which a shadow root never sees).
   *
   * Optional and defaulting to the pre-P-1 answer (`light`): a host that does
   * not know the root keeps today's behaviour, and the compiler never infers it
   * from the sidecar here — the host owns the site fact.
   */
  readonly root?: 'light' | 'shadow' | 'closed';
  /**
   * Declared stylesheets the host resolved for this module from EXTERNAL,
   * package-declared facts (A18-04 I3; ADR-0186 D-5), as module-graph
   * specifiers relative to THIS module (the host answers per module, so the
   * specifier names the installed file).
   *
   * The compiler never infers these: a precompiled component package declares
   * its sheets in `componentManifest` metadata the compiler cannot read, so the
   * HOST owns the resolution and this is the one hand-off. They are consumed
   * only for a CLIENT-ONLY SHADOW island: it has no server render and no DSD
   * template, so the shipped style path is a real module-graph import + shell
   * adoption into the shadow root. Every other island shape delivers package
   * sheets through its existing carrier (document link / DSD marked link), so
   * this fact is ignored when it could only duplicate a delivery.
   */
  readonly styles?: readonly string[];
}

/** Host hook for the site fact; returning null keeps the lane inert. */
export type GeneratedElementSiteResolver = (moduleId: string) => GeneratedElementSite | null;

/** The three primitive property types the generated-element shell admits. */
export type GeneratedElementPrimitiveType = 'string' | 'number' | 'boolean';

/**
 * The property-only non-primitive types this lane retains (plan §14): no
 * attribute channel, no JSON wire, no converter. `trustedHtml` is the existing
 * brand; array/object values are caller-owned references.
 */
export type GeneratedElementNonPrimitiveType = 'array' | 'object' | 'trustedHtml';

/** Every property type a descriptor row may declare. */
export type GeneratedElementPlatformPropertyType =
  | GeneratedElementPrimitiveType
  | GeneratedElementNonPrimitiveType;

/**
 * The literal default graph an array/object row may carry: JSON-safe values
 * only (the emitter renders it as a fresh-literal factory; the shell never
 * clones caller writes). `trustedHtml` calls are not part of this graph; a
 * trustedHtml default is the literal HTML string carried separately.
 */
export type GeneratedElementDefaultGraph =
  | string
  | number
  | boolean
  | null
  | readonly GeneratedElementDefaultGraph[]
  | { readonly [key: string]: GeneratedElementDefaultGraph };

/**
 * One resolved property row the emitter writes into the descriptor.
 *
 * This is the compiler-side mirror of the shell's landed
 * `GeneratedElementProperty`: the same five facts, already resolved from the
 * sidecar table and the typed props member (attribute name, primitive type,
 * reflection, declared/zero default). `attribute: null` is a property-only
 * channel; the shell derives observedAttributes from the non-null rows.
 *
 * It is deliberately NOT `GeneratedElementProperty` itself: the compiler lane
 * must not import the browser runtime shell (the emitted module is the only
 * consumer of the shell specifier), so the descriptor ABI stays a structural
 * contract on both sides of the boundary.
 */
export interface GeneratedElementPlatformProperty {
  /** JS property name and the key the generated props record exposes. */
  readonly name: string;
  /** Resolved attribute name, or null for a property-only channel. */
  readonly attribute: string | null;
  readonly type: GeneratedElementPlatformPropertyType;
  /** Reflect property writes back to the attribute. */
  readonly reflect: boolean;
  /** Omit the implicit host zero so a native parameter initializer can run. */
  readonly parameterDefault?: true;
  /**
   * Declared initial value. Primitive rows carry the value; a `trustedHtml`
   * row carries the literal HTML string the shell brands per materialisation;
   * array/object rows carry the generated fresh-literal factory NAME in
   * `defaultFactory` instead (the emitter declares one module-level factory),
   * so the descriptor never holds a mutable module-level default graph.
   */
  readonly default?: string | number | boolean;
  /**
   * Emitted module-level factory for an array/object default. Re-evaluating it
   * builds a deep-fresh literal graph; the shell calls it once per element
   * instance and the SSR resolver once per render.
   */
  readonly defaultFactory?: string;
  /** The literal graph the emitted factory returns (array/object rows). */
  readonly defaultGraph?: GeneratedElementDefaultGraph;
}

/**
 * The internal diagnostic codes this lane can raise. They follow the shell's
 * `OEIR_*` convention and are deliberately absent from the public error
 * catalogue and the interface snapshot.
 */
export const GENERATED_ELEMENT_DIAGNOSTIC = {
  /** A site module default-exports a function that is not an admitted component. */
  NOT_A_COMPONENT: 'OEIR_GENERATED_ELEMENT_NOT_A_COMPONENT',
  /** The root component takes a props parameter; M09-1a cannot declare attributes. */
  UNDECLARED_PROPS: 'OEIR_GENERATED_ELEMENT_UNDECLARED_PROPS',
  /** The generated body reads `host.bindings[*]` and no binding source exists. */
  UNBOUND_BINDING: 'OEIR_GENERATED_ELEMENT_UNBOUND_BINDING',
  /** A fixed CE-tail identifier already occurs in the leaf text. */
  NAME_COLLISION: 'OEIR_GENERATED_ELEMENT_NAME_COLLISION',
  /** The host admitted the module but the island sidecar is absent. */
  MISSING_SITE_MARKER: 'OEIR_GENERATED_ELEMENT_MISSING_SITE_MARKER',
  /**
   * The sidecar's `root` cannot be read as one of `'light' | 'shadow'`
   * (a dynamic value, another literal, a duplicate key, or a config object
   * whose key set is not static). The router scanner's `ISLAND_METADATA_ERROR`
   * remains the author-facing authority; this code is the lane's own
   * fail-closed verdict inside the compiler.
   */
  ROOT_INVALID: 'OEIR_GENERATED_ELEMENT_ROOT_INVALID',
  /**
   * The sidecar's `delegatesFocus` cannot be read as one boolean literal (a
   * dynamic value, a duplicate key, or a config object whose key set is not
   * static). Like `ROOT_INVALID`, this is the lane's fail-closed verdict; the
   * router scanner's `ISLAND_METADATA_ERROR` remains the author-facing
   * authority and the two readers are held together by the seam drift guard.
   */
  DELEGATES_FOCUS_INVALID: 'OEIR_GENERATED_ELEMENT_DELEGATES_FOCUS_INVALID',
  /**
   * The sidecar declares `delegatesFocus: true` without `root: 'shadow'`. A
   * light root has no shadow boundary to delegate focus through; the shell's
   * descriptor validation refuses the pair too, so the lane refuses before a
   * module exists instead of shipping a class that throws on evaluation.
   */
  DELEGATES_FOCUS_WITHOUT_SHADOW: 'OEIR_GENERATED_ELEMENT_DELEGATES_FOCUS_WITHOUT_SHADOW',
  /**
   * The root component's props parameter cannot be read as a typed primitive
   * member list: no annotation, a destructured/rest parameter, an imported or
   * generic type, a non-property member, an optional member or a non-primitive
   * member type. The generated element's props record is a fixed
   * string/number/boolean table; anything it cannot express fails closed
   * instead of being silently dropped from the attribute channel.
   */
  PROPS_TYPE_UNSUPPORTED: 'OEIR_GENERATED_ELEMENT_PROPS_TYPE_UNSUPPORTED',
  /**
   * The sidecar `properties` table and the typed props member list disagree
   * (a declared key with no typed member or a typed member with no entry, or a
   * declaration without a props parameter). The two declarations are
   * cross-checked, never inferred one from the other.
   */
  PROPERTY_MISMATCH: 'OEIR_GENERATED_ELEMENT_PROPERTY_MISMATCH',
  /**
   * One sidecar property entry is not representable: an unknown option, a
   * non-literal default, an unsafe attribute name, a duplicate attribute, a
   * reflected property with no attribute channel, a reserved lifecycle name, or
   * a default whose literal type does not match the typed member.
   */
  PROPERTY_INVALID: 'OEIR_GENERATED_ELEMENT_PROPERTY_INVALID',
  /** The sidecar's `formAssociated` is not one boolean literal. */
  FORM_ASSOCIATED_INVALID: 'OEIR_GENERATED_ELEMENT_FORM_ASSOCIATED_INVALID',
  /**
   * The sidecar's `tag` is not one static string literal, or it is not a valid
   * custom-element name. The lane refuses rather than admitting a module whose
   * identity it cannot prove: the tag is the one host fact the compiler cannot
   * derive, so a dynamic or malformed spelling would either admit the wrong
   * module or register a name the platform rejects.
   */
  TAG_INVALID: 'OEIR_GENERATED_ELEMENT_TAG_INVALID',
  /**
   * The form-associated declaration cannot be mapped to the bounded mechanics:
   * no declared string `value` property, a non-boolean `required`/`disabled`,
   * or a reflected `disabled` row (the fieldset state must stay reversible).
   */
  FORM_VALUE_UNSUPPORTED: 'OEIR_GENERATED_ELEMENT_FORM_VALUE_UNSUPPORTED',
  /**
   * The sidecar's `ssr` cannot be read as one boolean literal (a dynamic value
   * or a duplicate key). Only the EXPLICIT literal `false` is the client-only
   * fact; `true` and an absent key are the same case, so a value this reader
   * cannot prove must refuse instead of guessing the delivery phase.
   */
  SSR_INVALID: 'OEIR_GENERATED_ELEMENT_SSR_INVALID',
  /**
   * A client-only island declares `styles`, but no static `.css` specifier
   * reached the emitter. A client-only island has no DSD template to carry the
   * marked `<link>`, so the sheet can only arrive through a real module-graph
   * import; emitting the descriptor without one would render unstyled. This is
   * the build-time half of the shim #24 failure closure, kept by the client
   * style slice.
   */
  CLIENT_STYLES_UNWIRED: 'OEIR_GENERATED_ELEMENT_CLIENT_STYLES_UNWIRED',
  /** The appended tail did not parse (an emitter invariant, not author input). */
  INVALID_ARTIFACT: 'OEIR_GENERATED_ELEMENT_INVALID_ARTIFACT',
  /**
   * ADR-0185 D-2/D-6: a JSX tag resolved to a static import, but the host
   * resolver did not answer the authored specifier with a module this build
   * compiles. The lane refuses at the authored tag instead of emitting an import
   * the graph cannot honour (a missing entry would only surface as a bundler
   * "missing export", and the failure would not name the authored location).
   */
  COMPONENT_MODULE_UNRESOLVED: 'OEIR_GENERATED_ELEMENT_COMPONENT_MODULE_UNRESOLVED',
  /**
   * ADR-0185 D-6: the resolved module does not admit the imported NAME as a
   * cross-module function component (a const, a class, a helper, or a component
   * shape the recipe lane refused). Refused at the authored tag, never left to
   * a bundler missing-export.
   */
  COMPONENT_EXPORT_REFUSED: 'OEIR_GENERATED_ELEMENT_COMPONENT_EXPORT_REFUSED',
  /**
   * ADR-0185 D-1/D-6: the import form cannot supply a `(module, export)`
   * identity — a default import is the module's role slot, a namespace member
   * has no static local binding, and a re-export's defining module is a PR3
   * concern. The slice admits static named imports only.
   */
  COMPONENT_IMPORT_FORM: 'OEIR_GENERATED_ELEMENT_COMPONENT_IMPORT_FORM',
  /**
   * ADR-0185 D-2/D-6: one module was admitted in two composition roles — a
   * resolved target that the host also compiled as an island (it would export a
   * CE class, not a recipe entry), or a module resolving to itself. Composition
   * roles are exclusive; the lane refuses instead of shipping an import whose
   * target cannot be honoured.
   */
  MODULE_ROLE_CONFLICT: 'OEIR_GENERATED_ELEMENT_MODULE_ROLE_CONFLICT',
  /**
   * ADR-0185 D-2: a module the host marked as a recipe module failed recipe
   * admission — no admitted named function-component export, or a component
   * shape outside the B2 static leaf grammar (own signal/computed/local/ref/
   * context resource, lifecycle hook, JSX children projection, condition, list,
   * reusable JSX value or nested component reference).
   */
  RECIPE_COMPONENT_UNSUPPORTED: 'OEIR_GENERATED_ELEMENT_RECIPE_COMPONENT_UNSUPPORTED',
  /**
   * A18-06 increment B: a cross-module recipe child may own per-projection
   * reactive state (`signal`/`computed`) and setup snapshots (`local`), but the
   * server renderer and the claim both evaluate the same initializer, so an
   * initializer whose value the server cannot reproduce (a wall-clock or RNG
   * read) would make the claimed state disagree with the rendered bytes. The
   * lane refuses it at the child's authored export instead of shipping a child
   * whose SSR value and claimed value are different values with no diagnostic.
   */
  RECIPE_COMPONENT_NONDETERMINISTIC: 'OEIR_GENERATED_ELEMENT_RECIPE_COMPONENT_NONDETERMINISTIC',
  /**
   * ADR-0185 D-2: the named export the host admitted is not a function component
   * of the module (an `export function` whose body returns JSX), so no frozen
   * entry can name it.
   */
  RECIPE_EXPORT_MISSING: 'OEIR_GENERATED_ELEMENT_RECIPE_EXPORT_MISSING',
  /**
   * ADR-0185 D-6: the host's import-graph scan found a cycle among the recipe
   * modules this build composes (A imports a component of B, B imports one of
   * A). The refusal is reported at the authored `import` declaration of the
   * consumer-side edge this module contributes to the cycle; a cycle would
   * recurse forever at render time, and the generated recipe modules are
   * content-only leaves with no runtime recursion guard.
   */
  COMPONENT_MODULE_CYCLE: 'OEIR_GENERATED_ELEMENT_COMPONENT_MODULE_CYCLE',
} as const;

/**
 * ADR-0185 D-2: the compiler-private frozen entry a recipe module exports for
 * one admitted component. ONE name, one identity, one module instance.
 *
 * The parent imports exactly the entries its JSX references; the entry names the
 * SAME phase functions a module-local reference calls. The entry is a compiler
 * artifact, not a public API and not a frozen ABI (PR3 owns the freeze): the
 * prefix is compiler-private, so an authored export cannot collide with it.
 */
export const GENERATED_RECIPE_ENTRY_PREFIX = '__oe_component_';

/** The frozen entry name for one admitted named export. */
export function recipeEntryName(exportName: string): string {
  return `${GENERATED_RECIPE_ENTRY_PREFIX}${exportName}`;
}

/**
 * ADR-0185 D-1: the host-supplied fact that resolves one authored specifier to a
 * recipe module in THIS build. `moduleId` is the host's stable (project-relative
 * POSIX) module id — the identity anchor, never the authored specifier — and
 * `components` lists the named function-component exports the recipe lane
 * admitted for it. The compiler never reads the filesystem and never guesses
 * that a file is a recipe module; a missing/refusing fact fails closed at the
 * authored tag.
 */
export interface GeneratedComponentModuleFact {
  /** Stable project-relative module id (the dedupe identity anchor). */
  readonly moduleId: string;
  /** Named function-component exports admitted by the recipe lane. */
  readonly components: readonly string[];
  /**
   * ADR-0186 D-3: the DECLARED entry export name for each admitted component
   * (authored export name → the frozen entry the module actually exports),
   * when the host read it from a package's `componentManifest`. A
   * precompiled package declares its own entry names, so the consumer must
   * import the declared one and must never re-derive it from a naming
   * convention; the map is therefore authoritative for every key it carries.
   * Omitted for the in-build recipe lane, whose host is the compiler's own
   * emitter — there the convention derivation ({@link recipeEntryName}) IS
   * the declared name, so answering without the map keeps every existing
   * host's bytes identical.
   */
  readonly entries?: Readonly<Record<string, string>>;
  /**
   * True when the host ALSO admitted this module as a generated element island.
   * Composition roles are exclusive (ADR-0185 D-2): the island module exports a
   * CE class/default export, not recipe entries, so the lane refuses the pair.
   */
  readonly island?: boolean;
  /**
   * The admitted exports that project `props.children`. The children channel is
   * a caller-owned mount recipe (A18-06): a reference that passes no JSX
   * children to such a child has no recipe to insert, which the parent can only
   * refuse at the authored tag if the host states the fact. Omitted means "no
   * admitted export projects children" (every pre-children host answer).
   */
  readonly children?: readonly string[];
}

/** Host hook resolving a component specifier; null/undefined keeps it refused. */
export type GeneratedComponentModuleResolver = (
  specifier: string,
  importerModuleId: string,
) => GeneratedComponentModuleFact | null | undefined;

/**
 * ADR-0185 D-5: the descriptor root kind of one importing root. A recipe
 * module's static class tokens belong to the sheet scope of EACH root kind that
 * imports it (a shadow root reads the component sheet, a light root the
 * document sheet), so the host states the importing roots' kinds as a fact.
 */
export type GeneratedRecipeRootKind = 'light' | 'shadow';

/**
 * ADR-0185 D-6: the host graph scan's cycle fact for ONE module. `specifier` and
 * `imported` identify the authored import declaration this module contributes to
 * the cycle (the lane locates it in its own parsed source); `chain` is the
 * cycle's stable module ids in order, for the message only.
 */
export interface GeneratedRecipeCycleFact {
  readonly specifier: string;
  readonly imported: string;
  readonly chain: readonly string[];
}

/**
 * ADR-0185 D-2: the host fact that admits one module to the RECIPE lane. The
 * lane compiles the module to a content-only leaf plus one frozen entry per
 * admitted component — no shell import, no descriptor, no default export and no
 * `customElements.define` — so the parent's static import can call its phases.
 *
 * `components` restricts admission to the host's list (the components this build
 * will reference); omitted means "every exported named function component".
 * `consumers`/`cycle` are host GRAPH facts (B4): they describe how this module
 * is reached, not what it contains.
 */
export interface GeneratedRecipeModuleAdmission {
  readonly components?: readonly string[] | null;
  /**
   * The admitted exports that project `props.children` (A18-06). The host
   * derives this from the same compiler analysis it uses to admit the module
   * (`analyzeGeneratedComponentModule`), and re-answers it through
   * {@link GeneratedComponentModuleFact.children} so a parent can fail closed on
   * a children-projecting child that the reference passes no children.
   */
  readonly children?: readonly string[] | null;
  /**
   * The descriptor root kinds of the roots whose import closure reaches this
   * module. The plugin registers the module's class tokens once per kind (D-5);
   * omitted/empty means the host stated no consumer, so no candidates are
   * registered.
   */
  readonly consumers?: readonly GeneratedRecipeRootKind[] | null;
  /**
   * Set when this module's outgoing component import is part of a recipe cycle
   * (D-6 row 5). The lane refuses at the authored import before any admission
   * or emission, so a cyclic graph never ships.
   */
  readonly cycle?: GeneratedRecipeCycleFact | null;
}

/**
 * The function lane's import classifier: the canonical core factories the
 * function grammar knows. The class lane's `CORE_VOCABULARY` has no `signal`
 * entry, and the function frontend had no production caller before this lane
 * (R12), so an omitted classifier would turn known factories into incidental
 * refusals. Only the two factory names the function grammar admits are named;
 * every other import stays host-classified by the caller.
 */
/**
 * The two specifiers that name the same factory/intrinsic symbols. The
 * tree-shakeable `/lifecycle` subpath re-exports the identical functions, so it
 * classifies identically — a consumer imported from either spelling is a real
 * signal, and the tracked-slot dependency rule must not depend on which one the
 * author happened to use.
 */
const FACTORY_SPECIFIERS: ReadonlySet<string> = new Set([
  '@openelement/element',
  '@openelement/element/lifecycle',
]);

export const GENERATED_ELEMENT_IMPORT_CLASSIFIER: ImportClassifier = {
  classifySymbol: (specifier, importedName) => {
    if (!FACTORY_SPECIFIERS.has(specifier)) return undefined;
    if (importedName === 'signal' || importedName === 'computed') return 'factory';
    // `16b-CTX`: `useContext(token)` PRODUCES a signal (one persistent
    // consumer-local signal the compiler builds), so a tracked slot reading
    // `consumer.value` is a real reactive dependency. Classifying it as a
    // factory whose result is a signal is what makes that dependency rule the
    // lane's existing one instead of a new ValueKind.
    if (importedName === 'useContext') return 'factory';
    return 'value';
  },
  classifyValue: (specifier, importedName) => {
    // A module import that is not one of the lane's factory specifiers is an
    // ORDINARY value: a function, a constant, a locale table. It carries no
    // reactive source, so a TRACKED slot reading it needs no subscription and
    // cannot go stale — which is why the value kind is `plain` rather than
    // left unclassified. Without this the lane refused any derived value that
    // read a shared module helper (`OEC9043 [OEIR_UNCLASSIFIED_BINDING]`),
    // which is the shape every site module with shared chrome copy has.
    if (importedName === null) return undefined;
    if (FACTORY_SPECIFIERS.has(specifier)) return undefined;
    return 'plain';
  },
  classifyCall: (specifier, importedName) => {
    if (!FACTORY_SPECIFIERS.has(specifier)) return undefined;
    if (importedName === 'signal') return { call: 'signal' };
    if (importedName === 'computed') return { call: 'computed' };
    if (importedName === 'useContext') return { call: 'signal' };
    return undefined;
  },
};
