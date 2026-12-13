/**
 * The compiler-private descriptor for one generated element: normalization
 * (tag/root/styles/defaults validation plus the declared property-row table)
 * and the SSR props resolver the generated `<Name>__ssrHost` calls.
 *
 * The descriptor family is split by concern under the same `descriptor-`
 * prefix (Alpha18 wave-5 size pass); `descriptor.ts` stays the stable import
 * target of the generated-element sibling modules and keeps the entry's
 * exported surface identical: the same names, re-exported from the module
 * that now owns each one.
 *
 * - `descriptor-contract.ts` — the property/host/descriptor record shapes and
 *   the shared error identity;
 * - `descriptor-properties.ts` — declared-property normalization, default
 *   materialisation and write guards;
 * - `descriptor.ts` (this module) — descriptor normalization and SSR props
 *   resolution.
 */
import {
  INVALID_TAG_NAME_ERROR_CODE,
  RUNTIME_MESSAGES_ENABLED as verbose,
} from '@openelement/protocol/errors';
import type { StyleSheetLike } from '@openelement/protocol/style-sheet';
import { descriptorError, isPrimitivePropertyType } from './descriptor-contract.ts';
import {
  coercePropertyWrite,
  materialiseDefault,
  normalizeProperty,
} from './descriptor-properties.ts';
import type {
  FormMapping,
  GeneratedElementDescriptor,
  NormalizedDescriptor,
  NormalizedProperty,
} from './descriptor-contract.ts';

declare const OE_DOCUMENT_CLIENT_BUILD: boolean | undefined;

/**
 * Descriptor normalization is memoized by descriptor object identity — the
 * same contract as `runtime-program.ts`'s `normalizedByProgram`: a generated
 * module evaluates its `__oeElementDescriptor` literal once (the compiler
 * emits it as a module-level `const`; "the descriptor rows emitted above ARE
 * the input"), so every SSR render of that element — the emitted
 * `<Name>__ssrHost` resolves props per render — and the one class-definition
 * pass reuse the same normalized descriptor instead of re-running the
 * authoring-shape validation family and rebuilding the camelCase→kebab
 * attribute derivation and the per-name/attribute maps per render.
 *
 * The key is the descriptor object; there is no invalidation: the normalized
 * result is a pure function of the descriptor rows, and a descriptor mutated
 * after its first successful normalization is not re-normalized (descriptors
 * are compiler-built module literals, never mutable request inputs). The
 * normalized descriptor is read-only by contract — consumers read rows and
 * maps, never mutate them, and per-render/per-instance state (lazy defaults,
 * signal values) is allocated fresh downstream. Failures are not memoized: an
 * invalid descriptor re-validates and re-throws on every call, so rejection
 * behavior is unchanged.
 */
const normalizedByDescriptor = new WeakMap<GeneratedElementDescriptor, NormalizedDescriptor>();

export function normalizeDescriptor(descriptor: GeneratedElementDescriptor): NormalizedDescriptor {
  const cached = normalizedByDescriptor.get(descriptor);
  if (cached !== undefined) return cached;
  const normalized = normalizeDescriptorWithRows(descriptor, normalizeDeclaredProperties);
  normalizedByDescriptor.set(descriptor, normalized);
  return normalized;
}

type NormalizedRows = Pick<NormalizedDescriptor, 'properties' | 'byAttribute' | 'form'>;

export function normalizeRowlessDescriptor(
  descriptor: GeneratedElementDescriptor,
): NormalizedDescriptor {
  return normalizeDescriptorWithRows(descriptor, (rows, formAssociated) => {
    if (rows !== undefined && (!Array.isArray(rows) || rows.length !== 0)) {
      descriptorError(verbose && 'declared properties require the generated property runtime');
    }
    return {
      properties: [],
      byAttribute: new Map(),
      form: formAssociated ? { value: null } : null,
    };
  });
}

export function assertGeneratedElementTag(tag: string): void {
  if (typeof tag !== 'string' || !tag.includes('-')) {
    descriptorError(
      verbose && 'tag must be a hyphenated custom-element name',
      INVALID_TAG_NAME_ERROR_CODE,
      'validation',
    );
  }
}

export function assertGeneratedLightFocus(delegatesFocus: boolean | undefined): void {
  if (delegatesFocus) descriptorError(verbose && 'delegatesFocus requires a shadow root');
}

export function normalizeGeneratedStyles(
  declaredStyles: readonly StyleSheetLike[] | undefined,
): readonly StyleSheetLike[] {
  // A client-only island's sheets arrive as EMITTED MODULE IMPORTS (2026-11-20).
  // Validate the OBJECT here, before any DOM work: a build that failed to
  // intercept the `.css` import hands over a string (or nothing), and adopting
  // that would render the element silently unstyled. One coded descriptor error
  // is the fail-closed half of that contract; the compiler's
  // CLIENT_STYLES_UNWIRED refusal is the build-time half.
  //
  // Never read `cssRules`: a sheet whose `replace()` is still in flight throws
  // on that read in Firefox (the class lane's KR-2/Q1-B race), and adoption
  // needs no rule read at all.
  if (declaredStyles !== undefined && !Array.isArray(declaredStyles)) {
    descriptorError(verbose && 'styles must be an array of stylesheet objects when present');
  }
  const styles: readonly StyleSheetLike[] = declaredStyles ?? [];
  for (const [index, sheet] of styles.entries()) {
    if (
      typeof sheet !== 'object' ||
      sheet === null ||
      typeof (sheet as { replaceSync?: unknown }).replaceSync !== 'function'
    ) {
      descriptorError(
        verbose &&
          `styles[${index}] is not a stylesheet object: a client-only island's declared sheet must ` +
            'arrive as the module-graph import the build intercepts, never as a string or a missing ' +
            'binding (refusing instead of rendering the element unstyled)',
      );
    }
  }
  return styles;
}

function normalizeDescriptorWithRows(
  descriptor: GeneratedElementDescriptor,
  normalizeRows: (
    rows: GeneratedElementDescriptor['properties'],
    formAssociated: boolean,
  ) => NormalizedRows,
): NormalizedDescriptor {
  assertGeneratedElementTag(descriptor.tag);
  if (typeof descriptor.createRecipe !== 'function') {
    descriptorError(verbose && 'createRecipe must be the generated recipe factory');
  }
  if (descriptor.createInstance !== undefined && typeof descriptor.createInstance !== 'function') {
    descriptorError(verbose && 'createInstance must be a function when present');
  }
  const rootMode = descriptor.root ?? 'light';
  if (rootMode !== 'light' && rootMode !== 'shadow-open' && rootMode !== 'shadow-closed') {
    descriptorError(
      verbose && `root must be light, shadow-open or shadow-closed, got ${String(rootMode)}`,
    );
  }
  if (descriptor.delegatesFocus !== undefined && typeof descriptor.delegatesFocus !== 'boolean') {
    descriptorError(verbose && 'delegatesFocus must be a boolean when present');
  }
  const delegatesFocus = descriptor.delegatesFocus === true;
  if (rootMode === 'light') assertGeneratedLightFocus(delegatesFocus);
  if (descriptor.formAssociated !== undefined && typeof descriptor.formAssociated !== 'boolean') {
    descriptorError(verbose && 'formAssociated must be a boolean when present');
  }
  const styles = normalizeGeneratedStyles(descriptor.styles);
  const formAssociated = descriptor.formAssociated === true;

  return {
    rootMode,
    delegatesFocus,
    formAssociated,
    ...normalizeRows(descriptor.properties, formAssociated),
    styles,
    createRecipe: descriptor.createRecipe as NormalizedDescriptor['createRecipe'],
    ...(!(typeof OE_DOCUMENT_CLIENT_BUILD !== 'undefined' && OE_DOCUMENT_CLIENT_BUILD === true) &&
    descriptor.ssrProducer !== undefined
      ? { ssrProducer: descriptor.ssrProducer }
      : {}),
    ...(descriptor.createInstance === undefined
      ? {}
      : { createInstance: descriptor.createInstance as NormalizedDescriptor['createInstance'] }),
  };
}

function normalizeDeclaredProperties(
  rows: GeneratedElementDescriptor['properties'],
  formAssociated: boolean,
): NormalizedRows {
  const properties = (rows ?? []).map(normalizeProperty);
  const byName = new Map<string, NormalizedProperty>();
  const byAttribute = new Map<string, NormalizedProperty>();
  for (const property of properties) {
    if (byName.has(property.name)) {
      descriptorError(verbose && `duplicate property "${property.name}"`);
    }
    byName.set(property.name, property);
    if (property.attribute !== null) {
      if (byAttribute.has(property.attribute)) {
        descriptorError(verbose && `duplicate attribute "${property.attribute}"`);
      }
      byAttribute.set(property.attribute, property);
    }
  }

  let form: FormMapping | null = null;
  if (formAssociated) {
    const value = byName.get('value');
    const required = byName.get('required');
    const disabled = byName.get('disabled');
    const type = byName.get('type');
    if (required !== undefined && required.type !== 'boolean') {
      descriptorError(
        verbose && `the optional form property "required" must be boolean, got ${required.type}`,
      );
    }
    if (disabled !== undefined && disabled.type !== 'boolean') {
      descriptorError(
        verbose && `the optional form property "disabled" must be boolean, got ${disabled.type}`,
      );
    }
    if (value === undefined) {
      // The button shape: no declared value row publishes no form value. The
      // element stays form-associated (form.elements membership and the
      // external `form=<id>` association resolve through the one internals
      // record); `required` mirrors valueMissing on the form value and is
      // refused here; a reflecting `disabled` row is the class open-button
      // contract and is admitted.
      if (required !== undefined) {
        descriptorError(
          verbose &&
            'the optional form property "required" mirrors valueMissing on the declared form value; ' +
              'a form-associated descriptor without a "value" property publishes no form value',
        );
      }
    } else {
      if (value.type !== 'string') {
        descriptorError(
          verbose && `the form value property "value" must be a string, got ${value.type}`,
        );
      }
      if (disabled?.reflect === true) {
        descriptorError(
          verbose &&
            'the form property "disabled" must not reflect: the fieldset/authored disabled state ' +
              'must stay reversible',
        );
      }
    }
    form = {
      value: value ?? null,
      ...(required === undefined ? {} : { required }),
      ...(disabled === undefined ? {} : { disabled }),
      ...(type?.type === 'string' && value !== undefined ? { type } : {}),
    };
  }

  return { properties, byAttribute, form };
}

/**
 * One lazy, memoised default for one declared row of one SSR render. The
 * factory/brand runs at most once, and only when the leaf actually reads the
 * row; an unused declared row is never materialised.
 */
function lazyDefaultFor(property: NormalizedProperty): () => unknown {
  let materialised = false;
  let value: unknown;
  return () => {
    if (!materialised) {
      materialised = true;
      value = materialiseDefault(property);
    }
    return value;
  };
}

/**
 * Fold one in-process props record into a complete server-render props record.
 *
 * The record is getter-backed so the approved per-read props contract survives
 * the fold:
 * - a supplied row's getter delegates to the caller's record on every read
 *   (supplied array/object values stay caller-owned references; trustedHtml
 *   values are brand-checked on read; a supplied getter is never executed by
 *   the resolver itself, so an unused supplied row has no side effect);
 * - an omitted row (or a supplied row whose read yields `undefined`) uses a
 *   lazy memoised default: the generated factory/brand runs at most once per
 *   render and only if the leaf reads it;
 * - readers see a null-prototype record, and no row is ever assigned through
 *   `__proto__`-sensitive assignment.
 *
 * The generated `<Name>__ssrHost` calls this helper with the descriptor +
 * caller props; M11 owns producing that in-process record. The non-primitive
 * JSON seed is the SEEDER's channel (`data-oe-prop-seed`, produced by
 * `seedGeneratedElementHostProperties` and restored by the claim), never a
 * second value wire invented here.
 */
export function resolveGeneratedElementProps<P extends object = Record<string, unknown>>(
  descriptor: GeneratedElementDescriptor<P>,
  props?: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
  const normalized = normalizeDescriptor(descriptor as GeneratedElementDescriptor);
  const resolved: Record<string, unknown> = Object.create(null);
  for (const property of normalized.properties) {
    const defaultForRow = lazyDefaultFor(property);
    const supplied =
      props !== undefined && Object.prototype.hasOwnProperty.call(props, property.name);
    const readSupplied = (): unknown => {
      const value = props![property.name];
      if (value === undefined) return defaultForRow();
      return isPrimitivePropertyType(property.type) ? value : coercePropertyWrite(property, value);
    };
    Object.defineProperty(resolved, property.name, {
      enumerable: true,
      configurable: false,
      get: supplied ? readSupplied : defaultForRow,
    });
  }
  return resolved;
}

export type {
  FormMapping,
  GeneratedElementDescriptor,
  GeneratedElementHost,
  GeneratedElementInstanceHost,
  GeneratedElementProperty,
  GeneratedElementPropertyType,
  NormalizedDescriptor,
  NormalizedProperty,
} from './descriptor-contract.ts';
export { descriptorError, isPrimitivePropertyType } from './descriptor-contract.ts';
export { coercePropertyWrite, materialiseDefault } from './descriptor-properties.ts';
