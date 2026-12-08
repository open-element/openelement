/**
 * S2-11 guard: one attachment object-key -> Storage path encoding owner.
 *
 * The upload/download paths used to validate and encode inline while the
 * scanner worker re-implemented the encoding with no validation, so the same
 * key produced a valid path in one place and an unchecked one in another.
 * These consumer-form tests pin the shared owner at every call site: the pure
 * codec, the three Storage requests, and the scanner worker's download.
 */
import { readFile } from 'node:fs/promises';
import { expect, test, vi } from 'vitest';
import {
  attachmentDownloadUrl,
  attachmentObjectPath,
  attachmentUploadUrl,
  validateAttachmentObjectKey,
} from '../../lib/attachment-object-key.ts';
import {
  downloadAttachment,
  removeAttachment,
  uploadAttachment,
} from '../../lib/attachment-storage.ts';
import { createScannerWorker } from '../../scanner-worker.ts';

const SAAS_ROOT = new URL('../../', import.meta.url);
const ENV = {
  SUPABASE_URL: 'https://project.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret',
};
const KEY = 'owner/20000000-0000-4000-8000-000000000002-report.pdf';
const SPACED_KEY = 'owner/20000000-0000-4000-8000-000000000002-re port.pdf';

test('the object-path codec encodes each segment and rejects non-owner shapes', () => {
  expect(attachmentObjectPath(KEY)).toEqual(KEY);
  expect(attachmentObjectPath(SPACED_KEY)).toEqual(
    'owner/20000000-0000-4000-8000-000000000002-re%20port.pdf',
  );
  expect(attachmentObjectPath('owner/报告.pdf')).toEqual('owner/%E6%8A%A5%E5%91%8A.pdf');
  for (const key of ['key', 'a/b/c', '/b', 'a/', './b', 'a/..', 'a/./b', 'a//b']) {
    expect(() => validateAttachmentObjectKey(key), key).toThrow('Invalid attachment object key');
    expect(() => attachmentObjectPath(key), key).toThrow('Invalid attachment object key');
  }
});

test('the storage URLs are built from the one encoded path', () => {
  expect(attachmentUploadUrl(ENV.SUPABASE_URL, SPACED_KEY)).toEqual(
    'https://project.supabase.co/storage/v1/object/notes-attachments/owner/' +
      '20000000-0000-4000-8000-000000000002-re%20port.pdf',
  );
  expect(attachmentDownloadUrl(`${ENV.SUPABASE_URL}/`, SPACED_KEY)).toEqual(
    'https://project.supabase.co/storage/v1/object/authenticated/notes-attachments/owner/' +
      '20000000-0000-4000-8000-000000000002-re%20port.pdf',
  );
});

test('upload, remove and download all go through the shared owner', async () => {
  const calls: { url: string; init?: RequestInit }[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return Promise.resolve(new Response(null, { status: 200 }));
    }),
  );
  try {
    await uploadAttachment(ENV, SPACED_KEY, new File(['x'], 'report.pdf'));
    await removeAttachment(ENV, SPACED_KEY);
    await downloadAttachment(ENV, SPACED_KEY);
  } finally {
    vi.unstubAllGlobals();
  }
  expect(calls.map(({ url }) => new URL(url).pathname)).toEqual([
    '/storage/v1/object/notes-attachments/owner/20000000-0000-4000-8000-000000000002-re%20port.pdf',
    '/storage/v1/object/notes-attachments',
    '/storage/v1/object/authenticated/notes-attachments/owner/20000000-0000-4000-8000-000000000002-re%20port.pdf',
  ]);
  // The delete API takes object names in its JSON body, not URL segments.
  expect(JSON.parse(String(calls[1]!.init?.body))).toEqual({ prefixes: [SPACED_KEY] });
});

test('an invalid key is refused before any Storage request', async () => {
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  try {
    await expect(removeAttachment(ENV, 'owner/a/b')).rejects.toThrow(
      'Invalid attachment object key',
    );
    // downloadAttachment returns the fetch promise, so the shared validator
    // throws synchronously before any request is constructed.
    expect(() => downloadAttachment(ENV, 'owner/a/b')).toThrow('Invalid attachment object key');
    await expect(uploadAttachment(ENV, 'owner/a/b', new File(['x'], 'report.pdf'))).rejects.toThrow(
      'Invalid attachment object key',
    );
  } finally {
    vi.unstubAllGlobals();
  }
  expect(fetch).not.toHaveBeenCalled();
});

const RESERVATION_ID = '123e4567-e89b-42d3-a456-426614174000';
const SCANNER_ENV = {
  SUPABASE_URL: 'https://project.supabase.co',
  SUPABASE_SERVICE_ROLE_KEY: 'service-role-secret',
  METADEFENDER_CORE_URL: 'https://scanner.private.example',
  METADEFENDER_API_KEY: 'metadefender-secret',
};

function scannerRequest(objectKey: string) {
  return new Request('https://internal/scan', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ type: 'attachment.scan', reservationId: RESERVATION_ID, objectKey }),
  });
}

test('the scanner worker downloads through the same encoded path as the app', async () => {
  const urls: string[] = [];
  const fetchImpl: typeof fetch = (input, init) => {
    const url = String(input);
    urls.push(url);
    if (url.endsWith('/rpc/authorize_brokered_attachment_scan')) {
      return Promise.resolve(
        Response.json({
          status: 'scan',
          object_key: SPACED_KEY,
          byte_size: 4,
          content_type: 'application/pdf',
          scan_policy: 'brokered-storage',
        }),
      );
    }
    if (url.includes('/storage/v1/object/authenticated/')) {
      return Promise.resolve(
        new Response(new Uint8Array([1, 2, 3, 4]), { headers: { 'content-length': '4' } }),
      );
    }
    throw new Error(`unexpected fetch ${url} ${String(init?.method ?? '')}`);
  };
  const response = await createScannerWorker(fetchImpl, {
    provider: { name: 'test-provider', scan: () => Promise.resolve('clean') },
  }).fetch(scannerRequest(SPACED_KEY), SCANNER_ENV);
  expect(response.status).toEqual(200);
  const storageUrl = urls.find((url) => url.includes('/storage/v1/object/authenticated/'));
  expect(storageUrl).toEqual(attachmentDownloadUrl(SCANNER_ENV.SUPABASE_URL, SPACED_KEY));
});

test('the scanner worker refuses a malformed queue key without a Storage request', async () => {
  const urls: string[] = [];
  const fetchImpl: typeof fetch = (input) => {
    const url = String(input);
    urls.push(url);
    if (url.endsWith('/rpc/authorize_brokered_attachment_scan')) {
      return Promise.resolve(
        Response.json({
          status: 'scan',
          object_key: 'owner/a/b',
          byte_size: 4,
          content_type: 'application/pdf',
          scan_policy: 'brokered-storage',
        }),
      );
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  const response = await createScannerWorker(fetchImpl, {
    provider: { name: 'test-provider', scan: () => Promise.resolve('clean') },
  }).fetch(scannerRequest('owner/a/b'), SCANNER_ENV);
  expect(response.status).toEqual(503);
  expect(urls.some((url) => url.includes('/storage/v1/object/'))).toEqual(false);
});

test('the encoding has one source: no call site re-implements it', async () => {
  const scanner = await readFile(new URL('scanner-worker.ts', SAAS_ROOT), 'utf8');
  expect(scanner).toContain('attachmentDownloadUrl(');
  expect(scanner).not.toContain('encodeURIComponent');
  const storage = await readFile(new URL('lib/attachment-storage.ts', SAAS_ROOT), 'utf8');
  expect(storage).toContain('attachmentUploadUrl(');
  expect(storage).toContain('attachmentDownloadUrl(');
  expect(storage).not.toContain('encodeURIComponent');
  expect(storage).not.toContain("split('/')");
});
