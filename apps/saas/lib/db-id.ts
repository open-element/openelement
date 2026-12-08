/**
 * Database-id validation (audit S2-04): the ONE owner of the UUID shapes the
 * SaaS app admits.
 *
 * Six modules used to validate database ids with their own copy of the same
 * pattern and two of them had drifted into different semantics (a shape-only
 * UUID that admitted any version/variant nibble, and a v4-only rule for
 * client-generated checkout attempts). The two rules are both legitimate, so
 * this module owns BOTH — and nothing else:
 *
 * - {@link isUuid}: a database-generated id (`uuid` columns, Supabase RPC
 *   return values) — UUID v1–v5, case-insensitive. The version/variant nibbles
 *   are part of the rule: an id that no `gen_random_uuid()`/`uuid_generate_v*`
 *   producer can mint is not a database id.
 * - {@link isUuidV4}: a client-generated attempt id. `crypto.randomUUID()`
 *   always mints v4, so the checkout path stays deliberately stricter than the
 *   database-id rule: an attempt id is compared against a v4 UUID before it
 *   reaches the Stripe integration label, and admitting a v1/v5 spelling there
 *   would make the same attempt id's idempotency claim depend on a producer
 *   the client never uses.
 *
 * A caller picks the rule it means; no caller writes a pattern of its own.
 * `apps/saas/app/__tests__/db-id.test.ts` pins both rules and fails when a
 * seventh copy of a UUID regex appears anywhere under `apps/saas/app` or
 * `apps/saas/lib`.
 */

/** UUID v1–v5, case-insensitive — the shape of database-generated ids. */
export const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** UUID v4 only — the shape `crypto.randomUUID()` mints for attempt ids. */
export const UUID_V4_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** True when `value` is a UUID v1–v5 (a database id). */
export function isUuid(value: unknown): value is string {
  return typeof value === 'string' && UUID_PATTERN.test(value);
}

/** True when `value` is a UUID v4 (a client-generated attempt id). */
export function isUuidV4(value: unknown): value is string {
  return typeof value === 'string' && UUID_V4_PATTERN.test(value);
}
