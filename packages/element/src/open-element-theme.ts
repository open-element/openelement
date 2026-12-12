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

/**
 * The adoption targets a component's sheets can be installed into: a shadow
 * root for a shadow-root component, the document for a light-root component
 * (alpha15 S lane, S-C1.2 — a light root's DOM lives in the document, so the
 * document is the only root that can reach it).
 */
export type StyleAdoptionTarget = ShadowRoot | Document;

/**
 * The document base a marked link's href and a sheet's expected URL are
 * compared against: `document.baseURI` for a document, the owning document's
 * for a shadow root. A target without one (a DOM double, a detached root)
 * resolves nothing, so comparison falls back to raw text equality — the
 * identity contract's own malformed-input rule.
 */
function resourceBase(target: StyleAdoptionTarget): StyleResourceBase {
  const direct = (target as { baseURI?: unknown }).baseURI;
  if (typeof direct === 'string') return { baseURI: direct };
  const owner = (target as { ownerDocument?: { baseURI?: unknown } | null }).ownerDocument;
  return { baseURI: typeof owner?.baseURI === 'string' ? owner.baseURI : '' };
}

/**
 * True when the target's own serialized markup already delivers this sheet: a
 * marked `<link rel="stylesheet">` whose href names the sheet's
 * {@linkcode STYLE_SHEET_URL} (alpha15 S lane). Such a root keeps the
 * declarative reference as the single delivery and must NOT adopt a second
 * constructable copy — duplicate application would parse and apply the same
 * rules twice. Sheets without a URL (the SSR shim, an author-provided
 * in-memory sheet) are never link-delivered.
 *
 * A sheet flagged {@linkcode STYLE_SHEET_LIVE} is never treated as delivered
 * (S-C1.3): its bytes belong to a mutable dev resource that re-fills the sheet
 * object through `replace()`, so the ADOPTED object is what an edit reaches —
 * the declarative link is the first-paint / no-JavaScript delivery, not the
 * last word.
 *
 * The href is compared through the S-C1.1 canonical identity (origin +
 * pathname + search, resolved against the document base), not as raw text:
 * the server writes the deployment's own path while the client holds the
 * bundler-resolved URL, and the two name one resource.
 */
function sheetDeliveredByLink(target: StyleAdoptionTarget, sheet: StyleSheetLike): boolean {
  const live = (sheet as { [STYLE_SHEET_LIVE]?: unknown })[STYLE_SHEET_LIVE];
  if (live === true) return false;
  const url = (sheet as { [STYLE_SHEET_URL]?: unknown })[STYLE_SHEET_URL];
  if (typeof url !== 'string' || url === '') return false;
  const base = resourceBase(target);
  // The node SET is the canonical marked-link owner's shape rule
  // (`style-link-tags.ts`), never a selector spelled here; the identity
  // comparison below is this module's one S-C1.1 question (S1-05).
  for (const link of findMarkedStyleLinks(target)) {
    if (isExpectedStyleResource(link.getAttribute('href') ?? '', [url], base)) return true;
  }
  return false;
}

/** A snapshot in cascade order. Registered sheets are already unique. */
export function requestedStyles(
  manager: OpenElementThemeManager,
  component?: StyleSheetLike | StyleSheetLike[],
): StyleSheetLike[] {
  const styles = manager.getStyles();
  if (Array.isArray(component) && component.length > 1) {
    const unique = new Set(styles);
    for (const sheet of component) unique.add(sheet);
    return [...unique];
  }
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
  #styles: StyleSheetLike[] = [];
  /** Only hosts that follow the document theme need a broadcast subscription. */
  #connected = new Set<HTMLElement>();
  /**
   * Hosts whose current data-theme was applied by this manager (WeakSet so
   * discarded hosts can be GC'd). Without this, a manager-applied attribute
   * surviving a disconnect — or a {@linkcode reset} — would be misread as
   * host-owned on reconnect. Kept across reset() for that reason.
   */
  #broadcastApplied = new WeakSet<HTMLElement>();
  #observer?: MutationObserver;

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

  /**
   * The styles-only reset. Connected hosts and the document observer stay
   * tracked: they are still live, and the base class keeps calling
   * `connect`/`disconnect` for them, so forgetting them here would silently
   * stop one connect's theme propagation. Use {@linkcode reset} for the
   * process-lifetime isolation of a test/HMR harness.
   */
  resetStyles(): void {
    this.#styles.length = 0;
  }

  /**
   * Release the resettable process-level facts this manager owns: registered
   * global styles, subscribed hosts and the document
   * MutationObserver. The instance identity is retained (every host reaches it
   * through the module binding), so this is the one reset for a test/HMR
   * harness that reuses the process singleton; a live host is expected to
   * connect again afterwards.
   *
   * The broadcast bookkeeping (`#broadcastApplied`) is deliberately NOT
   * discarded. It is a WeakSet, so it owns nothing to release and cannot leak;
   * what it records is the fact that THIS manager wrote a host's current
   * data-theme. A still-live host keeps that attribute across the reset, so
   * dropping the record would make its reconnect classify the manager-written
   * attribute as host-declared (#773) and silently stop every later theme
   * broadcast to that host.
   */
  reset(): void {
    this.#styles.length = 0;
    this.#connected.clear();
    this.#observer?.disconnect();
    this.#observer = undefined;
  }

  applyStyles(target: StyleAdoptionTarget, component?: StyleSheetLike | StyleSheetLike[]): void {
    adoptStyles(target, requestedStyles(this, component));
  }

  connect(host: HTMLElement): void {
    if (host.hasAttribute(THEME_ATTRIBUTE) && !this.#broadcastApplied.has(host)) {
      // A repeated connect can switch a subscriber to a host-owned theme (#773).
      this.disconnect(host);
      return;
    }
    this.#connected.add(host);
    // Resync a manager-written attribute that survived disconnect or reset.
    this.#syncTheme(host);
    this.#installObserver();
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
  #syncTheme(host: HTMLElement): void {
    const theme =
      typeof document === 'undefined' ? undefined : document.documentElement?.dataset?.theme;
    if (theme) {
      if (host.getAttribute(THEME_ATTRIBUTE) !== theme) host.setAttribute(THEME_ATTRIBUTE, theme);
      this.#broadcastApplied.add(host);
      return;
    }
    // No document theme means no broadcast value: remove THIS manager's own
    // attribute and forget the host, exactly as a theme removal broadcast does.
    if (host.hasAttribute(THEME_ATTRIBUTE)) host.removeAttribute(THEME_ATTRIBUTE);
    this.#broadcastApplied.delete(host);
  }

  disconnect(host: HTMLElement): void {
    if (this.#connected.delete(host) && this.#connected.size === 0) {
      this.#observer?.disconnect();
      this.#observer = undefined;
    }
  }

  #installObserver(): void {
    if (
      this.#observer ||
      typeof document === 'undefined' ||
      typeof MutationObserver === 'undefined'
    )
      return;
    const observer = new MutationObserver(() => {
      for (const host of this.#connected) {
        if (host.isConnected) this.#syncTheme(host);
        else this.disconnect(host);
      }
    });
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: [THEME_ATTRIBUTE],
    });
    this.#observer = observer;
  }
}
