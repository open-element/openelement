import { defineIslandConfig } from '@openelement/router';
import { provideContext } from '@openelement/element/lifecycle';
import { currency } from '../../order-context.js';

export const openElement = defineIslandConfig({
  root: 'shadow',
  hydrate: 'load',
  ssr: true,
  dsd: true,
  properties: { currency: { default: 'CNY' } },
});

export default function OrderScope(props: { currency: string }) {
  provideContext(currency, () => props.currency);
  return <slot></slot>;
}
