import '@lit-labs/ssr-client/lit-element-hydrate-support.js';
import { hydrate } from '@lit-labs/ssr-client';
import { staleDocument } from './dev-template.js';
import { view, Lines, linesKey } from './lines.js';
import { register } from './register.js';

const editor = document.querySelector('order-editor');
function setQuantity(quantity) {
  editor.order = { name: 'Draft ' + quantity };
  editor.querySelector('quote-lines').quantity = quantity;
}

async function start() {
  if (import.meta.hot && staleDocument(linesKey)) return;
  const nativeFirst = new URLSearchParams(location.search).has('native');
  if (nativeFirst) register();
  customElements.define('quote-lines', Lines);
  hydrate(view(Number(location.pathname.slice(1))), document.getElementById('lines'));
  if (!nativeFirst) register();
  editor.addEventListener('quote-updated', (event) => setQuantity(event.detail));
  editor.querySelector('#reset').addEventListener('click', (event) => {
    if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey)
      return;
    event.preventDefault();
    setQuantity(1);
  });
  if (location.search === '?live' && window.navigation && window.URLPattern) {
    const { compareQuotes } = await import('./compare.js');
    compareQuotes(setQuantity);
  }
}
start();
