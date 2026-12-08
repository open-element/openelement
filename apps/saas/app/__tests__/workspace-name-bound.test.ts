/**
 * V2-M01 — the workspace-name bound has ONE application-side owner, and the
 * two cross-language copies are pinned to it.
 *
 * The bound used to be authored in four places with three counting rules:
 * the route action (`Array.from(name).length > 120` + a hand-written
 * "1 to 120 characters" message), the page markup (`maxlength={120}`), the
 * workspaces table `check (char_length(name) between 1 and 120)` and the
 * onboarding function's `char_length(btrim(workspace_name)) not between 1 and
 * 120`. `apps/saas/lib/workspace-name.ts` now owns the constant, the counting
 * rule (Unicode code points — the unit PostgreSQL's `char_length` counts) and
 * the user-facing copy; the page consumes the constant, and the two SQL
 * literals cannot import TypeScript, so this test pins them against the
 * constant so a drift reds here instead of shipping a validator and a
 * constraint that disagree.
 */
import { readFile, readdir } from 'node:fs/promises';
import { expect, test } from 'vitest';
import { compileFunctionPage } from './compile-page.ts';
import {
  validateWorkspaceName,
  WORKSPACE_NAME_MAX_LENGTH,
  WORKSPACE_NAME_RULE_TEXT,
  workspaceNameLength,
} from '../../lib/workspace-name.ts';

const SAAS_ROOT = new URL('../../', import.meta.url);
const MIGRATIONS = new URL('supabase/migrations/', SAAS_ROOT);

test('the bound and its copy derive from one constant', () => {
  expect(WORKSPACE_NAME_MAX_LENGTH).toEqual(120);
  expect(WORKSPACE_NAME_RULE_TEXT).toEqual('Enter a workspace name of 1 to 120 characters.');
  // The message is not a second literal: it interpolates the constant.
  expect(WORKSPACE_NAME_RULE_TEXT).toContain(String(WORKSPACE_NAME_MAX_LENGTH));
});

test('the counting rule is code points, matching PostgreSQL char_length', () => {
  // A code-point count, not UTF-16 units: an astral character is ONE.
  const astral = '😀';
  expect(workspaceNameLength(astral)).toEqual(1);
  expect(astral.length).toEqual(2);
  // 120 astral characters pass the server/DB rule even though the browser's
  // maxlength hint (UTF-16 units) would count 240. The hint is not the
  // authority; the action and the table are, and both count code points.
  const atBound = astral.repeat(WORKSPACE_NAME_MAX_LENGTH);
  expect(workspaceNameLength(atBound)).toEqual(WORKSPACE_NAME_MAX_LENGTH);
  expect(validateWorkspaceName(atBound)).toEqual({ ok: true, name: atBound });
  const overBound = astral.repeat(WORKSPACE_NAME_MAX_LENGTH + 1);
  expect(validateWorkspaceName(overBound)).toEqual({
    ok: false,
    error: WORKSPACE_NAME_RULE_TEXT,
  });
});

test('the action rule trims once, then counts', () => {
  expect(validateWorkspaceName('  Onboarding  ')).toEqual({ ok: true, name: 'Onboarding' });
  expect(validateWorkspaceName('   ')).toEqual({ ok: false, error: WORKSPACE_NAME_RULE_TEXT });
  expect(validateWorkspaceName('')).toEqual({ ok: false, error: WORKSPACE_NAME_RULE_TEXT });
  const padded = ` ${'x'.repeat(WORKSPACE_NAME_MAX_LENGTH)} `;
  expect(validateWorkspaceName(padded)).toEqual({
    ok: true,
    name: 'x'.repeat(WORKSPACE_NAME_MAX_LENGTH),
  });
});

test('the page markup and the action consume the shared owner, not a literal', async () => {
  const page = await readFile(new URL('app/routes/workspaces.tsx', SAAS_ROOT), 'utf8');
  // The server function-component grammar admits `props.<field>` in an
  // attribute, not an imported constant: the projector carries the bound.
  expect(page).toContain('workspaceNameMaxLength: number;');
  expect(page).toContain('maxlength={props.workspaceNameMaxLength}');
  expect(page).not.toMatch(/maxlength=\{?\s*120\b/u);

  const routeLogic = await readFile(new URL('app/route-logic/workspaces.ts', SAAS_ROOT), 'utf8');
  expect(routeLogic).toContain("from '../../lib/workspace-name.ts'");
  expect(routeLogic).toContain('validateWorkspaceName(');
  expect(routeLogic).toContain('workspaceNameMaxLength: WORKSPACE_NAME_MAX_LENGTH');
  // The retired private counting rule and its private message.
  expect(routeLogic).not.toMatch(/Array\.from\(name\)/u);
  expect(routeLogic).not.toMatch(/Enter a workspace name of 1 to \d+ characters/u);
});

test('the real compiled page renders the bound carried through its props', async () => {
  const render = await compileFunctionPage('../routes/workspaces.tsx', 'WorkspacesPage');
  const html = await render({
    errorText: '',
    noAdminWorkspaces: true,
    membershipRows: [],
    adminRows: [],
    invitationCodeLength: 32,
    workspaceNameMaxLength: WORKSPACE_NAME_MAX_LENGTH,
  });
  expect(html).toContain(`maxlength="${WORKSPACE_NAME_MAX_LENGTH}"`);
});

test('both SQL checks carry the one bound (cross-language drift is pinned)', async () => {
  const files = await readdir(MIGRATIONS);
  const workspaceNameChecks: string[] = [];
  for (const file of files.sort()) {
    if (!file.endsWith('.sql')) continue;
    const source = await readFile(new URL(file, MIGRATIONS), 'utf8');
    for (const match of source.matchAll(/char_length\(name\) between (\d+) and (\d+)/gu)) {
      workspaceNameChecks.push(`${file}:${match[1]}-${match[2]}`);
    }
    for (const match of source.matchAll(
      /char_length\(workspace_name\) not between (\d+) and (\d+)/gu,
    )) {
      workspaceNameChecks.push(`${file}:${match[1]}-${match[2]}`);
    }
  }
  expect(workspaceNameChecks.sort()).toEqual([
    '20260823031500_workspace_rls_qualification.sql:1-120',
    '20261127062537_workspace_onboarding.sql:1-120',
  ]);
  // Every declared check uses the same lower/upper bound as the app constant.
  for (const check of workspaceNameChecks) {
    expect(check).toMatch(new RegExp(`:1-${WORKSPACE_NAME_MAX_LENGTH}$`, 'u'));
  }
});
