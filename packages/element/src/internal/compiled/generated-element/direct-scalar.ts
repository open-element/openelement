/**
 * Production scalar-property support for the lightweight direct driver.
 *
 * The compiler admits this lane only for compiler-emitted scalar descriptors
 * whose read-only attribute-backed rows were already validated at build time
 * (reserved names, safe attribute names, matching defaults). This module
 * therefore supplies the minimum runtime: observed attributes, one reactive
 * version signal per element, prototype accessors, attribute replay and
 * pre-upgrade reconciliation.
 */
import type { WritableSignal } from '@openelement/protocol/signal';
import { frameworkError, RUNTIME_MESSAGES_ENABLED } from '@openelement/protocol/errors';
import { signal } from '../../signal/preact-engine.ts';
import type { GeneratedElementProperty } from './descriptor-contract.ts';
import type { DirectShadowProjectionOptions } from './direct-common.ts';

type ScalarType = 'string' | 'number' | 'boolean';

interface Field {
  readonly n: string;
  readonly a: string;
  readonly t: ScalarType;
  readonly d: string | number | boolean;
}

interface ElementState {
  readonly p: Readonly<Record<string, unknown>>;
  readonly b: Record<string, unknown>;
  readonly v: WritableSignal<number>;
  r: boolean;
}

function valueOf(field: Field, value: unknown, fromAttr: boolean): unknown {
  if (value === null || value === undefined) return field.d;
  if (field.t === 'boolean') return fromAttr ? true : Boolean(value);
  if (field.t === 'number') {
    if (!fromAttr && typeof value === 'number') return value;
    const parsed = Number(value);
    return parsed !== parsed ? 0 : parsed;
  }
  return fromAttr || typeof value === 'string' ? value : String(value);
}

/** Compact scalar-property support consumed by the leaf-based scalar driver. */
export interface CompactScalarPropertySupport {
  readonly a: readonly string[];
  b(element: HTMLElement): void;
  i(constructor: { prototype: HTMLElement }): void;
  f(element: HTMLElement, name: string, value: string | null): void;
  r(element: HTMLElement): void;
  c(element: HTMLElement): {
    readonly p: Readonly<Record<string, unknown>>;
    readonly v: WritableSignal<number>;
  };
}

export function createScalarPropertySupport(
  rows: readonly GeneratedElementProperty[],
): CompactScalarPropertySupport {
  const fields: Field[] = rows.map((row) => {
    const t = row.type as ScalarType;
    const zero: string | number | boolean = t === 'boolean' ? false : t === 'number' ? 0 : '';
    return {
      n: row.name,
      a: (row.attribute as string).toLowerCase(),
      t,
      d: row.default === undefined || typeof row.default === 'function' ? zero : row.default,
    };
  });
  const states = new WeakMap<HTMLElement, ElementState>();

  function stateOf(element: HTMLElement): ElementState {
    const state = states.get(element);
    if (state === undefined) {
      throw frameworkError(
        'OEIR_DIRECT_PROPERTY_STATE_MISSING',
        RUNTIME_MESSAGES_ENABLED ? 'state missing' : 'OEIR_DIRECT_PROPERTY_STATE_MISSING',
        { phase: 'csr' },
      );
    }
    return state;
  }

  function write(element: HTMLElement, state: ElementState, field: Field, next: unknown): void {
    if (Object.is(state.b[field.n], next)) return;
    state.b[field.n] = next;
    state.v.value += 1;
  }

  function attach(element: HTMLElement): void {
    const backing: Record<string, unknown> = Object.create(null);
    const version = signal(0);
    for (const field of fields) backing[field.n] = field.d;
    const props: Readonly<Record<string, unknown>> = new Proxy(backing, {
      get(target, key) {
        version.value;
        return target[key as string];
      },
    });
    states.set(element, { p: props, b: backing, v: version, r: false });
  }

  function install(constructor: { prototype: HTMLElement }): void {
    for (const field of fields) {
      Object.defineProperty(constructor.prototype, field.n, {
        configurable: true,
        enumerable: false,
        get(this: HTMLElement): unknown {
          return stateOf(this).b[field.n];
        },
        set(this: HTMLElement, value: unknown): void {
          const state = stateOf(this);
          write(this, state, field, valueOf(field, value, false));
        },
      });
    }
  }

  function applyAttribute(element: HTMLElement, name: string, value: string | null): void {
    const lower = name.toLowerCase();
    for (const field of fields) {
      if (field.a === lower) {
        write(element, stateOf(element), field, valueOf(field, value, true));
        return;
      }
    }
  }

  function reconcile(element: HTMLElement): void {
    const state = stateOf(element);
    if (state.r) return;
    for (const field of fields) {
      if (!Object.hasOwn(element, field.n)) continue;
      const descriptor = Object.getOwnPropertyDescriptor(element, field.n);
      if (descriptor === undefined || !('value' in descriptor)) continue;
      if (descriptor.configurable === false) {
        throw frameworkError(
          'OEIR_SHELL_PRE_UPGRADE_PROPERTY_LOCKED',
          'OEIR_SHELL_PRE_UPGRADE_PROPERTY_LOCKED',
          { phase: 'csr' },
        );
      }
      delete (element as unknown as Record<string, unknown>)[field.n];
      if (descriptor.value != null && descriptor.value !== field.d) {
        write(element, state, field, valueOf(field, descriptor.value, false));
      }
    }
    state.r = true;
  }

  return {
    a: fields.map((field) => field.a),
    b: attach,
    i: install,
    f: applyAttribute,
    r: reconcile,
    c(element: HTMLElement) {
      const state = stateOf(element);
      return { p: state.p, v: state.v };
    },
  };
}

/** Options shared by the production scalar direct client factories. */
export interface DirectScalarFactoryOptions {
  readonly properties: readonly GeneratedElementProperty[];
}

/** Production shadow-open scalar island driver options. */
export type DirectScalarShadowOptions = Omit<
  DirectShadowProjectionOptions,
  'styleSupport' | 'themeSupport'
> &
  DirectScalarFactoryOptions;

/** Production light-root scalar island driver options. */
export type DirectScalarLightOptions = Omit<
  DirectShadowProjectionOptions,
  'styleSupport' | 'themeSupport'
> &
  DirectScalarFactoryOptions;
