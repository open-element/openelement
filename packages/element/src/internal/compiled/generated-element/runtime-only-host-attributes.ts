/**
 * Host attributes owned by generated SSR, claim and the theme broadcaster.
 * Nested claim may ignore these names on a child host. An explicitly authored
 * attribute still participates in the static seed check.
 */

import { DATA_OE_LIGHT, GENERATED_PROP_SEED } from '@openelement/protocol/part-program';
// The broadcast attribute's single writer names it; this leaf only classifies.
import { THEME_ATTRIBUTE } from '../../../open-element-theme.ts';

/**
 * The host attribute holding the JSON seed for arrays, objects and
 * property-only primitives (`attribute: null`). Without this seed, claim
 * would overwrite server-rendered values with the declared defaults.
 *
 * Each key is a declared property name and each value must be JSON-encodable.
 * JSON cannot preserve a `trustedHtml` brand, so the seed excludes that type.
 * Attribute-backed primitives already travel on their own attributes.
 *
 * Before setup, the shell validates each name against the descriptor's
 * JSON-seedable rows and restores the values. An invalid payload or unknown
 * name causes a seed-mismatch error.
 *
 * The wire NAME is owned by `@openelement/protocol/part-program` because the
 * Router morph client (a second runtime) must skip the same attribute; this
 * module re-exports it for the Element-side writers/readers (S3-11).
 */
export { GENERATED_PROP_SEED };

/**
 * SSR marker that caller-owned children were projected into a generated light
 * root's slot anchors. The generated parent and child cannot both claim that
 * region under the current ownership contract, so either upgrade fails closed.
 */
export const DATA_OE_LIGHT_PROJECTION = 'data-oe-light-projected';

/**
 * The runtime-only host attributes as one owner fact. Members are the WRITERS'
 * own constants, never restated literals:
 *
 * - `DATA_OE_LIGHT` — the server serializer's light-root ownership marker
 *   (protocol/part-program), written by the DSD producer and the light host
 *   writer;
 * - `THEME_ATTRIBUTE` — the document-theme broadcaster mirrors it on every
 *   connected compiled host at that host's own connect;
 * - `GENERATED_PROP_SEED` — the JSON seed the shell's host seeder writes and
 *   its claim removes.
 * - `DATA_OE_LIGHT_PROJECTION` — the SSR renderer marks a generated light host
 *   whose slot anchors received caller-owned children; both claim sides guard
 *   this unsupported cross-owner shape.
 *
 * The shell, SSR writers and theme broadcaster own these; the compiled
 * hydration executor derives its exemption from this set. A writer that adds an attribute here
 * and a hydrator that consumes it are updated together because there is only
 * one list.
 */
export const GENERATED_RUNTIME_ONLY_ATTRIBUTES: ReadonlySet<string> = new Set([
  DATA_OE_LIGHT,
  THEME_ATTRIBUTE,
  GENERATED_PROP_SEED,
  DATA_OE_LIGHT_PROJECTION,
]);
