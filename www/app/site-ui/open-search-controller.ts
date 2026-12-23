/** Search dialog, keyboard and focus management. Zag loads on first open. */
import {
  announce,
  input,
  overlay,
  overlayOpen,
  SEARCH_OPEN_INTENT_KEY,
  showMessage,
  type SearchHost,
} from './open-search-shared.ts';
import type { SearchRuntime } from './open-search-combobox.ts';

interface SearchState {
  keydown: (event: KeyboardEvent) => void;
  /** Connected lazily on first open; null until then (and after teardown). */
  runtime: SearchRuntime | null;
  connectPromise: Promise<SearchRuntime> | null;
  /**
   * Monotonic open/close session counter. Every async continuation (module
   * import, index load, focus) captures the value at scheduling time and
   * re-checks it before touching the UI, so a close/reopen or a teardown
   * invalidates everything scheduled by earlier sessions.
   */
  openSequence: number;
  /**
   * The element that opened the dialog: focus returns here on dismissal
   * (P2 audit D3 — Escape/backdrop/result close must not drop focus on body).
   */
  returnFocus: HTMLElement | null;
  removeRecoveryTrigger: (() => void) | null;
  /**
   * The short-lived open-focus guard (see openSearch): removed on close so a
   * previous session's remembered control can never pull focus off the field
   * when the dialog is reopened inside the guard window.
   */
  focusGuard: (() => void) | null;
  /**
   * Native `<dialog>` makes the page inert and owns the top layer, Escape and
   * focus return, but engines disagree on whether Tab wraps inside it. Keep
   * an explicit visible-control cycle so keyboard focus reaches the recovery
   * controls consistently in Chromium, Firefox and WebKit.
   */
  tabWrap: ((event: KeyboardEvent) => void) | null;
  /**
   * Firefox and WebKit still let wheel/PageDown scroll the document behind a
   * modal dialog despite `overscroll-behavior`. Lock document scrolling for
   * the session and restore the exact position on dismissal.
   */
  scrollLock: {
    scrollX: number;
    scrollY: number;
    htmlOverflow: string;
    bodyOverflow: string;
    bodyPaddingRight: string;
  } | null;
}

const states = new WeakMap<SearchHost, SearchState>();
const searchOpenIntent = Symbol.for(SEARCH_OPEN_INTENT_KEY);
type SearchBootHost = SearchHost & { [searchOpenIntent]?: true };

/** True only while the Tab cycle is synchronously focusing a control. */
let cyclingTabFocus = false;

const FOCUSABLE_SELECTOR =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

function isVisible(element: HTMLElement): boolean {
  if (element.getClientRects().length === 0) return false;
  return element.ownerDocument.defaultView?.getComputedStyle(element).visibility !== 'hidden';
}

function lockScroll(host: SearchHost, state: SearchState): void {
  if (state.scrollLock) return;
  const doc = host.ownerDocument;
  const win = doc.defaultView;
  const root = doc.documentElement;
  const body = doc.body;
  const lock = {
    scrollX: win?.scrollX ?? 0,
    scrollY: win?.scrollY ?? 0,
    htmlOverflow: root.style.overflow,
    bodyOverflow: body?.style.overflow ?? '',
    bodyPaddingRight: body?.style.paddingRight ?? '',
  };
  if (body) {
    const bar = Math.max(0, (win?.innerWidth ?? 0) - root.clientWidth);
    if (bar > 0) {
      const current = Number.parseFloat(win?.getComputedStyle(body).paddingRight ?? '') || 0;
      body.style.paddingRight = `${current + bar}px`;
    }
    body.style.overflow = 'hidden';
  }
  root.style.overflow = 'hidden';
  state.scrollLock = lock;
}

function unlockScroll(host: SearchHost, state: SearchState): void {
  const lock = state.scrollLock;
  if (!lock) return;
  state.scrollLock = null;
  const doc = host.ownerDocument;
  const win = doc.defaultView;
  doc.documentElement.style.overflow = lock.htmlOverflow;
  if (doc.body) {
    doc.body.style.overflow = lock.bodyOverflow;
    doc.body.style.paddingRight = lock.bodyPaddingRight;
  }
  win?.scrollTo(lock.scrollX, lock.scrollY);
}

/**
 * Cycle Tab through the visible dialog controls in DOM order, including the
 * empty-state suggestions and docs link. Capture-phase handling keeps the
 * combobox machine's Tab handler from dismissing the dialog mid-cycle.
 */
function wrapTabFocus(host: SearchHost, event: KeyboardEvent): void {
  if (event.key !== 'Tab') return;
  const panel = host.querySelector<HTMLElement>('.panel');
  if (!panel) return;
  const focusable = [...panel.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)].filter(isVisible);
  if (focusable.length === 0) {
    event.preventDefault();
    return;
  }
  const active = host.ownerDocument.activeElement;
  const current = active instanceof HTMLElement ? focusable.indexOf(active) : -1;
  const nextIndex =
    current === -1
      ? event.shiftKey
        ? focusable.length - 1
        : 0
      : event.shiftKey
        ? (current - 1 + focusable.length) % focusable.length
        : (current + 1) % focusable.length;
  event.preventDefault();
  event.stopPropagation();
  cyclingTabFocus = true;
  focusable[nextIndex]!.focus();
  cyclingTabFocus = false;
}

/** The dialog's opener: the header trigger button (the island's `part=trigger`). */
function searchTrigger(host: SearchHost): HTMLElement | null {
  const trigger = host.querySelector<HTMLElement>('button[part="trigger"]');
  if (trigger) return trigger;
  const active = host.ownerDocument.activeElement;
  return active instanceof HTMLElement ? active : null;
}

// Reconnection replaces state; reopening advances the sequence.
function isCurrentSession(host: SearchHost, state: SearchState, sequence: number): boolean {
  const current = states.get(host);
  return current === state && current.openSequence === sequence && overlayOpen(host);
}

function ensureRuntime(host: SearchHost): Promise<SearchRuntime> {
  const state = states.get(host);
  if (!state) return Promise.reject(new Error('open-search host is not installed'));
  if (state.connectPromise) return state.connectPromise;
  const pending = import('./open-search-combobox.ts').then(({ connectSearchRuntime }) => {
    // An import can outlive its host. Never connect a previous installation.
    if (states.get(host) !== state) {
      throw new Error('open-search host was uninstalled before its import resolved');
    }
    const runtime = connectSearchRuntime(host, closeSearch);
    if (states.get(host) !== state) {
      runtime.teardown();
      throw new Error('open-search host was uninstalled while connecting');
    }
    state.runtime = runtime;
    return runtime;
  });
  state.connectPromise = pending;
  // A failed connect clears its own cache entry — and only its own, in case a
  // newer attempt took the slot — so the next open re-attempts the fetch
  // instead of replaying a memoized rejection forever.
  pending.catch(() => {
    if (state.connectPromise === pending) state.connectPromise = null;
  });
  return pending;
}

export function installSearch(host: SearchHost): void {
  if (states.has(host)) return;
  const recoveryTrigger = host.ownerDocument.querySelector<HTMLButtonElement>(
    'button[data-search-recovery]',
  );
  let removeSuggestion: (() => void) | undefined;
  const openFromRecovery = (): void => {
    if (recoveryTrigger) openSearch(host, recoveryTrigger);
  };
  const keydown = (event: KeyboardEvent): void => {
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      event.preventDefault();
      const el = overlay(host);
      if (!el) return;
      if (el.open) closeSearch(host);
      else openSearch(host);
    } else if (event.key === 'Escape' && overlayOpen(host)) {
      // Close the whole dialog on the first Escape (the combobox machine would
      // otherwise only dismiss its popup); prevent the UA's own cancel request
      // so the controller owns the single close path.
      event.preventDefault();
      closeSearch(host);
    }
  };
  const state: SearchState = {
    keydown,
    runtime: null,
    connectPromise: null,
    openSequence: 0,
    returnFocus: null,
    removeRecoveryTrigger: recoveryTrigger
      ? () => {
          recoveryTrigger.hidden = true;
          recoveryTrigger.removeEventListener('click', openFromRecovery);
          removeSuggestion?.();
        }
      : null,
    focusGuard: null,
    tabWrap: null,
    scrollLock: null,
  };
  states.set(host, state);
  if (recoveryTrigger) {
    recoveryTrigger.addEventListener('click', openFromRecovery);
    recoveryTrigger.hidden = false;
    // A delayed suggestion must not outlive its 404 page or block search.
    void import('./not-found-recovery.ts').then(
      ({ suggestNotFoundRoute }) => {
        if (states.get(host) === state && recoveryTrigger.isConnected) {
          removeSuggestion = suggestNotFoundRoute(host.ownerDocument);
        }
      },
      () => undefined,
    );
  }
  globalThis.addEventListener('keydown', keydown, { capture: true });

  const bootHost = host as SearchBootHost;
  if (bootHost[searchOpenIntent]) {
    // The connect hook runs before claim. Give normal click replay first
    // use of the intent and open only after the compiled handlers exist.
    queueMicrotask(() => {
      if (states.get(host) !== state || !host.isConnected || !bootHost[searchOpenIntent]) return;
      openSearch(host);
    });
  }
}

export function uninstallSearch(host: SearchHost): void {
  const state = states.get(host);
  if (!state) return;
  globalThis.removeEventListener('keydown', state.keydown, { capture: true });
  state.removeRecoveryTrigger?.();
  state.focusGuard?.();
  if (state.tabWrap) {
    overlay(host)?.removeEventListener('keydown', state.tabWrap, true);
    state.tabWrap = null;
  }
  unlockScroll(host, state);
  // An open native modal must not outlive its controller: closing removes the
  // top-layer `open` attribute so a reconnect re-claims the SSR markup.
  const target = overlay(host);
  if (target?.open) target.close();
  const field = input(host);
  if (field) field.value = '';
  showMessage(host);
  announce(host, '');
  // Teardown strips every machine-written attribute (the runtime owns that
  // contract): the compiled element runtime re-claims this markup if the
  // host re-connects, and the claim fails closed on any attribute the SSR
  // program does not declare.
  state.runtime?.teardown();
  states.delete(host);
}

export function openSearch(host: SearchHost, opener = searchTrigger(host)): void {
  const target = overlay(host);
  const state = states.get(host);
  if (!target || !state) return;
  // A normal click replay may consume the head script's intent even if the
  // dialog is dismissed again before the queued handoff runs.
  delete (host as SearchBootHost)[searchOpenIntent];
  if (target.open || !target.isConnected) return;
  // Bind the dismissal focus target to THIS open: the reader returns to the
  // control that opened the dialog, even if focus has drifted since.
  state.returnFocus = opener;
  state.openSequence++;
  const sequence = state.openSequence;
  // Native modal dialog: top layer, inert page, focus containment, Escape /
  // close requests and focus return come from the platform. The stylesheet
  // adds overscroll-behavior containment for the backdrop and dialog.
  lockScroll(host, state);
  target.showModal();
  // Restore an explicit, cross-engine Tab cycle inside the dialog. Native
  // modal focus handling alone lets Chromium/Firefox jump to browser chrome
  // from the last control and WebKit skip the close button from the field.
  const tabWrap = (event: KeyboardEvent): void => wrapTabFocus(host, event);
  state.tabWrap = tabWrap;
  target.addEventListener('keydown', tabWrap, true);
  // A close or reinstall can invalidate this session while the runtime loads.
  void ensureRuntime(host)
    .then((runtime) => {
      if (!isCurrentSession(host, state, sequence)) return;
      const field = input(host);
      // Zag focuses the field on the next frame. Respect a reader who already
      // tabbed to another control, including on the first frame after opening.
      const panel = host.querySelector<HTMLElement>('.panel');
      // A reader may already have tabbed to a dialog control before the
      // runtime landed. Seed the guard with it so the machine's open-focus
      // cannot pull focus away from where they are.
      const activeBefore = host.ownerDocument.activeElement;
      let moved: HTMLElement | null =
        activeBefore instanceof HTMLElement &&
        activeBefore !== field &&
        panel?.contains(activeBefore)
          ? activeBefore
          : null;
      let fromPointer = false;
      // Only the machine's immediate post-open focus may be redirected: after
      // that window the reader's own Tab order (including wrapping back to the
      // field) must win.
      const guardExpiry = globalThis.setTimeout(() => {
        moved = null;
      }, 250);
      const markPointer = (): void => {
        fromPointer = true;
        queueMicrotask(() => {
          fromPointer = false;
        });
      };
      const onPanelFocus = (event: FocusEvent): void => {
        const target = event.target;
        if (!(target instanceof HTMLElement) || !panel?.contains(target)) return;
        if (target !== field) {
          moved = target;
          return;
        }
        if (fromPointer || cyclingTabFocus) {
          // The reader focused the field themselves (click or Tab cycle).
          moved = null;
          return;
        }
        if (moved?.isConnected) {
          const back = moved;
          // One restore only: the machine focuses the field once per open,
          // and a later intentional Tab back to the field must not be undone.
          moved = null;
          back.focus({ preventScroll: true });
        }
      };
      const removeGuard = (): void => {
        globalThis.clearTimeout(guardExpiry);
        panel?.removeEventListener('keydown', clearMovedOnTab, true);
        panel?.removeEventListener('pointerdown', markPointer, true);
        panel?.removeEventListener('click', markPointer, true);
        panel?.removeEventListener('focusin', onPanelFocus, true);
        if (state.focusGuard === removeGuard) state.focusGuard = null;
      };
      const clearMovedOnTab = (event: KeyboardEvent): void => {
        if (event.key === 'Tab') moved = null;
      };
      state.focusGuard?.();
      state.focusGuard = removeGuard;
      panel?.addEventListener('keydown', clearMovedOnTab, true);
      panel?.addEventListener('pointerdown', markPointer, true);
      panel?.addEventListener('click', markPointer, true);
      panel?.addEventListener('focusin', onPanelFocus, true);
      // Open the machine only after the focus guard is listening, so both a
      // synchronous and a next-frame Zag focus are restored.
      runtime.open();
      // showModal() already focuses the autofocus field. Only fall back to it
      // when focus is not already on a control inside the dialog: moving focus
      // must never pull a reader back from a control they reached themselves.
      const active = host.ownerDocument.activeElement;
      if (!(active instanceof HTMLElement && panel?.contains(active))) {
        field?.focus({ preventScroll: true });
      }
    })
    .catch(() => {
      // This session's load failed: close/reset so the dialog never hangs
      // open half-wired. A stale session's failure must not touch a newer
      // session's UI.
      if (!isCurrentSession(host, state, sequence)) return;
      closeSearch(host);
    });
}

export function closeSearch(host: SearchHost): void {
  const target = overlay(host);
  const state = states.get(host);
  // Whether this close actually dismissed an open dialog: the failure path
  // below can call closeSearch for a dialog that never opened, and that path
  // must not yank focus.
  const wasOpen = target?.open === true;
  // Close the native dialog first: the combobox's setOpen(false) continuation
  // sees a closed dialog and does not re-enter this function.
  if (target?.open) target.close();
  if (state?.tabWrap) {
    target?.removeEventListener('keydown', state.tabWrap, true);
    state.tabWrap = null;
  }
  const field = input(host);
  if (field) field.value = '';
  // Invalidate every open/focus/load continuation captured before this
  // close. The pending module import itself may finish and be reused — only
  // the continuations are dropped.
  if (state) state.openSequence++;
  state?.focusGuard?.();
  if (state) unlockScroll(host, state);
  // The runtime may not be connected yet (Escape racing the first open); the
  // field + message reset below is the full close for that window.
  state?.runtime?.close();
  showMessage(host);
  announce(host, '');
  state?.runtime?.syncHits([]);
  // Modal focus restoration (P2 audit D3, APG dialog pattern): a dismissal —
  // Escape, backdrop click, result click — returns the reader to the control
  // that opened the dialog instead of stranding focus on <body>.
  if (wasOpen && state?.returnFocus) {
    const returnFocus = state.returnFocus;
    state.returnFocus = null;
    if (returnFocus.isConnected) returnFocus.focus({ preventScroll: true });
  }
}

/** Backdrop dismissal, bound by the compiled view on the overlay. */
export function closeSearchOnBackdrop(host: SearchHost, event: Event): void {
  const inPanel = event
    .composedPath()
    .some((node) => node instanceof Element && node.classList.contains('panel'));
  if (!inPanel) closeSearch(host);
}

// Zag dispatches a click on the highlighted anchor for keyboard selection.
export function closeSearchFromResults(host: SearchHost, event: Event): void {
  const onResult = event
    .composedPath()
    .some((node) => node instanceof Element && node.classList.contains('result'));
  if (onResult) closeSearch(host);
}

/**
 * Activating an empty-state suggestion writes its query to the combobox
 * and triggers the same input event as typing. The `data-term` attribute
 * preserves the indexed query when the visible label is translated.
 */
export function searchSuggestedTerm(host: SearchHost, event: Event): void {
  const target = event.target as Element | null;
  const chip = target?.closest('[data-term]');
  const term = chip?.getAttribute('data-term') ?? '';
  const field = input(host);
  if (!field || !term) return;
  field.value = term;
  field.focus();
  // The compiled onInput binding and the combobox machine both subscribe to
  // the input event; dispatching it keeps the two in one state transition.
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

// The compiled input binding alone drives queries, including input that
// arrives before Zag connects. Zag's listener updates machine state.
export function searchFromInput(host: SearchHost): void {
  const state = states.get(host);
  if (!state) return;
  const sequence = state.openSequence;
  void ensureRuntime(host)
    .then((runtime) => {
      if (!isCurrentSession(host, state, sequence)) return;
      runtime.runSearch();
      runtime.loadIndex();
    })
    .catch(() => {
      if (!isCurrentSession(host, state, sequence)) return;
      closeSearch(host);
    });
}
