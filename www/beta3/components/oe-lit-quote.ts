/**
 * Client island for the Lit lane. `hydrate: 'visible'` keeps the whole Lit
 * runtime off the first paint and off every page that has no Lit island; once
 * the lane approaches the viewport the chunk loads, the element definition is
 * patched for DSD hydration and `defer-hydration` is released in place.
 */
import '@openelement/router/lit/hydrate';
import { hydrateLitElements } from '@openelement/router/lit/hydrate';
import { LitQuoteWidget } from '../lit/quote-widget.ts';

export const openElement = {
  tag: 'oe-lit-quote',
  root: 'shadow',
  hydrate: 'visible',
  ssr: false,
};

hydrateLitElements('oe-lit-quote');

export default LitQuoteWidget;
