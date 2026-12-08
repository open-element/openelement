/**
 * AUDIT-05 guard: the Stripe webhook's TypeScript envelope and the payment
 * state machine in PostgreSQL have ONE argument/field contract.
 *
 * The webhook builds the `receive_stripe_event` RPC argument names and the
 * `event_data` object keys; `process_stripe_event` reads those keys positionally
 * with `->>` and silently pays nothing when a key is renamed or dropped (an
 * absent `->> 'payment_status'` is NULL, not an error). Nothing in either file
 * names the other side, so this test drives the real handler, parses the real
 * migration, and pins the two sets together; a rename on either side reds.
 *
 * The two failure modes are different and must not be conflated: a renamed RPC
 * ARGUMENT is loud — PostgREST finds no matching function, `serviceRoleRpc`
 * throws on the non-2xx answer and the route returns 503, which Stripe retries
 * (`apps/saas/app/__tests__/stripe-webhook.test.ts` pins that retryable
 * failure); a renamed persisted `event_data` KEY is the silent half this guard
 * exists to prevent.
 */
import { readFile, readdir } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { createStripeWebhook } from '../routes/api/stripe-webhook.ts';

const secret = 'whsec_test_secret';
const eventBody = JSON.stringify({
  id: 'evt_envelope',
  type: 'checkout.session.completed',
  created: 1_700_000_000,
  livemode: false,
  data: {
    object: {
      id: 'cs_test',
      payment_status: 'paid',
      amount_total: 1234,
      currency: 'usd',
      payment_intent: 'pi_test',
      customer_details: { email: 'cardholder@example.com' },
    },
  },
});

async function signature(payload: string, at: number): Promise<string> {
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const digest = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${at}.${payload}`)),
  );
  return [...digest].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

const RECEIVE_EVENT_PARAMS =
  /create or replace function public\.receive_stripe_event\(([\s\S]*?)\)\s*returns/u;

/** The last applied definition of one function wins, as the migration chain applies it. */
async function functionDefinition(name: string): Promise<string> {
  const migrations = new URL('../../supabase/migrations/', import.meta.url);
  const files = (await readdir(migrations)).filter((file) => file.endsWith('.sql')).sort();
  const definitionPattern = new RegExp(
    `create or replace function public\\.${name}\\([\\s\\S]*?\\$\\$;`,
    'gu',
  );
  let definition = '';
  for (const file of files) {
    const text = await readFile(new URL(file, migrations), 'utf8');
    for (const match of text.matchAll(definitionPattern)) definition = match[0]!;
  }
  expect(definition, `${name} must be defined by a migration`).not.toEqual('');
  return definition;
}

function sqlParameters(definition: string): string[] {
  const match = RECEIVE_EVENT_PARAMS.exec(definition);
  expect(match).not.toBeNull();
  return match![1]!
    .split(',')
    .map((parameter) => parameter.trim().split(/\s+/u)[0]!)
    .sort();
}

function sqlEventDataKeys(definition: string): string[] {
  return [
    ...new Set(
      [...definition.matchAll(/event_data\s*->>?\s*'([a-z_]+)'/gu)].map((match) => match[1]!),
    ),
  ].sort();
}

test('the webhook RPC arguments match the receive_stripe_event parameters', async () => {
  const now = Math.floor(Date.now() / 1000);
  const valid = await signature(eventBody, now);
  let rpcBody: Record<string, unknown> | undefined;
  const handler = createStripeWebhook((_input, init) => {
    rpcBody = JSON.parse(String(init?.body)) as Record<string, unknown>;
    return Promise.resolve(Response.json({ processing_state: 'received' }));
  });
  const response = await handler({
    request: new Request('https://app.test/api/stripe-webhook', {
      method: 'POST',
      headers: { 'stripe-signature': `t=${now},v1=${valid}` },
      body: eventBody,
    }),
    env: {
      STRIPE_WEBHOOK_SECRET: secret,
      STRIPE_LIVEMODE: 'false',
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'server-only',
      PAYMENT_EVENT_QUEUE: { send: () => Promise.resolve() },
    },
  });
  expect(response.status).toEqual(200);
  expect(Object.keys(rpcBody!).sort()).toEqual(
    sqlParameters(await functionDefinition('receive_stripe_event')),
  );
});

test('the persisted event_data keys match the keys process_stripe_event reads', async () => {
  const now = Math.floor(Date.now() / 1000);
  const valid = await signature(eventBody, now);
  let eventData: Record<string, unknown> | undefined;
  const handler = createStripeWebhook((_input, init) => {
    const body = JSON.parse(String(init?.body)) as { event_data: Record<string, unknown> };
    eventData = body.event_data;
    return Promise.resolve(Response.json({ processing_state: 'received' }));
  });
  const response = await handler({
    request: new Request('https://app.test/api/stripe-webhook', {
      method: 'POST',
      headers: { 'stripe-signature': `t=${now},v1=${valid}` },
      body: eventBody,
    }),
    env: {
      STRIPE_WEBHOOK_SECRET: secret,
      STRIPE_LIVEMODE: 'false',
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'server-only',
      PAYMENT_EVENT_QUEUE: { send: () => Promise.resolve() },
    },
  });
  expect(response.status).toEqual(200);
  // The state machine owns its inputs: a key the SQL reads must be persisted,
  // and a persisted key the SQL never reads is dead weight that will drift.
  expect(Object.keys(eventData!).sort()).toEqual(
    sqlEventDataKeys(await functionDefinition('process_stripe_event')),
  );
});
