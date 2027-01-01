import type { ReadonlySignal } from '@openelement/protocol/signal';
import { useHost } from './host.ts';
import { onCleanup, signal, untrack } from './signal.ts';

export const CONTEXT_REQUEST_EVENT = 'context-request';
export const CONTEXT_PROVIDER_EVENT = 'context-provider';

/** Typed context token shared by providers and consumers. */
export interface Context<T> {
  readonly key: string | symbol;
  readonly defaultValue: T;
}

type ContextCallback<T> = (value: T, unsubscribe?: () => void) => void;

type MutableRequest<T> = Event & {
  context?: unknown;
  contextTarget?: Element;
  callback?: ContextCallback<T>;
  subscribe?: boolean;
};

/** WCCG context-request event shape. */
export interface ContextRequestEvent<T = unknown> extends Event {
  readonly context: string | symbol;
  readonly contextTarget: Element;
  readonly callback: ContextCallback<T>;
  readonly subscribe: boolean;
}

/** Create a typed context token. */
export function createContext<T>(key: string | symbol, defaultValue?: T): Context<T> {
  return Object.freeze({ key, defaultValue: defaultValue as T });
}

function isSignalLike<T>(value: T | ReadonlySignal<T>): value is ReadonlySignal<T> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'value' in value &&
    typeof (value as ReadonlySignal<T>).subscribe === 'function'
  );
}

function readSignal<T>(value: ReadonlySignal<T>): T {
  if (typeof value.peek === 'function') return value.peek();
  return untrack(() => value.value);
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
  const source = isSignalLike(value) ? value : null;
  let disposed = false;
  const active = new Set<() => void>();

  const listener = (event: Event): void => {
    const request = event as Event & Partial<ContextRequestEvent<T>>;
    if (request.context !== context.key && (request.context as unknown) !== (context as unknown)) {
      return;
    }
    if (typeof request.callback !== 'function') return;
    event.stopImmediatePropagation();
    if (request.subscribe !== true) {
      request.callback(source ? readSignal(source) : (value as T));
      return;
    }
    if (!source) {
      request.callback(value as T, () => {});
      return;
    }
    let delivered = false;
    let cancelled = false;
    let stop: () => void = () => {};
    const unsubscribe = (): void => {
      cancelled = true;
      active.delete(unsubscribe);
      stop();
    };
    active.add(unsubscribe);
    stop = source.subscribe((next) => {
      delivered = true;
      request.callback!(next, unsubscribe);
    });
    if (cancelled) stop();
    else if (!delivered) {
      delivered = true;
      request.callback(readSignal(source), unsubscribe);
    }
  };

  target.addEventListener(CONTEXT_REQUEST_EVENT, listener);
  dispatchAnnouncement(target, context as Context<unknown>);

  return (): void => {
    if (disposed) return;
    disposed = true;
    target.removeEventListener(CONTEXT_REQUEST_EVENT, listener);
    for (const unsubscribe of [...active]) unsubscribe();
    active.clear();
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

function providerMatches(event: Event, key: string | symbol): boolean {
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
  const request = (): void => {
    release();
    requestFromHost(host, context, (value: T, unsubscribe?: () => void) => {
      if (typeof unsubscribe === 'function') providerUnsubscribe = unsubscribe;
      local.value = value;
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
  value: T;
  private readonly callback?: (value: T) => void;
  private unsubscribe?: () => void;
  private readonly onProvider: (event: Event) => void;

  constructor(host: LitReactiveHost, context: Context<T>, callback?: (value: T) => void) {
    this.host = host;
    this.context = context;
    this.callback = callback;
    this.value = context.defaultValue;
    this.onProvider = (event: Event): void => {
      if (providerMatches(event, context.key)) this.connect();
    };
    host.addController?.(this);
  }

  hostConnected(): void {
    const doc = this.host.ownerDocument ?? globalThis.document;
    doc?.addEventListener(CONTEXT_PROVIDER_EVENT, this.onProvider);
    this.connect();
  }

  hostDisconnected(): void {
    const doc = this.host.ownerDocument ?? globalThis.document;
    doc?.removeEventListener(CONTEXT_PROVIDER_EVENT, this.onProvider);
    this.release();
  }

  private release(): void {
    const unsubscribe = this.unsubscribe;
    this.unsubscribe = undefined;
    unsubscribe?.();
  }

  private connect(): void {
    this.release();
    requestFromHost(this.host as unknown as HTMLElement, this.context, (value, unsubscribe) => {
      if (typeof unsubscribe === 'function') this.unsubscribe = unsubscribe;
      this.value = value;
      this.callback?.(value);
      this.host.requestUpdate?.();
    });
  }
}
