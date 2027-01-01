/**
 * Zero-dependency Lit `ReactiveController` adapter for OpenElement's
 * Community Context Protocol (`context-request`) signals.
 *
 * The controller carries no runtime dependency on `lit` or
 * `@openelement/element`: it talks to its host through the structural
 * `addController` / `requestUpdate` contract and to ancestor OpenElement
 * providers through standard bubbling `context-request` events.
 *
 * A token may provide either a shared OpenElement Signal (`Context<Signal<T>>`)
 * or a plain value (`Context<T>`). When the resolved value is signal-like, the
 * controller subscribes to it, mirrors its `.value` through `controller.value`,
 * and calls `host.requestUpdate()` on every change. It releases both the
 * provider bridge and the signal subscription on `hostDisconnected()` and
 * re-requests context on `hostConnected()`, so disconnect/reconnect cycles
 * never leak subscriptions.
 */
import type { Context } from '@openelement/element';

/** Structural subset of Lit's `ReactiveController` lifecycle. */
export interface LitReactiveController {
  hostConnected?(): void;
  hostDisconnected?(): void;
  hostUpdate?(): void;
  hostUpdated?(): void;
}

/** Structural subset of Lit's `ReactiveControllerHost`. */
export interface LitReactiveHost extends EventTarget {
  requestUpdate(): void;
  addController?(controller: LitReactiveController): void;
  removeController?(controller: LitReactiveController): void;
}

/** Minimal signal protocol accepted from a context value. */
export interface ObservableSignal<T> {
  readonly value: T;
  subscribe(callback: (value: T) => void): () => void;
}

/** The value a token carries, unwrapped when it is a signal. */
export type ContextValue<C> = C extends ObservableSignal<infer T> ? T : C;

/** Options for {@linkcode LitContextController}. */
export interface LitContextControllerOptions<T> {
  /** Value (or thunk) used until a provider answers, or when none exists. */
  fallback?: T | (() => T);
}

interface ContextRequestEvent<C> extends Event {
  context: symbol;
  contextTarget: EventTarget;
  callback: (value: C, unsubscribe?: () => void) => void;
  subscribe: boolean;
}

function isObservableSignal<T>(value: unknown): value is ObservableSignal<T> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'value' in value &&
    typeof (value as { subscribe?: unknown }).subscribe === 'function'
  );
}

/**
 * Lit `ReactiveController` that resolves a Community Context Protocol token
 * from the nearest ancestor OpenElement provider and exposes its current value
 * reactively.
 */
export class LitContextController<C> implements LitReactiveController {
  /** The token requested on connect. */
  readonly context: Context<C>;
  readonly #host: LitReactiveHost;
  readonly #fallback: (() => ContextValue<C>) | undefined;
  #providerCleanup: (() => void) | undefined;
  #signalCleanup: (() => void) | undefined;
  #signal: ObservableSignal<ContextValue<C>> | undefined;
  #value: ContextValue<C> | undefined;
  #hasValue = false;
  #connected = false;

  constructor(
    host: LitReactiveHost,
    context: Context<C>,
    options: LitContextControllerOptions<ContextValue<C>> = {},
  ) {
    this.#host = host;
    this.context = context;
    const fallback = options.fallback;
    this.#fallback =
      typeof fallback === 'function'
        ? (fallback as () => ContextValue<C>)
        : fallback === undefined
          ? undefined
          : () => fallback;
    host.addController?.(this);
  }

  /** Current context value (unwrapped when the provided value is a signal), or the fallback. */
  get value(): ContextValue<C> | undefined {
    if (this.#hasValue) return this.#value;
    return this.#fallback?.();
  }

  /** The resolved signal, when the provider supplied a signal-like value. */
  get signal(): ObservableSignal<ContextValue<C>> | undefined {
    return this.#signal;
  }

  /**
   * Write a new value to the resolved signal. Returns `false` when no signal
   * has been resolved (for example while standalone or SSR-rendered), leaving
   * the caller free to update its own fallback state.
   */
  set(next: ContextValue<C>): boolean {
    const signal = this.#signal;
    if (!signal) return false;
    try {
      (signal as { value: ContextValue<C> }).value = next;
      return true;
    } catch {
      return false;
    }
  }

  hostConnected(): void {
    if (this.#connected) return;
    this.#connected = true;
    this.#release();
    if (typeof this.#host.dispatchEvent !== 'function') return;
    const request = new Event('context-request', {
      bubbles: true,
      composed: true,
    }) as ContextRequestEvent<C>;
    request.context = this.context.key;
    request.contextTarget = this.#host;
    request.subscribe = true;
    request.callback = (value, unsubscribe) => {
      if (unsubscribe) {
        this.#providerCleanup?.();
        this.#providerCleanup = unsubscribe;
      }
      if (!this.#connected) {
        unsubscribe?.();
        return;
      }
      this.#apply(value);
    };
    this.#host.dispatchEvent(request);
  }

  hostDisconnected(): void {
    if (!this.#connected) return;
    this.#connected = false;
    this.#release();
  }

  #apply(value: C): void {
    const previous = this.value;
    const previousSignalCleanup = this.#signalCleanup;
    this.#signalCleanup = undefined;
    this.#signal = undefined;
    previousSignalCleanup?.();

    if (isObservableSignal<ContextValue<C>>(value)) {
      const signal = value;
      this.#signal = signal;
      const initial = signal.value;
      this.#value = initial;
      this.#hasValue = true;
      let subscribing = true;
      const unsubscribe = signal.subscribe((next) => {
        if (subscribing && Object.is(next, initial)) return;
        this.#value = next;
        this.#hasValue = true;
        this.#host.requestUpdate();
      });
      subscribing = false;
      this.#signalCleanup = unsubscribe;
      if (!Object.is(previous, initial)) this.#host.requestUpdate();
      return;
    }

    const plain = value as ContextValue<C>;
    this.#value = plain;
    this.#hasValue = true;
    if (!Object.is(previous, plain)) this.#host.requestUpdate();
  }

  #release(): void {
    const signalCleanup = this.#signalCleanup;
    const providerCleanup = this.#providerCleanup;
    this.#signalCleanup = undefined;
    this.#providerCleanup = undefined;
    this.#signal = undefined;
    this.#value = undefined;
    this.#hasValue = false;
    try {
      signalCleanup?.();
    } finally {
      providerCleanup?.();
    }
  }
}
