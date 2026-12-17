/**
 * Tracked props: the replaceable backing record behind per-read props getters
 * (JSX model §4.2a/§4.3, TSX-04/TSX-28).
 *
 * The approved owner ruling is that **props getters evaluate per read**: every
 * read of a props getter runs the getter body again in the reading context,
 * with no per-update-tick value cache and no de-duplication across bindings.
 * Most getters are compiler-emitted JavaScript (`get step() { return
 * step.value; }`) and need no runtime helper at all — the closure already reads
 * the defining scope every time.
 *
 * What keyed reuse adds is the one thing plain getters cannot express: the
 * value behind a prop must be replaceable WITHOUT recreating the props record,
 * the instance or the DOM (the invariant the Part Program list already enforces
 * through `itemBox`, blocks.ts:204-224). {@linkcode createTrackedProps} is that
 * mechanism one level up:
 *
 * - the props record has ONE stable identity for the instance's lifetime;
 * - each getter reads the current backing value on every read (per-read rule);
 * - {@linkcode TrackedProps.replace} swaps the whole backing record in one
 *   write, so existing effects re-run and event handlers that read the prop at
 *   dispatch time see the new value.
 * - each field owns its revision. A selector derives one notification from the
 *   fields it watches without evaluating any props getter.
 *
 * The props shape is the compile-time known prop set: getters are defined for
 * the keys present at creation and replacement must carry the same shape.
 *
 * @module ./props.ts
 */

import type { SignalLike } from '@openelement/protocol/signal';
import type { LifetimeScope } from '../lifetime-scope.ts';
import { bindSignalWrites, runUntracked } from './bindings.ts';
import { computed, signal } from '../../signal/preact-engine.ts';
import { runBatched } from '../../signal/preact-engine.ts';
import type { ReadonlySignal, WritableSignal } from '../../signal/types.ts';

/**
 * The replaceable props of one component instance.
 *
 * `props` is the record the generated mount reads; its identity never changes.
 * `replace` swaps the backing values without touching that identity.
 */
export interface TrackedProps<T extends object> {
  /** The stable per-instance props record (read-only). */
  readonly props: Readonly<T>;
  /** Whole-record revision for previously emitted modules and shell bookkeeping. */
  readonly version: WritableSignal<number>;
  /** Subscribe to a statically known set of fields without reading their values. */
  dependenciesFor(names: readonly string[]): readonly ReadonlySignal<number>[];
  /** Publish changes from live props after claiming a retained render snapshot. */
  invalidate(names: readonly string[]): void;
  /** Replace the backing values; the getter record identity, effects and DOM stay. */
  replace(next: T): void;
  /**
   * Per-key write: the element-shell path (`el.prop = x`, attribute replay,
   * pre-upgrade reconciliation) writes ONE declared row at a time, which a
   * whole-record `replace` cannot express without copying the record.
   * Returns whether the value changed (an equal write notifies nobody).
   */
  set<K extends keyof T & string>(name: K, value: T[K]): boolean;
  /**
   * Untracked internal read for the owner's own bookkeeping (attribute mirror,
   * form sync, property-change event payload). The author-facing record getter
   * is the tracked path; this one deliberately registers no dependency.
   */
  read<K extends keyof T & string>(name: K): T[K];
}

/** Build one stable props record with per-read accessors over replaceable backing. */
export function createTrackedProps<T extends object>(
  initial: T,
  options?: { readonly independentFields: true },
): TrackedProps<T> {
  let backing = initial;
  let independentFields = options?.independentFields === true;
  const props = {} as Record<string, unknown>;
  const keys = Object.keys(initial);
  const revisions = new Map<string, WritableSignal<number> | undefined>(
    keys.map((name) => [name, undefined]),
  );
  const version = signal(0);

  function fieldFor(name: string): WritableSignal<number> {
    let field = revisions.get(name);
    if (field === undefined) {
      field = signal(0);
      revisions.set(name, field);
    }
    return field;
  }

  function latestOf(fields: Iterable<ReadonlySignal<number>>): number {
    let latest = 0;
    for (const field of fields) latest = Math.max(latest, field.value);
    return latest;
  }

  const invalidate = (names: readonly string[]): void => {
    if (names.length === 0) return;
    const next = runUntracked(() => version.value) + 1;
    runBatched(() => {
      for (const name of names) {
        const field = revisions.get(name);
        if (field !== undefined) field.value = next;
      }
      version.value = next;
    });
  };

  for (const key of keys) {
    Object.defineProperty(props, key, {
      enumerable: true,
      get: () => {
        (independentFields ? fieldFor(key) : version).value;
        return backing[key as keyof T];
      },
    });
  }

  Object.freeze(props);
  const record: TrackedProps<T> = {
    props: props as Readonly<T>,
    version,
    dependenciesFor(names) {
      if (!independentFields) return [version];
      const fields = names.filter((name) => revisions.has(name)).map(fieldFor);
      if (fields.length <= 1) return fields;
      return [computed(() => latestOf(fields))];
    },
    invalidate,
    replace(next: T): void {
      backing = next;
      independentFields = false;
      if (keys.length > 0) invalidate(keys);
      else version.value += 1;
    },
    set<K extends keyof T & string>(name: K, value: T[K]): boolean {
      if (Object.is(backing[name], value)) return false;
      backing[name] = value;
      if (independentFields) invalidate([name]);
      else if (keys.length > 0) invalidate(keys);
      else version.value += 1;
      return true;
    },
    read<K extends keyof T & string>(name: K): T[K] {
      return backing[name];
    },
  };
  return Object.freeze(record);
}

/** Subscribe once to a generated binding's statically selected sources. */
export function bindPropWrites(
  scope: LifetimeScope,
  sources: readonly SignalLike[],
  refresh: (value: unknown) => void,
): void {
  const unique = [...new Set(sources)];
  if (unique.length === 0) return;
  const source =
    unique.length === 1 ? unique[0]! : computed(() => unique.map((dependency) => dependency.value));
  bindSignalWrites(scope, source, 'props', (value) => runUntracked(() => refresh(value)));
}

type PropNames = readonly string[] | null;
type ChildPropSources = readonly [name: string, sources: readonly SignalLike[], parent: PropNames];

interface PropDependencyChannel {
  select(names: PropNames): readonly SignalLike[];
  bind: typeof bindPropWrites;
  child(rows: readonly ChildPropSources[]): PropDependencyChannel;
}

/** Forward child-field dependencies without moving or evaluating the parent's getters. */
export function propDependencyChannel(
  select: PropDependencyChannel['select'],
): PropDependencyChannel {
  return {
    select,
    bind: bindPropWrites,
    child(rows) {
      if (rows.length === 0) return staticChildChannel;
      const members = new Map(rows.map((row) => [row[0], row] as const));
      return propDependencyChannel((names) => {
        const sources = new Set<SignalLike>();
        const parentNames = new Set<string>();
        let readsParentRecord = false;
        for (const name of names ?? members.keys()) {
          const row = members.get(name);
          if (row === undefined) continue;
          for (const source of row[1]) sources.add(source);
          if (row[2] === null) readsParentRecord = true;
          else for (const parentName of row[2]) parentNames.add(parentName);
        }
        if (readsParentRecord || parentNames.size > 0) {
          for (const source of select(readsParentRecord ? null : [...parentNames]))
            sources.add(source);
        }
        return [...sources];
      });
    },
  };
}

const staticChildChannel = propDependencyChannel(() => []);
