import { attachContextProvider, signal, type WritableSignal } from '@openelement/element';
import { QUOTE_QUANTITY_CONTEXT } from './oe-quote-context.tsx';

/**
 * Ancestor WCCG Context scope for "Two Lanes, One DOM".
 *
 * Implemented as a tiny class-based custom element (no shadow root, no
 * template) so the server-rendered host simply preserves its light-DOM lane
 * children and the client only pays for the provider bridge. Each instance
 * owns one per-subtree `Signal<number>` and announces it over the Community
 * Context Protocol (`context-request`), so independent scopes on one page stay
 * fully isolated and neither lane needs a document-level event bus.
 */
export const openElement = {
  tag: 'oe-quote-scope',
  root: 'light',
  hydrate: 'load',
  ssr: false,
};

const ScopeBase: typeof HTMLElement =
  typeof HTMLElement === 'undefined' ? (class {} as unknown as typeof HTMLElement) : HTMLElement;

export class QuoteScopeElement extends ScopeBase {
  readonly #quantity: WritableSignal<number> = signal(3);
  #release: (() => void) | undefined;

  connectedCallback(): void {
    if (this.#release) return;
    this.#release = attachContextProvider(this, QUOTE_QUANTITY_CONTEXT, this.#quantity);
  }

  disconnectedCallback(): void {
    this.#release?.();
    this.#release = undefined;
  }
}

if (typeof customElements !== 'undefined' && !customElements.get('oe-quote-scope')) {
  customElements.define('oe-quote-scope', QuoteScopeElement);
}

export default QuoteScopeElement;
