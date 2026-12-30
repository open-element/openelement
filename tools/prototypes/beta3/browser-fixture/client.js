const sheet = document.querySelector('meta[name="ds-sheet"]').content;

class ProbeInput extends HTMLElement {
  static formAssociated = true;
  static observedAttributes = ['required', 'disabled', 'value'];
  #internals = this.attachInternals();
  #input;

  connectedCallback() {
    const root = this.shadowRoot ?? this.attachShadow({ mode: 'open', delegatesFocus: true });
    if (!root.firstChild)
      root.innerHTML = `<link rel="stylesheet" href="${sheet}"><input class="px-4 bg-brand">`;
    this.#input = root.querySelector('input');
    this.#input.value = this.getAttribute('value') ?? '';
    this.#input.oninput = () => this.#sync();
    this.#sync();
  }

  attributeChangedCallback() {
    if (this.#input) this.#sync();
  }
  formDisabledCallback(disabled) {
    if (this.#input) this.#input.disabled = disabled;
  }
  formResetCallback() {
    this.#input.value = this.getAttribute('value') ?? '';
    this.#sync();
  }
  formStateRestoreCallback(state) {
    this.#input.value = typeof state === 'string' ? state : '';
    this.#sync();
  }
  #sync() {
    const value = this.#input.value;
    const missing = this.hasAttribute('required') && !value;
    this.#input.disabled = this.hasAttribute('disabled');
    this.#internals.setFormValue(value, value);
    this.#internals.setValidity(
      missing ? { valueMissing: true } : {},
      missing ? 'Required' : '',
      this.#input,
    );
  }
}

class ProbeButton extends HTMLElement {
  connectedCallback() {
    const root = this.shadowRoot ?? this.attachShadow({ mode: 'open', delegatesFocus: true });
    if (!root.firstChild)
      root.innerHTML = `<link rel="stylesheet" href="${sheet}"><button class="px-4 py-2 bg-brand shadow-md">Button</button>`;
  }
}
customElements.define('oe-input', ProbeInput);
customElements.define('oe-button', ProbeButton);

// A deliberately small claim experiment. Its markers and cleanup belong to this probe.
window.runClaimProbe = ({ closed = false, tamper = true } = {}) => {
  const host = document.createElement('div');
  document.body.append(host);
  const root = closed ? host.attachShadow({ mode: 'closed' }) : host;
  const render = () => {
    const input = document.createElement('input');
    input.name = 'draft';
    const button = document.createElement('button');
    button.dataset.anchor = 'counter';
    button.textContent = '0';
    return [input, button];
  };
  root.append(...render());
  const original = root.querySelector('input');
  original.value = 'unfinished';
  original.focus();
  original.setSelectionRange(2, 5);
  if (tamper) root.insertBefore(document.createElement('span'), root.lastChild);
  let cleaned = 0;
  let clicks = 0;
  let updates = 0;
  let recovered = false;
  let scope = new AbortController();
  const claim = () => {
    const [input, button] = root.children;
    if (input?.localName !== 'input') throw Error('input mismatch');
    input.addEventListener('input', () => updates++, { signal: scope.signal });
    if (button?.dataset.anchor !== 'counter') throw Error('button mismatch');
    button.addEventListener('click', () => clicks++, { signal: scope.signal });
    return { input, button };
  };
  let bound;
  try {
    bound = claim();
  } catch {
    recovered = true;
    const draft = original.value;
    const focused = (closed ? root.activeElement : document.activeElement) === original;
    const selection = [original.selectionStart, original.selectionEnd];
    scope.abort();
    cleaned++;
    scope = new AbortController();
    root.replaceChildren(...render());
    bound = claim();
    bound.input.value = draft;
    if (focused) {
      bound.input.focus();
      bound.input.setSelectionRange(...selection);
    }
  }
  bound.button.click();
  bound.input.dispatchEvent(new Event('input'));
  const result = {
    recovered,
    cleaned,
    clicks,
    updates,
    value: bound.input.value,
    focused: (closed ? root.activeElement : document.activeElement) === bound.input,
    selection: [bound.input.selectionStart, bound.input.selectionEnd],
    sameNode: bound.input === original,
  };
  scope.abort();
  bound.button.click();
  result.clicksAfterDispose = clicks;
  host.remove();
  return result;
};
