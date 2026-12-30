/**
 * Shared, import-free error contract for the compiler and runtime.
 * Consumers can match an OpenElementError by code and inspect its severity,
 * phase and recoverability. The documentation catalog reads ErrorCode by name.
 * Keep published code strings stable, including the OPEN_ELEMENT_COMPILED_ prefix.
 */

// ─── Well-known error codes ─────────────────────────────────────────

/** Well-known error code constants for reference. String values are always accepted. */
export const ErrorCode = {
  SSR_RENDER_ERROR: 'SSR_RENDER_ERROR',
  BOUNDARY_CAUGHT: 'BOUNDARY_CAUGHT',
  UNKNOWN: 'UNKNOWN',
} as const;

/**
 * Default code for {@linkcode RenderError}. Deliberately NOT a member of
 * {@linkcode ErrorCode}: that object is the scan target of the documentation
 * site's error catalog, which requires every member to carry a phase/severity
 * family rule. `RENDER_ERROR` is the pre-dialect
 * value `RenderError` has always defaulted to — kept verbatim so callers that
 * observe it keep working, and kept out of the catalogue because it is not a
 * failure this package classifies, only a constructor default a caller may
 * override.
 */
export const DEFAULT_RENDER_ERROR_CODE = 'RENDER_ERROR';

/** Error message prefix for all openElement errors. */
export const ERROR_PREFIX = '[openElement]';

// ─── Production message strip seam (#1546) ──────────────────────────

/**
 * The client build's strip switch (#1546): never referenced bare and never
 * declared at runtime. The router's client build (build-client.ts) injects
 * `OE_RUNTIME_MESSAGES: 'false'` through Vite `define`, so this identifier —
 * read once by {@linkcode RUNTIME_MESSAGES_ENABLED} — is replaced textually
 * and the authored prose guarded on it folds out of the bundle. The
 * `typeof` read keeps every environment no define reaches (tests, dev server,
 * SSR, node consumers) on the full-message default instead of tripping an
 * undeclared global: element source must evaluate cleanly without a bundler.
 */
declare const OE_RUNTIME_MESSAGES: boolean | undefined;

/**
 * Whether the authored error prose is kept: `true` everywhere except a
 * production client build, the one context that defines
 * `OE_RUNTIME_MESSAGES` to `false`. Stripping is a payload decision, so it
 * belongs to the browser bundle only — server-side failures keep their prose.
 */
export const RUNTIME_MESSAGES_ENABLED: boolean =
  typeof OE_RUNTIME_MESSAGES === 'boolean' ? OE_RUNTIME_MESSAGES : true;

// ─── Types ──────────────────────────────────────────────────────────

/** How severe a framework error is. */
export type ErrorSeverity = 'error' | 'warning';
/** The pipeline phase an error was raised in. */
export type ErrorPhase =
  | 'render'
  | 'ssr'
  | 'csr'
  | 'build'
  | 'navigation'
  | 'validation'
  | 'unknown';

/** Constructor options for {@linkcode OpenElementError}; every field is defaulted. */
export interface OpenElementErrorOptions {
  cause?: Error;
  code?: string;
  statusCode?: number;
  severity?: ErrorSeverity;
  phase?: ErrorPhase;
  recoverable?: boolean;
}

/** Framework error carrying a stable code, severity, phase and recoverability contract. */
export class OpenElementError extends Error {
  public readonly code: string;
  public readonly severity: ErrorSeverity;
  public readonly phase: ErrorPhase;
  public readonly recoverable: boolean;
  public readonly statusCode?: number;

  constructor(message: string, options: OpenElementErrorOptions = {}) {
    super(message, options.cause ? { cause: options.cause } : undefined);
    this.name = 'OpenElementError';
    this.code = options.code ?? 'UNKNOWN';
    this.severity = options.severity ?? 'error';
    this.phase = options.phase ?? 'unknown';
    this.recoverable = options.recoverable ?? false;
    this.statusCode = options.statusCode;
  }

  toJSON(): Record<string, unknown> {
    return {
      name: this.name,
      code: this.code,
      message: this.message,
      severity: this.severity,
      phase: this.phase,
      recoverable: this.recoverable,
      statusCode: this.statusCode,
      cause: this.cause instanceof Error ? this.cause.message : this.cause,
    };
  }
}

/** Callback receiving every reported {@linkcode OpenElementError} for telemetry. */
export type ErrorTelemetryHook = (error: OpenElementError) => void;

// ─── Tree-shakable single-code constants ────────────────────────────
// The public `*ErrorCode` tables remain the canonical catalogue. Runtime
// modules that only need one code import the matching named constant so a
// production bundle keeps that code and drops the whole table.

export const RUNTIME_LEAF_CLAIM_UNAVAILABLE_CODE = 'OE_RUNTIME_LEAF_CLAIM_UNAVAILABLE';
export const RUNTIME_STATIC_RANGE_MISMATCH_CODE = 'OE_RUNTIME_STATIC_RANGE_MISMATCH';
export const RUNTIME_CLAIM_RECOVERED_CODE = 'OE_RUNTIME_CLAIM_RECOVERED';
export const RUNTIME_CLAIM_RECOVERY_FAILED_CODE = 'OE_RUNTIME_CLAIM_RECOVERY_FAILED';
export const KERNEL_DISPOSED_CODE = 'OE_KERNEL_DISPOSED';
export const KERNEL_ROOT_NOT_OWNED_CODE = 'OE_KERNEL_ROOT_NOT_OWNED';
export const COMPILER_DIAGNOSTICS_CODE = 'OE_COMPILER_DIAGNOSTICS';
export const COMPILER_INVALID_SOURCE_CODE = 'OE_COMPILER_INVALID_SOURCE';
export const AUTHORING_UNSAFE_META_ATTRIBUTE_CODE = 'OE_UNSAFE_META_ATTRIBUTE';
export const AUTHORING_UNSAFE_ATTRIBUTE_NAME_CODE = 'OE_UNSAFE_ATTRIBUTE_NAME';
export const AUTHORING_UNSAFE_URL_SINK_CODE = 'OE_UNSAFE_URL_SINK';
export const AUTHORING_INVALID_STRUCTURED_DATA_CODE = 'OE_INVALID_STRUCTURED_DATA';
export const AUTHORING_UNTRUSTED_HTML_SINK_CODE = 'OE_UNTRUSTED_HTML_SINK';
export const SERVER_PROGRAM_INVALID_CODE = 'OPEN_ELEMENT_COMPILED_PROGRAM_INVALID';
export const STYLE_ADOPTED_STYLES_UNSUPPORTED_CODE = 'OE_STYLES_ADOPTED_STYLES_UNSUPPORTED';
export const STYLE_SHEET_LOAD_FAILED_CODE = 'OE_STYLES_SHEET_LOAD_FAILED';
export const STYLE_INVALID_STYLE_HREF_CODE = 'OE_STYLES_INVALID_HREF';
export const FACADE_PROGRAM_MISSING_CODE = 'OE_PROGRAM_MISSING';
export const FACADE_JSX_OUTSIDE_COMPILER_CODE = 'OE_JSX_OUTSIDE_COMPILER';
export const FACADE_SSR_DOM_ACCESS_UNSUPPORTED_CODE = 'SSR_DOM_ACCESS_UNSUPPORTED';

// ─── Code catalogue ─────────────────────────────────────────────────

/**
 * Program-shape failures: a Part Program (or one of its records) is malformed,
 * or carries a value the wire format cannot express. Phase `validation`: these
 * reject data before any DOM work starts.
 */
export const ProgramErrorCode = {
  /** A Part Program v2 failed structural validation. */
  INVALID_PROGRAM: 'OE_PROGRAM_INVALID',
  /** A Part Program cannot be serialized to JSON, so it is not a wire artifact. */
  NOT_SERIALIZABLE: 'OE_PROGRAM_NOT_SERIALIZABLE',
  /** A compiled server/claim slot names a field the contract does not define. */
  INVALID_SLOT: 'OE_PROGRAM_INVALID_SLOT',
  /** A source-map segment carries a non-integer or out-of-range position. */
  INVALID_SOURCE_SEGMENT: 'OE_PROGRAM_INVALID_SOURCE_SEGMENT',
  /** A `when` test carries a threshold that is not a numeric literal. */
  NON_NUMERIC_CONDITION: 'OE_PROGRAM_NON_NUMERIC_CONDITION',
} as const;

/**
 * Keyed-list identity failures shared by server and client.
 */
export const EachKeyErrorCode = {
  /** A keyed list item is not an object carrying the declared key field. */
  ITEM_NOT_A_RECORD: 'OE_EACH_ITEM_NOT_A_RECORD',
  /** A key value cannot round-trip (an object, function or symbol has no stable identity). */
  KEY_NOT_ROUND_TRIPPABLE: 'OE_EACH_KEY_NOT_ROUND_TRIPPABLE',
  /** Two items in one list Block derived the same key. */
  DUPLICATE_KEY: 'OE_EACH_KEY_DUPLICATE',
} as const;

/** A signal's `subscribe` returned something that is not an unsubscribe function. */
export const SUBSCRIPTION_INVALID_ERROR_CODE = 'OE_RUNTIME_SUBSCRIPTION_INVALID';

/**
 * Runtime execution failures raised while a compiled program is serialized,
 * built into fresh DOM, or re-read on a signal write (phase `render`).
 */
export const RuntimeErrorCode = {
  /** A list Block's signal does not hold an array. */
  LIST_VALUE_NOT_ARRAY: 'OE_RUNTIME_LIST_VALUE_NOT_ARRAY',
  /** render() reads a signal that is not registered on the host. */
  HOST_SIGNAL_MISSING: 'OE_RUNTIME_HOST_SIGNAL_MISSING',
  /** An event Part names a handler the host does not provide. */
  HOST_HANDLER_MISSING: 'OE_RUNTIME_HOST_HANDLER_MISSING',
  /** A ref Part names a ref the host does not provide. */
  HOST_REF_MISSING: 'OE_RUNTIME_HOST_REF_MISSING',
  /** A signal's `subscribe` returned something that is not an unsubscribe function. */
  SUBSCRIPTION_INVALID: SUBSCRIPTION_INVALID_ERROR_CODE as typeof SUBSCRIPTION_INVALID_ERROR_CODE,
  /** A Part index in the program has no Part record. */
  PART_MISSING: 'OE_RUNTIME_PART_MISSING',
  /** A fixed Part was used where a dynamic anchor is required. */
  FIXED_PART_AS_ANCHOR: 'OE_RUNTIME_FIXED_PART_AS_ANCHOR',
  /** A compiled node path does not resolve in the DOM. */
  PATH_UNRESOLVED: 'OE_RUNTIME_PATH_UNRESOLVED',
  /** A compiled node path resolved to a non-element node. */
  PATH_NOT_ELEMENT: 'OE_RUNTIME_PATH_NOT_ELEMENT',
  /** An item value/attribute slot appears outside an `each` Block. */
  ITEM_SLOT_OUTSIDE_REGION: 'OE_RUNTIME_ITEM_SLOT_OUTSIDE_REGION',
  /** An item slot found no owning `each` Block. */
  ITEM_SLOT_WITHOUT_REGION: 'OE_RUNTIME_ITEM_SLOT_WITHOUT_REGION',
  /** An item slot has no owner document to create nodes from. */
  ITEM_SLOT_WITHOUT_DOCUMENT: 'OE_RUNTIME_ITEM_SLOT_WITHOUT_DOCUMENT',
  /** The mount root has no ownerDocument. */
  ROOT_WITHOUT_DOCUMENT: 'OE_RUNTIME_ROOT_WITHOUT_DOCUMENT',
  /** Fresh-DOM creation was handed a root that is not empty. */
  FRESH_ROOT_NOT_EMPTY: 'OE_RUNTIME_FRESH_ROOT_NOT_EMPTY',
  /**
   * `claimRecipe` was asked to claim a recipe that has no generated claim.
   * This is a caller/recipe-shape failure, not a DOM mismatch.
   */
  LEAF_CLAIM_UNAVAILABLE: 'OE_RUNTIME_LEAF_CLAIM_UNAVAILABLE',
  /**
   * A static sibling-range directory did not match its declaration, was
   * claimed out of order, or was reclaimed after commitment. Detail lives in
   * the message; cases do not each get a code. Not `LEAF_CLAIM_UNAVAILABLE`.
   */
  STATIC_RANGE_MISMATCH: 'OE_RUNTIME_STATIC_RANGE_MISMATCH',
  /** A fixed Part has no serialized anchor to bind. */
  SERIALIZED_ANCHOR_MISSING: 'OE_RUNTIME_SERIALIZED_ANCHOR_MISSING',
  /** A when/each Block Part needs the Block builders, which this entry does not install (#1548). */
  BLOCK_BUILDERS_MISSING: 'OE_RUNTIME_BLOCK_BUILDERS_MISSING',
  /** An initial claim mismatch recovered through local subtree repair or a host remount. */
  CLAIM_RECOVERED: 'OE_RUNTIME_CLAIM_RECOVERED',
  /** Claim recovery failed; the original claim error is rethrown fail-closed. */
  CLAIM_RECOVERY_FAILED: 'OE_RUNTIME_CLAIM_RECOVERY_FAILED',
} as const;

/** Element-lifecycle failures: the kernel was driven outside its contract (phase `csr`). */
export const KernelErrorCode = {
  /** The kernel was used after `destroy()`. */
  DISPOSED: 'OE_KERNEL_DISPOSED',
  /** `__partProgram.tag` does not match the host element's tag. */
  TAG_MISMATCH: 'OE_KERNEL_TAG_MISMATCH',
  /** Existing DOM needs the hydration executor, which this entry does not install. */
  CLAIM_EXECUTOR_MISSING: 'OE_KERNEL_CLAIM_EXECUTOR_MISSING',
  /** A supplied root is not owned by the element it was passed for. */
  ROOT_NOT_OWNED: 'OE_KERNEL_ROOT_NOT_OWNED',
  /** The requested root mode needs `attachShadow()`, which the host lacks. */
  ATTACH_SHADOW_REQUIRED: 'OE_KERNEL_ATTACH_SHADOW_REQUIRED',
} as const;

/** Community-context service lifecycle failures (phase `csr`). */
export const ContextErrorCode = {
  /** The compiled element's context service was used after disconnect disposal. */
  SERVICE_DISPOSED: 'OE_CONTEXT_SERVICE_DISPOSED',
} as const;

/** Compiled-style application failures (phase `csr`). */
export const StyleErrorCode = {
  /** The target root (shadow root or document) has no `adoptedStyleSheets` support. */
  ADOPTED_STYLES_UNSUPPORTED: 'OE_STYLES_ADOPTED_STYLES_UNSUPPORTED',
  /** A generated sheet adapter could not fill its sheet (request or replace failed). */
  SHEET_LOAD_FAILED: 'OE_STYLES_SHEET_LOAD_FAILED',
  /**
   * A component stylesheet resource href is not a site-absolute path or an
   * absolute http(s) URL — the one shape rule both stylesheet-link sinks (the
   * document head and a DSD template) enforce.
   */
  INVALID_STYLE_HREF: 'OE_STYLES_INVALID_HREF',
  /**
   * A URL-less (author-owned in-memory, or shim) stylesheet's rules could not
   * be read while serializing server output (phase `ssr`): the sheet is
   * skipped and reported, and the renderer never invents an external URL for
   * author-owned data. A cross-origin `CSSStyleSheet` handed to
   * `static styles` is the reachable cause.
   */
  SHEET_RULES_UNREADABLE: 'OE_STYLES_SHEET_RULES_UNREADABLE',
} as const;

/**
 * Claim failures. STRUCTURE_MISMATCH remains part of the published wire contract.
 */
export const ClaimErrorCode = {
  /** Claimed DOM structure or node identity drifted from the compiled program. */
  STRUCTURE_MISMATCH: 'OPEN_ELEMENT_COMPILED_CLAIM_MISMATCH',
  /** A pre-upgrade event capture argument was neither an array nor a capture object. */
  PRE_UPGRADE_EVENTS_INVALID: 'OE_CLAIM_PRE_UPGRADE_EVENTS_INVALID',
  /** Bounded recovery met a dynamic node inside a static Block. */
  DYNAMIC_NODE_IN_STATIC_REGION: 'OE_CLAIM_DYNAMIC_NODE_IN_STATIC_REGION',
  /** An each item template carries Part anchors, which cannot be rebuilt statically. */
  ITEM_TEMPLATE_ANCHOR: 'OE_CLAIM_ITEM_TEMPLATE_ANCHOR',
} as const;

/**
 * Compiled server/claim validation failures. PROGRAM_INVALID remains part of the
 * published wire contract.
 */
export const ServerErrorCode = {
  /** A Part Program failed the compiled server/claim grammar. */
  PROGRAM_INVALID: 'OPEN_ELEMENT_COMPILED_PROGRAM_INVALID',
  /** A Part Program was refused for a security-relevant reason. */
  SINK_REFUSED: 'OE_SERVER_SINK_REFUSED',
} as const;

/**
 * Compiler (build-time) failures. The per-diagnostic `OEC####` codes stay on
 * each diagnostic; these classify the family so a build failure is catchable
 * as one thing.
 */
export const CompilerErrorCode = {
  /** One or more source-located diagnostics stopped the compile. */
  DIAGNOSTICS: 'OE_COMPILER_DIAGNOSTICS',
  /** A compile step was handed source it cannot analyse. */
  INVALID_SOURCE: 'OE_COMPILER_INVALID_SOURCE',
} as const;

/** A tag name is not a valid custom element name. */
export const INVALID_TAG_NAME_ERROR_CODE = 'OE_INVALID_TAG_NAME';

/** Attribute/authoring-surface failures (phase `validation`). */
export const AuthoringErrorCode = {
  /** A tag name is not a valid custom element name. */
  INVALID_TAG_NAME: INVALID_TAG_NAME_ERROR_CODE as typeof INVALID_TAG_NAME_ERROR_CODE,
  /** A `wrapInDocument` meta entry uses an attribute name HTML forbids. */
  UNSAFE_META_ATTRIBUTE: 'OE_UNSAFE_META_ATTRIBUTE',
  /**
   * A server constructor (`__h`) attribute name is unsafe: it fails the one
   * canonical safe-attribute-name predicate (event handlers and forbidden
   * sinks included). The compiler-generated call sites cannot produce one —
   * the runtime check is the boundary for direct helper misuse.
   */
  UNSAFE_ATTRIBUTE_NAME: 'OE_UNSAFE_ATTRIBUTE_NAME',
  /**
   * A URL-carrying attribute value (`href`, `src`, `action`, `formaction`,
   * `xlink:href`) carries a script-bearing scheme, screened by the ONE shared
   * stream-frame URL policy. The value never reaches markup.
   */
  UNSAFE_URL_SINK: 'OE_UNSAFE_URL_SINK',
  /** A `wrapInDocument` structuredData entry is not a JSON-LD document. */
  INVALID_STRUCTURED_DATA: 'OE_INVALID_STRUCTURED_DATA',
  /** An `html` sink received a string that was not marked trusted. */
  UNTRUSTED_HTML_SINK: 'OE_UNTRUSTED_HTML_SINK',
  /** The `params` attribute exceeds the documented size limit. */
  PARAMS_ATTRIBUTE_TOO_LARGE: 'OE_PARAMS_ATTRIBUTE_TOO_LARGE',
} as const;

/** SSR/bootstrap failures raised by the public entries (phase `ssr` / `csr`). */
export const FacadeErrorCode = {
  /**
   * No usable compiled Part Program for the requested class or tag: an
   * uncompiled class, an unregistered tag, or a tag that disagrees with the
   * compiled program's own tag.
   */
  PROGRAM_MISSING: 'OE_PROGRAM_MISSING',
  /** Nested element expansion exceeded the depth bound (cyclic composition). */
  COMPOSITION_DEPTH: 'OE_SSR_COMPOSITION_DEPTH',
  /** A compiled property is marked computed but has no `__computedFields` factory. */
  COMPUTED_FACTORY_MISSING: 'OE_COMPUTED_FACTORY_MISSING',
  /** A computed property is read-only and was assigned to. */
  COMPUTED_READONLY: 'OE_COMPUTED_READONLY',
  /** The compiled class names a handler the instance does not implement. */
  HANDLER_MISSING: 'OE_HANDLER_MISSING',
  /** JSX ran outside the compiler pipeline, where the factory was removed. */
  JSX_OUTSIDE_COMPILER: 'OE_JSX_OUTSIDE_COMPILER',
  /** A streamed seed property's type disagrees with the compiled property record. */
  STREAM_TYPE_MISMATCH: 'OE_STREAM_TYPE_MISMATCH',
  /** An `HTMLElement` member was reached during SSR, where no DOM exists. */
  SSR_DOM_ACCESS_UNSUPPORTED: 'SSR_DOM_ACCESS_UNSUPPORTED',
  /** A deferred shell read a pending property before it resolved. */
  STREAM_PENDING_READ: 'OE_STREAM_PENDING_READ',
  /** A deferred seed value is not JSON-safe (cyclic, bigint, or class instance). */
  STREAM_VALUE_NOT_SERIALIZABLE: 'OE_STREAM_VALUE_NOT_SERIALIZABLE',
  /** A deferred route manifest is malformed. */
  STREAM_MANIFEST_MALFORMED: 'OE_STREAM_MANIFEST_MALFORMED',
  /** A deferred route manifest does not match the compiled program. */
  STREAM_MANIFEST_MISMATCH: 'OE_STREAM_MANIFEST_MISMATCH',
  /** A reserved property name cannot enter a deferred seed. */
  STREAM_RESERVED_PROPERTY: 'OE_STREAM_RESERVED_PROPERTY',
  /** A deferred manifest or seed exceeds its bounded budget. */
  STREAM_BUDGET_EXCEEDED: 'OE_STREAM_BUDGET_EXCEEDED',
  /** A deferred field or Part owner is invalid or not deferrable. */
  STREAM_FIELD_INVALID: 'OE_STREAM_FIELD_INVALID',
  /** An unknown deferred field was resolved or serialized. */
  STREAM_UNKNOWN_FIELD: 'OE_STREAM_UNKNOWN_FIELD',
} as const;

/**
 * One framework failure: {@linkcode OpenElementError} with the caller's code
 * and the phase/severity/recoverability that phase implies. Every throw site in
 * this package goes through this factory (or the `*ErrorCode` tables above) so
 * a code, a phase and a recoverability answer cannot drift per site.
 */
export function frameworkError(
  code: string,
  message: string,
  options: Omit<OpenElementErrorOptions, 'code'> = {},
): OpenElementError {
  return new OpenElementError(message, {
    severity: 'error',
    recoverable: false,
    phase: 'render',
    ...options,
    code,
  });
}

/**
 * Raise one framework failure and never return: the throwing companion of
 * {@linkcode frameworkError}. The per-module `fail(code, message)`
 * micro-factories bind their failure surface's fixed {@linkcode ErrorPhase}
 * here — one implementation, the phase as a parameter — so a code and a phase
 * cannot drift apart per throw site.
 */
export function raiseFrameworkError(phase: ErrorPhase, code: string, message: string): never {
  throw frameworkError(code, message, { phase });
}

/** Format an unknown thrown value as a human-readable string. */
export function formatError(e: unknown): string {
  if (!(e instanceof Error)) return String(e);
  const parts = [e.message];
  let cause: unknown = e.cause;
  const seen = new Set<unknown>([e]);
  while (cause instanceof Error && !seen.has(cause)) {
    seen.add(cause);
    parts.push(cause.message);
    cause = cause.cause;
  }
  return parts.join(': ');
}
