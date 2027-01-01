/**
 * Server-only Lit DSD rendering for the right lane. Imported by the home route;
 * `@lit-labs/ssr` and `lit` stay in the server graph and never reach the
 * document's initial script graph. The client island
 * (`components/oe-lit-quote.ts`) hydrates the same markup in place.
 */
import { trustedHtml, type TrustedHtml } from '@openelement/element/html';
import { createLitSsrAdapter } from '@openelement/router/lit';
import { LIT_QUOTE_CSS_URL } from './lit-quote-css-asset.ts';

const litSsr = createLitSsrAdapter({
  deferHydration: true,
  trimOuterMarkers: true,
  minifyStyles: false,
  requireDsd: true,
  externalStyleHref: () => LIT_QUOTE_CSS_URL,
});

await litSsr.preload([() => import('./quote-widget.ts')]);

export interface LitQuoteOptions {
  quantity?: number;
  price?: number;
  lang?: string;
}

export function renderLitQuote(options: LitQuoteOptions = {}): TrustedHtml {
  const result = litSsr.renderElementSync(
    'oe-lit-quote',
    {
      quantity: options.quantity ?? 3,
      price: options.price ?? 24,
      lang: options.lang ?? 'en',
    },
    '',
  );
  if (result.tier !== 'T2') {
    throw new Error('Lit quote SSG did not reach DSD T2: ' + (result.fallbackReason ?? 'unknown'));
  }
  return trustedHtml(result.html);
}
