import {
  kebabToCamel,
  PROP_SEED_ATTR,
  safeParsePropSeed,
  SSR_LIGHT_ATTR,
  type RootMode,
} from '@openelement/protocol/island';
import {
  isForbiddenPropKey,
  isUnsafeUrlValue,
  STYLE_LINK_MARKER_ATTR,
} from '@openelement/protocol/security';
import { OpenElementError } from '@openelement/protocol/errors';
import { type RuntimeEnv, active, runInEnv } from './env.ts';
import { type Scope, createScope, disposeScope, onCleanup, runWithScope } from './signal.ts';

/** Context handed to an island's `mount()` implementation. */
export interface IslandMountContext {
  readonly root: Node;
  readonly host: HTMLElement;
  readonly hydrate: boolean;
  readonly props: Record<string, unknown>;
  readonly internals?: ElementInternals;
}

/** Declarative island definition consumed by {@link defineIsland}. */
export interface IslandDefinition {
  root?: RootMode;
  shadowDelegatesFocus?: boolean;
  formAssociated?: boolean;
  observedAttributes?: readonly string[];
  styles?: readonly string[];
  mount(ctx: IslandMountContext): void;
}

/** Options for `emit()`. */
export interface EmitOptions {
  bubbles?: boolean;
  composed?: boolean;
  cancelable?: boolean;
}

/** Environment passed to `onConnect()` callbacks. */
export interface LifecycleEnv {
  readonly host: HTMLElement;
}

type PropHook = (value: unknown) => void;
type ErrHook = (error: unknown) => void;
type CleanupHook = (env: LifecycleEnv) => void | (() => void);

interface HostState extends RuntimeEnv {
  s: Scope | null;
  m: boolean;
  p: Record<string, unknown>;
  o: Record<string, unknown>;
  r: ShadowRoot | null;
  t: boolean;
  c?: CleanupHook[];
  e?: ErrHook[];
  f?: Map<string, PropHook[]>;
}

const HOST_STATE: unique symbol = Symbol('oe.host');

const stateOf = (host: HTMLElement): HostState =>
  (host as unknown as { [HOST_STATE]: HostState })[HOST_STATE];

function currentState(): HostState | undefined {
  return active as HostState | undefined;
}

function injectStyles(root: ShadowRoot, list: readonly string[] = []): void {
  const seen = new Set<string>();
  for (const el of root.querySelectorAll(`link[${STYLE_LINK_MARKER_ATTR}]`)) {
    seen.add((el as HTMLLinkElement).href);
  }
  for (const href of list) {
    if (!href || isUnsafeUrlValue(href)) continue;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    if (seen.has(link.href)) continue;
    link.setAttribute(STYLE_LINK_MARKER_ATTR, '');
    root.prepend(link);
    seen.add(link.href);
  }
}

type QueuedEvent = Event | (() => void) | Record<string, unknown>;

function replayQueue(host: HTMLElement): void {
  const holder = host as unknown as { __oeQueue?: QueuedEvent[] };
  const queue = holder.__oeQueue;
  if (!queue) return;
  holder.__oeQueue = undefined;
  for (const item of queue) {
    if (typeof item === 'function') {
      item();
    } else if (item instanceof Event) {
      (item.target ?? host).dispatchEvent(item);
    } else {
      const target = (item.target ?? host) as EventTarget;
      const type = String(item.type ?? item.name ?? '');
      if (type) {
        target.dispatchEvent(
          new CustomEvent(type, { bubbles: true, composed: true, ...(item as CustomEventInit) }),
        );
      }
    }
  }
}

interface DocThemeChannel {
  readonly h: Set<HTMLElement>;
  readonly o: MutationObserver;
}

const docThemes = /*#__PURE__*/ new WeakMap<Document, DocThemeChannel>();

function subscribeTheme(host: HTMLElement): boolean {
  const doc = host.ownerDocument;
  const root = doc.documentElement;
  if (host.dataset.theme) return false;
  let channel = docThemes.get(doc);
  if (!channel) {
    const hosts = new Set<HTMLElement>();
    const observer = new MutationObserver(() => {
      const theme = root.dataset.theme;
      for (const member of hosts) {
        if (theme) member.dataset.theme = theme;
        else delete member.dataset.theme;
      }
    });
    observer.observe(root, { attributes: true, attributeFilter: ['data-theme'] });
    docThemes.set(doc, (channel = { h: hosts, o: observer }));
  }
  channel.h.add(host);
  const theme = root.dataset.theme;
  if (theme) host.dataset.theme = theme;
  return true;
}

function unsubscribeTheme(host: HTMLElement): void {
  const doc = host.ownerDocument;
  const channel = docThemes.get(doc);
  if (!channel) return;
  channel.h.delete(host);
  if (!channel.h.size) {
    channel.o.disconnect();
    docThemes.delete(doc);
  }
}

function connect(host: HTMLElement, opt: IslandDefinition): void {
  const st = stateOf(host);
  if (st.m) return;
  const scope = createScope();
  st.s = scope;
  st.t = subscribeTheme(host);
  runWithScope(scope, () =>
    runInEnv(st, () => {
      const rawSeed = host.getAttribute(PROP_SEED_ATTR);
      const props = Object.create(null) as Record<string, unknown>;
      if (rawSeed) Object.assign(props, safeParsePropSeed(rawSeed));
      for (const attr of opt.observedAttributes ?? []) {
        const value = host.getAttribute(attr);
        if (value !== null && !isForbiddenPropKey(attr)) props[kebabToCamel(attr)] = value;
      }
      for (const key in st.o) {
        if (!isForbiddenPropKey(key)) props[key] = st.o[key];
      }
      st.p = props;
      let root: Node = host;
      let hydrate = host.hasAttribute(SSR_LIGHT_ATTR);
      if (opt.root && opt.root !== 'light') {
        const existing = host.shadowRoot ?? st.i?.shadowRoot ?? st.r;
        root = st.r =
          existing ??
          host.attachShadow({
            mode: opt.root === 'closed' ? 'closed' : 'open',
            delegatesFocus: opt.shadowDelegatesFocus,
          });
        hydrate = existing !== null && existing !== undefined;
        injectStyles(root as ShadowRoot, opt.styles);
      } else if (!hydrate) {
        host.replaceChildren();
      }
      try {
        opt.mount({ root, host, hydrate, props, internals: st.i });
      } catch (error) {
        if (st.e?.length) {
          for (const hook of st.e) hook(error);
        } else {
          disconnect(host);
          throw error;
        }
      }
      st.m = true;
      for (const hook of st.c ?? []) {
        const cleanup = runInEnv(st, () => hook({ host }));
        if (typeof cleanup === 'function') onCleanup(cleanup);
      }
      st.c = undefined;
      replayQueue(host);
    }),
  );
}

function disconnect(host: HTMLElement): void {
  const st = stateOf(host);
  if (!st?.s) return;
  unsubscribeTheme(host);
  if (st.t) {
    delete host.dataset.theme;
    st.t = false;
  }
  st.m = false;
  st.c = undefined;
  st.e = undefined;
  st.f = undefined;
  const scope = st.s;
  st.s = null;
  disposeScope(scope);
}

/** Register a Custom Element island with unified Light/Shadow hydration semantics. */
export function defineIsland(tag: string, options: IslandDefinition): void {
  if (typeof customElements === 'undefined' || customElements.get(tag)) return;
  customElements.define(
    tag,
    class extends HTMLElement {
      static observedAttributes: string[] = (options.observedAttributes ?? []) as string[];
      static formAssociated: boolean | undefined = options.formAssociated;
      constructor() {
        super();
        const st = {
          h: this,
          p: Object.create(null) as Record<string, unknown>,
          o: { ...(this as unknown as Record<string, unknown>) },
        } as unknown as HostState;
        (this as unknown as { [HOST_STATE]: HostState })[HOST_STATE] = st;
        if (options.formAssociated || options.root === 'closed') {
          st.i = this.attachInternals();
        }
      }
      connectedCallback(): void {
        connect(this, options);
      }
      disconnectedCallback(): void {
        if (!this.isConnected) disconnect(this);
      }
      connectedMoveCallback(): void {
        // Preserves live signals, DOM state, and listeners across moveBefore().
      }
      attributeChangedCallback(name: string, _old: string | null, value: string | null): void {
        const st = stateOf(this);
        const prop = kebabToCamel(name);
        if (isForbiddenPropKey(prop)) return;
        st.p[prop] = value;
        if (st.m) {
          for (const hook of st.f?.get(prop) ?? []) runInEnv(st, () => hook(value));
        }
      }
    },
  );
}

/** Return the active host element. */
export function useHost(): HTMLElement {
  const st = currentState();
  if (!st) {
    throw new OpenElementError(
      'OE_NO_ACTIVE_HOST',
      'useHost() must be called inside a connected island host.',
    );
  }
  return st.h;
}

/** Queue a connection hook to run after mount; a returned function cleans up. */
export function onConnect(fn: CleanupHook): void {
  const st = currentState();
  if (!st) return;
  if (!st.m) {
    (st.c ??= []).push(fn);
    return;
  }
  const cleanup = runInEnv(st, () => fn({ host: st.h }));
  if (typeof cleanup === 'function') onCleanup(cleanup);
}

/** Register a cleanup that runs when the active connection is disposed. */
export function onDispose(fn: () => void): void {
  onCleanup(fn);
}

/** Register an error handler for the active host. */
export function onError(fn: ErrHook): void {
  const st = currentState();
  if (st) (st.e ??= []).push(fn);
}

/** Observe property/attribute changes on the active host. */
export function onPropertyChange(name: string, fn: PropHook): void {
  const st = currentState();
  if (!st || isForbiddenPropKey(name)) return;
  const map = (st.f ??= new Map());
  const hooks = map.get(name) ?? [];
  hooks.push(fn);
  map.set(name, hooks);
  const host = st.h;
  if (!Object.getOwnPropertyDescriptor(host, name)?.get) {
    Object.defineProperty(host, name, {
      configurable: true,
      get: () => st.p[name],
      set: (value: unknown) => {
        if (isForbiddenPropKey(name)) return;
        st.o[name] = value;
        st.p[name] = value;
        if (st.m) {
          for (const hook of st.f?.get(name) ?? []) runInEnv(st, () => hook(value));
        }
      },
    });
  }
}

/** Dispatch a bubbling, composed CustomEvent from the active host. */
export function emit<T = undefined>(name: string, detail?: T, options?: EmitOptions): boolean {
  const st = currentState();
  if (!st) {
    throw new OpenElementError(
      'OE_NO_ACTIVE_HOST',
      'emit() must be called inside a connected island host.',
    );
  }
  return st.h.dispatchEvent(
    new CustomEvent(name, {
      detail,
      bubbles: options?.bubbles ?? true,
      composed: options?.composed ?? true,
      cancelable: options?.cancelable ?? false,
    }),
  );
}
