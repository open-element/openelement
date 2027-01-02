import type { ReadonlySignal } from '@openelement/protocol/signal';
import { useHost } from './host.ts';
import { onCleanup, signal, untrack } from './signal.ts';

export const CONTEXT_REQUEST_EVENT = 'context-request';
export const CONTEXT_PROVIDER_EVENT = 'context-provider';

/** Typed context token shared by providers and consumers. */
export interface Context<T> {
  readonly key: symbol;
  readonly defaultValue: T;
}

/** The value a context carries, unwrapped when it is a signal. */
export type UnwrapSignal<T> = T extends ReadonlySignal<infer V> ? V : T;

type ContextCallback<T> = (value: T, unsubscribe?: () => void) => void;

type MutableRequest<T> = Event & {
  context?: unknown;
  contextTarget?: Element;
  callback?: ContextCallback<T>;
  subscribe?: boolean;
};

/** WCCG context-request event shape. */
export interface ContextRequestEvent<T = unknown> extends Event {
  readonly context: symbol;
  readonly contextTarget: Element;
  readonly callback: ContextCallback<T>;
  readonly subscribe: boolean;
}

/** Create a typed context token. */
export function createContext<T>(key: string | symbol, defaultValue?: T): Context<T> {
  return Object.freeze({
    key: typeof key === 'symbol' ? key : Symbol.for(key),
    defaultValue: defaultValue as T,
  });
}

interface SignalLike {
  readonly value: unknown;
  peek?(): unknown;
  subscribe(fn: (value: never) => void): () => void;
}

function isSignalLike(value: unknown): value is SignalLike {
  return (
    typeof value === 'object' &&
    value !== null &&
    'value' in value &&
    typeof (value as { subscribe?: unknown }).subscribe === 'function'
  );
}

function readSignal<T>(value: ReadonlySignal<T> | SignalLike): T {
  if (typeof value.peek === 'function') return value.peek() as T;
  return untrack(() => value.value) as T;
}

function dispatchAnnouncement(target: EventTarget, context: Context<unknown>): void {
  if (typeof target.dispatchEvent !== 'function') return;
  const event = new CustomEvent(CONTEXT_PROVIDER_EVENT, {
    bubbles: true,
    composed: true,
    detail: { context: context.key },
  }) as CustomEvent & { context?: unknown };
  event.context = context.key;
  target.dispatchEvent(event);
}

/** Attach a WCCG context provider to any EventTarget; returns its disposer. */
export function attachContextProvider<T>(
  target: EventTarget,
  context: Context<T>,
  value: T | ReadonlySignal<T>,
): () => void {
  let disposed = false;
  const listener = (event: Event): void => {
    const request = event as Event & Partial<ContextRequestEvent<T>>;
    if (request.context !== context.key && (request.context as unknown) !== (context as unknown)) {
      return;
    }
    if (typeof request.callback !== 'function') return;
    event.stopImmediatePropagation();
    // Deliver the provided value itself. A signal value is published as the
    // context value (its holder owns reactivity); consumers that want a
    // reactive projection subscribe to it on their side.
    request.callback(value as T, () => {});
  };

  target.addEventListener(CONTEXT_REQUEST_EVENT, listener);
  dispatchAnnouncement(target, context as Context<unknown>);

  return (): void => {
    if (disposed) return;
    disposed = true;
    target.removeEventListener(CONTEXT_REQUEST_EVENT, listener);
  };
}

/** Provide a context value from the active island host. */
export function provideContext<T>(context: Context<T>, value: T | ReadonlySignal<T>): () => void {
  const host = useHost();
  const dispose = attachContextProvider(host, context, value);
  onCleanup(dispose);
  return dispose;
}

function requestFromHost<T>(
  host: HTMLElement,
  context: Context<T>,
  callback: ContextCallback<T>,
): void {
  const event = new Event(CONTEXT_REQUEST_EVENT, {
    bubbles: true,
    composed: true,
  }) as MutableRequest<T>;
  event.context = context.key;
  event.contextTarget = host;
  event.callback = callback;
  event.subscribe = true;
  host.dispatchEvent(event);
}

function providerMatches(event: Event, key: symbol): boolean {
  const custom = event as CustomEvent<{ context?: unknown } | undefined>;
  const value = custom.detail?.context ?? (event as Event & { context?: unknown }).context;
  return value === undefined || value === key;
}

/** Consume the nearest ancestor provider through WCCG context-request. */
export function useContext<T>(context: Context<T>): ReadonlySignal<T> {
  const host = useHost();
  const local = signal(context.defaultValue);
  let providerUnsubscribe: (() => void) | undefined;
  const release = (): void => {
    const unsubscribe = providerUnsubscribe;
    providerUnsubscribe = undefined;
    unsubscribe?.();
  };
  let signalCleanup: (() => void) | undefined;
  const releaseSignal = (): void => {
    const cleanup = signalCleanup;
    signalCleanup = undefined;
    cleanup?.();
  };
  const request = (): void => {
    release();
    releaseSignal();
    requestFromHost(host, context, (value: T, unsubscribe?: () => void) => {
      if (typeof unsubscribe === 'function') providerUnsubscribe = unsubscribe;
      releaseSignal();
      if (isSignalLike(value)) {
        const source = value as unknown as ReadonlySignal<T>;
        local.value = readSignal<T>(source);
        signalCleanup = source.subscribe((next: T) => {
          local.value = next;
        });
      } else {
        local.value = value;
      }
    });
  };
  const onProvider = (event: Event): void => {
    if (!providerMatches(event, context.key)) return;
    request();
  };
  const doc = host.ownerDocument ?? globalThis.document;
  request();
  doc?.addEventListener(CONTEXT_PROVIDER_EVENT, onProvider);
  onCleanup(() => {
    doc?.removeEventListener(CONTEXT_PROVIDER_EVENT, onProvider);
    release();
    releaseSignal();
  });
  return local;
}

/** Structural host contract for Lit's ReactiveController protocol. */
export interface LitReactiveHost extends EventTarget {
  readonly ownerDocument?: Document | null;
  addController?(controller: unknown): void;
  requestUpdate?(): void;
}

/** Zero-dependency Lit ReactiveController consuming WCCG context-request. */
export class LitContextController<T> {
  readonly host: LitReactiveHost;
  readonly context: Context<T>;
  private readonly fallback?: () => UnwrapSignal<T>;
  private readonly callback?: (value: UnwrapSignal<T>) => void;
  private providerCleanup?: () => void;
  private signalCleanup?: () => void;
  private signal?: ReadonlySignal<UnwrapSignal<T>>;
  private rawValue?: T;
  private hasValue = false;
  private connected = false;
  private readonly onProvider: (event: Event) => void;

  constructor(
    host: LitReactiveHost,
    context: Context<T>,
    options?:
      | {
          fallback?: UnwrapSignal<T> | (() => UnwrapSignal<T>);
          callback?: (value: UnwrapSignal<T>) => void;
        }
      | ((value: UnwrapSignal<T>) => void),
  ) {
    this.host = host;
    this.context = context;
    const callback = typeof options === 'function' ? options : options?.callback;
    this.callback = callback;
    if (typeof options === 'function') {
      this.fallback = undefined;
    } else if (typeof options?.fallback === 'function') {
      this.fallback = options.fallback as () => UnwrapSignal<T>;
    } else if (options?.fallback !== undefined) {
      const fallback = options.fallback;
      this.fallback = () => fallback;
    }
    this.onProvider = (event: Event): void => {
      if (providerMatches(event, context.key)) this.connect();
    };
    host.addController?.(this);
  }

  /** Current context value (unwrapped when the provided value is a signal). */
  get value(): UnwrapSignal<T> | undefined {
    if (this.hasValue) {
      if (this.signal) return readSignal<UnwrapSignal<T>>(this.signal);
      return this.rawValue as unknown as UnwrapSignal<T>;
    }
    return this.fallback?.();
  }

  /** Write a new value to a provided writable signal, when one is resolved. */
  set(next: UnwrapSignal<T>): boolean {
    const signal = this.signal as unknown as { value: UnwrapSignal<T> } | undefined;
    if (!signal) return false;
    try {
      signal.value = next;
      return true;
    } catch {
      return false;
    }
  }

  hostConnected(): void {
    if (this.connected) return;
    this.connected = true;
    const doc = this.host.ownerDocument ?? globalThis.document;
    doc?.addEventListener(CONTEXT_PROVIDER_EVENT, this.onProvider);
    this.connect();
  }

  hostDisconnected(): void {
    if (!this.connected) return;
    this.connected = false;
    const doc = this.host.ownerDocument ?? globalThis.document;
    doc?.removeEventListener(CONTEXT_PROVIDER_EVENT, this.onProvider);
    this.release();
  }

  private release(): void {
    const signalCleanup = this.signalCleanup;
    const providerCleanup = this.providerCleanup;
    this.signalCleanup = undefined;
    this.providerCleanup = undefined;
    this.signal = undefined;
    this.rawValue = undefined;
    this.hasValue = false;
    try {
      signalCleanup?.();
    } finally {
      providerCleanup?.();
    }
  }

  private apply(value: T): void {
    const previous = this.value;
    this.signalCleanup?.();
    this.signalCleanup = undefined;
    this.signal = undefined;
    if (isSignalLike(value)) {
      const source = value as unknown as ReadonlySignal<UnwrapSignal<T>>;
      this.signal = source;
      this.hasValue = true;
      let subscribing = true;
      let initial: UnwrapSignal<T> | undefined;
      this.signalCleanup = source.subscribe((next) => {
        if (subscribing) {
          initial = next;
          this.callback?.(next);
          return;
        }
        this.callback?.(next);
        this.host.requestUpdate?.();
      });
      subscribing = false;
      const current = this.signal ? readSignal<UnwrapSignal<T>>(this.signal) : initial;
      if (!Object.is(previous, current)) this.host.requestUpdate?.();
      return;
    }
    this.rawValue = value;
    this.hasValue = true;
    this.callback?.(value as unknown as UnwrapSignal<T>);
    if (!Object.is(previous, value as unknown as UnwrapSignal<T>)) this.host.requestUpdate?.();
  }

  private connect(): void {
    this.release();
    requestFromHost(this.host as unknown as HTMLElement, this.context, (value, unsubscribe) => {
      if (!this.connected) {
        unsubscribe?.();
        return;
      }
      if (typeof unsubscribe === 'function') this.providerCleanup = unsubscribe;
      this.apply(value);
    });
  }
}
