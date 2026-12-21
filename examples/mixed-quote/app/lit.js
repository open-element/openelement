import '@lit-labs/ssr-client/lit-element-hydrate-support.js';
import { staleDocument } from './dev-template.js';
import { Total, totalKey } from './total.js';

if (!import.meta.hot || !staleDocument(totalKey)) customElements.define('quote-total', Total);
