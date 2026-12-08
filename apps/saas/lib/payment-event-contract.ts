/**
 * The ONE declaration of the payment-event Cloudflare Queue message (audit
 * AUDIT-05).
 *
 * One wire crosses this seam: the Stripe webhook route
 * (`app/routes/api/stripe-webhook.ts`) and the Cron reconciliation
 * (`lib/cloudflare-lifecycle.ts`) are the two producers, and the payment Queue
 * consumer and its DLQ consumer are the two readers. The discriminator and the
 * queue's provider-event-id prefix used to be written once on each side, so a
 * drift on one side would make the consumer treat the message as malformed and
 * ACK it without processing — a silently dropped payment event, with no retry
 * and no dead letter. Both halves import from here: the producers mint through
 * `paymentEventMessage`, the consumers decode through
 * `parsePaymentEventMessage`, and
 * `apps/saas/app/__tests__/payment-event-contract.test.ts` pins the round trip,
 * scans every non-test TypeScript file under `apps/saas` for a re-declared
 * discriminator, and pins the three queue modules against the shared `evt_`
 * prefix. The strict `^evt_[A-Za-z0-9_]+$` id shape is a different rule owned
 * by the admin replay input and the SQL payment-queue guard, not by this
 * module.
 */

/** The queue message's discriminator. */
export const PAYMENT_EVENT_MESSAGE_TYPE = 'payment.process';

/** Every provider event id the payment queue carries is a Stripe `evt_` id. */
export const PAYMENT_EVENT_ID_PREFIX = 'evt_';

/** One payment-event queue message: both producers and both consumers share it. */
export interface PaymentEventMessage {
  type: typeof PAYMENT_EVENT_MESSAGE_TYPE;
  eventId: string;
}

/** Mint the one payment-event message shape the producers queue. */
export function paymentEventMessage(eventId: string): PaymentEventMessage {
  return { type: PAYMENT_EVENT_MESSAGE_TYPE, eventId };
}

/**
 * Decode a queue message. `null` means the body is not the contract: the
 * consumer acks it (retrying a message no producer can mint would only burn
 * the delivery budget), and the one-declaration guard is what keeps producer
 * drift out of this branch.
 */
export function parsePaymentEventMessage(value: unknown): PaymentEventMessage | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  if (record.type !== PAYMENT_EVENT_MESSAGE_TYPE) return null;
  if (typeof record.eventId !== 'string' || !record.eventId.startsWith(PAYMENT_EVENT_ID_PREFIX)) {
    return null;
  }
  return paymentEventMessage(record.eventId);
}
