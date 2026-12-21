import { LitElement } from 'lit';
import { render } from '@lit-labs/ssr';
import { collectResultSync } from '@lit-labs/ssr/lib/render-result.js';

// The server registry outlives both development edits and individual builds.
// Keep only the tag there. Each caller supplies its own synchronous template.
function register(name) {
  let ActiveQuote;
  class Quote extends LitElement {
    static renderQuote(Component, template, deferHydration) {
      const previous = ActiveQuote;
      ActiveQuote = Component;
      try {
        return collectResultSync(render(template, { deferHydration }));
      } finally {
        ActiveQuote = previous;
      }
    }
  }
  const factory = new Proxy(Quote, {
    construct() {
      if (!ActiveQuote) throw new Error('No active server render for ' + name);
      return new ActiveQuote();
    },
  });
  customElements.define(name, factory);
  return factory;
}

export function defineQuote(name, Component) {
  const factory = customElements.get(name) ?? register(name);
  if (typeof factory.renderQuote !== 'function') throw new Error('Conflicting quote tag: ' + name);
  class Implementation extends Component {
    get localName() {
      return name;
    }
  }
  // Initialize Lit's property converters for the unregistered implementation.
  void Implementation.observedAttributes;
  return (template, deferHydration = false) =>
    factory.renderQuote(Implementation, template, deferHydration);
}
