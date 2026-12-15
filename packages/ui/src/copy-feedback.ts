/**
 * @openelement/ui — the copy-feedback reset timer, per host.
 *
 * `open-code-block` shows a transient label (`Copied!` / `Failed`) and resets
 * it after the shared feedback window. The timer is per element and must be
 * re-armed (not stacked) when the user clicks again, and it must not outlive
 * the element's teardown. The pending timer is a per-host slot in the ONE UI
 * store (`host-state.ts`, S2-09), so teardown resets it with every other slot
 * instead of a second module-level WeakMap; the generated component writes its
 * declared `copyLabel` property and owns the custom-state bookkeeping.
 */
import { CODE_BLOCK_CONSTANTS } from './component-recipes.ts';
import { createHostStateScope } from './host-state.ts';

/** The generated element's declared property the reset writes. */
type CopyHost = HTMLElement & { copyLabel: string };

/** The scoped schema: the one pending reset timer per host. */
type CopyFeedbackState = {
  resetTimer: ReturnType<typeof setTimeout> | undefined;
};

const state = createHostStateScope<CopyFeedbackState>('copy-feedback');

/** Arm the reset for `host`, replacing a pending one. */
export function scheduleCopyReset(host: HTMLElement, idle: string): void {
  cancelCopyReset(host);
  const timer = setTimeout(() => {
    state.write(host, 'resetTimer', undefined);
    (host as CopyHost).copyLabel = idle;
  }, CODE_BLOCK_CONSTANTS.copyFeedbackMs);
  state.write(host, 'resetTimer', timer);
}

/** Drop a pending reset (teardown, or a transition back to the idle label). */
export function cancelCopyReset(host: HTMLElement): void {
  const timer = state.read(host, 'resetTimer', () => undefined);
  if (timer === undefined) return;
  clearTimeout(timer);
  state.write(host, 'resetTimer', undefined);
}
