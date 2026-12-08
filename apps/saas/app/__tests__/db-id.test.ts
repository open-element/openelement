/**
 * S2-04 — ONE database-id validation owner for the SaaS app.
 *
 * Six modules used to validate database ids with their own UUID pattern and the
 * semantics had drifted: `app/route-logic/workspaces.ts` admitted any
 * version/variant nibble, `lib/workspace-pagination.ts` and
 * `lib/notes-pagination.ts` admitted v1–v5, `lib/service-role.ts` exported a
 * v1–v5 pattern, and the checkout attempt id was re-validated by two inline
 * v4-only copies (`app/route-logic/checkout.ts` and `lib/stripe-checkout.ts`).
 * `apps/saas/lib/db-id.ts` now owns both rules and every consumer delegates.
 *
 * This guard pins:
 * - both rules' accept/refuse matrix, including the two divergent spellings the
 *   old copies disagreed on (a shape-only UUID is NOT a database id; a v4-only
 *   attempt id is NOT the database-id rule);
 * - the structural delegation: no `.ts`/`.tsx` file under `apps/saas/app` or
 *   `apps/saas/lib` (tests excluded) may carry its own UUID-shaped regex — a
 *   seventh copy fails here instead of drifting silently.
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from 'vitest';
import { isUuid, isUuidV4, UUID_PATTERN, UUID_V4_PATTERN } from '../../lib/db-id.ts';

const SAAS_ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SCANNED_DIRS = ['app', 'lib'] as const;
const OWNER = 'lib/db-id.ts';

/** A UUID-shaped regex literal: the 8-hex group every old copy spelled inline. */
const UUID_SHAPED_REGEX = /\[0-9a-fA-F\]\{8\}|\[0-9a-f\]\{8\}/u;

const V1 = '6ba7b810-9dad-11d1-80b4-00c04fd430c8';
const V4 = '123e4567-e89b-42d3-a456-426614174000';
const V5 = '886313e1-3b8a-5372-9b90-0c9aee199e5d';

function sourceFiles(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(join(SAAS_ROOT, dir), { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    if (!/\.(?:ts|tsx)$/u.test(entry.name)) continue;
    if (entry.parentPath.split(/[\\/]/u).includes('__tests__')) continue;
    files.push(join(entry.parentPath, entry.name));
  }
  return files;
}

test('the database-id rule admits UUID v1–v5 and refuses every other shape', () => {
  for (const value of [V1, V4, V5]) expect(isUuid(value), value).toEqual(true);
  // Case-insensitive, as the retired copies were.
  expect(isUuid(V4.toUpperCase())).toEqual(true);
  expect(UUID_PATTERN.test(V4)).toEqual(true);
  // A shape-only UUID is NOT a database id: no uuid_generate_v* producer mints
  // v0/v6/v7/v8, and the variant nibble must be RFC 4122. The old
  // workspaces.ts copy admitted all of these.
  expect(isUuid('00000000-0000-0000-0000-000000000000')).toEqual(false);
  expect(isUuid('00000000-0000-6000-8000-000000000000')).toEqual(false);
  expect(isUuid('00000000-0000-7000-8000-000000000000')).toEqual(false);
  expect(isUuid('123e4567-e89b-42d3-c456-426614174000')).toEqual(false);
  // Not a UUID at all: the 32-hex invitation-code spelling, non-strings, and a
  // missing/extra dash.
  expect(isUuid('0123456789abcdef0123456789abcdef')).toEqual(false);
  expect(isUuid('123e4567-e89b42d3-a456-426614174000')).toEqual(false);
  expect(isUuid('123e4567-e89b-42d3-a456-42661417400')).toEqual(false);
  for (const value of [undefined, null, 42, {}, [V4]]) {
    expect(isUuid(value), String(value)).toEqual(false);
  }
});

test('the attempt-id rule stays deliberately v4-only', () => {
  expect(isUuidV4(V4)).toEqual(true);
  expect(UUID_V4_PATTERN.test(V4.toUpperCase())).toEqual(true);
  // The old workspaces.ts rule would have admitted v1/v5; the attempt id must
  // not — crypto.randomUUID() only mints v4.
  expect(isUuidV4(V1)).toEqual(false);
  expect(isUuidV4(V5)).toEqual(false);
  expect(isUuidV4('123e4567-e89b-42d3-c456-426614174000')).toEqual(false);
  expect(isUuidV4(undefined)).toEqual(false);
  // The two rules are genuinely different, not aliases.
  expect(isUuid(V1)).toEqual(true);
  expect(isUuidV4(V1)).toEqual(false);
});

test('no SaaS module outside the owner carries a UUID-shaped regex', () => {
  const offenders: string[] = [];
  for (const dir of SCANNED_DIRS) {
    for (const file of sourceFiles(dir)) {
      const relative = file.slice(SAAS_ROOT.length);
      if (relative === OWNER) continue;
      const source = readFileSync(file, 'utf8');
      if (UUID_SHAPED_REGEX.test(source)) offenders.push(relative);
    }
  }
  expect(offenders).toEqual([]);
});

test('the owner is the only place the two patterns are declared', () => {
  const owner = readFileSync(join(SAAS_ROOT, OWNER), 'utf8');
  expect(owner).toContain('export const UUID_PATTERN');
  expect(owner).toContain('export const UUID_V4_PATTERN');
  expect(owner).toContain('export function isUuid(');
  expect(owner).toContain('export function isUuidV4(');
  // The retired service-role copy must not come back through a re-export: the
  // id rules are not service-role material.
  const serviceRole = readFileSync(join(SAAS_ROOT, 'lib/service-role.ts'), 'utf8');
  expect(serviceRole).not.toContain('UUID_PATTERN');
  expect(serviceRole).not.toContain('UUID_V4_PATTERN');
});
