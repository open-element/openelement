import type { Context, WritableSignal } from '@openelement/element';

/**
 * Ancestor WCCG context token shared by the Element and Lit quote lanes.
 *
 * A scope element provides one per-instance `Signal<number>` to its subtree.
 * The token default is deliberately `undefined` (never a module-level mutable
 * signal) so consumers without a provider fall back to their own local state
 * and sibling scopes never share state across SSR requests or instances.
 *
 * The token object is defined here without importing the element runtime so the
 * Lit lane does not pull the Element runtime into its chunk; the `Symbol.for`
 * key keeps protocol identity stable across independently grouped chunks.
 */
export const QUOTE_QUANTITY_CONTEXT: Context<WritableSignal<number> | undefined> = Object.freeze({
  key: Symbol.for('oe.site.quote.quantity'),
  defaultValue: undefined,
});
