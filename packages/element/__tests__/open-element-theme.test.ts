/**
 * The process-level theme manager's lifetime contract (audit RK-13).
 *
 * `themeManager` is a module singleton shared by every compiled host, so a
 * test/HMR harness needs a reset that releases ALL of its state — not just the
 * registered styles. `reset()` is that boundary; `resetStyles()` stays the
 * styles-only reset because live hosts keep calling connect/disconnect.
 */
import { expect, test } from 'vitest';
import { OpenElementThemeManager, THEME_ATTRIBUTE } from '../src/open-element-theme.ts';

interface ThemeDomHarness {
  /** Mutable document stub the observer callback reads the theme from. */
  dataset: { theme?: string };
  /** How many observers were constructed. */
  created: () => number;
  /** How many observers were disconnected. */
  disconnected: () => number;
  /** Fire the observer registered on a document root. */
  fireThemeMutation: (root?: HTMLElement) => void;
  restore: () => void;
}

/** Install the document + MutationObserver doubles the manager needs. */
function installThemeDom(): ThemeDomHarness {
  const previousDocument = globalThis.document;
  const previousObserver = globalThis.MutationObserver;
  let created = 0;
  let disconnected = 0;
  const callbacks = new Map<Node, MutationCallback>();
  class Observer {
    target!: Node;
    callback: MutationCallback;
    constructor(callback: MutationCallback) {
      created++;
      this.callback = callback;
    }
    observe(target: Node, options: MutationObserverInit): void {
      this.target = target;
      callbacks.set(target, this.callback);
      expect(options).toEqual({ attributes: true, attributeFilter: [THEME_ATTRIBUTE] });
    }
    disconnect(): void {
      callbacks.delete(this.target);
      disconnected++;
    }
  }
  const dataset: { theme?: string } = {};
  const documentStub = { documentElement: { dataset } };
  Object.defineProperty(globalThis, 'document', { configurable: true, value: documentStub });
  Object.defineProperty(globalThis, 'MutationObserver', { configurable: true, value: Observer });
  return {
    dataset,
    created: () => created,
    disconnected: () => disconnected,
    fireThemeMutation: (root = document.documentElement) =>
      callbacks.get(root)?.(
        [{ type: 'attributes', attributeName: THEME_ATTRIBUTE } as unknown as MutationRecord],
        {} as MutationObserver,
      ),
    restore: () => {
      if (previousDocument === undefined) delete (globalThis as { document?: unknown }).document;
      else {
        Object.defineProperty(globalThis, 'document', {
          configurable: true,
          value: previousDocument,
        });
      }
      if (previousObserver === undefined) {
        delete (globalThis as { MutationObserver?: unknown }).MutationObserver;
      } else {
        Object.defineProperty(globalThis, 'MutationObserver', {
          configurable: true,
          value: previousObserver,
        });
      }
    },
  };
}

/** A connected-host double that records the attributes written to it. */
function themeHost(name: string): { host: HTMLElement; writes: string[] } {
  const writes: string[] = [];
  const attributes = new Map<string, string>();
  const host = {
    isConnected: true,
    hasAttribute: (attribute: string) => attributes.has(attribute),
    getAttribute: (attribute: string) => attributes.get(attribute) ?? null,
    setAttribute: (attribute: string, value: string) => {
      attributes.set(attribute, value);
      writes.push(`${name}:${attribute}=${value}`);
    },
    removeAttribute: (attribute: string) => {
      attributes.delete(attribute);
      writes.push(`${name}:remove`);
    },
  } as unknown as HTMLElement;
  return { host, writes };
}

test('theme manager disconnects its observer with the last host (#1099)', () => {
  const harness = installThemeDom();
  try {
    const manager = new OpenElementThemeManager();
    const { host } = themeHost('a');
    manager.connect(host);
    expect(harness.created()).toEqual(1);
    manager.disconnect(host);
    expect(harness.disconnected()).toEqual(1);
    manager.connect(host);
    expect(harness.created()).toEqual(2);
    manager.disconnect(host);
    expect(harness.disconnected()).toEqual(2);
  } finally {
    harness.restore();
  }
});

test('reset() releases the connected set, theme bookkeeping and the observer (RK-13)', () => {
  const harness = installThemeDom();
  try {
    const manager = new OpenElementThemeManager();
    const stale = themeHost('stale');
    manager.connect(stale.host);
    manager.reset();
    // The observer that watched the stale host is gone.
    expect(harness.disconnected()).toEqual(1);
    // A stale connected record would have been broadcast to by the next
    // observer; the reset must have forgotten this host entirely.
    const fresh = themeHost('fresh');
    manager.connect(fresh.host);
    expect(harness.created()).toEqual(2);
    harness.dataset.theme = 'dark';
    harness.fireThemeMutation();
    expect(fresh.writes, 'the live host receives the broadcast').toEqual([
      `fresh:${THEME_ATTRIBUTE}=dark`,
    ]);
    expect(stale.writes, 'no broadcast reaches a host from before the reset').toEqual([]);
  } finally {
    harness.restore();
  }
});

test('a manager-themed host keeps broadcast tracking across reset() and reconnect (RK-13)', () => {
  const harness = installThemeDom();
  try {
    const manager = new OpenElementThemeManager();
    harness.dataset.theme = 'dark';
    const { host, writes } = themeHost('live');
    manager.connect(host);
    expect(writes, 'the manager applies the document theme at connect').toEqual([
      `live:${THEME_ATTRIBUTE}=dark`,
    ]);

    manager.reset();

    // The manager-written attribute is still on the live host when it connects
    // again. That attribute is manager state, not host state: the reconnect
    // must keep broadcasting later document-theme changes to this host instead
    // of reclassifying it as self-themed and going silent.
    manager.connect(host);
    harness.dataset.theme = 'light';
    harness.fireThemeMutation();
    expect(writes, 'the reconnected host receives the next broadcast').toEqual([
      `live:${THEME_ATTRIBUTE}=dark`,
      `live:${THEME_ATTRIBUTE}=light`,
    ]);
  } finally {
    harness.restore();
  }
});

test('reset() drops registered global styles; resetStyles() stays styles-only', () => {
  const harness = installThemeDom();
  try {
    const manager = new OpenElementThemeManager();
    const sheet = { cssRules: [], replaceSync: () => {} };
    manager.registerStyles(sheet);
    const shadowRoot = (): ShadowRoot =>
      ({ adoptedStyleSheets: [], querySelectorAll: () => [] }) as unknown as ShadowRoot;
    const before = shadowRoot();
    manager.applyStyles(before);
    expect(before.adoptedStyleSheets).toEqual([sheet]);

    manager.reset();
    expect(manager.getStyles()).toEqual([]);
    const afterReset = shadowRoot();
    manager.applyStyles(afterReset);
    expect(afterReset.adoptedStyleSheets, 'reset() forgets the global sheets').toEqual([]);

    // resetStyles() is the narrower contract: connected hosts keep their
    // broadcast tracking, because they are still live.
    const { host, writes } = themeHost('kept');
    manager.connect(host);
    manager.resetStyles();
    harness.dataset.theme = 'light';
    harness.fireThemeMutation();
    expect(writes, 'resetStyles() does not drop the connected host').toEqual([
      `kept:${THEME_ATTRIBUTE}=light`,
    ]);
  } finally {
    harness.restore();
  }
});

test('a reconnect resyncs a manager-written data-theme to the current document theme (S1-01)', () => {
  const harness = installThemeDom();
  try {
    const manager = new OpenElementThemeManager();
    harness.dataset.theme = 'dark';
    const { host, writes } = themeHost('re');
    manager.connect(host);
    expect(writes).toEqual([`re:${THEME_ATTRIBUTE}=dark`]);

    // The host is disconnected, the document theme changes, and the manager's
    // own attribute survives on the element. The reconnect must treat that
    // attribute as MANAGER state (it matches the last broadcast), not as a
    // host-declared value, and resync it — the pre-fix code left the stale
    // `dark` in place and the host never followed the document again.
    manager.disconnect(host);
    harness.dataset.theme = 'light';
    manager.connect(host);
    expect(writes).toEqual([`re:${THEME_ATTRIBUTE}=dark`, `re:${THEME_ATTRIBUTE}=light`]);

    // Same idempotence on an unchanged reconnect: the current value already
    // matches, so the resync must not write a redundant attribute.
    manager.disconnect(host);
    manager.connect(host);
    expect(writes).toHaveLength(2);
  } finally {
    harness.restore();
  }
});

test('a reconnect removes a manager-written data-theme when the document theme is gone (S1-01)', () => {
  const harness = installThemeDom();
  try {
    const manager = new OpenElementThemeManager();
    harness.dataset.theme = 'dark';
    const { host, writes } = themeHost('gone');
    manager.connect(host);
    expect(writes).toEqual([`gone:${THEME_ATTRIBUTE}=dark`]);

    manager.disconnect(host);
    delete harness.dataset.theme;
    manager.connect(host);
    // No document theme means no broadcast value: the manager removes its own
    // attribute instead of keeping the stale written value.
    expect(writes).toEqual([`gone:${THEME_ATTRIBUTE}=dark`, 'gone:remove']);

    // ... and it stays forgotten: the next theme change broadcasts again.
    harness.dataset.theme = 'light';
    harness.fireThemeMutation();
    expect(writes).toEqual([
      `gone:${THEME_ATTRIBUTE}=dark`,
      'gone:remove',
      `gone:${THEME_ATTRIBUTE}=light`,
    ]);
  } finally {
    harness.restore();
  }
});

test('a host-declared data-theme is still never touched on reconnect (S1-01)', () => {
  const harness = installThemeDom();
  try {
    const manager = new OpenElementThemeManager();
    harness.dataset.theme = 'dark';
    const { host, writes } = themeHost('own');
    host.setAttribute(THEME_ATTRIBUTE, 'host-owned');
    writes.length = 0;
    manager.connect(host);
    manager.disconnect(host);
    manager.connect(host);
    expect(harness.created()).toBe(0);
    // The host declared its data-theme itself: the manager never wrote it, so
    // the reconnect resync must not overwrite it with the document theme.
    expect(writes).toEqual([]);
    harness.fireThemeMutation();
    expect(writes).toEqual([]);
  } finally {
    harness.restore();
  }
});

test('a host-owned theme neither receives broadcasts nor keeps the observer alive', () => {
  const harness = installThemeDom();
  try {
    const manager = new OpenElementThemeManager();
    const own = themeHost('own');
    const managed = themeHost('managed');
    own.host.setAttribute(THEME_ATTRIBUTE, 'local');
    manager.connect(managed.host);
    manager.connect(own.host);
    harness.dataset.theme = 'dark';
    harness.fireThemeMutation();
    expect(managed.writes).toEqual([`managed:${THEME_ATTRIBUTE}=dark`]);
    expect(own.writes).toEqual([`own:${THEME_ATTRIBUTE}=local`]);
    manager.disconnect(managed.host);
    expect(harness.disconnected()).toBe(1);
    manager.disconnect(own.host);
    expect(harness.disconnected()).toBe(1);
  } finally {
    harness.restore();
  }
});

test('repeat connect reclassifies a host that declares and then removes its own theme', () => {
  const harness = installThemeDom();
  try {
    const manager = new OpenElementThemeManager();
    const { host } = themeHost('change');
    manager.connect(host);
    host.setAttribute(THEME_ATTRIBUTE, 'local');
    manager.connect(host);
    expect(harness.disconnected()).toBe(1);
    host.removeAttribute(THEME_ATTRIBUTE);
    manager.connect(host);
    expect(harness.created()).toBe(2);
    harness.dataset.theme = 'dark';
    harness.fireThemeMutation();
    expect(host.getAttribute(THEME_ATTRIBUTE)).toBe('dark');

    // The observer can also discover the last removal before disconnect runs.
    Object.defineProperty(host, 'isConnected', { value: false });
    harness.fireThemeMutation();
    expect(harness.disconnected()).toBe(2);
  } finally {
    harness.restore();
  }
});

test('a theme declared while disconnected takes over until the host removes it (S1-01)', () => {
  const harness = installThemeDom();
  try {
    const manager = new OpenElementThemeManager();
    const { host } = themeHost('override');
    harness.dataset.theme = 'dark';
    manager.connect(host);
    expect(host.getAttribute(THEME_ATTRIBUTE)).toBe('dark');
    manager.disconnect(host);
    host.setAttribute(THEME_ATTRIBUTE, 'local');
    manager.connect(host);
    expect(host.getAttribute(THEME_ATTRIBUTE)).toBe('local');
    expect(harness.created()).toBe(1);

    // Returning to the old broadcast value must not revive its stale ownership.
    manager.reset();
    harness.dataset.theme = 'light';
    host.setAttribute(THEME_ATTRIBUTE, 'dark');
    manager.connect(host);
    expect(host.getAttribute(THEME_ATTRIBUTE)).toBe('dark');
    expect(harness.created()).toBe(1);

    host.removeAttribute(THEME_ATTRIBUTE);
    manager.connect(host);
    expect(host.getAttribute(THEME_ATTRIBUTE)).toBe('light');
    expect(harness.created()).toBe(2);
    delete harness.dataset.theme;
    harness.fireThemeMutation();
    expect(host.hasAttribute(THEME_ATTRIBUTE)).toBe(false);
  } finally {
    harness.restore();
  }
});

test('a host adopted into another document follows only its new root', () => {
  const harness = installThemeDom();
  try {
    const manager = new OpenElementThemeManager();
    const local = themeHost('local');
    const moved = themeHost('moved');
    const frame = { documentElement: { dataset: { theme: 'light' } } } as Document;
    harness.dataset.theme = 'dark';
    manager.connect(local.host);
    manager.connect(moved.host);
    expect(harness.created()).toBe(1);

    // Adoption can change ownerDocument before disconnectedCallback runs.
    Object.defineProperty(moved.host, 'ownerDocument', { value: frame });
    manager.disconnect(moved.host);
    manager.connect(moved.host);
    expect(moved.host.getAttribute(THEME_ATTRIBUTE)).toBe('light');
    expect(harness.created()).toBe(2);
    harness.dataset.theme = 'contrast';
    frame.documentElement.dataset.theme = 'sepia';
    harness.fireThemeMutation();
    expect(local.host.getAttribute(THEME_ATTRIBUTE)).toBe('contrast');
    expect(moved.host.getAttribute(THEME_ATTRIBUTE)).toBe('light');
    harness.fireThemeMutation(frame.documentElement);
    expect(moved.host.getAttribute(THEME_ATTRIBUTE)).toBe('sepia');

    manager.disconnect(moved.host);
    expect(harness.disconnected()).toBe(1);
    manager.reset();
    expect(harness.disconnected()).toBe(2);
  } finally {
    harness.restore();
  }
});

test('discarding an iframe releases its theme subscription, including on window reuse', () => {
  const harness = installThemeDom();
  try {
    const manager = new OpenElementThemeManager();
    const view = new EventTarget();
    const hide = (persisted: boolean) =>
      view.dispatchEvent(Object.assign(new Event('pagehide'), { persisted }));
    const frame = (theme: string) => ({
      documentElement: { dataset: { theme } },
      defaultView: view,
    });
    const first = frame('light');
    const { host } = themeHost('frame');
    const move = (target: typeof first) => {
      Object.defineProperty(host, 'ownerDocument', { configurable: true, value: target });
      manager.connect(host);
    };
    move(first);
    hide(true);
    first.documentElement.dataset.theme = 'sepia';
    harness.fireThemeMutation(first.documentElement as HTMLElement);
    expect(host.getAttribute(THEME_ATTRIBUTE)).toBe('sepia');

    // Removing the frame does not disconnect the custom elements in its document.
    hide(false);
    expect(harness.disconnected()).toBe(1);
    manager.disconnect(host);
    const second = frame('dark');
    move(second);
    expect(host.getAttribute(THEME_ATTRIBUTE)).toBe('dark');
    manager.disconnect(host);
    move(second);
    manager.reset();
    hide(false);
    // Both an ordinary disconnect and reset removed their own pagehide handlers.
    expect(harness.disconnected()).toBe(3);
  } finally {
    harness.restore();
  }
});
