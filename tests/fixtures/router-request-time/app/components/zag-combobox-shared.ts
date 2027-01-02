/**
 * zag-combobox-shared — imperative Zag Vanilla wiring shared by the
 * shadow/DSD (`zag-combobox`) and light-mode (`zag-combobox-light`) islands.
 *
 * - The compiled component owns the static combobox markup (`data-part` nodes
 *   and items); the runtime owns the host root and hydration.
 * - Zag owns state, keyboard, focus, ARIA, and collection behavior. The
 *   islands start the machine one macrotask after `onConnect` and stop it in
 *   the `onConnect` cleanup. Updates reach the DOM through in-place
 *   spreadProps() diffing against the surviving nodes, never root replacement.
 * - Machine state lives here: `controlledValue` is a host property that drives
 *   `machine.updateProps`, and `machineSnapshot` is written back on every
 *   publish so tests can read the current state.
 * - Visuals consume Open Props scale values through --oe-* semantic tokens.
 */

import * as combobox from '@zag-js/combobox';
import { normalizeProps, spreadProps, VanillaMachine } from '@zag-js/vanilla';

export interface ComboboxItem {
  value: string;
  label: string;
  disabled?: boolean;
}

/** Cherry is intentionally disabled so the e2e spec can cover disabled options. */
export const COMBOBOX_ITEMS: ComboboxItem[] = [
  { value: 'apple', label: 'Apple' },
  { value: 'banana', label: 'Banana' },
  { value: 'cherry', label: 'Cherry', disabled: true },
  { value: 'mango', label: 'Mango' },
  { value: 'orange', label: 'Orange' },
];

interface ZagComboboxSnapshot {
  value: string[];
  valueAsString: string;
  inputValue: string;
  open: boolean;
  highlightedValue: string | null;
  collectionValues: string[];
}

/** The host surface these helpers drive. */
export interface ZagComboboxHost extends HTMLElement {
  /** Attribute-backed machine id (`machine-id`). */
  machineId: string;
  /** Write-to-drive channel for the controlled-prop evidence path. */
  controlledValue: string;
  /** Machine-state snapshot the machine writes back on every publish. */
  machineSnapshot: string;
}

/**
 * Which root the island rendered. The shadow variant queries its own
 * ShadowRoot; the light variant queries the host itself and scopes Zag by
 * `host.getRootNode()`.
 */
export type ZagComboboxRoot = 'shadow' | 'light';

interface ZagComboboxBinding {
  /**
   * Controlled-prop update path: updateProps() -> subscribe -> spreadProps().
   * Sets value + inputValue together (Zag's documented controlled pattern).
   * Note: getInputProps spreads `defaultValue`, not live `value` — the DOM
   * input text follows on the machine's next syncInputValue transition
   * (open/close), which the e2e spec drives explicitly.
   */
  setControlledValue(value: string): void;
  stop(): void;
}

export interface StartZagComboboxOptions {
  /** Unique machine id; scopes every generated element id inside the scope root. */
  id: string;
  /** Form field name spread onto the input (light-mode form participation). */
  name?: string;
  items?: ComboboxItem[];
  /**
   * Where data-part nodes are queried: the island's ShadowRoot (shadow mode)
   * or the host element itself (light mode).
   */
  partsRoot: ParentNode;
  /**
   * Zag scope root for getElementById/activeElement resolution: the island
   * ShadowRoot for the shadow island; host.getRootNode() for the light island
   * (a ShadowRoot when nested in a page, the Document at top level).
   */
  getRootNode(): Document | ShadowRoot | Node;
}

/** One machine binding per host element; the islands' connect cleanup owns the lifecycle calls. */
const bindings = new WeakMap<HTMLElement, ZagComboboxBinding>();

/** Start the machine against the host's hydrated or freshly created DOM. Idempotent. */
export function startZagCombobox(host: ZagComboboxHost, options: StartZagComboboxOptions): void {
  if (bindings.has(host)) return;
  const items = options.items ?? COMBOBOX_ITEMS;
  const { partsRoot } = options;
  // Capture the pristine structure BEFORE the machine writes anything so a
  // reconnect restores the authored attribute order and markup.
  const pristine = capturePartsStructure(partsRoot);

  // ADR-0142 composition: in-place activation preserves pre-upgrade input
  // values, so seed the machine from the live DOM. Without this, the first
  // spreadProps/syncInputValue pass would reset the input to '' and clobber
  // whatever the user typed before the island chunk loaded.
  const preUpgradeInputValue =
    partsRoot.querySelector<HTMLInputElement>('[data-part="input"]')?.value ?? '';

  // Typeahead filtering is consumer-owned in Zag: onInputValueChange swaps in
  // a filtered collection; renderParts then hides non-matching <li> nodes.
  let visibleItems = items;
  const makeCollection = (nextItems: ComboboxItem[]) =>
    combobox.collection<ComboboxItem>({
      items: nextItems,
      itemToValue: (item) => item.value,
      itemToString: (item) => item.label,
      isItemDisabled: (item) => item.disabled === true,
    });
  const machine = new VanillaMachine(combobox.machine, {
    id: options.id,
    name: options.name,
    collection: makeCollection(items),
    defaultInputValue: preUpgradeInputValue,
    getRootNode: () => options.getRootNode(),
    onValueChange(_details: { value: string[] }) {
      // Cross-instance duplicate-listener probe for the e2e spec.
      const globalScope = globalThis as { __zagSelectCounts?: Record<string, number> };
      const counts = (globalScope.__zagSelectCounts ??= {});
      counts[options.id] = (counts[options.id] ?? 0) + 1;
    },
    onInputValueChange(details: { inputValue: string }) {
      const query = details.inputValue.trim().toLowerCase();
      visibleItems = query
        ? items.filter((item) => item.label.toLowerCase().includes(query))
        : items;
      machine.updateProps({ collection: makeCollection(visibleItems) });
    },
  });

  /** Read the machine's public state — the shape the class's `demoSnapshot()` returned. */
  const readSnapshot = (): ZagComboboxSnapshot => {
    const api = combobox.connect(machine.service, normalizeProps);
    return {
      value: [...api.value],
      valueAsString: api.valueAsString,
      inputValue: api.inputValue,
      open: api.open,
      highlightedValue: api.highlightedValue,
      collectionValues: api.collection.getValues(),
    };
  };

  /** Publish the machine state onto the host `machineSnapshot` property. */
  const publishSnapshot = (): void => {
    host.machineSnapshot = JSON.stringify(readSnapshot());
  };

  // spreadProps() diffs against the previous attrs per node (WeakMap-keyed),
  // so every notification patches the surviving SSR/CSR nodes in place. Only
  // the latest cleanup per node is retained for deterministic teardown.
  const cleanups = new Map<Element, () => void>();
  const spread = (el: Element | null, attrs: Record<string, unknown>): void => {
    if (!el) return;
    cleanups.set(el, spreadProps(el, attrs));
  };

  const renderParts = (): void => {
    const api = combobox.connect(machine.service, normalizeProps);
    spread(partsRoot.querySelector('[data-part="root"]'), api.getRootProps());
    spread(partsRoot.querySelector('[data-part="label"]'), api.getLabelProps());
    spread(partsRoot.querySelector('[data-part="control"]'), api.getControlProps());
    spread(partsRoot.querySelector('[data-part="input"]'), api.getInputProps());
    spread(partsRoot.querySelector('[data-part="trigger"]'), api.getTriggerProps());
    spread(partsRoot.querySelector('[data-part="positioner"]'), api.getPositionerProps());
    spread(partsRoot.querySelector('[data-part="content"]'), api.getContentProps());
    for (const item of items) {
      const el = partsRoot.querySelector<HTMLElement>(
        `[data-part="item"][data-value="${item.value}"]`,
      );
      if (!el) continue;
      if (!visibleItems.includes(item)) {
        // Filtered out by typeahead: hide and drop the stale spread listeners.
        cleanups.get(el)?.();
        cleanups.delete(el);
        el.hidden = true;
        continue;
      }
      el.hidden = false;
      cleanups.set(el, spreadProps(el, api.getItemProps({ item })));
    }
    publishSnapshot();
  };

  const unsubscribe = machine.subscribe(renderParts);
  machine.start();
  // start() publishes synchronously in 1.43.3; the explicit pass keeps the
  // wiring correct even if a future Zag version defers the initial notify.
  renderParts();

  // ADR-0142 composition seam: in-place activation preserves a focus that
  // PREDATES the machine, so no focus event will ever fire for it and the
  // machine would sit in 'idle' ignoring INPUT.CHANGE (idle has no such
  // transition). Sync the machine with the DOM reality at start.
  const scopeRoot = options.getRootNode();
  const activeElement = (scopeRoot as Document | ShadowRoot).activeElement;
  if (activeElement && activeElement === partsRoot.querySelector('[data-part="input"]')) {
    machine.send({ type: 'INPUT.FOCUS' });
  }

  bindings.set(host, {
    setControlledValue(value: string): void {
      const item = items.find((candidate) => candidate.value === value);
      machine.updateProps({ value: [value], inputValue: item?.label ?? value });
      // Publish eagerly so the spec can read the snapshot synchronously after
      // writing `controlledValue`.
      publishSnapshot();
    },
    stop(): void {
      unsubscribe();
      for (const cleanup of cleanups.values()) cleanup();
      cleanups.clear();
      machine.stop();
      // Restore AFTER the machine stopped, so nothing can write over the
      // pristine attribute order on its way out.
      restorePartsStructure(pristine);
    },
  });
}

/** Stop the machine bound to the host. */
export function stopZagCombobox(host: HTMLElement): void {
  const binding = bindings.get(host);
  if (!binding) return;
  bindings.delete(host);
  binding.stop();
}

/** e2e hook for the controlled-prop evidence path (machine.updateProps). */
export function zagComboboxSetControlledValue(host: HTMLElement, value: string): void {
  bindings.get(host)?.setControlledValue(value);
}

// ─── Lifecycle entry points ────────────────────────────────────────────────

function readMachineId(host: ZagComboboxHost, fallback: string): string {
  return host.getAttribute('machine-id') || host.machineId || fallback;
}

/**
 * Start the island's machine against the rendered DOM. Called from the island
 * `onConnect` hook one macrotask later, once the tree exists.
 */
export function startZagComboboxForRoot(host: ZagComboboxHost, root: ZagComboboxRoot): void {
  if (root === 'shadow') {
    const shadowRoot = host.shadowRoot;
    if (!shadowRoot) return;
    startZagCombobox(host, {
      id: readMachineId(host, 'zag-combobox'),
      partsRoot: shadowRoot,
      getRootNode: () => shadowRoot,
    });
    return;
  }
  startZagCombobox(host, {
    id: readMachineId(host, 'zag-combobox-light'),
    name: 'fruit',
    partsRoot: host,
    // Light mode: the part ids live in the host's root node — a ShadowRoot
    // when nested inside a page, the Document for a top-level host.
    getRootNode: () => host.getRootNode(),
  });
}

/**
 * Hand the structure back pristine and stop the machine from the `onConnect` cleanup.
 */
export function resetAndStopZagCombobox(host: ZagComboboxHost): void {
  // The binding captured the pristine structure at start and `stopZagCombobox`
  // restores it as the last step of teardown (see `startZagCombobox`), so
  // "reset" and "stop" are one owner and cannot be called out of order.
  stopZagCombobox(host);
}

// ─── Host DOM ownership: hand the structure back pristine ─────────────────

/**
 * Zag spreadProps() mutations (role, ARIA attributes, id, data-state and the
 * reflected `hidden` on filtered items) are reverted on disconnect so a moved
 * or reconnected island restarts from the authored static DOM.
 */
interface PristinePart {
  readonly element: Element;
  readonly attributes: ReadonlyArray<readonly [string, string]>;
  readonly hidden: boolean;
}

/** Every node the machine writes onto: the seven parts plus the five items. */
function partElements(partsRoot: ParentNode): Element[] {
  const elements: Element[] = [];
  for (const selector of [
    '[data-part="root"]',
    '[data-part="label"]',
    '[data-part="control"]',
    '[data-part="input"]',
    '[data-part="trigger"]',
    '[data-part="positioner"]',
    '[data-part="content"]',
  ]) {
    const element = partsRoot.querySelector(selector);
    if (element) elements.push(element);
  }
  for (const element of partsRoot.querySelectorAll('[data-part="item"]')) elements.push(element);
  return elements;
}

function capturePartsStructure(partsRoot: ParentNode): PristinePart[] {
  return partElements(partsRoot).map((element) => ({
    element,
    attributes: element.getAttributeNames().map((name) => [name, element.getAttribute(name) ?? ''] as const),
    hidden: (element as HTMLElement).hidden === true,
  }));
}

function restorePartsStructure(pristine: readonly PristinePart[]): void {
  for (const part of pristine) {
    // Rebuild the attribute list in the captured order: removing every
    // attribute first is what makes the ORDER the captured one instead of
    // Zag's write order with the survivors left in place.
    for (const name of part.element.getAttributeNames()) part.element.removeAttribute(name);
    for (const [name, value] of part.attributes) part.element.setAttribute(name, value);
    (part.element as HTMLElement).hidden = part.hidden;
  }
}
