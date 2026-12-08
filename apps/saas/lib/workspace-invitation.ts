/**
 * The ONE owner of the workspace invitation contract (audit S2-10).
 *
 * The same invariant is enforced at layers that must agree:
 *
 *   - the database (`supabase/migrations/20261127062537_workspace_onboarding.sql`):
 *     `join_workspace` accepts `invitation_code ~ '^[0-9a-f]{32}$'`, and
 *     `issue_invitation` stores `clock_timestamp() + interval '24 hours'`;
 *   - this module's constants and regex, read by the route action that mints
 *     and validates codes;
 *   - the page markup's `maxlength` and the island's success message, which
 *     describe the same length and the same 24-hour single-use window.
 *
 * SQL cannot import TypeScript, so the migration is the one deliberate copy:
 * `apps/saas/app/__tests__/workspace-invitation-contract.test.ts` parses it and
 * fails when the code pattern or the validity window drifts.
 */

/** The invitation header the fetch action writes and the island reads. */
export const WORKSPACE_INVITATION_HEADER = 'x-workspace-invitation';

/** Invitation codes are 32 lowercase hex characters (UUIDv4 with dashes removed). */
export const WORKSPACE_INVITATION_CODE_LENGTH = 32;

/** A code is redeemable for 24 hours and is consumed by its first redemption. */
export const WORKSPACE_INVITATION_TTL_HOURS = 24;

/** The single spelling of "32 lowercase hex characters" on the JS side. */
export const WORKSPACE_INVITATION_CODE = new RegExp(
  `^[0-9a-f]{${WORKSPACE_INVITATION_CODE_LENGTH}}$`,
);

/** The island's success copy derives the window from the one TTL constant. */
export function workspaceInvitationMessage(code: string): string {
  return `Invitation code: ${code}. It expires in ${WORKSPACE_INVITATION_TTL_HOURS} hours and can be used once.`;
}
