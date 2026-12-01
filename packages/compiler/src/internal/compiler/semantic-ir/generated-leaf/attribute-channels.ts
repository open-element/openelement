/**
 * The dynamic intrinsic-element channel vocabulary of the generated leaf.
 *
 * Split from `emission.ts` to keep the emitter at its served size. Every set is
 * consulted by more than one phase module, so this is the ONE place a channel is
 * admitted, consumed as identity, or installed client-only.
 */

/**
 * Dynamic intrinsic-element channels the generated leaf can install. `event`
 * and `ref` are client-only attachment channels: they never become DOM
 * attributes and never render SSR bytes. `class` is a VALUE-SHAPE channel: the
 * canonical `classValueOf` coercion joins its tokens, and the write removes the
 * attribute when the coerced value is empty (the shipped style/SSR pipeline
 * already defines those values).
 */
export const ADMITTED_ATTRIBUTE_CHANNELS: ReadonlySet<string> = new Set([
  'attribute',
  'boolean',
  'property',
  'class',
  'event',
  'ref',
]);

/**
 * The channels a component REFERENCE may pass as props. Event/ref stay refused
 * here: a child callback prop would be a second callback API, not the
 * intrinsic DOM-handler/ref channel this slice admits.
 */
export const COMPONENT_PROP_ATTRIBUTE_CHANNELS: ReadonlySet<string> = new Set([
  'attribute',
  'boolean',
  'property',
]);

/** Attributes the compiler consumes as identity (never a DOM write). */
export const CONSUMED_ATTRIBUTE_CHANNELS: ReadonlySet<string> = new Set(['key']);

/**
 * Client-only attachment channels: installed as listeners/handlers on the
 * created/adopted element, excluded from SSR bytes and from the claim's
 * attribute seed, and never DOM attributes. They are event handlers (called
 * with the native event) and ref handlers (called with the element on attach,
 * with the returned cleanup on detach, then with null).
 */
export const CLIENT_ONLY_ATTRIBUTE_CHANNELS: ReadonlySet<string> = new Set(['event', 'ref']);
