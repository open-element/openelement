import { LitElement } from 'lit';

export function defineQuote(name, Component) {
  if (!import.meta.env.DEV) {
    customElements.define(name, Component);
    return;
  }

  // Lit's server registry retains every constructor passed to define().
  // Keep one registration per tag and construct the latest class on demand.
  let factory = customElements.get(name);
  if (!factory) {
    class Quote extends LitElement {
      static useQuote(Current) {
        this.current = class extends Current {
          get localName() {
            return name;
          }
        };
        // Reading observedAttributes initializes Lit's property converters.
        void this.current.observedAttributes;
      }
    }
    factory = new Proxy(Quote, {
      construct() {
        return new Quote.current();
      },
    });
    customElements.define(name, factory);
  }
  factory.useQuote(Component);
}
