/**
 * @openelement/ui - open-dropdown
 * Popover-API dropdown with CSS Anchor Positioning placement.
 * The content is a native popover (top layer, built-in light dismiss and
 * focus return); placement anchors to the host, no hand-rolled fallback.
 *
 * Experimental (owner ruling C1, #1468): no compatibility promise — may
 * change or be removed before 1.0.
 *
 * Generated authoring. The compiled template carries the trigger span and the
 * native popover content; the realm-unique anchor-name assignment and the
 * cross-shadow focus-return restoration stay imperative in the
 * dropdown-machine module helper, run from the lifecycle intrinsics.
 *
 * @slot trigger - Control used to toggle the dropdown
 * @slot - Dropdown content
 * @csspart trigger - Trigger wrapper
 * @csspart content - Popover content
 *
 * @status experimental
 */
import { onConnect, onDispose, onPropertyChange } from '@openelement/element/lifecycle';

import { defineComponentConfig } from './component-config.ts';
import { resetHostState } from './host-state.ts';
import {
  activateDropdown,
  disconnectDropdown,
  disposeDropdownFocusWiring,
  recordDropdownPointerDown,
  syncDropdownAnchor,
  toggleDropdown,
  type DropdownHost,
} from './dropdown-machine.ts';
import type { JSX } from '@openelement/element/jsx-runtime';

/**
 * Platform facts for the generated element: shadow root, the authored
 * package stylesheets, and the property-only `anchorName` row (the anchor
 * identity is assigned at activation, never spelled as an attribute).
 */
export const openElement: {
  root: 'shadow';
  styles: string[];
  properties: { anchorName: { default: string; attribute: false } };
} = /* @__PURE__ */ defineComponentConfig({
  root: 'shadow',
  styles: ['./overlay-recipe.css', './open-dropdown.css'],
  properties: { anchorName: { default: '', attribute: false } },
});

/** Popover-API dropdown with CSS Anchor Positioning placement. */
// The declared `anchorName` row rides the change channel and the template
// needs no prop read; the parameter stays because it is the compiler's
// props-gate face (the cross-check against the sidecar table).
// oxlint-disable-next-line no-unused-vars
function OpenDropdown(props: { anchorName: string }): JSX.Element {
  /** The host the inline handler's currentTarget belongs to. */
  const hostOf = (event: Event): DropdownHost =>
    ((event.currentTarget as HTMLElement).getRootNode() as ShadowRoot).host as DropdownHost;

  onConnect((env) => {
    // Capture the first opening even when it occurs in the mount frame.
    const host = env.host as DropdownHost;
    activateDropdown(host);
    return () => disconnectDropdown(host);
  });
  onDispose((env) => {
    const host = env.host as DropdownHost;
    disposeDropdownFocusWiring(host);
    // Element-lifetime teardown releases the whole per-host record (S2-09):
    // no anchor, focus or generation slot survives the instance.
    resetHostState(host);
  });
  onPropertyChange((event) => {
    if (event.name !== 'anchorName') return;
    // An author-assigned anchor name re-syncs both halves; the sync is
    // idempotent (the instance-assigned name re-applies the same values).
    syncDropdownAnchor(event.host as DropdownHost);
  });

  return (
    <div>
      <span
        class='trigger contents'
        part='trigger'
        onPointerDown={(event: Event) => recordDropdownPointerDown(hostOf(event))}
        onClick={(event: Event) => toggleDropdown(hostOf(event))}
      >
        <slot name='trigger'></slot>
      </span>
      <div class='overlay content min-w-48 p-2 font-sans' part='content' popover='auto'>
        <slot></slot>
      </div>
    </div>
  );
}

export default OpenDropdown;
