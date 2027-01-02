/** Unsubscribe callback returned by subscriptions and effects. */
export type Unsubscribe = () => void;

/** Minimal read-only signal protocol shared across packages. */
export interface ReadonlySignal<T> {
  readonly value: T;
  peek(): T;
  subscribe(fn: (value: T) => void): Unsubscribe;
}

/** Writable signal protocol. */
export interface WritableSignal<T> extends ReadonlySignal<T> {
  value: T;
}

/** Alias for writable signals. */
export type Signal<T> = WritableSignal<T>;
