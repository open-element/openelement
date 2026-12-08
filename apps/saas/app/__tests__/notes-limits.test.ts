/**
 * S2-08 guard: the notes size bound is ONE invariant across SQL, route logic
 * and page markup.
 *
 * The migration is the one deliberate second spelling (SQL cannot import
 * TypeScript), so this test parses it and fails when either side drifts. It
 * also refuses to pass vacuously when the migration is unreadable or no longer
 * carries the two checks, and it pins that the page markup imports the shared
 * constants instead of re-spelling `120` / `10000`.
 */
import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import {
  MAX_NOTE_BODY_LENGTH,
  MAX_NOTE_TITLE_LENGTH,
  noteCharLength,
} from '../../lib/notes-limits.ts';

const SAAS_ROOT = new URL('../../', import.meta.url);
const MIGRATION_PATH = 'supabase/migrations/20260823110300_notes_bounds.sql';

export interface NotesSqlBounds {
  titleMin: number;
  titleMax: number;
  bodyMax: number;
}

/** Read the two notes bounds out of the migration's `check` constraints. */
export function parseNotesBoundsSql(sql: string): NotesSqlBounds {
  const title = /char_length\(\s*btrim\(title\)\s*\)\s+between\s+(\d+)\s+and\s+(\d+)/iu.exec(sql);
  const body = /char_length\(\s*body\s*\)\s*<=\s*(\d+)/u.exec(sql);
  if (!title || !body) {
    throw new Error(
      `${MIGRATION_PATH} no longer declares the notes title/body bounds as ` +
        'char_length(btrim(title)) between N and M / char_length(body) <= N',
    );
  }
  return { titleMin: Number(title[1]), titleMax: Number(title[2]), bodyMax: Number(body[1]) };
}

/** Every way the migration's bounds disagree with the shared constants. */
export function notesBoundsDrift(sql: string): string[] {
  let bounds: NotesSqlBounds;
  try {
    bounds = parseNotesBoundsSql(sql);
  } catch (error) {
    return [`${MIGRATION_PATH}: ${error instanceof Error ? error.message : String(error)}`];
  }
  const findings: string[] = [];
  if (bounds.titleMin !== 1) {
    findings.push(
      `${MIGRATION_PATH}: title lower bound ${bounds.titleMin} != the route logic's non-empty trim rule (1)`,
    );
  }
  if (bounds.titleMax !== MAX_NOTE_TITLE_LENGTH) {
    findings.push(
      `${MIGRATION_PATH}: title upper bound ${bounds.titleMax} != MAX_NOTE_TITLE_LENGTH ` +
        `${MAX_NOTE_TITLE_LENGTH}`,
    );
  }
  if (bounds.bodyMax !== MAX_NOTE_BODY_LENGTH) {
    findings.push(
      `${MIGRATION_PATH}: body upper bound ${bounds.bodyMax} != MAX_NOTE_BODY_LENGTH ` +
        `${MAX_NOTE_BODY_LENGTH}`,
    );
  }
  return findings;
}

test('the notes migration and the shared limits are one invariant', async () => {
  const sql = await readFile(new URL(MIGRATION_PATH, SAAS_ROOT), 'utf8');
  const drift = notesBoundsDrift(sql);
  expect(drift, drift.join('\n')).toEqual([]);
});

test('a drifted or unreadable migration is caught, never passed vacuously', () => {
  const base = [
    'check (char_length(btrim(title)) between 1 and 120);',
    'check (char_length(body) <= 10000);',
  ].join('\n');
  expect(notesBoundsDrift(base)).toEqual([]);
  const titleDrift = notesBoundsDrift(base.replace('between 1 and 120', 'between 1 and 121'));
  expect(titleDrift.join('\n')).toContain('title upper bound 121');
  const bodyDrift = notesBoundsDrift(base.replace('<= 10000', '<= 8192'));
  expect(bodyDrift.join('\n')).toContain('body upper bound 8192');
  const minDrift = notesBoundsDrift(base.replace('between 1 and 120', 'between 2 and 120'));
  expect(minDrift.join('\n')).toContain('title lower bound 2');
  // A migration without the checks must red, not silently produce [].
  const missing = notesBoundsDrift('alter table public.notes add column body text;');
  expect(missing.length).toEqual(1);
  expect(missing[0]).toContain('no longer declares');
});

test('the page bound flows from the shared constants through page props', async () => {
  // The server function-component grammar admits literals and `props.<field>`
  // only, so the page cannot import the constants into JSX; the route props
  // projector carries them instead and the rendered markup is asserted below.
  const page = await readFile(new URL('app/routes/notes.tsx', SAAS_ROOT), 'utf8');
  expect(page).toContain('maxlength={props.titleLimit}');
  expect(page).toContain('maxlength={props.bodyLimit}');
  expect(page).not.toMatch(/maxlength=\{?\s*(?:120|10000)\b/u);
  const routeLogic = await readFile(new URL('app/route-logic/notes.ts', SAAS_ROOT), 'utf8');
  expect(routeLogic).toContain('titleLimit: MAX_NOTE_TITLE_LENGTH');
  expect(routeLogic).toContain('bodyLimit: MAX_NOTE_BODY_LENGTH');
});

test('the route action consumes the shared bounds and code-point counting', async () => {
  const routeLogic = await readFile(new URL('app/route-logic/notes.ts', SAAS_ROOT), 'utf8');
  expect(routeLogic).toContain('noteCharLength(');
  expect(routeLogic).not.toMatch(/(?:MAX_NOTE_TITLE_LENGTH|MAX_NOTE_BODY_LENGTH)\s*=\s*\d/u);
  expect(routeLogic).not.toMatch(/exceeds\s+(?:120|10000)\s+characters/u);
});

test('character counting matches Postgres char_length for astral characters', () => {
  // Postgres char_length counts code points; a 120-emoji title is 120
  // characters, while String#length would read 240 and reject it.
  const emojiTitle = '😀'.repeat(MAX_NOTE_TITLE_LENGTH);
  expect(emojiTitle.length).toEqual(MAX_NOTE_TITLE_LENGTH * 2);
  expect(noteCharLength(emojiTitle)).toEqual(MAX_NOTE_TITLE_LENGTH);
  expect(noteCharLength('a'.repeat(MAX_NOTE_BODY_LENGTH))).toEqual(MAX_NOTE_BODY_LENGTH);
  expect(noteCharLength('😀'.repeat(MAX_NOTE_BODY_LENGTH))).toEqual(MAX_NOTE_BODY_LENGTH);
});
