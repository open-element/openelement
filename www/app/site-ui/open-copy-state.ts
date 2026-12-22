/**
 * open-copy-state — the copy chip's idle-return timer and live-region writer.
 *
 * Kept outside the island module because the generated lane admits imported
 * functions as event-handler bindings but not module-local function
 * declarations. One WeakMap keys the timer by the rendered wrapper, so the
 * two copy controls on the homepage never cancel each other.
 */

const idleTimers = new WeakMap<Element, ReturnType<typeof globalThis.setTimeout>>();
/** Last message each status bubble announced, so a repeat can differ. */
const lastMessages = new WeakMap<Element, string>();

/**
 * Write one live-region message. VoiceOver skips a message identical to the
 * previous one from the same region even if the region was emptied in
 * between, so a repeat gets a trailing no-break space (not read aloud). An
 * empty message clears the bubble without forgetting the previous message.
 */
export function setCopyStatus(wrap: Element | null, message: string): void {
  const status = wrap?.querySelector('.home-copy-status');
  if (!status) return;
  if (message === '') {
    status.textContent = '';
    return;
  }
  let spoken = message;
  if (lastMessages.get(status) === spoken) spoken += '\u00A0';
  lastMessages.set(status, spoken);
  status.textContent = spoken;
}

/**
 * Dismiss a visible copy failure and clear its status. Return focus to the
 * copy trigger before the dismiss button disappears.
 */
export function dismissCopyFailure(event: Event): void {
  const button = event.currentTarget as HTMLButtonElement;
  const wrap = button.closest('.home-copy-wrap');
  wrap?.querySelector<HTMLButtonElement>('.home-copy')?.focus({ preventScroll: true });
  setCopyStatus(wrap, '');
  wrap?.setAttribute('data-state', 'idle');
}

/** Cancel any pending idle return and put the visible label back now. */
export function returnToIdle(wrap: Element | null, button: HTMLButtonElement, label: string): void {
  if (!wrap) return;
  const prior = idleTimers.get(wrap);
  if (prior !== undefined) globalThis.clearTimeout(prior);
  idleTimers.delete(wrap);
  button.textContent = label;
  wrap.setAttribute('data-state', 'idle');
}

/** Put the visible label back after ~2s; the live region keeps the receipt. */
export function scheduleIdleLabel(
  wrap: Element | null,
  button: HTMLButtonElement,
  label: string,
): void {
  if (!wrap) return;
  const prior = idleTimers.get(wrap);
  if (prior !== undefined) globalThis.clearTimeout(prior);
  const timer = globalThis.setTimeout(() => {
    button.textContent = label;
    wrap.setAttribute('data-state', 'idle');
    // The sighted label and the live region return to rest together, so no
    // stale "Copied" is left for screen-reader browse mode.
    setCopyStatus(wrap, '');
    idleTimers.delete(wrap);
  }, 2000);
  idleTimers.set(wrap, timer);
}
