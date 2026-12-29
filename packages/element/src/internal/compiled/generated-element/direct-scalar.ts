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
import type { SignalLike, WritableSignal } from '@openelement/protocol/signal';
import { frameworkError } from '@openelement/protocol/errors';
import { runUntracked, signal } from '../../signal/preact-engine.ts';
import type { LifetimeScope } from '../lifetime-scope.ts';
import { bindSignalWrites } from '../runtime/bindings.ts';
import { loadGeneratedClaimRecovery } from './client-recovery.ts';
import type { GeneratedElementProperty } from './descriptor-contract.ts';
import {
  createDirectLightClientBase,
  createDirectShadowClientLean,
  type DirectPropertySupport,
  type DirectShadowProjectionOptions,
} from './direct-shadow.ts';
import type { GeneratedElementConstructor } from './shell-state.ts';

type ScalarType = 'string' | 'number' | 'boolean';

interface ScalarRow {
  readonly name: string;
  readonly attribute: string;
  readonly type: ScalarType;
  readonly defaultValue: string | number | boolean;
}

interface ElementScalarState {
  readonly props: Readonly<Record<string, unknown>>;
  readonly backing: Record<string, unknown>;
  readonly version: WritableSignal<number>;
  readonly propDepsFor: {
    select(): readonly SignalLike[];
    bind(
      scope: LifetimeScope,
      sources: readonly SignalLike[],
      refresh: (value: unknown) => void,
    ): void;
  };
  reconciled: boolean;
}

function normalizeScalarRows(rows: readonly GeneratedElementProperty[]): ScalarRow[] {
  return rows.map((row) => {
    const type = row.type as ScalarType;
    const zero: string | number | boolean = type === 'boolean' ? false : type === 'number' ? 0 : '';
    return {
      name: row.name,
      attribute: (row.attribute as string).toLowerCase(),
      type,
      defaultValue:
        row.default === undefined || typeof row.default === 'function' ? zero : row.default,
    };
  });
}

function fromAttribute(row: ScalarRow, raw: string): unknown {
  if (row.type === 'boolean') return true;
  if (row.type === 'number') {
    const value = Number(raw);
    return Number.isNaN(value) ? 0 : value;
  }
  return raw;
}

function coerce(row: ScalarRow, value: unknown): unknown {
  if (value === null || value === undefined) return row.defaultValue;
  if (row.type === 'boolean') return Boolean(value);
  if (row.type === 'number') {
    return typeof value === 'number' ? value : fromAttribute(row, String(value));
  }
  return typeof value === 'string' ? value : String(value);
}

export function createScalarPropertySupport(
  rows: readonly GeneratedElementProperty[],
): DirectPropertySupport {
  const properties = normalizeScalarRows(rows);
  const byAttribute = new Map(properties.map((row) => [row.attribute, row] as const));
  const states = new WeakMap<HTMLElement, ElementScalarState>();

  function stateOf(element: HTMLElement): ElementScalarState {
    const state = states.get(element);
    if (state === undefined) {
      throw frameworkError('OEIR_DIRECT_PROPERTY_STATE_MISSING', 'state missing', {
        phase: 'csr',
      });
    }
    return state;
  }

  function write(element: HTMLElement, state: ElementScalarState, row: ScalarRow, next: unknown) {
    if (Object.is(state.backing[row.name], next)) return;
    state.backing[row.name] = next;
    state.version.value += 1;
  }

  function attach(element: HTMLElement): void {
    const backing: Record<string, unknown> = Object.create(null);
    const version = signal(0);
    for (const row of properties) backing[row.name] = row.defaultValue;
    const props: Readonly<Record<string, unknown>> = new Proxy(backing, {
      get(target, key) {
        version.value;
        return target[key as string];
      },
    });
    const propDepsFor = {
      select: (): readonly SignalLike[] => [version],
      bind(
        scope: LifetimeScope,
        sources: readonly SignalLike[],
        refresh: (value: unknown) => void,
      ): void {
        for (const source of new Set(sources)) {
          bindSignalWrites(scope, source, 'props', (value) => runUntracked(() => refresh(value)));
        }
      },
    };
    states.set(element, { props, backing, version, propDepsFor, reconciled: false });
  }

  function install(constructor: { prototype: HTMLElement }): void {
    for (const row of properties) {
      Object.defineProperty(constructor.prototype, row.name, {
        configurable: true,
        enumerable: false,
        get(this: HTMLElement): unknown {
          return stateOf(this).backing[row.name];
        },
        set(this: HTMLElement, value: unknown): void {
          const state = stateOf(this);
          write(this, state, row, coerce(row, value));
        },
      });
    }
  }

  function applyAttribute(element: HTMLElement, name: string, value: string | null): void {
    const row = byAttribute.get(name.toLowerCase());
    if (row === undefined) return;
    write(
      element,
      stateOf(element),
      row,
      value === null ? row.defaultValue : fromAttribute(row, value),
    );
  }

  function reconcile(element: HTMLElement): void {
    const state = stateOf(element);
    if (state.reconciled) return;
    for (const row of properties) {
      if (!Object.prototype.hasOwnProperty.call(element, row.name)) continue;
      const descriptor = Object.getOwnPropertyDescriptor(element, row.name);
      if (descriptor === undefined || !('value' in descriptor)) continue;
      if (descriptor.configurable === false) {
        throw frameworkError(
          'OEIR_SHELL_PRE_UPGRADE_PROPERTY_LOCKED',
          'OEIR_SHELL_PRE_UPGRADE_PROPERTY_LOCKED',
          { phase: 'csr' },
        );
      }
      delete (element as unknown as Record<string, unknown>)[row.name];
      if (descriptor.value != null && descriptor.value !== row.defaultValue) {
        write(element, state, row, coerce(row, descriptor.value));
      }
    }
    state.reconciled = true;
  }

  return {
    attributes: properties.map((row) => row.attribute),
    attach,
    install,
    applyAttribute,
    reconcile,
    channels(element: HTMLElement) {
      const state = stateOf(element);
      return { props: state.props, version: state.version, propDepsFor: state.propDepsFor };
    },
  };
}

/** Options shared by the production scalar direct client factories. */
export interface DirectScalarFactoryOptions {
  readonly properties: readonly GeneratedElementProperty[];
}

/** Production shadow-open scalar island driver (no recipe envelope). */
export type DirectScalarShadowOptions = Omit<
  DirectShadowProjectionOptions,
  'styleSupport' | 'themeSupport' | 'propertySupport'
> &
  DirectScalarFactoryOptions;

export function createDirectScalarShadowClient(
  options: DirectScalarShadowOptions,
): GeneratedElementConstructor {
  const { properties, ...rest } = options;
  return createDirectShadowClientLean({
    ...rest,
    propertySupport: createScalarPropertySupport(properties),
  });
}

/** Production light-root scalar island driver (raw projection). */
export type DirectScalarLightOptions = Omit<
  DirectShadowProjectionOptions,
  'styleSupport' | 'themeSupport' | 'propertySupport'
> &
  DirectScalarFactoryOptions;

export function createDirectScalarLightElementClass(
  options: DirectScalarLightOptions,
): GeneratedElementConstructor {
  const { properties, ...rest } = options;
  return createDirectLightClientBase({
    ...rest,
    loadClaimRecovery: loadGeneratedClaimRecovery,
    propertySupport: createScalarPropertySupport(properties),
  });
}
