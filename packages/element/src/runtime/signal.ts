import type { ReadonlySignal, Unsubscribe, WritableSignal } from '@openelement/protocol/signal';

/** Cleanup scope owning effects and listeners. */
export type Scope = Array<() => void>;

interface ReactiveNode {
  v: number;
  o: Set<ReactiveNode>;
  s: Map<ReactiveNode, number>;
  d?: boolean;
  k: 0 | 1 | 2 | 3;
  f?: () => unknown;
  l?: unknown;
  c?: () => void;
}

let activeObserver: ReactiveNode | null = null;
let activeScope: Scope | null = null;
let batchDepth = 0;
let pendingEffects: ReactiveNode[] = [];

const createNode = (k: 0 | 1 | 2, f?: () => unknown): ReactiveNode => ({
  v: 0,
  o: new Set(),
  s: new Map(),
  k,
  f,
});

const track = (src: ReactiveNode): void => {
  const obs = activeObserver;
  if (obs) {
    obs.s.set(src, src.v);
    src.o.add(obs);
  }
};

const clearSources = (node: ReactiveNode): void => {
  for (const src of node.s.keys()) src.o.delete(node);
  node.s.clear();
};

const runCleanup = (node: ReactiveNode): void => {
  const fn = node.c;
  if (fn) {
    node.c = undefined;
    fn();
  }
};

const markDirty = (node: ReactiveNode): void => {
  if (node.d) return;
  node.d = true;
  if (node.k === 2) pendingEffects.push(node);
  else node.o.forEach(markDirty);
};

const flushEffects = (): void => {
  if (batchDepth) return;
  while (pendingEffects.length > 0) {
    const list = pendingEffects;
    pendingEffects = [];
    try {
      for (const node of list) if (node.k === 2) evaluate(node);
    } finally {
      for (const node of list) if (node.k === 2) node.d = false;
    }
  }
};

const evaluate = (node: ReactiveNode): void => {
  const wasDirty = node.k === 2 && node.d;
  node.d = false;
  if (wasDirty && node.s.size) {
    let unchanged = true;
    for (const [src, version] of node.s) {
      if (src.k === 1 && src.d) evaluate(src);
      if (src.v !== version) {
        unchanged = false;
        break;
      }
    }
    if (unchanged) return;
  }
  if (node.k === 2) runCleanup(node);
  const prev = activeObserver;
  activeObserver = node;
  clearSources(node);
  try {
    const next = node.f!();
    if (node.k === 1 && (!node.v || !Object.is(next, node.l))) {
      node.l = next;
      node.v += 1;
    } else if (node.k === 2 && typeof next === 'function') {
      node.c = next as () => void;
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
  node.l = initial;
  return makeSignalBox(
    (): T => {
      track(node);
      return node.l as T;
    },
    (next: T): void => {
      if (Object.is(next, node.l)) return;
      node.l = next;
      node.v += 1;
      for (const obs of node.o) markDirty(obs);
      flushEffects();
    },
  );
};

/** Create a lazy, cached computed signal. */
export const computed = <T>(fn: () => T): ReadonlySignal<T> => {
  const node = createNode(1, fn);
  node.d = true;
  return makeSignalBox((): T => {
    if (node.d) evaluate(node);
    track(node);
    return node.l as T;
  });
};

/** Run a tracked effect immediately (supporting returned cleanup) and return its disposer. */
export const effect = (fn: () => void | (() => void)): Unsubscribe => {
  const node = createNode(2, fn);
  node.d = true;
  const dispose = (): void => {
    if (node.k === 3) return;
    node.k = 3;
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
