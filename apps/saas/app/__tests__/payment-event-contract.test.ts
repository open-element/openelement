/**
 * AUDIT-05 guard: the Stripe webhook producer, the Cron reconciliation, the
 * payment Queue consumer and its DLQ consumer share ONE payment-event message
 * contract (`lib/payment-event-contract.ts`).
 *
 * The consumer acks a body that is not the contract instead of retrying it.
 * That is right for a message no producer can mint, but it also means a
 * producer-side drift would silently drop payment events — no retry, no dead
 * letter, no error. The first four tests cross the real producer and the real
 * consumer through the shared codec; the last test is structural: it scans
 * every non-test TypeScript file under `apps/saas` and fails if any file but
 * the owner spells the queue discriminator, then pins the `evt_` prefix in the
 * three queue producer/consumer modules. The strict `^evt_[A-Za-z0-9_]+$` id
 * shape is a different rule (admin replay input plus the SQL payment-queue
 * guard) and is deliberately not claimed here.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test, vi } from 'vitest';
import {
  PAYMENT_EVENT_ID_PREFIX,
  PAYMENT_EVENT_MESSAGE_TYPE,
  type PaymentEventMessage,
  parsePaymentEventMessage,
  paymentEventMessage,
} from '../../lib/payment-event-contract.ts';
import {
  consumePaymentEventDeadLetters,
  consumePaymentEvents,
  reconcilePayments,
  type WorkerEnv,
} from '../../lib/cloudflare-lifecycle.ts';
import { createStripeWebhook } from '../routes/api/stripe-webhook.ts';

/** The one production owner of the payment-Queue message contract. */
const CONTRACT_OWNER = 'lib/payment-event-contract.ts';

/** The queue producer/consumer modules: the `evt_` prefix is pinned here. */
const QUEUE_MODULES = [
  'app/routes/api/stripe-webhook.ts',
  'lib/cloudflare-lifecycle.ts',
  'lib/cloudflare-handlers.ts',
] as const;

/** Every authored non-test TypeScript file under `apps/saas`. */
function authoredSourceFiles(): string[] {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const files: string[] = [];
  for (const entry of readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !/\.(?:ts|tsx)$/u.test(entry.name)) continue;
    // Dot-directories are generated/ignored build state, and tests are not
    // production code: the claim is about authored production TypeScript.
    const segments = entry.parentPath.split(/[\\/]/u);
    if (segments.some((segment) => segment.startsWith('.') || segment === 'node_modules')) continue;
    if (segments.includes('__tests__') || /\.(?:test|spec)\.(?:ts|tsx)$/u.test(entry.name)) {
      continue;
    }
    files.push(join(entry.parentPath, entry.name));
  }
  return files;
}

const secret = 'whsec_test_secret';
const created = 1_700_000_000;
const eventBody = JSON.stringify({
  id: 'evt_test',
  type: 'checkout.session.completed',
  created,
  livemode: false,
  data: { object: { id: 'cs_test', payment_status: 'paid' } },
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

function workerEnv(overrides: Partial<WorkerEnv> = {}): WorkerEnv {
  return {
    SUPABASE_URL: 'https://project.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-test',
    ATTACHMENT_SCANNER: { fetch: () => Promise.resolve(new Response(null, { status: 204 })) },
    ATTACHMENT_SCAN_QUEUE: { send: () => Promise.resolve() },
    PAYMENT_EVENT_QUEUE: { send: () => Promise.resolve() },
    ...overrides,
  };
}

test('the webhook producer mints exactly the message the Queue consumer decodes', async () => {
  const now = Math.floor(Date.now() / 1000);
  const valid = await signature(eventBody, now);
  const queued: PaymentEventMessage[] = [];
  const handler = createStripeWebhook(() =>
    Promise.resolve(Response.json({ processing_state: 'received' })),
  );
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
      PAYMENT_EVENT_QUEUE: {
        send: (message: PaymentEventMessage) => {
          queued.push(message);
          return Promise.resolve();
        },
      },
    },
  });
  expect(response.status).toEqual(200);
  expect(queued).toEqual([paymentEventMessage('evt_test')]);

  // JSON is the Queue's transport: the consumer reads the serialized bytes.
  const wire: unknown = JSON.parse(JSON.stringify(queued[0]));
  expect(parsePaymentEventMessage(wire)).toEqual(paymentEventMessage('evt_test'));

  const rpcBodies: unknown[] = [];
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((_input, init) => {
    rpcBodies.push(JSON.parse(String(init?.body)));
    return Promise.resolve(Response.json('applied'));
  });
  let acked = 0;
  let retried = 0;
  try {
    await consumePaymentEvents(
      {
        queue: 'openelement-payment-events',
        messages: [
          {
            body: parsePaymentEventMessage(wire)!,
            ack: () => acked++,
            retry: () => retried++,
          },
        ],
      },
      workerEnv(),
    );
  } finally {
    fetchSpy.mockRestore();
  }
  expect({ acked, retried }).toEqual({ acked: 1, retried: 0 });
  expect(rpcBodies).toEqual([{ target_event_id: 'evt_test' }]);
});

test('the message guard accepts exactly what the producers mint and refuses drift', () => {
  const message = paymentEventMessage('evt_1');
  expect(message).toEqual({ type: PAYMENT_EVENT_MESSAGE_TYPE, eventId: 'evt_1' });
  expect(PAYMENT_EVENT_MESSAGE_TYPE).toEqual('payment.process');
  expect(PAYMENT_EVENT_ID_PREFIX).toEqual('evt_');
  expect(parsePaymentEventMessage(message)).toEqual(message);
  expect(parsePaymentEventMessage(JSON.parse(JSON.stringify(message)))).toEqual(message);
  for (const invalid of [
    null,
    'payment.process',
    {},
    { type: 'payment.event', eventId: 'evt_1' },
    { type: PAYMENT_EVENT_MESSAGE_TYPE, eventId: '' },
    { type: PAYMENT_EVENT_MESSAGE_TYPE, eventId: 'evt' },
    { type: PAYMENT_EVENT_MESSAGE_TYPE, eventId: 7 },
    { type: PAYMENT_EVENT_MESSAGE_TYPE },
    { eventId: 'evt_1' },
  ]) {
    expect(parsePaymentEventMessage(invalid), JSON.stringify(invalid)).toBeNull();
  }
});

test('a malformed payment message is acked, never retried against the processor', async () => {
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(() => {
    throw new Error('a non-contract message must never reach the RPC channel');
  });
  const run = async (
    consume: (batch: Parameters<typeof consumePaymentEvents>[0], env: WorkerEnv) => Promise<void>,
    malformed: unknown,
  ) => {
    let acked = 0;
    let retried = 0;
    try {
      await consume(
        {
          queue: 'openelement-payment-events',
          messages: [
            { body: malformed as PaymentEventMessage, ack: () => acked++, retry: () => retried++ },
          ],
        },
        workerEnv(),
      );
    } finally {
      // nothing else to restore per call
    }
    return { acked, retried };
  };
  try {
    for (const malformed of [
      { type: 'payment.event', eventId: 'evt_1' },
      { type: PAYMENT_EVENT_MESSAGE_TYPE, eventId: 'not-an-event-id' },
      null,
    ]) {
      expect(await run(consumePaymentEvents, malformed)).toEqual({ acked: 1, retried: 0 });
      expect(await run(consumePaymentEventDeadLetters, malformed)).toEqual({
        acked: 1,
        retried: 0,
      });
    }
  } finally {
    fetchSpy.mockRestore();
  }
});

test('the Cron reconciliation re-queues through the same contract', async () => {
  const marked: string[] = [];
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const url = String(input);
    if (url.endsWith('/rpc/list_pending_payment_events')) {
      return Promise.resolve(
        Response.json([
          { provider_event_id: 'evt_received', processing_state: 'received' },
          { provider_event_id: 'evt_replay', processing_state: 'replay_requested' },
        ]),
      );
    }
    if (url.endsWith('/rpc/mark_payment_event_replay_enqueued')) {
      marked.push((JSON.parse(String(init?.body)) as { target_event_id: string }).target_event_id);
      return Promise.resolve(new Response(null, { status: 204 }));
    }
    throw new Error(`unexpected request: ${url}`);
  });
  const queued: unknown[] = [];
  try {
    await reconcilePayments(
      workerEnv({
        PAYMENT_EVENT_QUEUE: {
          send: (message) => {
            queued.push(message);
            return Promise.resolve();
          },
        },
      }),
    );
  } finally {
    fetchSpy.mockRestore();
  }
  expect(queued.map((message) => parsePaymentEventMessage(message)?.eventId)).toEqual([
    'evt_received',
    'evt_replay',
  ]);
  expect(marked).toEqual(['evt_replay']);
});

test('only the contract owner spells the queue discriminator', () => {
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const offenders: string[] = [];
  for (const file of authoredSourceFiles()) {
    const relative = file.slice(root.length);
    if (relative === CONTRACT_OWNER) continue;
    if (readFileSync(file, 'utf8').includes('payment.process')) offenders.push(relative);
  }
  // Anti-vacuity: the owner really declares the discriminator, and the three
  // queue producers/consumers import the owner instead of a local spelling.
  expect(offenders).toEqual([]);
  const owner = readFileSync(join(root, CONTRACT_OWNER), 'utf8');
  expect(owner).toContain("export const PAYMENT_EVENT_MESSAGE_TYPE = 'payment.process'");
  for (const path of QUEUE_MODULES) {
    const text = readFileSync(join(root, path), 'utf8');
    expect(text, `${path} must import the shared queue contract`).toContain(
      'payment-event-contract.ts',
    );
    expect(text, `${path} must not re-spell the evt_ prefix`).not.toContain('evt_');
  }
});
