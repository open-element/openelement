/**
 * wa-button — Web Awesome T2 DSD island hydrated lazily when visible.
 */
import '@openelement/router/lit/hydrate';
import { hydrateLitElements } from '@openelement/router/lit/hydrate';
import WaButton from '@awesome.me/webawesome/dist/components/button/button.js';

export const openElement = {
  tag: 'wa-button',
  root: 'shadow',
  hydrate: 'visible',
  ssr: false,
};

hydrateLitElements('wa-button');

export default WaButton;
