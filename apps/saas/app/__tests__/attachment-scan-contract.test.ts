/**
 * V6-M2 guard: the queue consumer and the scanner worker share ONE HTTP
 * contract declaration.
 *
 * The request body is the queue message, the response is a terminal ack or a
 * clean/quarantined verdict, and the endpoint path is part of the contract.
 * These tests exercise the real consumer and the real worker through the
 * shared codec, then fail if either side starts carrying its own copy of the
 * message/response shape.
 */
import { readFile } from 'node:fs/promises';
import { expect, test, vi } from 'vitest';
import {
  ATTACHMENT_SCAN_MESSAGE_TYPE,
  ATTACHMENT_SCAN_PATH,
  type AttachmentScanMessage,
  attachmentScanErrorResponse,
  attachmentScanMessage,
  attachmentScanTerminalResponse,
  attachmentScanVerdictResponse,
  parseAttachmentScanRequest,
  parseAttachmentScanResponse,
} from '../../lib/attachment-scan-contract.ts';
import { consumeAttachmentScans, type WorkerEnv } from '../../lib/cloudflare-lifecycle.ts';
import { createScannerWorker } from '../../scanner-worker.ts';

const RESERVATION_ID = '123e4567-e89b-42d3-a456-426614174000';
const OBJECT_KEY = 'owner/private-object.pdf';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

test('the request guard accepts exactly the message the producer mints', () => {
  const message = attachmentScanMessage(RESERVATION_ID, OBJECT_KEY);
  expect(message).toEqual({
    type: ATTACHMENT_SCAN_MESSAGE_TYPE,
    reservationId: RESERVATION_ID,
    objectKey: OBJECT_KEY,
  });
  expect(parseAttachmentScanRequest(message)).toEqual(message);
  // The worker and the consumer read the same wire bytes.
  expect(parseAttachmentScanRequest(JSON.parse(JSON.stringify(message)))).toEqual(message);
  for (const invalid of [
    null,
    'attachment.scan',
    { type: 'attachment.process', reservationId: RESERVATION_ID, objectKey: OBJECT_KEY },
    // Non-UUID reservation ids would be rejected by the worker forever.
    { type: ATTACHMENT_SCAN_MESSAGE_TYPE, reservationId: 'r1', objectKey: OBJECT_KEY },
    { type: ATTACHMENT_SCAN_MESSAGE_TYPE, reservationId: RESERVATION_ID, objectKey: '' },
    {
      type: ATTACHMENT_SCAN_MESSAGE_TYPE,
      reservationId: RESERVATION_ID,
      objectKey: `owner/${'x'.repeat(600)}`,
    },
    { type: ATTACHMENT_SCAN_MESSAGE_TYPE, objectKey: OBJECT_KEY },
  ]) {
    expect(parseAttachmentScanRequest(invalid), JSON.stringify(invalid)).toBeNull();
  }
});

test('the response guard accepts exactly the responses the worker constructs', async () => {
  expect(
    parseAttachmentScanResponse(await attachmentScanTerminalResponse('policy').json()),
  ).toEqual({ status: 'terminal', scanPolicy: 'policy' });
  for (const verdict of ['clean', 'quarantined'] as const) {
    expect(
      parseAttachmentScanResponse(await attachmentScanVerdictResponse(verdict, 'policy').json()),
    ).toEqual({ verdict, scanPolicy: 'policy' });
  }
  for (const invalid of [
    null,
    {},
    { status: 'terminal' },
    { verdict: 'clean' },
    { status: 'terminal', verdict: 'clean', scanPolicy: 'p' },
    { status: 'done', scanPolicy: 'p' },
    { verdict: 'unknown', scanPolicy: 'p' },
  ]) {
    expect(parseAttachmentScanResponse(invalid), JSON.stringify(invalid)).toBeNull();
  }
});

function consumerEnv(scannerFetch: (request: Request) => Promise<Response>): WorkerEnv {
  return {
    SUPABASE_URL: 'https://project.supabase.co',
    SUPABASE_SERVICE_ROLE_KEY: 'service-role-test',
    ATTACHMENT_SCANNER: { fetch: scannerFetch },
    ATTACHMENT_SCAN_QUEUE: { send: () => Promise.resolve() },
    PAYMENT_EVENT_QUEUE: { send: () => Promise.resolve() },
  };
}

test('the consumer POSTs the shared message shape to the shared path', async () => {
  const seen: { path: string; body: unknown }[] = [];
  let acked = 0;
  let retried = 0;
  await consumeAttachmentScans(
    {
      queue: 'openelement-attachment-scan',
      messages: [
        {
          body: attachmentScanMessage(RESERVATION_ID, OBJECT_KEY),
          ack: () => acked++,
          retry: () => retried++,
        },
      ],
    },
    consumerEnv((request) => {
      seen.push({ path: new URL(request.url).pathname, body: request.json() });
      return Promise.resolve(attachmentScanTerminalResponse('brokered-storage'));
    }),
  );
  expect(
    await Promise.all(seen.map(async ({ path, body }) => ({ path, body: await body }))),
  ).toEqual([
    {
      path: ATTACHMENT_SCAN_PATH,
      body: attachmentScanMessage(RESERVATION_ID, OBJECT_KEY),
    },
  ]);
  expect(acked).toEqual(1);
  expect(retried).toEqual(0);
});

test('a malformed queue message is acked, never retried against a 400 worker', async () => {
  let fetched = 0;
  let acked = 0;
  let retried = 0;
  await consumeAttachmentScans(
    {
      queue: 'openelement-attachment-scan',
      messages: [
        {
          body: { type: ATTACHMENT_SCAN_MESSAGE_TYPE, reservationId: 'r1', objectKey: OBJECT_KEY },
          ack: () => acked++,
          retry: () => retried++,
        },
      ],
    },
    consumerEnv(() => {
      fetched++;
      return Promise.resolve(attachmentScanErrorResponse(400, 'invalid scan request'));
    }),
  );
  expect({ fetched, acked, retried }).toEqual({ fetched: 0, acked: 1, retried: 0 });
});

test('worker and consumer agree on the response bytes end to end', async () => {
  const rpcBodies: unknown[] = [];
  const rpcSpy = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    expect(String(input)).toMatch(/\/rpc\/complete_brokered_attachment_scan$/u);
    rpcBodies.push(JSON.parse(String(init?.body)));
    return Promise.resolve(new Response(null, { status: 204 }));
  });
  try {
    await consumeAttachmentScans(
      {
        queue: 'openelement-attachment-scan',
        messages: [
          {
            body: attachmentScanMessage(RESERVATION_ID, OBJECT_KEY),
            ack: () => undefined,
            retry: () => {
              throw new Error('a shared-contract verdict must not retry');
            },
          },
        ],
      },
      consumerEnv(() =>
        Promise.resolve(attachmentScanVerdictResponse('quarantined', 'brokered-storage')),
      ),
    );
  } finally {
    rpcSpy.mockRestore();
  }
  expect(rpcBodies).toEqual([
    {
      reservation_id: RESERVATION_ID,
      target_key: OBJECT_KEY,
      verdict: 'quarantined',
    },
  ]);
});

test('the worker rejects a non-contract body with the shared error shape', async () => {
  const worker = createScannerWorker(() => {
    throw new Error('a 400 request must never reach the authorization RPC');
  });
  const response = await worker.fetch(
    new Request(`${'https://scanner'}${ATTACHMENT_SCAN_PATH}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: ATTACHMENT_SCAN_MESSAGE_TYPE, reservationId: 'r1' }),
    }),
    {
      SUPABASE_URL: 'https://project.supabase.co',
      SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret',
      METADEFENDER_CORE_URL: 'https://scanner.private.example',
      METADEFENDER_API_KEY: 'metadefender-secret',
    },
  );
  expect(response.status).toEqual(400);
  expect(await response.json()).toEqual({ error: 'invalid scan request' });
});

test('the contract has one declaration: neither side re-spells the literals', async () => {
  const saasRoot = new URL('../../', import.meta.url);
  const files = ['lib/cloudflare-lifecycle.ts', 'scanner-worker.ts', 'app/route-logic/upload.ts'];
  for (const path of files) {
    const text = await readFile(new URL(path, saasRoot), 'utf8');
    expect(text, `${path} must import the shared contract`).toContain(
      'attachment-scan-contract.ts',
    );
    expect(text, `${path} must not re-declare the message type`).not.toContain("'attachment.scan'");
    expect(text, `${path} must not re-declare the endpoint path`).not.toContain("'/scan'");
    expect(text, `${path} must not re-declare the HTTP response shape`).not.toMatch(
      /status:\s*'terminal',\s*scanPolicy/u,
    );
  }
});

test('the reservation id in a queue message must be the UUID shape', () => {
  // Pins the validation the two deployables share; the consumer's contract
  // test above uses the same fixture.
  expect(UUID.test(RESERVATION_ID)).toEqual(true);
  const message: AttachmentScanMessage = attachmentScanMessage(RESERVATION_ID, OBJECT_KEY);
  expect(parseAttachmentScanRequest(message)).not.toBeNull();
});
