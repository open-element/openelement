import {
  STYLE_SHEET_LIVE,
  STYLE_SHEET_URL,
  type StyleSheetLike,
} from '@openelement/protocol/style-sheet';
import {
  isExpectedStyleResource,
  type StyleResourceBase,
} from './internal/compiled/style-identity.ts';
import { findMarkedStyleLinks } from './internal/compiled/style-link-tags.ts';

/** A component's shadow root or the tree containing a light host. */
export type StyleAdoptionTarget = ShadowRoot | Document;

/** A detached target without a base falls back to raw URL comparison. */
function resourceBase(target: StyleAdoptionTarget): StyleResourceBase {
  const direct = (target as { baseURI?: unknown }).baseURI;
  if (typeof direct === 'string') return { baseURI: direct };
  const owner = (target as { ownerDocument?: { baseURI?: unknown } | null }).ownerDocument;
  return { baseURI: typeof owner?.baseURI === 'string' ? owner.baseURI : '' };
}

/**
 * Skip duplicate adoptions when a marked link delivers the same resource.
 * Dev live sheets always need adoption so replace() updates the rendered tree.
 */
function sheetDeliveredByLink(target: StyleAdoptionTarget, sheet: StyleSheetLike): boolean {
  const live = (sheet as { [STYLE_SHEET_LIVE]?: unknown })[STYLE_SHEET_LIVE];
  if (live === true) return false;
  const url = (sheet as { [STYLE_SHEET_URL]?: unknown })[STYLE_SHEET_URL];
  if (typeof url !== 'string' || url === '') return false;
  const base = resourceBase(target);
  for (const link of findMarkedStyleLinks(target)) {
    if (isExpectedStyleResource(link.getAttribute('href') ?? '', [url], base)) return true;
  }
  return false;
}

/** A snapshot in cascade order. Registered sheets are already unique. */
export function requestedStyles(
  registered: readonly StyleSheetLike[],
  component?: StyleSheetLike | readonly StyleSheetLike[],
): StyleSheetLike[] {
  if (Array.isArray(component) && component.length > 1) {
    const unique = new Set(registered);
    for (const sheet of component) unique.add(sheet);
    return [...unique];
  }
  const styles = [...registered];
  const sheet = Array.isArray(component) ? component[0] : component;
  if (sheet && !styles.includes(sheet)) styles.push(sheet);
  return styles;
}

/**
 * Replace only this scope's previous adoptions. A sheet already present on
 * the target or delivered by a marked link is never ours to remove.
 */
export function adoptStyles(
  target: StyleAdoptionTarget,
  styles: StyleSheetLike[],
  previous?: StyleSheetLike[],
): StyleSheetLike[] {
  const current: readonly unknown[] = target.adoptedStyleSheets;
  // Each scope adds at most one occurrence. Leave any later duplicates alone.
  const prior = previous?.length ? new Set<unknown>(previous) : undefined;
  const existing = prior ? current.filter((sheet) => !prior.delete(sheet)) : current;
  const owned = styles.filter(
    (sheet) => !existing.includes(sheet) && !sheetDeliveredByLink(target, sheet),
  );
  // A reconnect with unchanged styles must not move them after sheets
  // added by another owner in the meantime (cascade order matters).
  if (
    current.length !== existing.length + owned.length ||
    owned.length !== (previous?.length ?? 0) ||
    owned.some((sheet, i) => sheet !== previous?.[i])
  ) {
    const next = owned.length ? [...existing, ...owned] : existing;
    // The live list can already contain a valid prefix when a later sheet
    // is refused (e.g. a sheet constructed in another document).
    const before = current.slice() as CSSStyleSheet[];
    try {
      target.adoptedStyleSheets = next as CSSStyleSheet[];
    } catch (error) {
      try {
        target.adoptedStyleSheets = before;
      } catch {
        // A target that also refuses restoration must not mask the first error.
      }
      throw error;
    }
  }
  return owned;
}

/**
 * The broadcast attribute this manager owns on every connected compiled host.
 * Single source (P6/P8): the compiled claim reads this name to classify the
 * attribute as runtime-managed state rather than server-rendered drift —
 * a host can legally grow it between SSR serialization and a parent's claim
 * (the manager writes it at this host's own connect, which under chunked
 * island loading can precede the parent's upgrade).
 */
export const THEME_ATTRIBUTE = 'data-theme';

/** Owns global styles and document-theme propagation for OpenElement hosts. */
export class OpenElementThemeManager {
  readonly #styles: StyleSheetLike[];
  readonly #hosts: ThemeHosts;

  constructor(hosts: ThemeHosts = new ThemeHosts(), styles: StyleSheetLike[] = []) {
    this.#styles = styles;
    this.#hosts = hosts;
  }

  registerStyles(sheets: unknown | unknown[]): void {
    for (const sheet of Array.isArray(sheets) ? sheets : [sheets]) {
      if (!this.#styles.includes(sheet as StyleSheetLike)) {
        this.#styles.push(sheet as StyleSheetLike);
      }
    }
  }

  getStyles(): StyleSheetLike[] {
    return [...this.#styles];
  }

  /** Clear registered sheets without detaching live subscribers. */
  resetStyles(): void {
    this.#styles.length = 0;
  }

  /**
   * Release global styles, subscribers and document observers for test/HMR
   * isolation. A live host keeps its attribute across reset, so retain the last
   * broadcast value to distinguish it from a host override on reconnect (#773).
   */
  reset(): void {
    this.#styles.length = 0;
    this.#hosts.reset();
  }

  applyStyles(target: StyleAdoptionTarget, component?: StyleSheetLike | StyleSheetLike[]): void {
    adoptStyles(target, requestedStyles(this.#styles, component));
  }

  connect(host: HTMLElement): void {
    this.#hosts.connect(host);
  }

  disconnect(host: HTMLElement): void {
    this.#hosts.disconnect(host);
  }
}

// Theme subscriptions are independent of stylesheet registration and adoption.
export class ThemeHosts {
  /** Each document root shares one observer among its subscribing hosts. */
  #roots = new Map<HTMLElement, { hosts: Set<HTMLElement>; release: () => void }>();
  /** Last broadcast per host, retained weakly across disconnect and reset. */
  #broadcastApplied = new WeakMap<HTMLElement, string>();

  reset(): void {
    for (const { release } of this.#roots.values()) release();
  }

  connect(host: HTMLElement): void {
    const current = host.getAttribute(THEME_ATTRIBUTE);
    if (current !== null && current !== this.#broadcastApplied.get(host)) {
      // A repeated connect can switch a subscriber to a host-owned theme (#773).
      this.#broadcastApplied.delete(host);
      this.disconnect(host);
      return;
    }
    const owner = host.ownerDocument ?? globalThis.document;
    const root = owner?.documentElement;
    if (root && typeof MutationObserver !== 'undefined') {
      let group = this.#roots.get(root);
      if (!group) {
        const hosts = new Set<HTMLElement>();
        const observer = new MutationObserver(() => {
          const theme = root.dataset?.theme;
          for (const subscriber of hosts) {
            if (subscriber.isConnected) this.#syncTheme(subscriber, theme);
            else this.disconnect(subscriber);
          }
        });
        observer.observe(root, { attributes: true, attributeFilter: [THEME_ATTRIBUTE] });
        // Discarding an iframe need not disconnect its custom elements. Retain
        // a cached page's subscription so it still works on history traversal.
        const view = owner === globalThis.document ? null : owner.defaultView;
        const release = (event?: PageTransitionEvent) => {
          if (event?.persisted) return;
          view?.removeEventListener('pagehide', release);
          observer.disconnect();
          hosts.clear();
          this.#roots.delete(root);
        };
        view?.addEventListener('pagehide', release);
        group = { hosts, release };
        this.#roots.set(root, group);
      }
      group.hosts.add(host);
    }
    // Resync a manager-written attribute that survived disconnect or reset.
    this.#syncTheme(host, root?.dataset?.theme, current);
  }

  /**
   * THE theme write rule for a host whose data-theme this manager owns: mirror
   * the document's current theme onto the host, creating, updating or removing
   * the attribute so the host can never keep a stale broadcast value. A host
   * that declared its own data-theme is host state and never reaches this
   * method.
   *
   * Kept on the instance (not inlined per call site) because both the connect
   * path and the MutationObserver path must answer "what does this host's
   * attribute need to be NOW" with one rule — the reconnect path is exactly the
   * case where the answer changed while the host was disconnected.
   */
  #syncTheme(
    host: HTMLElement,
    theme: string | undefined,
    current = host.getAttribute(THEME_ATTRIBUTE),
  ): void {
    if (theme) {
      if (current !== theme) host.setAttribute(THEME_ATTRIBUTE, theme);
      this.#broadcastApplied.set(host, theme);
      return;
    }
    // No document theme means no broadcast value: remove THIS manager's own
    // attribute and forget the host, exactly as a theme removal broadcast does.
    if (current !== null) host.removeAttribute(THEME_ATTRIBUTE);
    this.#broadcastApplied.delete(host);
  }

  disconnect(host: HTMLElement): void {
    // Adoption can change ownerDocument before the old document's disconnect.
    for (const { hosts, release } of this.#roots.values()) {
      if (!hosts.delete(host)) continue;
      if (hosts.size === 0) release();
      return;
    }
  }
}
