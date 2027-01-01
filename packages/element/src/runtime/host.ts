import {
  kebabToCamel,
  PROP_SEED_ATTR,
  safeParsePropSeed,
  SSR_LIGHT_ATTR,
  type RootMode,
} from '@openelement/protocol/island';
import { isUnsafeUrlValue, STYLE_LINK_MARKER_ATTR } from '@openelement/protocol/security';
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
  scope: Scope | null;
  mounted: boolean;
  props: Record<string, unknown>;
  overrides: Record<string, unknown>;
  shadow: ShadowRoot | null;
  errorHooks?: ErrHook[];
  propHooks?: Map<string, PropHook[]>;
}

const HOST_STATE: unique symbol = Symbol('oe.host');

const stateOf = (host: HTMLElement): HostState =>
  (host as unknown as { [HOST_STATE]: HostState })[HOST_STATE];

function currentState(): HostState | undefined {
  return active as HostState | undefined;
}

function injectStyles(root: ShadowRoot, list: readonly string[] = []): void {
  if (list.length === 0) return;
  const existing = root.querySelectorAll(`link[${STYLE_LINK_MARKER_ATTR}]`);
  const seen = new Set<string>();
  for (const el of existing) {
    const raw = el.getAttribute('href');
    if (raw) seen.add(raw);
    const resolved = (el as HTMLLinkElement).href;
    if (resolved) seen.add(resolved);
  }
  const base = root.ownerDocument?.baseURI;
  for (const href of list) {
    if (!href || isUnsafeUrlValue(href)) continue;
    let abs = href;
    if (base) {
      try {
        abs = new URL(href, base).href;
      } catch {
        // keep relative href for comparison
      }
    }
    if (seen.has(href) || seen.has(abs)) continue;
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = href;
    link.setAttribute(STYLE_LINK_MARKER_ATTR, '');
    root.prepend(link);
    seen.add(href);
    seen.add(abs);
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
      continue;
    }
    if (item instanceof Event) {
      (item.target ?? host).dispatchEvent(item);
      continue;
    }
    const target = (item.target ?? host) as EventTarget;
    const type = String(item.type ?? item.name ?? '');
    if (!type) continue;
    target.dispatchEvent(
      new CustomEvent(type, {
        bubbles: true,
        composed: true,
        ...(item as CustomEventInit),
      }),
    );
  }
}

interface DocThemeChannel {
  readonly hosts: Set<HTMLElement>;
  readonly observer: MutationObserver;
}

const docThemes = /*#__PURE__*/ new WeakMap<Document, DocThemeChannel>();

function subscribeTheme(host: HTMLElement): void {
  const doc = host.ownerDocument;
  const root = doc?.documentElement;
  if (!root || host.dataset.theme) return;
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
    channel = { hosts, observer };
    docThemes.set(doc, channel);
  }
  channel.hosts.add(host);
  if (root.dataset.theme) host.dataset.theme = root.dataset.theme;
}

function unsubscribeTheme(host: HTMLElement): void {
  const doc = host.ownerDocument;
  const channel = doc ? docThemes.get(doc) : undefined;
  if (!channel) return;
  channel.hosts.delete(host);
  if (channel.hosts.size === 0) {
    channel.observer.disconnect();
    docThemes.delete(doc);
  }
}

function connect(host: HTMLElement, opt: IslandDefinition): void {
  const st = stateOf(host);
  if (st.mounted) return;
  const scope = createScope();
  st.scope = scope;
  subscribeTheme(host);
  runWithScope(scope, () =>
    runInEnv(st, () => {
      const rawSeed = host.getAttribute(PROP_SEED_ATTR);
      const props: Record<string, unknown> = rawSeed ? safeParsePropSeed(rawSeed) : {};
      for (const attr of opt.observedAttributes ?? []) {
        const value = host.getAttribute(attr);
        if (value !== null) props[kebabToCamel(attr)] = value;
      }
      Object.assign(props, st.overrides);
      st.props = props;
      let root: Node = host;
      let hydrate = host.hasAttribute(SSR_LIGHT_ATTR);
      if (opt.root && opt.root !== 'light') {
        const existing = host.shadowRoot ?? st.shadow;
        root = st.shadow =
          existing ??
          host.attachShadow({
            mode: opt.root === 'closed' ? 'closed' : 'open',
            delegatesFocus: opt.shadowDelegatesFocus,
          });
        hydrate = existing !== null;
        injectStyles(root as ShadowRoot, opt.styles);
      } else if (!hydrate) {
        host.replaceChildren();
      }
      try {
        opt.mount({ root, host, hydrate, props, internals: st.i });
      } catch (error) {
        if (st.errorHooks && st.errorHooks.length > 0) {
          for (const hook of st.errorHooks) hook(error);
        } else {
          throw error;
        }
      }
      replayQueue(host);
      st.mounted = true;
    }),
  );
}

function disconnect(host: HTMLElement): void {
  const st = stateOf(host);
  if (!st?.scope) return;
  unsubscribeTheme(host);
  st.mounted = false;
  st.errorHooks = undefined;
  st.propHooks = undefined;
  const scope = st.scope;
  st.scope = null;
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
        const st: HostState = {
          h: this,
          scope: null,
          mounted: false,
          props: {},
          overrides: { ...(this as unknown as Record<string, unknown>) },
          shadow: null,
        };
        (this as unknown as { [HOST_STATE]: HostState })[HOST_STATE] = st;
        if (options.formAssociated) {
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
        st.props[prop] = value;
        if (st.mounted) {
          for (const hook of st.propHooks?.get(prop) ?? []) runInEnv(st, () => hook(value));
        }
      }
    },
  );
}

/** Return the active host element. */
export function useHost(): HTMLElement {
  return currentState()!.h;
}

/** Queue a connection hook to run after mount; a returned function cleans up. */
export function onConnect(fn: CleanupHook): void {
  const st = currentState();
  if (!st) return;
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
  if (st) (st.errorHooks ??= []).push(fn);
}

/** Observe property/attribute changes on the active host. */
export function onPropertyChange(name: string, fn: PropHook): void {
  const st = currentState();
  if (!st) return;
  const map = (st.propHooks ??= new Map());
  const hooks = map.get(name) ?? [];
  hooks.push(fn);
  map.set(name, hooks);
  const host = st.h;
  if (!Object.getOwnPropertyDescriptor(host, name)?.get) {
    Object.defineProperty(host, name, {
      configurable: true,
      get: () => st.props[name],
      set: (value: unknown) => {
        st.overrides[name] = value;
        st.props[name] = value;
        if (st.mounted) {
          for (const hook of st.propHooks?.get(name) ?? []) runInEnv(st, () => hook(value));
        }
      },
    });
  }
}

/** Dispatch a bubbling, composed CustomEvent from the active host. */
export function emit<T = undefined>(name: string, detail?: T, options?: EmitOptions): boolean {
  return currentState()!.h.dispatchEvent(
    new CustomEvent(name, {
      detail,
      bubbles: options?.bubbles ?? true,
      composed: options?.composed ?? true,
      cancelable: options?.cancelable ?? false,
    }),
  );
}
