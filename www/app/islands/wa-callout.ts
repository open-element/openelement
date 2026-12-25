/**
 * wa-callout — Web Awesome T2 DSD island hydrated lazily when visible.
 */
import '@openelement/router/lit/hydrate';
import { hydrateLitElements } from '@openelement/router/lit/hydrate';
import WaCallout from '@awesome.me/webawesome/dist/components/callout/callout.js';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'wa-callout',
  root: 'shadow',
  hydrate: 'visible',
  ssr: false,
});

hydrateLitElements('wa-callout');

export default WaCallout;
