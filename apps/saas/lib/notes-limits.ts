/**
 * The ONE owner of the notes size bounds (audit S2-08).
 *
 * The same invariant is enforced at three layers that must agree:
 *
 *   - the database constraint (`supabase/migrations/20260823110300_notes_bounds.sql`,
 *     `char_length(btrim(title)) between 1 and 120` / `char_length(body) <= 10000`);
 *   - this module's constants, read by the route action's validation;
 *   - the page markup's `maxlength` attributes, which give the browser the same
 *     upper bound before a round trip.
 *
 * SQL cannot import TypeScript, so the migration is the one deliberate copy:
 * `apps/saas/app/__tests__/notes-limits.test.ts` parses the migration and fails
 * when its bounds drift from these constants, and it also asserts the page
 * consumes the constants instead of re-spelling the numbers.
 */

/** Upper bound of `notes.title` after trimming (SQL: `char_length(btrim(title))`). */
export const MAX_NOTE_TITLE_LENGTH = 120;

/** Upper bound of `notes.body` (SQL: `char_length(body)`). */
export const MAX_NOTE_BODY_LENGTH = 10_000;

/**
 * Character count with Postgres `char_length` semantics: Unicode code points,
 * not UTF-16 code units. `String#length` counts an astral character (emoji,
 * some CJK extension characters) as two, so a 120-emoji title is 240 code
 * units: the old check rejected input the database accepts. Route validation
 * and the SQL constraint must agree on what "characters" means.
 */
export function noteCharLength(value: string): number {
  return Array.from(value).length;
}
