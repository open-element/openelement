/**
 * The ONE declaration of the queue -> scanner-worker HTTP contract (audit
 * V6-M2).
 *
 * Two deployables cross this seam: the Cloudflare queue consumer
 * (`lib/cloudflare-lifecycle.ts`) POSTs an `attachment.scan` message to the
 * scanner worker's `/scan` endpoint, and the worker (`scanner-worker.ts`)
 * answers with a terminal acknowledgement or a clean/quarantined verdict. The
 * message shape, the response shape, the request path and the policy field
 * used to be written once on each side, so a change on one side could ship
 * without the other and the consumer's "invalid scanner response" retry loop
 * was the only symptom.
 *
 * Both halves import from here: the producer mints messages through
 * `attachmentScanMessage`, the consumer decodes responses through
 * `parseAttachmentScanResponse`, and the worker parses requests through
 * `parseAttachmentScanRequest` and builds responses through the shared
 * constructors. `apps/saas/app/__tests__/attachment-scan-contract.test.ts`
 * pins the round trip and fails when either side re-declares a literal.
 */
import { UUID_PATTERN } from './service-role.ts';

/** The queue message's discriminator. */
export const ATTACHMENT_SCAN_MESSAGE_TYPE = 'attachment.scan';

/** The scanner worker's HTTP endpoint path (the binding routes by path). */
export const ATTACHMENT_SCAN_PATH = '/scan';

/** The scanner worker's request-url origin; the service binding routes by path. */
export const ATTACHMENT_SCANNER_ORIGIN = 'https://scanner';

/** Upper bound of an attachment object key carried on the wire. */
export const ATTACHMENT_SCAN_OBJECT_KEY_MAX_LENGTH = 512;

export type AttachmentScanVerdict = 'clean' | 'quarantined';

/** One scan request: the queue message and the worker request body are the same shape. */
export interface AttachmentScanMessage {
  type: typeof ATTACHMENT_SCAN_MESSAGE_TYPE;
  reservationId: string;
  objectKey: string;
}

/** A terminal acknowledgement: the reservation no longer needs a scan. */
export interface AttachmentScanTerminalResponse {
  status: 'terminal';
  scanPolicy: string;
}

/** A completed scan: the consumer records this verdict. */
export interface AttachmentScanVerdictResponse {
  verdict: AttachmentScanVerdict;
  scanPolicy: string;
}

export type AttachmentScanResponse = AttachmentScanTerminalResponse | AttachmentScanVerdictResponse;

/** The worker's non-2xx response body (the consumer retries on any non-OK). */
export interface AttachmentScanErrorResponse {
  error: 'invalid scan request' | 'scan unavailable';
  correlationId?: string;
}

/** Mint the one scan message shape the producer queues. */
export function attachmentScanMessage(
  reservationId: string,
  objectKey: string,
): AttachmentScanMessage {
  return { type: ATTACHMENT_SCAN_MESSAGE_TYPE, reservationId, objectKey };
}

/**
 * Decode a worker request body. The consumer's message and the worker's
 * request body share this shape; a malformed message is acked, never retried
 * forever against a worker that will keep answering 400.
 */
export function parseAttachmentScanRequest(value: unknown): AttachmentScanMessage | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  if (record.type !== ATTACHMENT_SCAN_MESSAGE_TYPE) return null;
  if (typeof record.reservationId !== 'string' || !UUID_PATTERN.test(record.reservationId)) {
    return null;
  }
  if (
    typeof record.objectKey !== 'string' ||
    record.objectKey.length === 0 ||
    record.objectKey.length > ATTACHMENT_SCAN_OBJECT_KEY_MAX_LENGTH
  ) {
    return null;
  }
  return attachmentScanMessage(record.reservationId, record.objectKey);
}

/** Decode a 2xx scanner response; `null` means the shape is not the contract. */
export function parseAttachmentScanResponse(value: unknown): AttachmentScanResponse | null {
  if (typeof value !== 'object' || value === null) return null;
  const record = value as Record<string, unknown>;
  if (typeof record.scanPolicy !== 'string' || record.scanPolicy.length === 0) return null;
  if (record.status === 'terminal' && record.verdict === undefined) {
    return { status: 'terminal', scanPolicy: record.scanPolicy };
  }
  if (
    record.status === undefined &&
    (record.verdict === 'clean' || record.verdict === 'quarantined')
  ) {
    return { verdict: record.verdict, scanPolicy: record.scanPolicy };
  }
  return null;
}

/** The worker's terminal acknowledgement response. */
export function attachmentScanTerminalResponse(scanPolicy: string): Response {
  return Response.json({ status: 'terminal', scanPolicy } satisfies AttachmentScanTerminalResponse);
}

/** The worker's completed-scan response. */
export function attachmentScanVerdictResponse(
  verdict: AttachmentScanVerdict,
  scanPolicy: string,
): Response {
  return Response.json({ verdict, scanPolicy } satisfies AttachmentScanVerdictResponse);
}

/** The worker's error response (non-2xx; the consumer retries). */
export function attachmentScanErrorResponse(
  status: number,
  error: AttachmentScanErrorResponse['error'],
  correlationId?: string,
): Response {
  return Response.json(
    { error, ...(correlationId === undefined ? {} : { correlationId }) },
    { status },
  );
}
