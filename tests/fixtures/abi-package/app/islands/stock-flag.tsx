import { defineIslandConfig } from '@openelement/router';

export const openElement = defineIslandConfig({
  root: 'light',
  ssr: true,
  // GH #1846 shape: a LIGHT generated island declares a MULTI-WORD boolean
  // property; a server page hosts it with the authored `flag-on` attribute.
  properties: {
    flagOn: { default: false },
  },
});

/**
 * The #1846 probe island: it renders its observable state into the content so
 * the row reads the SEEDED value (not just the host attribute), both in the
 * pre-claim SSR bytes and after the claim.
 */
export default function StockFlag(props: { flagOn: boolean }) {
  return (
    <i class="stock-flag" data-flag-on={String(props.flagOn)}>
      {String(props.flagOn)}
    </i>
  );
}
