/**
 * @openelement/ui - open-dialog
 *
 * Dialog component using native <dialog> element + popover API.
 * Per WHATWG HTML Living Standard sections 4.11.4 (dialog) and 6.9.2 (popover).
 *
 * Experimental (owner ruling C1, #1468): no compatibility promise — may
 * change or be removed before 1.0.
 *
 * Generated authoring. The `open` property drives the compiled bool sink on
 * the inner <dialog> and the declared `label` drives the aria-label/text
 * sinks; the top-layer/modal choreography (showModal/show/close) and the
 * close-echo guards stay imperative in the dialog-machine module helper, run
 * from the lifecycle intrinsics. The class lane's `show` / `close`
 * / `toggle` methods are property sugar and are retired with the class export:
 * drive the declared `open` property instead (`el.open = true`).
 *
 * @csspart overlay - The dialog backdrop/element
 * @csspart header -The header bar
 * @csspart close -The close button
 * @csspart body -The content area (<slot>)
 * @csspart footer -The optional footer slot
 *
 * Entry/exit transitions ride `transition-behavior: allow-discrete` +
 * `@starting-style` (the allow-discrete dialog recipe, cf. upstream #591),
 * so open AND close animate
 * while the display flip and top-layer membership wait for the exit
 * transition. Under `forced-colors: active` (and `prefers-reduced-motion`)
 * the transitions collapse: the dialog appears and dismisses immediately
 * instead of fighting the system-owned rendering.
 *
 * Usage:
 * ```html
 * <open-dialog label="Dialog title">
 *   <button slot="trigger">Open Dialog</button>
 *   <div>Dialog content here</div>
 * </open-dialog>
 * ```
 *
 * Attributes:
 * - `open` - Presence opens the dialog (reflected into :state(open))
 * - `label` - Title text and aria-label of the dialog
 * - `close-label` - Accessible name of the close button (defaults to `Close`)
 * - `mode` - `modal` (default, showModal()) or `non-modal` (show()); read at open time
 *
 * @status experimental
 */
import { onConnect, onDispose, onPropertyChange } from '@openelement/element/lifecycle';

import { defineComponentConfig } from './component-config.ts';
import type { JSX } from '@openelement/element/jsx-runtime';
import {
  handleDialogCancel,
  handleDialogClose,
  handleDialogNativeClose,
  syncOpenDialog,
  type DialogHost,
} from './dialog-machine.ts';
import { resetHostState } from './host-state.ts';

/**
 * Platform facts for the generated element: shadow root with delegated focus,
 * the authored package stylesheets, and the declared property rows. Only
 * `open` reflects property updates back to the attribute.
 */
export const openElement: {
  root: 'shadow';
  delegatesFocus: true;
  styles: string[];
  properties: {
    open: { default: false; reflect: true };
    label: { default: string };
    closeLabel: { default: string; attribute: string };
  };
} = /* @__PURE__ */ defineComponentConfig({
  root: 'shadow',
  delegatesFocus: true,
  styles: ['./overlay-recipe.css', './open-dialog.css'],
  properties: {
    open: { default: false, reflect: true },
    label: { default: '' },
    closeLabel: { default: 'Close', attribute: 'close-label' },
  },
});

/** Dialog component using native <dialog> element + popover API. */
function OpenDialog(props: { open: boolean; label: string; closeLabel: string }): JSX.Element {
  /** The host the inline handler's currentTarget belongs to. */
  const hostOf = (event: Event): DialogHost =>
    ((event.currentTarget as HTMLElement).getRootNode() as ShadowRoot).host as DialogHost;

  onConnect((env) => {
    // The class lane applied the open state after the shadow DOM existed
    // (onCsrRendered / onDsdHydrated); the generated setup can run before the
    // template mounts, so the same sync defers one frame. The frame is NOT
    // cancelled through `env.signal`: that channel is the element-lifetime
    // one, and the shell aborts it around connect passes, so cancelling here
    // would drop the reconnect's own sync (a modal left open across a
    // disconnect then never re-enters the top layer). The sync is idempotent
    // and reads the live host, so a stale frame is harmless.
    const host = env.host as DialogHost;
    globalThis.requestAnimationFrame(() => syncOpenDialog(host, env.states));
  });
  onPropertyChange((event) => {
    if (event.name !== 'open') return;
    syncOpenDialog(event.host as DialogHost, event.states);
  });
  // Element-lifetime teardown releases the hidden modal-session slot (S2-09).
  onDispose((env) => {
    resetHostState(env.host);
  });

  return (
    <div class='contents'>
      <slot
        name='trigger'
        onClick={(event: Event) => {
          const host = hostOf(event);
          host.open = !host.open;
        }}
      ></slot>
      <dialog
        class='p-6 rounded-xl max-w-[min(90vw,480px)] font-sans'
        open={props.open}
        aria-label={props.label === '' ? 'Dialog' : null}
        aria-labelledby={props.label === '' ? null : 'open-dialog-title'}
        part='overlay'
        onCancel={(event: Event) => handleDialogCancel(hostOf(event), event)}
        onClose={(event: Event) => handleDialogNativeClose(hostOf(event))}
      >
        <div class='dialog-header mb-4 flex items-center justify-between' part='header'>
          <h2
            id='open-dialog-title'
            class='dialog-title m-0 text-xl font-semibold text-foreground'
            hidden={props.label === ''}
          >
            {props.label}
          </h2>
          <button
            type='button'
            class='dialog-close inline-flex min-h-8 min-w-8 cursor-pointer items-center justify-center rounded-md border-0 bg-transparent p-1 text-xl leading-tight text-muted-foreground transition-colors duration-150 ease-out focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring'
            part='close'
            aria-label={props.closeLabel.trim() || 'Close'}
            onClick={(event: Event) => {
              // The user-facing close path: the change channel applies the
              // states and the top-layer exit, then the component's event
              // fires. The dispatch is the helper's ONE authored site (the
              // cancel and native-close paths share it); the manifest's event
              // recognizer follows this module's local imports, so the
              // component does not restate it (S2-02).
              handleDialogClose(hostOf(event));
            }}
          >
            ×
          </button>
        </div>
        <div class='dialog-body text-base leading-normal text-muted-foreground' part='body'>
          <slot></slot>
        </div>
        <div class='dialog-footer mt-5 flex justify-end gap-2' part='footer'>
          <slot name='footer'></slot>
        </div>
      </dialog>
    </div>
  );
}

export default OpenDialog;
