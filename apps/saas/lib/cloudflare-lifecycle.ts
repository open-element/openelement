import {
  ATTACHMENT_SCAN_PATH,
  ATTACHMENT_SCANNER_ORIGIN,
  type AttachmentScanMessage,
  attachmentScanMessage,
  parseAttachmentScanRequest,
  parseAttachmentScanResponse,
} from './attachment-scan-contract.ts';
import {
  type PaymentEventMessage,
  parsePaymentEventMessage,
  paymentEventMessage,
} from './payment-event-contract.ts';
import { ATTACHMENT_SCAN_POLICY } from './cloudflare-queues.ts';
import { removeAttachment } from './attachment-storage.ts';
import { logPayment, serviceRoleRpc as rpc } from './service-role.ts';

// The queue message types have ONE declaration each
// (lib/attachment-scan-contract.ts, lib/payment-event-contract.ts); re-exported
// here because this module has always surfaced the queue types.
export type { AttachmentScanMessage } from './attachment-scan-contract.ts';
export type { PaymentEventMessage } from './payment-event-contract.ts';

export interface QueueMessage<T> {
  body: T;
  ack(): void;
  retry(options?: { delaySeconds?: number }): void;
}

export interface QueueBatch<T> {
  queue: string;
  messages: QueueMessage<T>[];
}

export interface WorkerEnv {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  ATTACHMENT_SCANNER: { fetch(request: Request): Promise<Response> };
  ATTACHMENT_SCAN_QUEUE: { send(message: AttachmentScanMessage): Promise<void> };
  PAYMENT_EVENT_QUEUE: { send(message: PaymentEventMessage): Promise<void> };
}

export async function consumeAttachmentScans(
  batch: QueueBatch<AttachmentScanMessage>,
  env: WorkerEnv,
): Promise<void> {
  for (const message of batch.messages) {
    const scan = parseAttachmentScanRequest(message.body);
    if (scan === null) {
      // Not the contract: ack instead of retrying a message the worker would
      // keep rejecting with 400 forever.
      message.ack();
      continue;
    }
    try {
      const response = await env.ATTACHMENT_SCANNER.fetch(
        new Request(`${ATTACHMENT_SCANNER_ORIGIN}${ATTACHMENT_SCAN_PATH}`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(scan),
        }),
      );
      if (!response.ok) throw new Error(`scanner failed (${response.status})`);
      const result = parseAttachmentScanResponse(await response.json());
      if (result === null) throw new Error('scanner returned an invalid response');
      if (result.scanPolicy !== ATTACHMENT_SCAN_POLICY) {
        throw new Error('scanner returned an invalid scan policy');
      }
      if ('status' in result) {
        message.ack();
        continue;
      }
      await rpc(env, 'complete_brokered_attachment_scan', {
        reservation_id: scan.reservationId,
        target_key: scan.objectKey,
        verdict: result.verdict,
      });
      message.ack();
    } catch {
      message.retry();
    }
  }
}

export async function consumeAttachmentScanDeadLetters(
  batch: QueueBatch<AttachmentScanMessage>,
  env: WorkerEnv,
): Promise<void> {
  for (const message of batch.messages) {
    const scan = parseAttachmentScanRequest(message.body);
    if (scan === null) {
      message.ack();
      continue;
    }
    try {
      await rpc(env, 'record_attachment_scan_dead_letter', {
        reservation_id: scan.reservationId,
        target_key: scan.objectKey,
      });
      message.ack();
    } catch {
      message.retry();
    }
  }
}

export async function consumePaymentEvents(
  batch: QueueBatch<PaymentEventMessage>,
  env: WorkerEnv,
): Promise<void> {
  for (const message of batch.messages) {
    const event = parsePaymentEventMessage(message.body);
    if (event === null) {
      // Not the contract: ack instead of retrying a message no producer mints.
      message.ack();
      continue;
    }
    try {
      await rpc(env, 'process_stripe_event', { target_event_id: event.eventId });
      logPayment('info', {
        event: 'payment_event_processed',
        provider_event_id: event.eventId,
      });
      message.ack();
    } catch {
      logPayment('error', {
        event: 'payment_event_process_failed',
        provider_event_id: event.eventId,
      });
      message.retry();
    }
  }
}

export async function consumePaymentEventDeadLetters(
  batch: QueueBatch<PaymentEventMessage>,
  env: WorkerEnv,
): Promise<void> {
  for (const message of batch.messages) {
    const event = parsePaymentEventMessage(message.body);
    if (event === null) {
      message.ack();
      continue;
    }
    try {
      await rpc(env, 'record_payment_event_dead_letter', {
        target_event_id: event.eventId,
      });
      logPayment('info', {
        event: 'payment_event_dead_letter_recorded',
        provider_event_id: event.eventId,
      });
      message.ack();
    } catch {
      logPayment('error', {
        event: 'payment_event_dead_letter_failed',
        provider_event_id: event.eventId,
      });
      message.retry();
    }
  }
}

export async function reconcileAttachments(env: WorkerEnv): Promise<void> {
  const deleting = await rpc<{ id: string; object_key: string }[]>(
    env,
    'list_pending_attachment_deletions',
    {},
  );
  for (const reservation of deleting) {
    try {
      await removeAttachment(env, reservation.object_key);
      await rpc(env, 'complete_pending_attachment_delete', {
        reservation_id: reservation.id,
      });
    } catch {
      // The deleting tombstone remains durable for the next Cron run.
    }
  }

  const pending = await rpc<{ id: string; object_key: string }[]>(
    env,
    'list_pending_attachment_scans',
    {},
  );
  for (const reservation of pending) {
    try {
      await env.ATTACHMENT_SCAN_QUEUE.send(
        attachmentScanMessage(reservation.id, reservation.object_key),
      );
    } catch {
      // Continue the page; the failed row remains pending for the next run.
    }
  }

  const replays = await rpc<{ id: string; reservation_id: string; object_key: string }[]>(
    env,
    'list_requested_attachment_scan_replays',
    {},
  );
  for (const replay of replays) {
    try {
      await env.ATTACHMENT_SCAN_QUEUE.send(
        attachmentScanMessage(replay.reservation_id, replay.object_key),
      );
      await rpc(env, 'mark_attachment_scan_replayed', { dead_letter_id: replay.id });
      // The RPC commits replay state, storage audit, and admin audit together.
    } catch {
      // Keep replay_requested durable; the next Cron run retries the handoff.
    }
  }
}

export async function reconcilePayments(env: WorkerEnv): Promise<void> {
  const pending = await rpc<{ provider_event_id: string; processing_state: string }[]>(
    env,
    'list_pending_payment_events',
    {},
  );
  let enqueued = 0;
  let replays = 0;
  for (const event of pending) {
    try {
      await env.PAYMENT_EVENT_QUEUE.send(paymentEventMessage(event.provider_event_id));
      enqueued += 1;
      if (event.processing_state === 'replay_requested') {
        await rpc(env, 'mark_payment_event_replay_enqueued', {
          target_event_id: event.provider_event_id,
        });
        // The RPC commits replay state and admin audit together.
        replays += 1;
      }
    } catch {
      // Durable received/replay_requested state remains for the next Cron run.
    }
  }
  logPayment('info', {
    event: 'payment_reconciliation',
    pending: pending.length,
    enqueued,
    replays,
  });
}

export async function reconcileLifecycle(env: WorkerEnv): Promise<void> {
  const results = await Promise.allSettled([reconcileAttachments(env), reconcilePayments(env)]);
  if (results.some((result) => result.status === 'rejected')) {
    throw new Error('one or more lifecycle reconciliation passes failed');
  }
}
