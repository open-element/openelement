/**
 * wa-badge — Web Awesome T2 DSD island hydrated lazily when visible.
 *
 * `@openelement/router/lit/hydrate` installs `@lit-labs/ssr-client` hydrate
 * support before Web Awesome registers `<wa-badge>`, then removes
 * `defer-hydration` to claim the server-rendered Declarative Shadow DOM.
 */
import '@openelement/router/lit/hydrate';
import { hydrateLitElements } from '@openelement/router/lit/hydrate';
import WaBadge from '@awesome.me/webawesome/dist/components/badge/badge.js';
import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  tag: 'wa-badge',
  root: 'shadow',
  hydrate: 'visible',
  ssr: false,
});

hydrateLitElements('wa-badge');

export default WaBadge;
