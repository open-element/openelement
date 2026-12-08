import { attachmentDownloadUrl } from './lib/attachment-object-key.ts';
import {
  ATTACHMENT_SCAN_PATH,
  attachmentScanErrorResponse,
  attachmentScanTerminalResponse,
  attachmentScanVerdictResponse,
  parseAttachmentScanRequest,
} from './lib/attachment-scan-contract.ts';
import { ATTACHMENT_SCAN_POLICY } from './lib/cloudflare-queues.ts';
import { createMetaDefenderProvider, type MalwareScannerProvider } from './lib/malware-scanner.ts';
import { serviceRoleRpc } from './lib/service-role.ts';

interface ScannerEnv {
  SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
  METADEFENDER_CORE_URL: string;
  METADEFENDER_API_KEY: string;
}

type ScanAuthorization = { object_key: string; scan_policy: string } & (
  | { status: 'terminal' }
  | { status: 'scan'; byte_size: number; content_type: string }
);

const MAX_BYTES = 10 * 1024 * 1024;
const TIMEOUT_MS = 20_000;

function configuration(env: ScannerEnv): { supabase: URL } {
  const supabase = new URL(env.SUPABASE_URL);
  if (supabase.protocol !== 'https:' || !env.SUPABASE_SERVICE_ROLE_KEY) {
    throw new Error('scanner configuration unavailable');
  }
  return { supabase };
}

async function boundedBytes(response: Response, expected: number): Promise<Uint8Array> {
  if (!response.body || expected < 1 || expected > MAX_BYTES) {
    throw new Error('invalid object size');
  }
  const declared = Number(response.headers.get('content-length') ?? expected);
  if (!Number.isSafeInteger(declared) || declared !== expected || declared > MAX_BYTES) {
    throw new Error('object size mismatch');
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > expected || total > MAX_BYTES) {
      await reader.cancel('attachment exceeds authorized size');
      throw new Error('object exceeds authorized size');
    }
    chunks.push(value);
  }
  if (total !== expected) throw new Error('object size mismatch');
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function scanWithTimeout(
  provider: MalwareScannerProvider,
  input: Parameters<MalwareScannerProvider['scan']>[0],
  timeoutMs: number,
) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const reason = new Error('scan provider timed out');
      controller.abort(reason);
      reject(reason);
    }, timeoutMs);
  });
  try {
    return await Promise.race([provider.scan(input, controller.signal), timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

export function createScannerWorker(
  fetchImpl: typeof fetch = fetch,
  options: {
    timeoutMs?: number;
    provider?: MalwareScannerProvider;
    providerFactory?: (env: ScannerEnv) => MalwareScannerProvider;
  } = {},
) {
  const timeoutMs = options.timeoutMs ?? TIMEOUT_MS;
  return {
    async fetch(request: Request, env: ScannerEnv): Promise<Response> {
      const correlationId = crypto.randomUUID();
      try {
        if (request.method !== 'POST' || new URL(request.url).pathname !== ATTACHMENT_SCAN_PATH) {
          return new Response('Not Found', { status: 404 });
        }
        const config = configuration(env);
        // The request body is the queue message (ONE declaration in
        // lib/attachment-scan-contract.ts); a malformed body is a 400, never a
        // partial authorization attempt.
        const body = parseAttachmentScanRequest(await request.json());
        if (body === null) return attachmentScanErrorResponse(400, 'invalid scan request');

        const attachment = await serviceRoleRpc<ScanAuthorization>(
          env,
          'authorize_brokered_attachment_scan',
          {
            target_reservation_id: body.reservationId,
            target_object_key: body.objectKey,
          },
          // Same per-request timeout the inline fetch had.
          (input, init) => fetchImpl(input, { ...init, signal: AbortSignal.timeout(timeoutMs) }),
        );
        if (attachment.object_key !== body.objectKey) {
          throw new Error('object substitution rejected');
        }

        if (attachment.scan_policy !== ATTACHMENT_SCAN_POLICY) {
          throw new Error('attachment scan policy unavailable');
        }

        if (attachment.status === 'terminal') {
          return attachmentScanTerminalResponse(attachment.scan_policy);
        }
        if (attachment.status !== 'scan') {
          throw new Error('attachment scan authorization unavailable');
        }
        const provider =
          options.provider ??
          options.providerFactory?.(env) ??
          createMetaDefenderProvider(env, fetchImpl, timeoutMs);

        // The scanner reads the object through the same encoding/validation
        // owner the upload and download paths use (audit S2-11): a malformed
        // queue key fails before any Storage request is issued.
        const object = await fetchImpl(
          attachmentDownloadUrl(config.supabase.href, attachment.object_key),
          {
            headers: {
              apikey: env.SUPABASE_SERVICE_ROLE_KEY,
              authorization: `Bearer ${env.SUPABASE_SERVICE_ROLE_KEY}`,
            },
            signal: AbortSignal.timeout(timeoutMs),
          },
        );
        if (!object.ok) throw new Error(`object download failed (${object.status})`);
        const bytes = await boundedBytes(object, Number(attachment.byte_size));

        const verdict = await scanWithTimeout(
          provider,
          {
            bytes,
            contentType: attachment.content_type,
            filename: 'attachment',
          },
          timeoutMs,
        );
        if (verdict !== 'clean' && verdict !== 'quarantined') {
          throw new Error('provider returned an invalid verdict');
        }
        return attachmentScanVerdictResponse(verdict, attachment.scan_policy);
      } catch (error) {
        console.error(
          JSON.stringify({
            event: 'attachment_scan_failed',
            correlationId,
            reason: error instanceof Error ? error.message : 'unknown failure',
          }),
        );
        return attachmentScanErrorResponse(503, 'scan unavailable', correlationId);
      }
    },
  };
}

export default createScannerWorker();
