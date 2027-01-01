/**
 * The producer-side diagnostic family of the component-package build
 * entry (`@openelement/compiler/package`).
 *
 * The consumer side already has one frozen family (`COMPONENT_ABI_DIAGNOSTIC`,
 * `OEIR_COMPONENT_PACKAGE_*` in `component-package.ts`): a package that ships
 * wrong metadata fails closed at the consumer's build. The producer's failures
 * are a different owner and a different moment: they say why a library cannot
 * be STAGED as a publishable package at all (bad source manifest, undeclared
 * runtime import, a stylesheet that escapes `src/`, a declaration emit error,
 * an output that the shipped consumer validator would reject).
 *
 * These are host-owned build codes in the `OE_` namespace (the same shape the
 * router's `PackageComponentErrorCode` uses), deliberately separate from the
 * compiler's authored `OEIR_`/`OEC` codes. A compiler refusal inside one module
 * (`OEIR_...`) is NOT wrapped by this family: it reaches the caller unchanged,
 * with its authored span, because the producer never re-diagnoses what the
 * compiler already refused.
 */

/**
 * The component-package producer diagnostics. Matched by token; messages may
 * improve within the generation.
 */
export const COMPONENT_PACKAGE_BUILD_DIAGNOSTIC = {
  /** The source `package.json` cannot name a v1 component-package build input: missing name/version/`type: module`/`exports`, a non-string or non-`.tsx` component target, a target outside `src/` or not `<subpath>`-stemmed, or no component modules at all. */
  SOURCE_MANIFEST_INVALID: 'OE_COMPONENT_PACKAGE_BUILD_SOURCE_MANIFEST_INVALID',
  /** An authored component module could not be read from disk. */
  MODULE_UNREADABLE: 'OE_COMPONENT_PACKAGE_BUILD_MODULE_UNREADABLE',
  /** A discovered module is not a module this producer can compile: the compiler's own component-module analysis refused it (non-JSX source, parse errors, no exported function components) or the recipe lane returned no module. */
  MODULE_REFUSED: 'OE_COMPONENT_PACKAGE_BUILD_MODULE_REFUSED',
  /** The `@openelement/element` runtime the bytes compile against is not installed from the library root. */
  RUNTIME_UNRESOLVED: 'OE_COMPONENT_PACKAGE_BUILD_RUNTIME_UNRESOLVED',
  /** A component module carries a relative VALUE import; v1 packages are self-contained leaves (type-only relative imports are supported). */
  RUNTIME_IMPORT_UNSUPPORTED: 'OE_COMPONENT_PACKAGE_BUILD_RUNTIME_IMPORT_UNSUPPORTED',
  /** A component module imports a bare package that the source `package.json` does not declare and that is not a managed peer (`@openelement/element`). */
  DEPENDENCY_UNDECLARED: 'OE_COMPONENT_PACKAGE_BUILD_DEPENDENCY_UNDECLARED',
  /** A stylesheet import, resource reference or generated CSS export is invalid. */
  STYLE_INVALID: 'OE_COMPONENT_PACKAGE_BUILD_STYLE_INVALID',
  /** The declaration program reports diagnostics or the declaration emit failed. */
  DECLARATION_FAILED: 'OE_COMPONENT_PACKAGE_BUILD_DECLARATION_FAILED',
  /** A shipped `.d.ts` carries a relative import whose target does not ship in `dist/`. */
  DECLARATION_CLOSURE: 'OE_COMPONENT_PACKAGE_BUILD_DECLARATION_CLOSURE',
  /** The shipped consumer validator (`readComponentManifest`/`validateComponentPackage`) rejects the producer's own document or entry witness. */
  MANIFEST_REJECTED: 'OE_COMPONENT_PACKAGE_BUILD_MANIFEST_REJECTED',
  /** The staged tree violates the publish guards: raw `.ts`/`.tsx`, a missing declared file, an `exports`/`files` disagreement, or a generated machine path/backslash. */
  STAGING_INVALID: 'OE_COMPONENT_PACKAGE_BUILD_STAGING_INVALID',
  /** The staging directory could not be published atomically (its rename into place failed). */
  OUTPUT_EXISTS: 'OE_COMPONENT_PACKAGE_BUILD_OUTPUT_EXISTS',
  /**
   * A live component module published by a component package omitted the
   * explicit public `tag` in its Layer-2 `defineElement(Component, { tag })`
   * declaration. Package tags are the external Web Component contract and
   * must be authored rather than derived from a module path.
   */
  TAG_REQUIRED: 'OE_COMPONENT_PACKAGE_BUILD_TAG_REQUIRED',
} as const;

/** One token of {@link COMPONENT_PACKAGE_BUILD_DIAGNOSTIC}. */
export type ComponentPackageBuildDiagnosticCode =
  (typeof COMPONENT_PACKAGE_BUILD_DIAGNOSTIC)[keyof typeof COMPONENT_PACKAGE_BUILD_DIAGNOSTIC];

/** The error carrier of the producer: one coded, fail-closed diagnostic. */
export class ComponentPackageBuildError extends Error {
  /** The stable producer code; see {@link COMPONENT_PACKAGE_BUILD_DIAGNOSTIC}. */
  readonly code: ComponentPackageBuildDiagnosticCode;
  /** The package-relative file the failure names, when one exists. */
  readonly file: string | undefined;
  /** Structured source location for authored failures, when one exists. */
  readonly loc:
    | { readonly file: string; readonly line: number; readonly column: number }
    | undefined;
  /** The why behind an authored failure, when separated from the fix. */
  readonly reason: string | undefined;
  /** The actionable fix for an authored failure, when one exists. */
  readonly fix: string | undefined;
  /** The structured `openelement.diagnostics/1` entry for machine consumers. */
  readonly diagnostics: readonly {
    readonly code: string;
    readonly severity: 'error';
    readonly message: string;
    readonly loc: { readonly file: string; readonly line: number; readonly column: number };
    readonly reason: string;
    readonly fix: string;
  }[];

  constructor(
    code: ComponentPackageBuildDiagnosticCode,
    message: string,
    options: {
      readonly file?: string;
      readonly cause?: unknown;
      readonly loc?: { readonly file: string; readonly line: number; readonly column: number };
      readonly reason?: string;
      readonly fix?: string;
      readonly diagnostics?: readonly {
        readonly code: string;
        readonly severity: 'error';
        readonly message: string;
        readonly loc: { readonly file: string; readonly line: number; readonly column: number };
        readonly reason: string;
        readonly fix: string;
      }[];
    } = {},
  ) {
    super(options.file === undefined ? message : `${options.file}: ${message}`, {
      cause: options.cause,
    });
    this.name = 'ComponentPackageBuildError';
    this.code = code;
    this.file = options.file;
    this.loc = options.loc;
    this.reason = options.reason;
    this.fix = options.fix;
    this.diagnostics = options.diagnostics ?? [];
  }
}

/** Throw one coded producer failure. */
export function buildFail(
  code: ComponentPackageBuildDiagnosticCode,
  message: string,
  options: ConstructorParameters<typeof ComponentPackageBuildError>[2] = {},
): never {
  throw new ComponentPackageBuildError(code, message, options);
}
