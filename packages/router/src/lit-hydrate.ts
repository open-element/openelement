/**
 * @openelement/router/lit/hydrate — zero-runtime-dependency Lit hydration
 * helpers and Context Protocol adapter. This module deliberately imports
 * nothing from `@openelement/element/runtime`, keeping Lit islands free of the
 * OpenElement runtime chunk.
 */
import '@lit-labs/ssr-client/lit-element-hydrate-support.js';

const CONTEXT_REQUEST_EVENT = 'context-request';
const CONTEXT_PROVIDER_EVENT = 'context-provider';

/** Minimal signal protocol accepted from a context value. */
export interface ObservableSignal<T> {
  readonly value: T;
  peek?(): T;
  subscribe(callback: (value: T) => void): () => void;
}

/** Structural context token (the router adapter does not import element runtime). */
export interface LitContext<T> {
  readonly key: symbol;
  readonly defaultValue: T;
}

/** The value a token carries, unwrapped when it is a signal. */
export type ContextValue<C> = C extends ObservableSignal<infer T> ? T : C;

/** Alias describing the unwrapped value of a context generic. */
export type UnwrapSignal<T> = ContextValue<T>;

/** Structural subset of Lit's ReactiveController lifecycle. */
export interface LitReactiveController {
  hostConnected?(): void;
  hostDisconnected?(): void;
}

/** Structural subset of Lit's ReactiveControllerHost. */
export interface LitReactiveHost extends EventTarget {
  readonly ownerDocument?: Document | null;
  addController?(controller: LitReactiveController): void;
  removeController?(controller: LitReactiveController): void;
  requestUpdate?(): void;
}

/** Options for {@link LitContextController}. */
export interface LitContextControllerOptions<T> {
  fallback?: T | (() => T);
}

type ContextCallback<C> = (value: C, unsubscribe?: () => void) => void;

interface ContextRequestEvent<C> extends Event {
  context: symbol;
  contextTarget: EventTarget;
  callback: ContextCallback<C>;
  subscribe: boolean;
}

function isObservableSignal(value: unknown): value is ObservableSignal<unknown> {
  return (
    typeof value === 'object' &&
    value !== null &&
    'value' in value &&
    typeof (value as { subscribe?: unknown }).subscribe === 'function'
  );
}

function readSignal<T>(signal: ObservableSignal<T>): T {
  if (typeof signal.peek === 'function') return signal.peek();
  return signal.value;
}

/**
 * Lit `ReactiveController` that requests a Community Context Protocol token
 * from the nearest ancestor provider, subscribes to provided signals and
 * triggers `host.requestUpdate()` when the value changes.
 */
export class LitContextController<C> implements LitReactiveController {
  readonly context: LitContext<C>;
  readonly #host: LitReactiveHost;
  readonly #fallback: (() => ContextValue<C>) | undefined;
  #providerCleanup: (() => void) | undefined;
  #signalCleanup: (() => void) | undefined;
  #signal: ObservableSignal<ContextValue<C>> | undefined;
  #rawValue: C | undefined;
  #hasValue = false;
  #connected = false;
  #onProvider: (event: Event) => void;

  constructor(
    host: LitReactiveHost,
    context: LitContext<C>,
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
    this.#onProvider = (event: Event): void => {
      const custom = event as CustomEvent<{ context?: unknown } | undefined>;
      const key = custom.detail?.context ?? (event as Event & { context?: unknown }).context;
      if (key === undefined || key === context.key) this.#connect();
    };
    host.addController?.(this);
  }

  /** Current context value (unwrapped when the provided value is a signal). */
  get value(): ContextValue<C> | undefined {
    if (this.#hasValue) {
      if (this.#signal) return readSignal(this.#signal);
      return this.#rawValue as unknown as ContextValue<C>;
    }
    return this.#fallback?.();
  }

  /** Write a new value to a provided writable signal, when one is resolved. */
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
    const doc = this.#host.ownerDocument ?? globalThis.document;
    doc?.addEventListener(CONTEXT_PROVIDER_EVENT, this.#onProvider);
    this.#connect();
  }

  hostDisconnected(): void {
    if (!this.#connected) return;
    this.#connected = false;
    const doc = this.#host.ownerDocument ?? globalThis.document;
    doc?.removeEventListener(CONTEXT_PROVIDER_EVENT, this.#onProvider);
    this.#release();
  }

  #createRequest(): ContextRequestEvent<C> {
    const request = new Event(CONTEXT_REQUEST_EVENT, {
      bubbles: true,
      composed: true,
    }) as ContextRequestEvent<C>;
    request.context = this.context.key;
    request.contextTarget = this.#host;
    request.callback = (value, unsubscribe) => {
      if (!this.#connected) {
        unsubscribe?.();
        return;
      }
      if (typeof unsubscribe === 'function') {
        this.#providerCleanup?.();
        this.#providerCleanup = unsubscribe;
      }
      this.#apply(value);
    };
    request.subscribe = true;
    return request;
  }

  #apply(value: C): void {
    const previous = this.value;
    this.#signalCleanup?.();
    this.#signalCleanup = undefined;
    this.#signal = undefined;
    if (isObservableSignal(value)) {
      const signal = value as ObservableSignal<ContextValue<C>>;
      this.#signal = signal;
      this.#hasValue = true;
      let subscribing = true;
      this.#signalCleanup = signal.subscribe(() => {
        if (subscribing) return;
        this.#host.requestUpdate?.();
      });
      subscribing = false;
      const current = readSignal(signal);
      if (!Object.is(previous, current)) this.#host.requestUpdate?.();
      return;
    }
    this.#rawValue = value;
    this.#hasValue = true;
    const plain = value as unknown as ContextValue<C>;
    if (!Object.is(previous, plain)) this.#host.requestUpdate?.();
  }

  #connect(): void {
    this.#release();
    this.#host.dispatchEvent(this.#createRequest());
  }

  #release(): void {
    const signalCleanup = this.#signalCleanup;
    const providerCleanup = this.#providerCleanup;
    this.#signalCleanup = undefined;
    this.#providerCleanup = undefined;
    this.#signal = undefined;
    this.#rawValue = undefined;
    this.#hasValue = false;
    try {
      signalCleanup?.();
    } finally {
      providerCleanup?.();
    }
  }
}

function collectDeferred(
  root: ParentNode,
  tagNames: ReadonlySet<string> | null,
  out: Element[],
): void {
  const maybeElement = root as Partial<Element>;
  if (
    typeof maybeElement.matches === 'function' &&
    typeof maybeElement.tagName === 'string' &&
    (!tagNames || tagNames.has(maybeElement.tagName.toLowerCase()))
  ) {
    out.push(root as Element);
  }
  for (const element of root.querySelectorAll('*')) {
    if (
      element.hasAttribute('defer-hydration') &&
      (!tagNames || tagNames.has(element.tagName.toLowerCase()))
    ) {
      out.push(element);
    }
    if (element.shadowRoot) collectDeferred(element.shadowRoot, tagNames, out);
  }
}

/**
 * Release `defer-hydration` on Lit DSD hosts inside `root` (including open
 * shadow roots). When `tagNames` is omitted every deferred host is released.
 */
export function hydrateLitShadowRoot(root?: ParentNode, tagNames?: readonly string[]): number {
  const container = root ?? (typeof document === 'undefined' ? null : document);
  if (!container) return 0;
  const wanted =
    tagNames && tagNames.length > 0 ? new Set(tagNames.map((tag) => tag.toLowerCase())) : null;
  const targets: Element[] = [];
  collectDeferred(container, wanted, targets);
  let released = 0;
  for (const element of targets) {
    if (!element.hasAttribute('defer-hydration')) continue;
    element.removeAttribute('defer-hydration');
    released += 1;
  }
  return released;
}

/** Release deferred hydration for one or more Lit custom-element tags. */
export function hydrateLitElements(...tags: string[]): number {
  if (tags.length === 0) return hydrateLitShadowRoot();
  return hydrateLitTags(tags);
}

/** Release multiple SSR-rendered Lit custom-element tags in one DOM pass. */
export function hydrateLitTags(tagNames: readonly string[], root?: ParentNode): number {
  if (tagNames.length === 0) return 0;
  return hydrateLitShadowRoot(root, tagNames);
}

/** Wait until `tagName` is registered, then release its deferred instances. */
export async function whenLitDefined(tagName: string, root?: ParentNode): Promise<number> {
  const registry = globalThis.customElements;
  if (!registry) return 0;
  if (!registry.get(tagName)) await registry.whenDefined(tagName);
  return hydrateLitTags([tagName], root);
}
