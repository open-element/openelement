import type { ReadonlySignal, Unsubscribe, WritableSignal } from '@openelement/protocol/signal';

/** Cleanup scope owning effects and listeners. */
export type Scope = Array<() => void>;

interface ReactiveNode {
  version: number;
  observers: Set<ReactiveNode>;
  sources: ReactiveNode[];
  sourceVersions: number[];
  dirty: boolean;
  kind: 0 | 1 | 2 | 3; // 0=signal, 1=computed, 2=effect, 3=disposed
  fn?: () => unknown;
  val?: unknown;
  cleanup?: () => void;
}

let activeObserver: ReactiveNode | null = null;
let activeScope: Scope | null = null;
let batchDepth = 0;
let pendingEffects: ReactiveNode[] = [];

const createNode = (kind: 0 | 1 | 2, fn?: () => unknown): ReactiveNode => ({
  version: 0,
  observers: new Set(),
  sources: [],
  sourceVersions: [],
  dirty: false,
  kind,
  fn,
});

const track = (src: ReactiveNode): void => {
  const obs = activeObserver;
  if (!obs) return;
  const idx = obs.sources.indexOf(src);
  if (idx < 0) {
    obs.sources.push(src);
    obs.sourceVersions.push(src.version);
    src.observers.add(obs);
  } else {
    obs.sourceVersions[idx] = src.version;
  }
};

const clearSources = (node: ReactiveNode): void => {
  for (const src of node.sources) src.observers.delete(node);
  node.sources = [];
  node.sourceVersions = [];
};

const runCleanup = (node: ReactiveNode): void => {
  const fn = node.cleanup;
  if (!fn) return;
  node.cleanup = undefined;
  fn();
};

const markDirty = (node: ReactiveNode): void => {
  if (node.dirty) return;
  node.dirty = true;
  if (node.kind === 2) pendingEffects.push(node);
  else for (const obs of node.observers) markDirty(obs);
};

const flushEffects = (): void => {
  if (batchDepth > 0) return;
  while (pendingEffects.length > 0) {
    const list = pendingEffects;
    pendingEffects = [];
    for (const node of list) {
      if (node.kind === 2) evaluate(node);
    }
  }
};

const evaluate = (node: ReactiveNode): void => {
  const wasDirty = node.kind === 2 && node.dirty;
  node.dirty = false;
  if (
    wasDirty &&
    node.sources.length > 0 &&
    !node.sources.some((src, i) => {
      if (src.kind === 1 && src.dirty) evaluate(src);
      return src.version !== node.sourceVersions[i];
    })
  ) {
    return;
  }
  if (node.kind === 2) runCleanup(node);
  const prev = activeObserver;
  activeObserver = node;
  clearSources(node);
  try {
    const next = node.fn!();
    if (node.kind === 1 && (node.version === 0 || !Object.is(next, node.val))) {
      node.val = next;
      node.version += 1;
    } else if (node.kind === 2 && typeof next === 'function') {
      node.cleanup = next as () => void;
    }
  } finally {
    activeObserver = prev;
  }
};

const makeSignalBox = <T>(read: () => T, write?: (value: T) => void): WritableSignal<T> => {
  const peek = (): T => untrack(read);
  const subscribe = (fn: (value: T) => void): Unsubscribe =>
    effect(() => {
      const val = read();
      untrack(() => fn(val));
    });
  if (!write) {
    return {
      get value(): T {
        return read();
      },
      peek,
      subscribe,
    } as ReadonlySignal<T> as WritableSignal<T>;
  }
  return {
    get value(): T {
      return read();
    },
    set value(value: T) {
      write(value);
    },
    peek,
    subscribe,
  };
};

/** Create a writable signal. */
export const signal = <T>(initial: T): WritableSignal<T> => {
  const node = createNode(0);
  node.val = initial;
  return makeSignalBox(
    (): T => {
      track(node);
      return node.val as T;
    },
    (next: T): void => {
      if (Object.is(next, node.val)) return;
      node.val = next;
      node.version += 1;
      for (const obs of node.observers) markDirty(obs);
      flushEffects();
    },
  );
};

/** Create a lazy, cached computed signal. */
export const computed = <T>(fn: () => T): ReadonlySignal<T> => {
  const node = createNode(1, fn);
  node.dirty = true;
  return makeSignalBox((): T => {
    track(node);
    if (node.dirty) evaluate(node);
    return node.val as T;
  });
};

/** Run a tracked effect immediately (supporting returned cleanup) and return its disposer. */
export const effect = (fn: () => void | (() => void)): Unsubscribe => {
  const node = createNode(2, fn);
  node.dirty = true;
  const dispose = (): void => {
    if (node.kind === 3) return;
    node.kind = 3;
    runCleanup(node);
    clearSources(node);
  };
  activeScope?.push(dispose);
  evaluate(node);
  return dispose;
};

/** Defer effect flushing until the outermost batch completes. */
export const batch = <T>(fn: () => T): T => {
  batchDepth += 1;
  try {
    return fn();
  } finally {
    if (--batchDepth === 0) flushEffects();
  }
};

/** Run a function without tracking signal reads as dependencies. */
export const untrack = <T>(fn: () => T): T => {
  const prev = activeObserver;
  activeObserver = null;
  try {
    return fn();
  } finally {
    activeObserver = prev;
  }
};

/** Create a cleanup scope, nested under the currently active scope. */
export const createScope = (): Scope => {
  const scope: Scope = [];
  activeScope?.push(() => disposeScope(scope));
  return scope;
};

/** Run a function with `scope` as the active cleanup scope. */
export const runWithScope = <T>(scope: Scope, fn: () => T): T => {
  const prev = activeScope;
  activeScope = scope;
  try {
    return fn();
  } finally {
    activeScope = prev;
  }
};

/** Register a cleanup callback on the active scope. */
export const onCleanup = (fn: () => void): void => {
  activeScope?.push(fn);
};

/** Dispose a scope, its child scopes and all registered cleanups. */
export const disposeScope = (scope: Scope): void => {
  const callbacks = scope.splice(0, scope.length);
  for (const fn of callbacks) fn();
};
