/**
 * @openelement/ui - open-dropdown activation choreography (module helper).
 *
 * The generated element owns the compiled template (trigger span, native
 * popover content) and the declared `anchorName` property; this module owns
 * the imperative activation the compiled program cannot express: the
 * realm-unique anchor-name assignment and the cross-shadow focus-return
 * restoration (#1226). The platform does the rest — the content is a native
 * `popover` (top layer, built-in light dismiss), placement is CSS anchor
 * positioning, and no behavior machine rides on either.
 *
 * The lifecycle hooks run before the template's nodes exist, so the
 * focus-return listeners wire on the SHADOW ROOT synchronously — the shell
 * attaches the retained root before mounting, but the nodes do not exist
 * yet, and wiring on the content itself would need a frame of deferral that
 * loses the first-open capture to an interaction in the mount frame. The
 * listeners ride the shadow ROOT in capture phase because the popover's
 * `beforetoggle`/`toggle` events neither bubble nor compose: a
 * `composed: false` event's propagation path truncates at the shadow
 * boundary, so the host (or anything light-side) never sees them, while the
 * shadow root — the last node on the truncated path — does, in either phase.
 *
 * Functions take the host explicitly — the same host the lifecycle `env`
 * provides — so the unit harness drives them without connecting an element.
 */
import { deepActiveElement, nextInstanceId } from './component-recipes.ts';
import { createHostStateScope } from './host-state.ts';

/** The generated element's declared `anchorName` property, as authored. */
export type DropdownHost = HTMLElement & { anchorName: string };

function dropdownContent(host: DropdownHost): HTMLElement | null {
  const content = host.shadowRoot?.querySelector('.content');
  return (content as HTMLElement | null) ?? null;
}

type TriggerAria = {
  readonly triggers: Map<Element, { expanded: string | null; controls: string | null }>;
  readonly generatedIds: Map<Element, string>;
};

/**
 * The scoped slots this module owns, typed once. The listener tuple type is
 * declared below (type aliases hoist); the schema is the single place the slot
 * names exist, so a typo is a compile error instead of a silent second slot.
 */
type DropdownState = {
  anchorSheet: CSSStyleSheet | undefined;
  triggerAria: TriggerAria;
  focusWired: boolean;
  connectionGeneration: number;
  popoverHadFocus: boolean;
  previouslyFocused: HTMLElement | null;
  focusListeners: DropdownFocusListener[] | undefined;
  openAtPointerDown: boolean;
};

const state = createHostStateScope<DropdownState>('dropdown');

function dropdownTriggerAria(host: DropdownHost): TriggerAria {
  return state.read(host, 'triggerAria', () => ({
    triggers: new Map(),
    generatedIds: new Map(),
  }));
}

function applyAttribute(element: Element, name: string, value: string | null): void {
  if (element.getAttribute(name) === value) return;
  if (value === null) element.removeAttribute(name);
  else element.setAttribute(name, value);
}

function syncDropdownTriggerAria(host: DropdownHost, disconnected = false): void {
  const content = dropdownContent(host);
  const aria = dropdownTriggerAria(host);
  const triggers = disconnected
    ? []
    : (host.shadowRoot
        ?.querySelector<HTMLSlotElement>('slot[name="trigger"]')
        ?.assignedElements() ?? []);
  const panels =
    disconnected || triggers.length === 0
      ? []
      : (content?.querySelector<HTMLSlotElement>('slot')?.assignedElements() ?? []);

  for (const [trigger, original] of aria.triggers) {
    if (triggers.includes(trigger)) continue;
    applyAttribute(trigger, 'aria-expanded', original.expanded);
    applyAttribute(trigger, 'aria-controls', original.controls);
    aria.triggers.delete(trigger);
  }
  for (const [panel, id] of aria.generatedIds) {
    if (panels.includes(panel)) continue;
    if (panel.id === id) panel.removeAttribute('id');
    aria.generatedIds.delete(panel);
  }

  // The trigger and the projected panels share a tree. An ID reference to the
  // shadow popover wrapper would be invisible to the trigger's tree scope.
  const controlIds = panels.map((panel) => {
    if (panel.id !== '') return panel.id;
    const tree = panel.getRootNode() as Document | DocumentFragment;
    let id: string;
    do id = `open-dropdown-content-${nextInstanceId()}`;
    while (tree.getElementById(id));
    panel.id = id;
    aria.generatedIds.set(panel, id);
    return id;
  });
  const expanded = String(content?.matches(':popover-open') ?? false);
  for (const trigger of triggers) {
    if (!aria.triggers.has(trigger)) {
      aria.triggers.set(trigger, {
        expanded: trigger.getAttribute('aria-expanded'),
        controls: trigger.getAttribute('aria-controls'),
      });
    }
    applyAttribute(trigger, 'aria-expanded', expanded);
    applyAttribute(trigger, 'aria-controls', controlIds.length ? controlIds.join(' ') : null);
  }
}

export function disconnectDropdown(host: DropdownHost): void {
  const sheet = state.read(host, 'anchorSheet', () => undefined);
  const root = host.shadowRoot;
  if (sheet && root) {
    const index = root.adoptedStyleSheets.indexOf(sheet);
    if (index !== -1) root.adoptedStyleSheets.splice(index, 1);
    state.write(host, 'anchorSheet', undefined);
  }
  syncDropdownTriggerAria(host, true);
}

/* The stylesheet uses this one inherited value on the host and popover. */
export function syncDropdownAnchor(host: DropdownHost): void {
  if (host.anchorName === '') host.anchorName = `--open-dropdown-trigger-${nextInstanceId()}`;
  const root = host.shadowRoot;
  const view = host.ownerDocument.defaultView;
  if (!root || !view || !host.isConnected) return;
  // WebKit can retain the old anchor when an adopted :host rule is edited
  // in place. Prepare the new rule before adoption, keeping author data out
  // of the CSS source.
  const previous = state.read(host, 'anchorSheet', () => undefined);
  const sheet = new view.CSSStyleSheet();
  sheet.insertRule(':host {}');
  const rule = sheet.cssRules[0] as CSSStyleRule;
  rule.style.setProperty('--oe-dropdown-anchor', host.anchorName);
  const index = previous ? root.adoptedStyleSheets.indexOf(previous) : -1;
  if (index === -1) root.adoptedStyleSheets.push(sheet);
  else root.adoptedStyleSheets.splice(index, 1, sheet);
  state.write(host, 'anchorSheet', sheet);
}

/** True when the focus event's composed path runs through this popover's content. */
function focusTargetsPopover(host: DropdownHost, event: FocusEvent): boolean {
  const content = dropdownContent(host);
  if (content === null) return false;
  return event.composedPath().includes(content);
}

/**
 * Wire the cross-shadow focus-return restoration once per host (reconnects
 * keep the existing listeners). Native popover focus return only works when
 * the previously focused element lives in the same tree as the popover; the
 * trigger is slotted light DOM while the popover sits in this shadow root, so
 * on real pages (the host inside a page's shadow tree) the platform drops
 * focus to <body> on dismiss (#1226). The trigger path records the composed
 * focused element as the popover opens; on close, restore it only when the
 * platform failed to.
 *
 * The wiring is ELEMENT-lifetime, not connection-lifetime: `signal` is the
 * shell's instance-lifetime teardown signal, so it cannot bound a
 * per-connection listener set (a reconnect would find the wiring disposed
 * while the compiled nodes were re-claimed). It is accepted for the intrinsic
 * call contract and deliberately ignored (`void signal`); the listeners live
 * once per host on the retained root and are removed by
 * `disposeDropdownFocusWiring` at activation and at teardown.
 */
function watchDropdownFocusReturn(host: DropdownHost): void {
  if (state.read(host, 'focusWired', () => false)) return;
  const root = host.shadowRoot;
  // The shell attaches the retained root before mounting, so the root exists
  // at hook time; a null root means the element never connected a shadow and
  // no popover events can fire inside one either.
  if (root === null) return;
  // The generation this wiring belongs to: bumped on every activation, read by
  // the queued-task handlers below to reject work from a dead connection.
  const generation = state.read(host, 'connectionGeneration', () => 0);
  const onFocusIn = (event: Event) => {
    // ShadowRoot's event map carries no focusin row (slotchange only), so the
    // generic overload applies and the narrowing happens here.
    if (focusTargetsPopover(host, event as FocusEvent)) state.write(host, 'popoverHadFocus', true);
  };
  const onBeforeToggle = (event: Event) => {
    const toggle = event as ToggleEvent;
    const content = event.target;
    if (!(content instanceof HTMLElement) || content !== dropdownContent(host)) return;
    if (toggle.newState !== 'open') return;
    state.write(host, 'popoverHadFocus', false);
    state.write(host, 'previouslyFocused', deepActiveElement());
  };
  const onToggle = (event: Event) => {
    const toggle = event as ToggleEvent;
    const content = event.target;
    if (!(content instanceof HTMLElement) || content !== dropdownContent(host)) return;
    // Ignore queued work from an earlier connection.
    if (state.read(host, 'connectionGeneration', () => 0) !== generation) return;
    if (host.isConnected) syncDropdownTriggerAria(host);
    if (toggle.newState !== 'closed') return;
    const hadFocus = state.read(host, 'popoverHadFocus', () => false);
    const previous = state.read(host, 'previouslyFocused', () => null as HTMLElement | null);
    state.write(host, 'previouslyFocused', null);
    if (!hadFocus || !previous?.isConnected) return;
    // The platform settles focus around the toggle event, not before it:
    // the same-tree native restore lands by itself (active === previous),
    // while the cross-shadow defect leaves focus inside the closing
    // popover or drops it to <body> — both mean "restore it ourselves".
    // A deliberate move (outside click) is neither and is left alone.
    queueMicrotask(() => {
      // A connection that died between the toggle task and this microtask
      // owns no focus decisions anymore: restoring into the document from a
      // detached host would move focus on behalf of a connection that no
      // longer exists.
      if (!host.isConnected) return;
      if (!previous.isConnected) return;
      const active = deepActiveElement();
      if (active === previous) return;
      const focusInside = active !== null && (host.contains(active) || content.contains(active));
      const dropped = !active || active === document.body || active === document.documentElement;
      if (!focusInside && !dropped) return;
      previous.focus();
    });
  };
  state.write(host, 'focusWired', true);
  // Capture phase on the ROOT: the popover's beforetoggle/toggle events are
  // composed:false (their propagation truncates at this boundary) and
  // focus events are filtered by their composed path (a slotted light-DOM
  // element's path runs through the slot into the content, while the
  // trigger's path — slotted into the trigger wrapper — does not).
  const listeners: DropdownFocusListener[] = [
    ['focusin', onFocusIn],
    ['beforetoggle', onBeforeToggle],
    ['toggle', onToggle],
    [
      'slotchange',
      () => {
        if (host.isConnected) syncDropdownTriggerAria(host);
      },
    ],
  ];
  for (const [type, listener] of listeners) root.addEventListener(type, listener, true);
  state.write(host, 'focusListeners', listeners);
}

/**
 * Remove the focus-return listeners this module wired on the host's shadow
 * root and reset its bookkeeping state. Runs at activation (before re-wiring)
 * and at element-lifetime teardown (idempotent): after teardown no listener of
 * this module may stay attached to the retained root.
 */
/** One wired focus-return listener pair: the event type and its root listener. */
type DropdownFocusListener = [type: string, listener: EventListener];

export function disposeDropdownFocusWiring(host: DropdownHost): void {
  const listeners = state.read(host, 'focusListeners', () => undefined);
  const root = host.shadowRoot;
  if (listeners !== undefined && root !== null) {
    for (const [type, listener] of listeners) root.removeEventListener(type, listener, true);
  }
  state.write(host, 'focusListeners', undefined);
  state.write(host, 'focusWired', false);
  state.write(host, 'popoverHadFocus', false);
  state.write(host, 'previouslyFocused', null);
}

/**
 * Activation = anchor sync + focus-return wiring (element-lifetime, idempotent
 * while the same connection stays live).
 */
export function activateDropdown(host: DropdownHost): void {
  // A new activation opens a new connection generation: every listener set
  // wired by the previous generation is torn down first, so a queued task that
  // outlived its connection cannot mutate the fresh claim.
  disposeDropdownFocusWiring(host);
  state.write(host, 'connectionGeneration', state.read(host, 'connectionGeneration', () => 0) + 1);
  syncDropdownAnchor(host);
  watchDropdownFocusReturn(host);
  if (host.isConnected) syncDropdownTriggerAria(host);
}

/**
 * Trigger pointerdown bookkeeping: a mouse click is preceded by a pointerdown
 * that natively light-dismisses an open popover; the click that follows must
 * not re-open it. Keyboard/programmatic clicks have no pointerdown and toggle
 * normally.
 */
export function recordDropdownPointerDown(host: DropdownHost): void {
  const content = dropdownContent(host);
  state.write(host, 'openAtPointerDown', content?.matches(':popover-open') ?? false);
}

/**
 * Trigger click: the pointerdown light-dismiss guard, then the native
 * `togglePopover()`. The synchronous 'beforetoggle' listener is the single
 * owner of the return-focus capture (#1226); it runs inside togglePopover()
 * before the open flip, so nothing can move focus between this call and the
 * capture.
 */
export function toggleDropdown(host: DropdownHost): void {
  const wasOpen = state.read(host, 'openAtPointerDown', () => false);
  state.write(host, 'openAtPointerDown', false);
  if (wasOpen) return;
  const content = dropdownContent(host);
  if (!content) return;
  content.togglePopover();
}
