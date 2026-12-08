/**
 * workspace-pagination.ts — the /workspace-records keyset page size, HTML
 * budget, CURSOR SCHEMA and list-input parser.
 *
 * The cursor envelope (base64url tuple) is the shared codec's
 * (`./keyset-cursor.ts`, V2-M02); this module owns only the Workspace-records
 * payload schema: an ISO `createdAt` plus a numeric row id. Notes carries the
 * same envelope with a UUID id and the same URL-safe spelling, so one codec
 * decides how every list's cursor rides a URL.
 */
import { decodeKeysetCursor, encodeKeysetCursor } from './keyset-cursor.ts';

export const WORKSPACE_PAGE_SIZE = 50;
export const WORKSPACE_HTML_BUDGET_BYTES = 96 * 1024;

export interface WorkspaceCursor {
  createdAt: string;
  id: number;
}

export function encodeWorkspaceCursor(cursor: WorkspaceCursor): string {
  return encodeKeysetCursor(cursor.createdAt, cursor.id);
}

export function decodeWorkspaceCursor(value: string | null): WorkspaceCursor | null {
  const members = decodeKeysetCursor(value);
  if (members === null) return null;
  const [createdAt, id] = members;
  if (
    typeof createdAt !== 'string' ||
    Number.isNaN(Date.parse(createdAt)) ||
    typeof id !== 'number' ||
    !Number.isSafeInteger(id)
  ) {
    return null;
  }
  return { createdAt, id };
}

export interface WorkspaceListInput {
  workspaceId: string;
  status?: 'active' | 'archived';
  titlePrefix?: string;
  cursor: WorkspaceCursor | null;
}

export function parseWorkspaceListInput(url: URL): WorkspaceListInput | null {
  const workspaceId = url.searchParams.get('workspace')?.trim() ?? '';
  if (
    !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(workspaceId)
  ) {
    return null;
  }
  const rawStatus = url.searchParams.get('status');
  const status = rawStatus === 'active' || rawStatus === 'archived' ? rawStatus : undefined;
  const titlePrefix = url.searchParams.get('q')?.trim().slice(0, 80) || undefined;
  return {
    workspaceId,
    status,
    titlePrefix,
    cursor: decodeWorkspaceCursor(url.searchParams.get('cursor')),
  };
}
