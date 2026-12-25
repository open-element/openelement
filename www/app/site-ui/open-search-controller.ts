/** Search dialog, keyboard and focus management. Runtime loads lazily on first open. */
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
  removeRecoveryTrigger: (() => void) | null;
  /** Light-dismiss pointer fallback, installed only where `closedBy` is missing. */
  removeLightDismiss: (() => void) | null;
  /** One cleanup per opened dialog: the close event must not repeat it. */
  closeHandled: boolean;
}

const states = new WeakMap<SearchHost, SearchState>();
const searchOpenIntent = Symbol.for(SEARCH_OPEN_INTENT_KEY);
type SearchBootHost = SearchHost & { [searchOpenIntent]?: true };

/**
 * `closedby="any"` gives native backdrop light dismiss. Browsers without
 * `HTMLDialogElement.closedBy` (Safari/WebKit today) get the dialog guide's
 * pointer fallback: compare coordinates against the panel rect, not the event
 * target (the dialog is also the target for its own padding and gaps), and
 * require press and release outside so a selection drag ending on the
 * backdrop does not dismiss.
 */
function installLightDismissFallback(host: SearchHost): (() => void) | null {
  if ('closedBy' in HTMLDialogElement.prototype) return null;
  const dialog = overlay(host);
  if (!dialog) return null;
  let pressedOutside = false;
  const outside = (event: PointerEvent): boolean => {
    const rect = dialog.getBoundingClientRect();
    return (
      event.clientX < rect.left ||
      event.clientX > rect.right ||
      event.clientY < rect.top ||
      event.clientY > rect.bottom
    );
  };
  const onPointerDown = (event: PointerEvent): void => {
    pressedOutside = outside(event);
  };
  const onPointerUp = (event: PointerEvent): void => {
    if (pressedOutside && outside(event)) dialog.close();
    pressedOutside = false;
  };
  dialog.addEventListener('pointerdown', onPointerDown);
  dialog.addEventListener('pointerup', onPointerUp);
  return () => {
    dialog.removeEventListener('pointerdown', onPointerDown);
    dialog.removeEventListener('pointerup', onPointerUp);
  };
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
    const runtime = connectSearchRuntime(host);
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
    if (recoveryTrigger) openSearch(host);
  };
  // Only the documented Ctrl/Cmd+K shortcut is ours. Escape belongs to the
  // native dialog's close request, but Zag's combobox captures Escape first
  // for its popup; take it at window capture so the first Escape still closes
  // the dialog (the dialog guide's component-Esc exception). Focus return
  // belongs to the browser.
  const keydown = (event: KeyboardEvent): void => {
    if (event.isComposing || event.keyCode === 229) return;
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'k') {
      const el = overlay(host);
      if (!el) return;
      event.preventDefault();
      if (el.open) closeSearch(host);
      else openSearch(host);
    } else if (event.key === 'Escape' && overlayOpen(host)) {
      // Let the native dialog's cancel request close the dialog; only keep
      // the combobox popup handler from swallowing the same key first. Clear
      // the session in the same turn so no close-frame reads stale searching
      // fields; the native close event that follows is a no-op.
      event.stopPropagation();
      handleDialogClosed(host, true);
    }
  };
  const state: SearchState = {
    keydown,
    runtime: null,
    connectPromise: null,
    openSequence: 0,
    removeRecoveryTrigger: recoveryTrigger
      ? () => {
          recoveryTrigger.hidden = true;
          recoveryTrigger.removeEventListener('click', openFromRecovery);
          removeSuggestion?.();
        }
      : null,
    removeLightDismiss: installLightDismissFallback(host),
    closeHandled: false,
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
  state.removeLightDismiss?.();
  // An open native modal must not outlive its controller: closing removes the
  // top-layer `open` attribute so a reconnect re-claims the SSR markup.
  const target = overlay(host);
  if (target?.open) target.close();
  handleDialogClosed(host);
  // Teardown strips every machine-written attribute (the runtime owns that
  // contract): the compiled element runtime re-claims this markup if the
  // host re-connects, and the claim fails closed on any attribute the SSR
  // program does not declare.
  state.runtime?.teardown();
  states.delete(host);
}

export function openSearch(host: SearchHost): void {
  const target = overlay(host);
  const state = states.get(host);
  if (!target || !state) return;
  // A normal click replay may consume the head script's intent even if the
  // dialog is dismissed again before the queued handoff runs.
  delete (host as SearchBootHost)[searchOpenIntent];
  if (target.open || !target.isConnected) return;
  state.openSequence++;
  state.closeHandled = false;
  const sequence = state.openSequence;
  // showModal() brings the top layer, the inert page, Escape/cancel, the
  // backdrop and focus return; the autofocus input is the initial focus.
  target.showModal();
  // Engines apply `autofocus` on the first showModal() only; a reopened
  // dialog would otherwise focus the dialog itself. Keep the documented
  // initial-focus control (not a focus trap or a close-return override).
  const initialField = input(host);
  if (initialField && host.ownerDocument.activeElement !== initialField) {
    initialField.focus({ preventScroll: true });
  }
  // A close or reinstall can invalidate this session while the runtime loads.
  void ensureRuntime(host)
    .then((runtime) => {
      if (!isCurrentSession(host, state, sequence)) return;
      runtime.open();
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
  if (target?.open) {
    // close() hides the top-layer dialog synchronously; clean the session in
    // the same turn so a queued fragment cannot observe closed-dialog state.
    // The later `close` event is then a no-op (handleDialogClosed is once).
    target.close();
    handleDialogClosed(host);
    return;
  }
  handleDialogClosed(host);
}

/**
 * Reset the search session after the dialog has closed (close button, result
 * click, Escape/cancel, `closedby` light dismiss, or the runtime's own
 * dismissal). Bound by the compiled view's `onClose`; also reachable for
 * error paths that never opened a dialog. A stale queued `close` event from a
 * dialog that was already reopened must not clean the newer session.
 */
export function handleDialogClosed(host: SearchHost, force = false): void {
  const state = states.get(host);
  if (!state || state.closeHandled || (!force && overlayOpen(host))) return;
  state.closeHandled = true;
  state.openSequence++;
  const field = input(host);
  if (field) field.value = '';
  state.runtime?.close();
  showMessage(host);
  announce(host, '');
  state.runtime?.syncHits([]);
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

export function clearSearchInput(host: SearchHost): void {
  const field = input(host);
  if (!field) return;
  field.value = '';
  field.focus({ preventScroll: true });
  field.dispatchEvent(new Event('input', { bubbles: true }));
}

// The compiled input binding alone drives queries, including input that
// arrives before the lazy search runtime connects.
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
