/**
 * wc-late-hosts — third-party hosts that carry OpenElement islands inside their
 * own shadow roots or light DOM.
 *
 * The page renders the outer host tags in SSR. Their definitions and the
 * openElement island seeds load on activation; each host then creates its
 * child island in place.
 */
import { FASTElement, html as fastHtml } from '@microsoft/fast-element';
import { css, html, LitElement } from 'lit';
import { defineCustomElement as defineIonButton } from '@ionic/core/components/ion-button.js';
// The fixture's own Stencil component, compiled to dist-custom-elements by the
// harness before the app build (see stencil.config.ts).
import { defineCustomElement as defineStencilHost } from './stencil-dist/wc-stencil-host.js';

/** A FAST component rendering an OpenElement child into its own open shadow root. */
class WcFastHost extends FASTElement {}
WcFastHost.define({
  name: 'wc-fast-host',
  template: fastHtml`<wc-open-fast></wc-open-fast>`,
});

/** A bare-native host with no library, opening its shadow root directly. */
class WcNativeLateHost extends HTMLElement {
  constructor() {
    super();
    const root = this.attachShadow({ mode: 'open' });
    root.append(document.createElement('wc-open-native'));
  }
}

/** Inner nested host: a Lit element whose shadow root carries another island. */
class WcLitNestedHost extends LitElement {
  static styles = css`
    :host {
      display: inline-block;
    }
  `;
  render() {
    return html`<wc-open-nested></wc-open-nested>`;
  }
}

/** Outer nested host: a native open root whose content is the Lit host above. */
class WcNestedOuter extends HTMLElement {
  constructor() {
    super();
    const root = this.attachShadow({ mode: 'open' });
    root.append(document.createElement('wc-lit-nested-host'));
  }
}

customElements.define('wc-fast-host', WcFastHost);
customElements.define('wc-native-late-host', WcNativeLateHost);
customElements.define('wc-lit-nested-host', WcLitNestedHost);
customElements.define('wc-nested-outer', WcNestedOuter);
defineStencilHost();

/**
 * Append an OpenElement child to the light DOM of third-party components that
 * expose no shadow-content authoring API. The same child node is reused across
 * reconnect cycles and removed when the connection aborts.
 */
const lateChildren = new WeakMap<Element, HTMLElement>();

export function installLateLightHosts(root: ShadowRoot | null, signal: AbortSignal): void {
  if (!root || signal.aborted) return;
  if (!customElements.get('ion-button')) defineIonButton();
  for (const host of root.querySelectorAll('sl-button, md-filled-button, ion-button')) {
    if (host.querySelector('wc-open-light')) continue;
    const child = lateChildren.get(host) ?? document.createElement('wc-open-light');
    lateChildren.set(host, child);
    signal.addEventListener(
      'abort',
      () => {
        if (child.parentNode === host) child.remove();
      },
      { once: true },
    );
    host.appendChild(child);
  }
}
