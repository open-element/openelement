/**
 * S2-10 guard: the workspace invitation format and validity window are ONE
 * invariant across SQL and JS.
 *
 * SQL cannot import TypeScript, so the migration is the one deliberate second
 * spelling; this test parses it (code pattern + `interval '24 hours'`) and
 * fails when either side drifts. It also pins that the page maxlength and the
 * island's success copy derive from the shared constants instead of
 * re-spelling `32` / `24 hours`.
 */
import { readFile } from 'node:fs/promises';
import { expect, test } from 'vitest';
import {
  WORKSPACE_INVITATION_CODE,
  WORKSPACE_INVITATION_CODE_LENGTH,
  WORKSPACE_INVITATION_TTL_HOURS,
  workspaceInvitationMessage,
} from '../../lib/workspace-invitation.ts';

const SAAS_ROOT = new URL('../../', import.meta.url);
const MIGRATION_PATH = 'supabase/migrations/20261127062537_workspace_onboarding.sql';

export interface InvitationSqlContract {
  /** The `invitation_code !~ '...'` pattern, verbatim from the function body. */
  codePattern: string;
  /** The `interval 'N hours'` validity window in `issue_invitation`. */
  ttlHours: number;
}

/** Read the invitation code pattern and TTL out of the onboarding migration. */
export function parseInvitationSqlContract(sql: string): InvitationSqlContract {
  const pattern = /invitation_code\s*!~\s*'([^']+)'/u.exec(sql);
  const ttl = /interval\s+'(\d+)\s+hours?'/iu.exec(sql);
  if (!pattern || !ttl) {
    throw new Error(
      `${MIGRATION_PATH} no longer declares invitation_code !~ '<pattern>' and ` +
        "interval '<N> hours'",
    );
  }
  return { codePattern: pattern[1]!, ttlHours: Number(ttl[1]) };
}

/** Every way the migration's invitation contract disagrees with the JS owner. */
export function invitationContractDrift(sql: string): string[] {
  let contract: InvitationSqlContract;
  try {
    contract = parseInvitationSqlContract(sql);
  } catch (error) {
    return [`${MIGRATION_PATH}: ${error instanceof Error ? error.message : String(error)}`];
  }
  const findings: string[] = [];
  if (contract.codePattern !== WORKSPACE_INVITATION_CODE.source) {
    findings.push(
      `${MIGRATION_PATH}: code pattern '${contract.codePattern}' != ` +
        `WORKSPACE_INVITATION_CODE ${WORKSPACE_INVITATION_CODE.source}`,
    );
  }
  if (contract.ttlHours !== WORKSPACE_INVITATION_TTL_HOURS) {
    findings.push(
      `${MIGRATION_PATH}: invitation TTL ${contract.ttlHours}h != ` +
        `WORKSPACE_INVITATION_TTL_HOURS ${WORKSPACE_INVITATION_TTL_HOURS}`,
    );
  }
  return findings;
}

test('the invitation migration and the JS contract are one invariant', async () => {
  const sql = await readFile(new URL(MIGRATION_PATH, SAAS_ROOT), 'utf8');
  const drift = invitationContractDrift(sql);
  expect(drift, drift.join('\n')).toEqual([]);
});

test('a drifted or unreadable invitation migration is caught, never vacuous', () => {
  const base = [
    "if invitation_code is null or invitation_code !~ '^[0-9a-f]{32}$' then",
    "pg_catalog.clock_timestamp() + interval '24 hours'",
  ].join('\n');
  expect(invitationContractDrift(base)).toEqual([]);
  const wider = invitationContractDrift(base.replace('{32}', '{40}'));
  expect(wider.join('\n')).toContain("code pattern '^[0-9a-f]{40}$'");
  const shorterTtl = invitationContractDrift(base.replace("'24 hours'", "'12 hours'"));
  expect(shorterTtl.join('\n')).toContain('invitation TTL 12h');
  const missing = invitationContractDrift('create table invitations (code text);');
  expect(missing.length).toEqual(1);
  expect(missing[0]).toContain('no longer declares');
});

test('the code pattern is exactly the 32-lowercase-hex format the SQL accepts', () => {
  const accepts = 'a'.repeat(WORKSPACE_INVITATION_CODE_LENGTH);
  expect(WORKSPACE_INVITATION_CODE.test(accepts)).toEqual(true);
  expect(WORKSPACE_INVITATION_CODE.test('A'.repeat(WORKSPACE_INVITATION_CODE_LENGTH))).toEqual(
    false,
  );
  expect(WORKSPACE_INVITATION_CODE.test('a'.repeat(WORKSPACE_INVITATION_CODE_LENGTH - 1))).toEqual(
    false,
  );
  expect(WORKSPACE_INVITATION_CODE.test('a'.repeat(WORKSPACE_INVITATION_CODE_LENGTH + 1))).toEqual(
    false,
  );
});

test('the success copy derives its validity window from the TTL constant', () => {
  const message = workspaceInvitationMessage('a'.repeat(WORKSPACE_INVITATION_CODE_LENGTH));
  expect(message).toContain(`expires in ${WORKSPACE_INVITATION_TTL_HOURS} hours`);
  expect(message).toContain('can be used once');
});

test('the page markup and the island consume the shared constants', async () => {
  // The server function-component grammar admits literals and `props.<field>`
  // only, so the code length reaches the markup through the page props.
  const page = await readFile(new URL('app/routes/workspaces.tsx', SAAS_ROOT), 'utf8');
  expect(page).toContain('maxlength={props.invitationCodeLength}');
  expect(page).not.toMatch(/maxlength=\{?\s*32\b/u);
  const island = await readFile(
    new URL('app/components/workspace-invitation-shared.ts', SAAS_ROOT),
    'utf8',
  );
  expect(island).toContain('workspaceInvitationMessage(code)');
  expect(island).not.toMatch(/expires in \d+ hours/u);
  const routeLogic = await readFile(new URL('app/route-logic/workspaces.ts', SAAS_ROOT), 'utf8');
  expect(routeLogic).toContain("from '../../lib/workspace-invitation.ts'");
  expect(routeLogic).toContain('invitationCodeLength: WORKSPACE_INVITATION_CODE_LENGTH');
  expect(routeLogic).not.toMatch(/\[\^0-9a-f\]/u);
});
