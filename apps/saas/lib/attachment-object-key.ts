/**
 * The ONE owner of the attachment object-key -> Supabase Storage path encoding
 * and of the two Storage URLs built from it (audit S2-11).
 *
 * The object key is always `<owner uuid>/<uuid>-<sanitized name>`: exactly two
 * segments, neither empty, `.` or `..`. Storage sees the *encoded* path, one
 * `encodeURIComponent` per segment. Three call sites used to spell this
 * differently — upload/download built and validated the path, the scanner
 * worker built it from the queue message with no validation — so a bad key
 * could reach the scanner's fetch while the upload path rejected it.
 *
 * `removeAttachment` sends the raw key in the Storage delete API's JSON body
 * (that endpoint takes object names, not URL path segments), but it validates
 * through the same segment rule before the request is made.
 */
import { ATTACHMENT_BUCKET } from './cloudflare-queues.ts';

/** Reject a key that is not the `<owner>/<object-name>` shape; return its segments. */
export function validateAttachmentObjectKey(key: string): [string, string] {
  const segments = key.split('/');
  if (
    segments.length !== 2 ||
    segments.some((segment) => !segment || segment === '.' || segment === '..')
  ) {
    throw new Error('Invalid attachment object key');
  }
  return [segments[0]!, segments[1]!];
}

/** The encoded `<owner>/<object-name>` path Storage addresses the object by. */
export function attachmentObjectPath(key: string): string {
  return validateAttachmentObjectKey(key).map(encodeURIComponent).join('/');
}

/** The private-bucket upload URL (`POST`). */
export function attachmentUploadUrl(baseUrl: string, key: string): string {
  return `${baseUrl.replace(/\/$/, '')}/storage/v1/object/${ATTACHMENT_BUCKET}/${attachmentObjectPath(key)}`;
}

/** The private-bucket delete URL (`DELETE`, raw object keys in the JSON body). */
export function attachmentDeleteUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/$/, '')}/storage/v1/object/${ATTACHMENT_BUCKET}`;
}

/** The authenticated download URL the app and the browser-independent scanner request. */
export function attachmentDownloadUrl(baseUrl: string, key: string): string {
  return `${baseUrl.replace(/\/$/, '')}/storage/v1/object/authenticated/${ATTACHMENT_BUCKET}/${attachmentObjectPath(key)}`;
}
