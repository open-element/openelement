/**
 * notes-pagination.ts — the /notes keyset page size, HTML budget and CURSOR
 * SCHEMA.
 *
 * The cursor envelope (base64url tuple) is the shared codec's
 * (`./keyset-cursor.ts`, V2-M02); this module owns only the Notes payload
 * schema: an ISO `createdAt` plus a UUID note id. The workspace-records list
 * carries the same envelope with a numeric id, and both validate the decoded
 * members against their own schema.
 */
import { isUuid } from './db-id.ts';
import { decodeKeysetCursor, encodeKeysetCursor } from './keyset-cursor.ts';

export const NOTES_PAGE_SIZE = 10;
export const NOTES_HTML_BUDGET_BYTES = 2 * 1024 * 1024;

export interface NotesCursor {
  createdAt: string;
  id: string;
}

export function encodeNotesCursor(cursor: NotesCursor): string {
  return encodeKeysetCursor(cursor.createdAt, cursor.id);
}

export function decodeNotesCursor(value: string | null): NotesCursor | null {
  const members = decodeKeysetCursor(value);
  if (members === null) return null;
  const [createdAt, id] = members;
  if (
    typeof createdAt !== 'string' ||
    Number.isNaN(Date.parse(createdAt)) ||
    typeof id !== 'string' ||
    !isUuid(id)
  ) {
    return null;
  }
  return { createdAt, id };
}
