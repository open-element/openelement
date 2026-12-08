import {
  attachmentDeleteUrl,
  attachmentDownloadUrl,
  attachmentUploadUrl,
  validateAttachmentObjectKey,
} from './attachment-object-key.ts';
import { serviceRoleConnection, type ServiceRoleEnv } from './service-role.ts';

export async function uploadAttachment(env: ServiceRoleEnv, key: string, file: File) {
  const { url, headers } = serviceRoleConnection(env);
  const body = new FormData();
  body.append('cacheControl', '0');
  body.append('', file);
  const response = await fetch(attachmentUploadUrl(url, key), {
    method: 'POST',
    headers: { ...headers, 'x-upsert': 'false' },
    body,
    redirect: 'error',
    signal: AbortSignal.timeout(60_000),
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error('Attachment upload failed');
}

export async function removeAttachment(env: ServiceRoleEnv, key: string) {
  // The delete API takes object names, not URL path segments; validate with the
  // same rule the upload/download path uses, then send the raw key.
  validateAttachmentObjectKey(key);
  const { url, headers } = serviceRoleConnection(env);
  const response = await fetch(attachmentDeleteUrl(url), {
    method: 'DELETE',
    headers: { ...headers, 'content-type': 'application/json' },
    body: JSON.stringify({ prefixes: [key] }),
    redirect: 'error',
  });
  await response.body?.cancel();
  if (!response.ok) throw new Error('Attachment removal failed');
}

export function downloadAttachment(env: ServiceRoleEnv, key: string) {
  const { url, headers } = serviceRoleConnection(env);
  return fetch(attachmentDownloadUrl(url, key), {
    headers,
    redirect: 'error',
    cache: 'no-store',
  });
}
