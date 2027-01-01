import { attachContextProvider, onConnect, signal } from '@openelement/element';
import { QUOTE_QUANTITY_CONTEXT } from './oe-quote-context.tsx';

/**
 * Ancestor WCCG Context scope for "Two Lanes, One DOM".
 *
 * A zero-config shadow component whose light children are projected through a
 * native DSD `<slot>`: `attachContextProvider` publishes one per-subtree
 * `Signal<number>` over the Community Context Protocol, so the compiled
 * Element lane and the Lit lane read the same signal and sibling scopes stay
 * isolated without a document-level event bus.
 */
export default function QuoteScope() {
  const quantity = signal(3);
  onConnect((env) => attachContextProvider(env.host, QUOTE_QUANTITY_CONTEXT, quantity));
  return (
    <template shadowrootmode='open'>
      <slot />
    </template>
  );
}
