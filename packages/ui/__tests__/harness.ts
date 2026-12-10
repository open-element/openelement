/**
 * Minimal host for the UI state machines in Node. EventTarget supplies the
 * listener and dispatch semantics. Each host owns its attributes and styles.
 */
class TestHTMLElement extends EventTarget {
  shadowRoot: unknown = null;
  // A real read-back so assertion rows can observe the properties the
  // activation applies (anchor-name and the --oe-dropdown-anchor channel).
  readonly #styleProps = new Map<string, string>();
  style = {
    setProperty: (name: string, value: string) => {
      this.#styleProps.set(name, value);
    },
    getPropertyValue: (name: string) => this.#styleProps.get(name) ?? '',
    removeProperty: (name: string) => {
      this.#styleProps.delete(name);
    },
  };

  readonly #attributes = new Map<string, string>();

  getAttribute(name: string): string | null {
    return this.#attributes.get(name) ?? null;
  }
  setAttribute(name: string, value: string): void {
    this.#attributes.set(name, value);
  }
  hasAttribute(name: string): boolean {
    return this.#attributes.has(name);
  }
  removeAttribute(name: string): void {
    this.#attributes.delete(name);
  }
  getRootNode(): Node {
    return this as unknown as Node;
  }
  querySelector(): Element | null {
    return null;
  }
  querySelectorAll(): NodeListOf<Element> {
    return [] as unknown as NodeListOf<Element>;
  }
}

/** Install the fake HTMLElement/document globals exactly once per process. */
export function installDomHarness(): void {
  if (typeof globalThis.HTMLElement !== 'undefined') return;
  Object.defineProperty(globalThis, 'HTMLElement', {
    configurable: true,
    value: TestHTMLElement,
  });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: {
      documentElement: {
        dataset: {},
        style: {},
        getAttribute: () => null,
        setAttribute: () => {},
      },
      createElement: () => new TestHTMLElement(),
      createTreeWalker: () => ({ nextNode: () => null }),
      querySelector: () => null,
      querySelectorAll: () => [],
      body: new TestHTMLElement(),
      head: new TestHTMLElement(),
      addEventListener: () => {},
      removeEventListener: () => {},
      dispatchEvent: () => true,
    } as unknown as Document,
  });
}

// ─── open-dialog fakes ───────────────────────────────────────────────────────

export interface FakeDialog {
  open: boolean;
  calls: string[];
  /** Platform top-layer session mirror: true while `:modal` matches. */
  modal: boolean;
  show(): void;
  showModal(): void;
  close(): void;
  matches(selector: string): boolean;
  setAttribute(name: string, value: string): void;
}

export function fakeDialog(): FakeDialog {
  const calls: string[] = [];
  const fake: FakeDialog = {
    open: false,
    calls,
    modal: false,
    show: () => {
      calls.push('show');
      fake.open = true;
    },
    showModal: () => {
      calls.push('showModal');
      fake.open = true;
      fake.modal = true;
    },
    close: () => {
      calls.push('close');
      fake.open = false;
      fake.modal = false;
    },
    matches: (selector: string) => selector === ':modal' && fake.modal,
    setAttribute: (name: string, _value: string) => {
      calls.push(`setAttribute:${name}`);
      if (name === 'open') fake.open = true;
    },
  };
  return fake;
}

/**
 * A fake generated-element host whose shadow root resolves `dialog` to
 * `fake` and whose declared `open` property stands in for the compiled row:
 * the dialog-machine helpers take this host shape directly.
 */
export function dialogHostWith(fake: FakeDialog, mode?: string) {
  installDomHarness();
  // oxlint-disable-next-line no-explicit-any
  const el = new (globalThis.HTMLElement as unknown as new () => any)();
  el.shadowRoot = { querySelector: (sel: string) => (sel === 'dialog' ? fake : null) };
  if (mode) el.setAttribute('mode', mode);
  el.open = false;
  return el;
}

/**
 * A fake generated-element host whose shadow root resolves `.content` to
 * `content` and whose declared `anchorName` property stands in for the
 * compiled row: the dropdown-machine helpers take this host shape directly.
 */
export function dropdownHostWith(content: Record<string, unknown>) {
  installDomHarness();
  // The compiled content leaf's inline-style guard reads the attribute API.
  if (typeof (content as { hasAttribute?: unknown }).hasAttribute !== 'function') {
    const attributes = new Set<string>();
    Object.assign(content, {
      hasAttribute: (name: string) => attributes.has(name),
      removeAttribute: (name: string) => attributes.delete(name),
      setAttribute: (name: string) => attributes.add(name),
    });
  }
  // oxlint-disable-next-line no-explicit-any
  const el = new (globalThis.HTMLElement as unknown as new () => any)();
  el.shadowRoot = {
    querySelector: (sel: string) => (sel === '.content' ? content : null),
    // The focus-return listeners wire on the retained shadow root (the
    // popover's beforetoggle/toggle events neither bubble nor compose, so the
    // root is the last node on their truncated path).
    addEventListener: () => {},
    removeEventListener: () => {},
  };
  el.anchorName = '';
  return el;
}
