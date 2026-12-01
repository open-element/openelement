/**
 * The generated-element descriptor's ABI contract: the property, host and
 * descriptor record shapes the compiler emits and the shell consumes.
 *
 * Split out of `descriptor.ts` (Alpha18 wave-5 size pass); every declaration
 * below is the original file's text, moved verbatim. This module is the leaf of
 * the descriptor family: it imports types only, so the normalization and
 * property-runtime modules can share the contract without a cycle.
 */
import { CompilerErrorCode, frameworkError, type ErrorPhase } from '@openelement/protocol/errors';
import type { RootMode } from '@openelement/protocol/part-program';
import type { StyleSheetLike } from '@openelement/protocol/style-sheet';
import type { PropertyConversionRecord } from '../../core/property-conversion.ts';
import type { WritableSignal } from '../../signal/types.ts';
import type { LifetimeScope } from '../lifetime-scope.ts';
import type { Recipe } from '../runtime/recipe.ts';

/**
 * Primitive property types (attribute/JS conversion) plus the property-only
 * non-primitive retention family: `array`/`object` (caller-owned references,
 * generated fresh-literal defaults) and `trustedHtml` (the existing brand).
 * Non-primitive rows have no attribute channel and never reflect.
 */
export type GeneratedElementPropertyType =
  | 'string'
  | 'number'
  | 'boolean'
  | 'array'
  | 'object'
  | 'trustedHtml';

/** One compiler-declared property. Internal contract; not author syntax. */
export interface GeneratedElementProperty {
  /** JS property name and the key the generated props record exposes. */
  readonly name: string;
  /**
   * Attribute name. Omitted derives `camelToKebab(name)`; `null` declares a
   * property with no attribute channel. Names are lowercased and validated.
   */
  readonly attribute?: string | null;
  readonly type: GeneratedElementPropertyType;
  /** Reflect property writes back to the attribute. Requires an attribute. */
  readonly reflect?: boolean;
  /**
   * Declared default. Primitive rows carry the value; a `trustedHtml` row
   * carries the literal HTML string the shell brands per materialisation; an
   * array/object row carries the generated fresh-literal factory the shell
   * calls ONCE per element instance (the descriptor never holds a mutable
   * shared graph). Caller writes are never cloned.
   */
  readonly default?: string | number | boolean | (() => unknown);
}

/** The host record the generated recipe factory consumes. */
export interface GeneratedElementHost<P extends object = Record<string, unknown>> {
  /** Retained setup record, created once by `createInstance` when present. */
  readonly bindings: Readonly<Record<string, unknown>>;
  /**
   * The enclosing LOGICAL instance scope (LC-2 nesting): the element/island
   * instance that survives a disconnect and dies only at explicit teardown.
   *
   * It is delivered so the generated ROOT mount/claim body can open one
   * instance pass on it and retain its direct hostless child instances
   * (`retainChildInstance`). A retained child's narrower host record — the one
   * supplied to the child's own body — is generated code (compiler-private),
   * so this shell type never carries the setup record; no other consumer reads
   * this field.
   */
  readonly instance?: LifetimeScope;
  readonly props: Readonly<P>;
  /** Shell-owned invalidation channel; the same signal survives reconnect. */
  readonly propsChanged: WritableSignal<number>;
}

/**
 * The setup-time host record the generated instance factory consumes.
 *
 * It deliberately excludes `bindings`: the factory PRODUCES that record (its
 * return value becomes `GeneratedElementHost.bindings`), so supplying a
 * bindings channel here would be circular. `props` and `propsChanged` are the
 * only host facts setup legitimately reads.
 *
 * Kept inside the descriptor and shell modules. Consumers build this argument
 * structurally through the descriptor's `createInstance` member.
 */
export interface GeneratedElementInstanceHost<P extends object = Record<string, unknown>> {
  readonly props: Readonly<P>;
  readonly propsChanged: WritableSignal<number>;
}

/**
 * The compiler-private descriptor for one generated element. `createRecipe` is
 * the generated module's own `create<Name>Recipe`; this shell never re-derives
 * mount/claim/SSR logic.
 */
export interface GeneratedElementDescriptor<P extends object = Record<string, unknown>> {
  readonly tag: string;
  /**
   * Root ownership mode. The three values are the protocol's existing
   * `RootMode`; `light` is the default. This is a compiler-private fact (the
   * same `root` fact the author's `@element(tag, { root })` already carries),
   * never a new author API.
   */
  readonly root?: RootMode;
  /**
   * Native `delegatesFocus` fact. Meaningful only for a shadow root; a light
   * descriptor that sets it is a compiler bug and fails descriptor validation.
   */
  readonly delegatesFocus?: boolean;
  /**
   * Associate the host with its surrounding native form through the shell's
   * ONE element-lifetime `ElementInternals` record (shared with closed-root
   * discovery). Two shapes, derived from the declared rows (no shape field):
   *
   * - value shape — a declared string `value` property is the form value
   *   source; an optional declared boolean `required` enables the valueMissing
   *   mirror and an optional declared boolean non-reflecting `disabled`
   *   enables the fieldset-enabled state.
   * - button shape — no declared `value` row: the element stays form-associated
   *   (`form.elements` membership, external `form=<id>` association) but
   *   publishes no form value, makes no validity claim and maps no reset or
   *   restore state; its optional declared boolean `disabled` row may reflect
   *   (the class open-button contract). A `required` row without `value` is
   *   refused (nothing to mirror).
   *
   * The shell owns all platform callbacks; there is no author internals API
   * and no separate `formValue` field.
   */
  readonly formAssociated?: boolean;
  readonly properties?: readonly GeneratedElementProperty[];
  /**
   * A CLIENT-ONLY island's declared stylesheets, as the sheet OBJECTS its
   * emitted `.css` imports resolve to (2026-11-20 client style-adoption slice).
   *
   * The compiler emits this row only for a CLIENT-ONLY island (`ssr: false`, or
   * the `hydrate: 'only'` coercion): such an island has no server render, so no
   * marked `<link>` can deliver its sheet and the browser creates the root. The
   * shell adopts these sheets into the root it created (`rootCreatedByShell`) —
   * or, for a light root, into the tree the element is in — through the class
   * lane's ONE `CompiledStyleScope`, and removes them again on disconnect so a
   * reconnect re-arms exactly one adoption.
   *
   * An SSR/DSD island never carries this row: its sheet IS the `<link>` inside
   * its template, and `sheetDeliveredByLink()` keeps that single delivery.
   *
   * Every entry must be a real sheet object (`replaceSync` callable). A string
   * — what a build that failed to intercept the import would hand over — fails
   * descriptor normalization with a coded build-phase error instead of
   * rendering the element silently unstyled.
   */
  readonly styles?: readonly StyleSheetLike[];
  /**
   * DEV-ONLY live sheets for an SSR/DSD island (owner decision, 2026-11-22).
   *
   * `styles` above is deliberately absent for an SSR island: its sheet IS the
   * marked `<link>` in its template, and `sheetDeliveredByLink()` keeps that one
   * delivery. But dev needs something a `<link>` cannot give it — HMR. A live
   * `CSSStyleSheet` held on `globalThis` is re-filled IN PLACE when the sheet
   * re-evaluates, so a CSS-only edit updates computed styles with no reload and no
   * flicker, and every root already holding that object re-renders. Replacing a
   * `<link>` href would re-parse and rebuild instead.
   *
   * So the two deliveries differ ON PURPOSE: build is one asset, one delivery; dev
   * is one live object, updated in place. A field rather than a mode flag keeps the
   * difference visible at the adoption site, and it is never emitted by the
   * compiler — the dev client entry injects it at runtime.
   */
  devLiveStyles?: readonly StyleSheetLike[];
  /**
   * The light-root SSR producer the compiler emits as `<Name>__ssr()`: a
   * parameterless function returning the content HTML the mount would build.
   *
   * Present only for a LIGHT (or absent) descriptor root — a shadow root has no
   * light DOM of its own to serialize, so its SSR path is the `<Name>__ssrHost`
   * wrapper declared next to the DSD template instead. The shell attaches this
   * as the class's static `__ssr` so the canonical serializer can reach it from
   * the registered constructor without a second registry (the class IS the
   * registration).
   */
  readonly ssrProducer?: () => string;
  readonly createRecipe: (owner: LifetimeScope, host: GeneratedElementHost<P>) => Recipe<P>;
  /**
   * The LC-0 descriptor-fixture retention factory (internal descriptor ABI
   * addition, compiler-private — no public export). Called ONCE per element, on
   * its first connection, with the retained element/island-lifetime owner. The
   * returned record becomes the generated recipe host's `bindings` and is
   * retained across disconnect/reconnect, so setup-owned signals/computeds and
   * private state survive the disconnect window; the reconnect claim runs
   * without repeating this factory.
   *
   * In the generated path the compiler now emits this factory for the ROOT
   * only (module-local `__oe_rootInstance`, T3/`16b-LC-1`) and the emitted
   * descriptor supplies it here, so the generated root mount/claim alias the
   * retained record instead of re-evaluating setup in `<Name>__claim`; a root
   * with no local setup snapshot emits no factory and receives empty bindings. Hosts/tests may still supply this
   * factory directly (descriptor-fixture evidence). Nested hostless children
   * keep their own per-claim evaluation: the generated-path fixture measures
   * that re-evaluation, while nested child retention remains OWED for
   * `16b-LC retained-child` and is not claimed here.
   *
   * The owner is a real cleanup channel: setup-owned effects, listeners, timers,
   * subscriptions and any other resource that needs cleanup register on it and
   * are released only by explicit teardown (`dispose`), never by a plain
   * disconnect. Setup MUST NOT append DOM: the projection owns the region.
   *
   */
  readonly createInstance?: (
    owner: LifetimeScope,
    host: GeneratedElementInstanceHost<P>,
  ) => Readonly<Record<string, unknown>>;
}

export interface NormalizedProperty {
  readonly name: string;
  readonly attribute: string | null;
  readonly type: GeneratedElementPropertyType;
  readonly reflect: boolean;
  /** Primitive value only; non-primitive defaults are materialised per owner. */
  readonly defaultValue?: string | number | boolean;
  /** Primitive-only conversion record; non-primitive rows bypass it entirely. */
  readonly conversion?: PropertyConversionRecord;
  /** Array/object fresh-literal factory (one call per element/SSR render). */
  readonly defaultFactory?: () => unknown;
  /** trustedHtml literal HTML; branded per materialisation. */
  readonly defaultHtml?: string;
}

/**
 * The bounded M09-2d form mapping, in one of two shapes derived from the
 * declared rows (no shape field is invented):
 *
 * - **value shape** — `value` is the declared string row; it is the form value
 *   source and carries the required→valueMissing mirror, reset and restore.
 *   A shadow input marked `data-form-validation="email"` opts the string
 *   `type` row into native email validation when its value is `email`.
 * - **button shape** — `value` is null (the sidecar declared no `value` row):
 *   the element stays form-associated (`form.elements` membership and the
 *   external `form=<id>` association resolve through the one internals record)
 *   but publishes no form value, makes no validity claim and never maps a
 *   reset/restore state. A declared boolean `disabled` row may reflect.
 */
export interface FormMapping {
  readonly value: NormalizedProperty | null;
  readonly required?: NormalizedProperty;
  readonly disabled?: NormalizedProperty;
  readonly type?: NormalizedProperty;
}

export interface NormalizedDescriptor {
  readonly rootMode: RootMode;
  readonly delegatesFocus: boolean;
  readonly formAssociated: boolean;
  readonly form: FormMapping | null;
  readonly properties: readonly NormalizedProperty[];
  readonly byAttribute: ReadonlyMap<string, NormalizedProperty>;
  /**
   * The client-only island's adopted sheets (see
   * {@link GeneratedElementDescriptor.styles}). Always an array; empty for every
   * SSR/DSD descriptor.
   */
  readonly styles: readonly StyleSheetLike[];
  /**
   * DEV-ONLY live sheets, carried through normalization untouched (see
   * {@link GeneratedElementDescriptor.devLiveStyles}). Never emitted by the
   * compiler; the dev client entry injects it.
   */
  readonly devLiveStyles?: readonly StyleSheetLike[];
  readonly createRecipe: (
    owner: LifetimeScope,
    host: GeneratedElementHost<Record<string, unknown>>,
  ) => Recipe<Record<string, unknown>>;
  readonly createInstance?: (
    owner: LifetimeScope,
    host: GeneratedElementInstanceHost<Record<string, unknown>>,
  ) => Readonly<Record<string, unknown>>;
  readonly ssrProducer?: () => string;
}

export function descriptorError(
  message: string,
  code: string = CompilerErrorCode.INVALID_SOURCE,
  phase: ErrorPhase = 'build',
): never {
  throw frameworkError(code, `[generated-element] ${message}`, { phase });
}

export function isPrimitivePropertyType(type: GeneratedElementPropertyType): boolean {
  return type === 'string' || type === 'number' || type === 'boolean';
}
