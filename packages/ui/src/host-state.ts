/**
 * The ONE per-host mutable state store for the UI primitives (S2-09).
 *
 * Compiled components carry only their declared property fields; ephemeral
 * imperative state (modal-session flags, pointer/focus bookkeeping, pending
 * timers) lives here, keyed by the host object. The store is a WeakMap, so a
 * host's record is garbage-collected with the host — but "GC eventually" is not
 * the same as "released at teardown", so the module also owns the explicit
 * reset the element-lifetime dispose hook calls.
 *
 * Every slot is written through a SCOPED, TYPED accessor: `createHostStateScope`
 * takes the owning module's schema once and prefixes slot names with its
 * namespace. Each module can clear its own slots without disturbing other scopes.
 *
 * @module ./host-state.ts
 */

/** The per-host slot table: every scoped slot is `${namespace}:${key}`. */
const stores = new WeakMap<object, Map<string, unknown>>();

function storeOf(host: object): Map<string, unknown> {
  let store = stores.get(host);
  if (store === undefined) {
    store = new Map();
    stores.set(host, store);
  }
  return store;
}

/**
 * One owning module's typed view of the per-host store.
 *
 * The schema (`T`) is declared by the module that owns the slots, so a key that
 * is not in the schema — or a value of the wrong type — is a type error at the
 * call site instead of a silent second slot.
 */
export interface HostStateScope<T extends Record<string, unknown>> {
  /** The slot-name namespace this scope owns. */
  readonly namespace: string;
  /** Read the host's `key` slot, initializing it with `init()` on first use. */
  read<K extends keyof T & string>(host: object, key: K, init: () => T[K]): T[K];
  /** Overwrite the host's `key` slot. */
  write<K extends keyof T & string>(host: object, key: K, value: T[K]): void;
  /** Drop this scope's slots for `host` (idempotent). */
  clear(host: object): void;
}

/** Define one module's typed, namespaced face over the per-host store. */
export function createHostStateScope<T extends Record<string, unknown>>(
  namespace: string,
): HostStateScope<T> {
  const prefix = `${namespace}:`;
  return {
    namespace,
    read<K extends keyof T & string>(host: object, key: K, init: () => T[K]): T[K] {
      const store = storeOf(host);
      const slot = prefix + key;
      if (!store.has(slot)) store.set(slot, init());
      return store.get(slot) as T[K];
    },
    write<K extends keyof T & string>(host: object, key: K, value: T[K]): void {
      storeOf(host).set(prefix + key, value);
    },
    clear(host: object): void {
      const store = stores.get(host);
      if (store === undefined) return;
      for (const key of [...store.keys()]) {
        if (key.startsWith(prefix)) store.delete(key);
      }
    },
  };
}

/**
 * Release EVERY per-host slot for `host`. The element-lifetime dispose hook
 * calls this once, so hidden state cannot outlive the instance even while the
 * host object itself is still referenced (a detached node, a test harness, a
 * reopened dialog using the same record). Idempotent.
 */
export function resetHostState(host: object): void {
  stores.delete(host);
}

/** How many slots the store currently holds for `host` (tests/teardown checks). */
export function hostStateSlotCount(host: object): number {
  return stores.get(host)?.size ?? 0;
}
