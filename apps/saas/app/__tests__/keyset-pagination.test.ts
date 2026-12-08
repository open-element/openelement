/**
 * V2-M02 — one keyset-cursor codec for both paginated lists.
 *
 * The Notes and Workspace-records lists used to carry divergent codecs:
 * Notes emitted canonical URL-safe base64 (alphabet `-`/`_`, no padding);
 * workspace-records emitted standard base64 (`+`/`/`/`=`), URL-safe only after
 * URLSearchParams percent-encoding. `apps/saas/lib/keyset-cursor.ts` now owns
 * the envelope; each list keeps only its own payload schema (UUID string vs
 * safe-integer id). This guard pins the shared codec through BOTH consumers:
 * the emitted spelling of each list's public encoder (not only the owner's),
 * URL round-trips, the decode compatibility with cursors minted by the retired
 * encoder, and the per-list schema refusals.
 */
import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import {
  decodeKeysetCursor,
  encodeKeysetCursor,
  KEYSET_CURSOR_MAX_LENGTH,
} from '../../lib/keyset-cursor.ts';
import { decodeNotesCursor, encodeNotesCursor } from '../../lib/notes-pagination.ts';
import {
  decodeWorkspaceCursor,
  encodeWorkspaceCursor,
  parseWorkspaceListInput,
} from '../../lib/workspace-pagination.ts';

const CREATED_AT = '2026-08-23T00:00:00.000Z';
const NOTE_ID = '22222222-2222-4222-8222-222222222222';
const WORKSPACE_ID = '11111111-1111-4111-8111-111111111111';
const LIB_DIR = new URL('../../lib/', import.meta.url);
const LIST_PAGINATION_FILES = ['notes-pagination.ts', 'workspace-pagination.ts'] as const;

/** The retired workspace-records codec: standard base64, padding included. */
function legacyStandardBase64(createdAt: string, id: number): string {
  return btoa(JSON.stringify([createdAt, id]));
}

test('the shared envelope emits canonical URL-safe base64 with no padding', () => {
  // Payloads chosen so the standard base64 spelling is likely to carry `+`,
  // `/` and padding: the emitted form must never.
  const payloads: Array<[string, string | number]> = [
    [CREATED_AT, NOTE_ID],
    [CREATED_AT, 42],
    ['2026-08-23T00:00:00.000Z', 1],
    ['2026-12-31T23:59:59.999Z', 9_007_199_254_740_991],
  ];
  for (const [createdAt, id] of payloads) {
    const cursor = encodeKeysetCursor(createdAt, id);
    expect(cursor, cursor).toMatch(/^[A-Za-z0-9_-]+$/u);
    expect(decodeKeysetCursor(cursor)).toEqual([createdAt, id]);
  }
});

test('each list’s own encoder emits the shared canonical spelling', () => {
  // Consumer form: a list that reverts to a private encoder can still pass a
  // URLSearchParams round-trip (a padded standard-base64 cursor survives the
  // query), so pin the emitted spelling at each list's public encoder. The
  // retired workspace encoder emitted standard base64: `=` padding and, when
  // the payload demands it, `+` / `/`.
  const emitted: Array<[string, string]> = [
    ['notes', encodeNotesCursor({ createdAt: CREATED_AT, id: NOTE_ID })],
    ['workspace-records', encodeWorkspaceCursor({ createdAt: CREATED_AT, id: 42 })],
  ];
  for (const [list, cursor] of emitted) {
    expect(cursor, list).toMatch(/^[A-Za-z0-9_-]+$/u);
    // The alphabet is unreserved: the cursor rides a raw query/link unchanged.
    expect(encodeURIComponent(cursor), list).toBe(cursor);
  }
});

test('cursors ride a URL query unchanged (URLSearchParams round-trip)', () => {
  for (const cursor of [
    encodeNotesCursor({ createdAt: CREATED_AT, id: NOTE_ID }),
    encodeWorkspaceCursor({ createdAt: CREATED_AT, id: 42 }),
  ]) {
    const url = new URL('https://app.test/list');
    url.searchParams.set('cursor', cursor);
    expect(url.searchParams.get('cursor')).toEqual(cursor);
    // The serialized query is also safe to re-parse from its text form.
    expect(new URL(url.toString()).searchParams.get('cursor')).toEqual(cursor);
  }
});

test('both consumers round-trip through the shared codec', () => {
  expect(decodeNotesCursor(encodeNotesCursor({ createdAt: CREATED_AT, id: NOTE_ID }))).toEqual({
    createdAt: CREATED_AT,
    id: NOTE_ID,
  });
  expect(decodeWorkspaceCursor(encodeWorkspaceCursor({ createdAt: CREATED_AT, id: 42 }))).toEqual({
    createdAt: CREATED_AT,
    id: 42,
  });
});

test('a cursor minted by the retired standard-base64 encoder still decodes', () => {
  // Deploy compatibility: in-flight links from the previous workspace-records
  // encoder carry `+`, `/` and `=` (after percent-encoding).
  const legacy = legacyStandardBase64(CREATED_AT, 42);
  expect(decodeWorkspaceCursor(legacy)).toEqual({ createdAt: CREATED_AT, id: 42 });
  expect(decodeWorkspaceCursor(encodeURIComponent(legacy))).toBeNull();
  expect(
    decodeWorkspaceCursor(new URL(`https://app.test/?cursor=${legacy}`).searchParams.get('cursor')),
  ).toEqual({
    createdAt: CREATED_AT,
    id: 42,
  });
});

test("each list refuses the other list's payload and malformed envelopes", () => {
  const numericCursor = encodeWorkspaceCursor({ createdAt: CREATED_AT, id: 42 });
  const uuidCursor = encodeNotesCursor({ createdAt: CREATED_AT, id: NOTE_ID });
  expect(decodeNotesCursor(numericCursor)).toBeNull();
  expect(decodeWorkspaceCursor(uuidCursor)).toBeNull();

  // Unreadable envelopes: every decoder refuses them.
  for (const bad of [
    null,
    '',
    'not-base64',
    btoa('not json'),
    btoa('{"a":1}'),
    btoa(JSON.stringify(['only-one'])),
    btoa(JSON.stringify([CREATED_AT, 42, 'extra'])),
    'x'.repeat(KEYSET_CURSOR_MAX_LENGTH + 1),
  ]) {
    expect(decodeKeysetCursor(bad), String(bad)).toBeNull();
    expect(decodeNotesCursor(bad), String(bad)).toBeNull();
    expect(decodeWorkspaceCursor(bad), String(bad)).toBeNull();
  }

  // Readable envelope, wrong payload schema: the per-list validator refuses it
  // even though the codec can decode the tuple.
  const wrongPayloads = [
    btoa(JSON.stringify([CREATED_AT, 1.5])),
    btoa(JSON.stringify(['not-a-date', 42])),
    btoa(JSON.stringify([CREATED_AT, 'not-a-uuid'])),
  ];
  for (const bad of wrongPayloads) {
    expect(decodeKeysetCursor(bad), String(bad)).not.toBeNull();
    expect(decodeNotesCursor(bad), String(bad)).toBeNull();
    expect(decodeWorkspaceCursor(bad), String(bad)).toBeNull();
  }
});

test('the list-input parser reads the cursor through the shared decode', () => {
  const cursor = encodeWorkspaceCursor({ createdAt: CREATED_AT, id: 7 });
  const input = parseWorkspaceListInput(
    new URL(`https://app.test/workspace-records?workspace=${WORKSPACE_ID}&cursor=${cursor}`),
  );
  expect(input?.cursor).toEqual({ createdAt: CREATED_AT, id: 7 });
  // A malformed cursor is "first page", never a failed request.
  const firstPage = parseWorkspaceListInput(
    new URL(`https://app.test/workspace-records?workspace=${WORKSPACE_ID}&cursor=not-base64`),
  );
  expect(firstPage?.cursor).toBeNull();
});

test('both lists delegate the envelope to the ONE codec owner', async () => {
  // Structural form of the same contract: with the shared module still intact,
  // a consumer that keeps the import but re-implements its own encode/decode on
  // top of btoa/atob emits a divergent cursor that the behavioral checks above
  // can only observe through the public functions. Pin the delegation itself.
  for (const file of LIST_PAGINATION_FILES) {
    const source = await readFile(new URL(file, LIB_DIR), 'utf8');
    expect(source, file).toContain(
      "import { decodeKeysetCursor, encodeKeysetCursor } from './keyset-cursor.ts';",
    );
    // The public encoder/decoder are delegations, not local implementations.
    expect(source, file).toMatch(/return encodeKeysetCursor\(cursor\.createdAt, cursor\.id\);/u);
    expect(source, file).toContain('decodeKeysetCursor(value)');
    // The retired private codecs' primitives: a second envelope implementation
    // is exactly the divergence this row closes, import or no import.
    expect(source, file).not.toMatch(/\bbtoa\(/u);
    expect(source, file).not.toMatch(/\batob\(/u);
  }
});
