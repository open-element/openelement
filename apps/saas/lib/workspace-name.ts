/**
 * workspace-name.ts — the ONE owner of the SaaS workspace-name bound (V2-M01).
 *
 * The bound was authored in four places with three different counting rules:
 * the route action (`Array.from(name).length > 120`), the page markup
 * (`maxlength={120}`), the workspaces table `check (char_length(name) between 1
 * and 120)` and the onboarding function's
 * `char_length(btrim(workspace_name)) not between 1 and 120`. This module owns
 * the application-side rule and its user-facing copy:
 *
 *   - COUNTING RULE: Unicode code points (`Array.from(name).length`). That is
 *     the same unit PostgreSQL's `char_length` counts, so the app validator and
 *     BOTH DB checks agree — the SQL literals are pinned against
 *     `WORKSPACE_NAME_MAX_LENGTH` by the guard test
 *     (`app/__tests__/workspace-name-bound.test.ts`), because SQL cannot import
 *     this constant.
 *   - NORMALIZATION: a surrounding trim happens once, before counting. The
 *     onboarding function applies the same trim (`btrim`) and the table holds
 *     the trimmed value.
 *   - The page's `maxlength` hint carries the same constant through the page
 *     props (`workspaceNameMaxLength`): the server function-component grammar
 *     admits a literal, `this.<property>` or a `props.<field>` expression in
 *     an attribute, never an imported constant, so the projector is the
 *     carrier. HTML counts UTF-16 code units, so an astral-heavy name may hit
 *     the browser hint before the server rule; the hint is not the authority —
 *     the action and the DB are, and both count code points. This asymmetry is
 *     documented rather than "fixed" by dropping the hint.
 */
export const WORKSPACE_NAME_MAX_LENGTH = 120;

/** The action's user-facing rule text, derived from the one constant. */
export const WORKSPACE_NAME_RULE_TEXT = `Enter a workspace name of 1 to ${WORKSPACE_NAME_MAX_LENGTH} characters.`;

/** The counting rule: Unicode code points, the unit `char_length` reports. */
export function workspaceNameLength(name: string): number {
  return Array.from(name).length;
}

/** One validated create-workspace name, or the rule text to render. */
export type WorkspaceNameValidation = { ok: true; name: string } | { ok: false; error: string };

/**
 * Normalize and validate one authored workspace name. The route action's
 * `field()` reads the trimmed form value and this validator trims again, so the
 * normalization is idempotent: the value the RPC receives is the value that was
 * counted and checked.
 */
export function validateWorkspaceName(raw: string): WorkspaceNameValidation {
  const name = raw.trim();
  if (name === '' || workspaceNameLength(name) > WORKSPACE_NAME_MAX_LENGTH) {
    return { ok: false, error: WORKSPACE_NAME_RULE_TEXT };
  }
  return { ok: true, name };
}
